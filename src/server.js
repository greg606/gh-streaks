// Fastify application: static files, API, auth, badge, and health routes.

import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';

import { config, oauthConfigured, smtpConfigured, logConfigSummary, validateConfig } from './config.js';
import {
  getDb,
  getReminderSettings,
  saveReminderSettings,
  pruneExpiredSessions,
  pruneContributionsCache,
} from './db.js';
import { registerAuthRoutes, getSessionUser, userToken } from './auth.js';
import { fetchPublicContributions, fetchPrivateContributions } from './github.js';
import { computeStats, todayLocalStr } from './streaks.js';
import { makeBadge } from './badge.js';
import { createRateLimiter } from './ratelimit.js';
import { canonicalizeEmail, isValidTimezone } from './validate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const STREAKS_SRC = path.join(__dirname, 'streaks.js');

// Read the single source-of-truth streaks module once, to serve to the browser.
const streaksClientCode = fs.readFileSync(STREAKS_SRC, 'utf8');

// The page has an inline <style> block; avatars come from GitHub (github.com
// redirects to avatars.githubusercontent.com). Everything else is same-origin.
const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' https://github.com https://avatars.githubusercontent.com",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

/**
 * Build the Fastify app. Does not call listen(). Safe for fastify.inject tests.
 * @param {object} [opts] Fastify options
 * @returns {Promise<import('fastify').FastifyInstance>}
 */
