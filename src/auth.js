// GitHub OAuth authorization-code flow and session handling.

import crypto from 'node:crypto';
import { config, oauthConfigured } from './config.js';
import { encrypt, decrypt } from './crypto.js';
import {
  upsertUser,
  createSession,
  deleteSession,
  getUserBySession,
} from './db.js';

const SESSION_COOKIE = 'ghs_session';
const STATE_COOKIE = 'ghs_oauth_state';

function secureCookies() {
  return config.baseUrl.startsWith('https://');
}

/** Resolve the currently logged-in user from the signed session cookie, or null. */
export function getSessionUser(request) {
  const raw = request.cookies[SESSION_COOKIE];
  if (!raw) return null;
  const unsigned = request.unsignCookie(raw);
  if (!unsigned.valid || !unsigned.value) return null;
  return getUserBySession(unsigned.value);
}

/** Decrypt a stored access token; returns null when unavailable. */
export function userToken(user) {
  return user && user.access_token ? decrypt(user.access_token) : null;
}

const OAUTH_UNCONFIGURED_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GH Streaks - OAuth not configured</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    background: #fff; color: #1f2328; max-width: 640px; margin: 4rem auto; padding: 0 1rem; line-height: 1.6; }
  @media (prefers-color-scheme: dark) { body { background: #0d1117; color: #e6edf3; } a { color: #58a6ff; } }
  code { background: rgba(127,127,127,.15); padding: .1em .35em; border-radius: 4px; }
</style></head>
<body>
  <h1>Sign-in is not available yet</h1>
  <p>GitHub OAuth is not configured on this server, so logging in and private-inclusive
  contribution data are disabled. All public features still work.</p>
  <p>To enable sign-in, set <code>GITHUB_CLIENT_ID</code> and <code>GITHUB_CLIENT_SECRET</code>
  and restart the server.</p>
  <p><a href="/">Back to GH Streaks</a></p>
</body></html>`;

/** Exchange an authorization code for an access token; null when GitHub refuses. */
async function exchangeCode(code, log) {
  const res = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: config.github.clientId,
      client_secret: config.github.clientSecret,
      code,
      redirect_uri: `${config.baseUrl}/auth/callback`,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const tokenJson = await res.json();
  if (!tokenJson.access_token) {
    log.warn({ tokenJson }, 'OAuth token exchange failed');
    return null;
  }
  return tokenJson.access_token;
}

/** Fetch the signed-in user's GitHub profile; null on an error status. */
async function fetchProfile(accessToken) {
  const res = await fetch('https://api.github.com/user', {
    headers: {
      Authorization: `bearer ${accessToken}`,
      'User-Agent': 'gh-streaks',
      Accept: 'application/vnd.github+json',
    },
    signal: AbortSignal.timeout(10_000),
  });
  return res.ok ? res.json() : null;
}

/**
 * Register the auth routes on a Fastify instance.
 * @param {import('fastify').FastifyInstance} app
 */
export function registerAuthRoutes(app) {
  app.get('/auth/login', async (request, reply) => {
    if (!oauthConfigured()) {
      return reply.type('text/html').send(OAUTH_UNCONFIGURED_PAGE);
    }
    const state = crypto.randomBytes(16).toString('hex');
    reply.setCookie(STATE_COOKIE, state, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookies(),
      signed: true,
      maxAge: 600,
    });
    const params = new URLSearchParams({
      client_id: config.github.clientId,
      redirect_uri: `${config.baseUrl}/auth/callback`,
      scope: 'read:user',
      state,
      allow_signup: 'true',
    });
    return reply.redirect(`https://github.com/login/oauth/authorize?${params}`);
  });

  app.get('/auth/callback', async (request, reply) => {
    if (!oauthConfigured()) {
      return reply.type('text/html').send(OAUTH_UNCONFIGURED_PAGE);
    }
    const { code, state } = request.query;
    const stateCookie = request.cookies[STATE_COOKIE];
    const unsigned = stateCookie ? request.unsignCookie(stateCookie) : { valid: false };
    reply.clearCookie(STATE_COOKIE, { path: '/' });

    if (!code || !state || !unsigned.valid || unsigned.value !== state) {
      return reply.code(400).type('text/html').send(
        '<p>Invalid or expired sign-in request. <a href="/">Try again.</a></p>'
      );
    }

    let accessToken;
    let gh;
    try {
      accessToken = await exchangeCode(code, request.log);
      gh = accessToken ? await fetchProfile(accessToken) : null;
    } catch (err) {
      // GitHub timed out, was unreachable, or did not answer with JSON. Log the
      // error type only: a parse error can quote the response body.
      request.log.warn(`GitHub sign-in request failed: ${err.name}`);
    }
    if (!accessToken) {
      return reply.code(502).type('text/html').send(
        '<p>GitHub sign-in failed. <a href="/">Try again.</a></p>'
      );
    }
    if (!gh) {
      return reply.code(502).type('text/html').send(
        '<p>Could not read your GitHub profile. <a href="/">Try again.</a></p>'
      );
    }

    upsertUser({
      id: gh.id,
      login: gh.login,
      name: gh.name,
      avatarUrl: gh.avatar_url,
      email: gh.email,
      accessToken: encrypt(accessToken),
    });

    const session = createSession(gh.id);
    reply.setCookie(SESSION_COOKIE, session.id, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookies(),
      signed: true,
      expires: new Date(session.expiresAt),
    });
    return reply.redirect('/');
  });

  app.post('/auth/logout', async (request, reply) => {
    const raw = request.cookies[SESSION_COOKIE];
    if (raw) {
      const unsigned = request.unsignCookie(raw);
      if (unsigned.valid && unsigned.value) deleteSession(unsigned.value);
    }
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });
}
