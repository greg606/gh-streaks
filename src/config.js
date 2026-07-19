// Configuration loaded from the environment with sane defaults.
// The app must boot and serve all public features when OAuth and SMTP are not
// configured; those simply degrade to friendly, disabled states. In production,
// startup validation enforces a real SESSION_SECRET and an https BASE_URL.

import crypto from 'node:crypto';

function envInt(name, def) {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

export const isProduction = process.env.NODE_ENV === 'production';

const warnings = [];

// Keep track of what the user actually supplied so validateConfig can be strict
// in production while import stays side-effect-safe (crypto still gets a key).
const providedSecret = process.env.SESSION_SECRET || '';
let sessionSecret = providedSecret;
if (!sessionSecret) {
  sessionSecret = crypto.randomBytes(32).toString('hex');
  if (!isProduction) {
    warnings.push(
      'SESSION_SECRET is not set; generated an ephemeral secret. Existing sessions and stored tokens will not survive a restart. Set SESSION_SECRET for anything beyond local development.'
    );
  }
}

const port = envInt('PORT', 3000);

export const config = {
  port,
  baseUrl: (process.env.BASE_URL || `http://localhost:${port}`).replace(/\/$/, ''),
  databasePath: process.env.DATABASE_PATH || './data/gh-streaks.db',
  sessionSecret,
  github: {
    clientId: process.env.GITHUB_CLIENT_ID || '',
    clientSecret: process.env.GITHUB_CLIENT_SECRET || '',
  },
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: envInt('SMTP_PORT', 587),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || 'GH Streaks <no-reply@localhost>',
  },
  warnings,
};

export function oauthConfigured() {
  return Boolean(config.github.clientId && config.github.clientSecret);
}

export function smtpConfigured() {
  return Boolean(config.smtp.host);
}

/**
 * Enforce production-only invariants. Throws with a clear message on a fatal
 * misconfiguration. Safe to call once at startup, never at import time.
 */
export function validateConfig() {
  if (!isProduction) return;

  if (!providedSecret || providedSecret.length < 32) {
    throw new Error(
      'SESSION_SECRET must be set to at least 32 characters in production. ' +
        'Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
    );
  }

  if (!config.baseUrl.startsWith('https://')) {
    throw new Error(
      `BASE_URL must be an https URL in production (got "${config.baseUrl}"). ` +
        'Set BASE_URL to your public https address.'
    );
  }

  if (!process.env.SITE_ADDRESS) {
    warnings.push(
      'SITE_ADDRESS is not set. Caddy needs it to obtain a certificate and route traffic; set it to your public hostname (for example gh-streaks.example.com).'
    );
  }
}

/** Log a short startup summary and any accumulated warnings. */
export function logConfigSummary(log) {
  for (const w of warnings) log.warn(w);
  log.info(`Environment: ${isProduction ? 'production' : 'development'}`);
  log.info(`Base URL: ${config.baseUrl}`);
  log.info(`Database: ${config.databasePath}`);
  log.info(`OAuth configured: ${oauthConfigured()}`);
  log.info(`SMTP configured: ${smtpConfigured()}`);
}