export async function buildApp(opts = {}) {
  // trustProxy lets request.ip reflect the client behind Caddy (for rate limiting).
  const app = Fastify({ logger: opts.logger ?? false, trustProxy: true, ...opts });

  getDb(); // ensure schema exists before any request
  pruneExpiredSessions(); // opportunistic cleanup on boot
  pruneContributionsCache();

  // Per-IP token bucket (30 requests/minute) for the unbounded upstream proxies.
  const publicLimiter = createRateLimiter({ capacity: 30, windowMs: 60_000 });
  const rateLimit = (request, reply, done) => {
    if (!publicLimiter.take(request.ip)) {
      reply
        .code(429)
        .header('Retry-After', '60')
        .send({ error: 'Rate limit exceeded. Please slow down and try again shortly.' });
      return;
    }
    done();
  };

  app.addHook('onRequest', async (request, reply) => {
    reply.headers(SECURITY_HEADERS);
  });

  await app.register(cookie, { secret: config.sessionSecret });

  // Serve the shared streaks module to the browser from the one source file.
  app.get('/js/streaks.js', async (request, reply) => {
    reply
      .header('Content-Type', 'application/javascript; charset=utf-8')
      .header('Cache-Control', 'no-cache');
    return streaksClientCode;
  });

  await app.register(fastifyStatic, { root: PUBLIC_DIR, index: ['index.html'] });

  registerAuthRoutes(app);

  // --- Config -------------------------------------------------------------
  app.get('/api/config', async (request) => {
    const user = getSessionUser(request);
    return {
      oauthConfigured: oauthConfigured(),
      smtpConfigured: smtpConfigured(),
      user: user
        ? { login: user.login, name: user.name, avatarUrl: user.avatar_url }
        : null,
    };
  });

  // --- Public contributions ----------------------------------------------
  app.get('/api/contributions/:login', { preHandler: rateLimit }, async (request, reply) => {
    const login = String(request.params.login || '').trim();
    if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) {
      return reply.code(400).send({ error: 'Invalid username.' });
    }
    try {
      const result = await fetchPublicContributions(login);
      return { contributions: result.contributions, fetchedAt: result.fetchedAt, source: 'public' };
    } catch (err) {
      return reply.code(err.statusCode || 502).send({ error: err.message });
    }
  });

  // --- Authenticated (private-inclusive) contributions --------------------
  app.get('/api/me/contributions', async (request, reply) => {
    const user = getSessionUser(request);
    if (!user) return reply.code(401).send({ error: 'Not signed in.' });
    const token = userToken(user);
    try {
      if (token) {
        const result = await fetchPrivateContributions(user, token);
        return {
          contributions: result.contributions,
          fetchedAt: result.fetchedAt,
          source: 'private',
          login: user.login,
        };
      }
    } catch (err) {
      request.log?.warn?.(`Private fetch failed for ${user.login}: ${err.message}`);
    }
    // Fall back to public data if the token is missing or rejected.
    const result = await fetchPublicContributions(user.login);
    return {
      contributions: result.contributions,
      fetchedAt: result.fetchedAt,
      source: 'public',
      login: user.login,
    };
  });

  // --- Reminder settings --------------------------------------------------
  app.get('/api/me/reminders', async (request, reply) => {
    const user = getSessionUser(request);
    if (!user) return reply.code(401).send({ error: 'Not signed in.' });
    const s = getReminderSettings(user.id);
    return {
      enabled: Boolean(s.enabled),
      email: s.email || user.email || '',
      hourLocal: s.hour_local,
      timezone: s.timezone,
      smtpConfigured: smtpConfigured(),
    };
  });

  app.put('/api/me/reminders', async (request, reply) => {
    const user = getSessionUser(request);
    if (!user) return reply.code(401).send({ error: 'Not signed in.' });
    const body = request.body || {};
    const enabled = Boolean(body.enabled);

    const hourLocal = Number(body.hourLocal);
    if (!Number.isInteger(hourLocal) || hourLocal < 0 || hourLocal > 23) {
      return reply.code(400).send({ error: 'hourLocal must be an integer 0-23.' });
    }

    const timezone = String(body.timezone || 'Europe/Warsaw').trim() || 'Europe/Warsaw';
    if (!isValidTimezone(timezone)) {
      return reply.code(400).send({ error: 'Invalid timezone. Use an IANA name like Europe/Warsaw.' });
    }

    // Validate and canonicalize the recipient. Fall back to the GitHub email.
    let email = '';
    const rawEmail = body.email == null ? '' : String(body.email).trim();
    if (rawEmail) {
      const canon = canonicalizeEmail(rawEmail);
      if (!canon) {
        return reply.code(400).send({ error: 'Please enter a single valid email address.' });
      }
      email = canon;
    } else if (user.email) {
      email = canonicalizeEmail(user.email) || '';
    }
    if (enabled && !email) {
      return reply.code(400).send({ error: 'A valid email address is required to enable reminders.' });
    }

    const saved = saveReminderSettings(user.id, {
      enabled,
      email,
      hourLocal,
      timezone,
    });
    return {
      enabled: Boolean(saved.enabled),
      email: saved.email || '',
      hourLocal: saved.hour_local,
      timezone: saved.timezone,
      smtpConfigured: smtpConfigured(),
    };
  });

  // --- Badge --------------------------------------------------------------
  app.get('/badge/:file', { preHandler: rateLimit }, async (request, reply) => {
    const file = String(request.params.file || '');
    const match = file.match(/^([A-Za-z0-9-]{1,39})\.svg$/);
    if (!match) return reply.code(400).send({ error: 'Invalid badge request.' });
    const login = match[1];
    let length = 0;
    try {
      const result = await fetchPublicContributions(login);
      const stats = computeStats(result.contributions, todayLocalStr());
      length = stats.currentStreak.length;
    } catch {
      // Unknown users render a zero-day badge rather than an error image.
      length = 0;
    }
    const svg = makeBadge('streak', `${length} ${length === 1 ? 'day' : 'days'}`);
    return reply
      .header('Content-Type', 'image/svg+xml; charset=utf-8')
      .header('Cache-Control', 'public, max-age=3600')
      .send(svg);
  });

  // --- Health -------------------------------------------------------------
  app.get('/healthz', async () => ({ ok: true }));

  return app;
}

// Start the server when run directly (not when imported by tests).
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  try {
    validateConfig();
  } catch (err) {
    console.error(`Configuration error: ${err.message}`);
    process.exit(1);
  }

  const app = await buildApp({ logger: true });
  logConfigSummary(app.log);

  const { startReminderScheduler } = await import('./reminders.js');
  startReminderScheduler(app.log);

  // Daily maintenance: drop expired sessions and stale cache rows.
  const cron = (await import('node-cron')).default;
  cron.schedule('17 3 * * *', () => {
    try {
      pruneExpiredSessions();
      pruneContributionsCache();
      app.log.info('Daily maintenance: pruned expired sessions and stale cache.');
    } catch (err) {
      app.log.warn(`Daily maintenance failed: ${err.message}`);
    }
  });

  try {
    await app.listen({ port: config.port, host: '0.0.0.0' });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}
