import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Use an isolated temp database and a fixed secret before anything imports config.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-streaks-test-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'test.db');
process.env.SESSION_SECRET = 'test-secret-not-for-production';
delete process.env.GITHUB_CLIENT_ID;
delete process.env.GITHUB_CLIENT_SECRET;
delete process.env.SMTP_HOST;

const { buildApp } = await import('../src/server.js');
const { saveSnapshot, upsertUser, createSession, claimReminder } = await import('../src/db.js');
const { addDays, todayLocalStr } = await import('../src/streaks.js');

let app;
let sessionCookie; // signed cookie header for an authenticated test user

function authHeaders(extra = {}) {
  return { cookie: `ghs_session=${sessionCookie}`, ...extra };
}

before(async () => {
  app = await buildApp();
  await app.ready();

  // Seed a cached public snapshot so the badge route needs no network.
  const today = todayLocalStr();
  saveSnapshot('testuser', 'public', [
    { date: addDays(today, -2), count: 1, level: 1 },
    { date: addDays(today, -1), count: 2, level: 2 },
    { date: today, count: 3, level: 3 },
  ]);

  // Create an authenticated test user + session and a signed session cookie.
  upsertUser({ id: 4242, login: 'authuser', name: 'Auth User', avatarUrl: null, email: 'me@github.example', accessToken: null });
  const session = createSession(4242);
  sessionCookie = app.signCookie(session.id);
});

after(async () => {
  if (app) await app.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('GET /healthz returns ok', async () => {
  const res = await app.inject({ method: 'GET', url: '/healthz' });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { ok: true });
});

test('GET /api/config reports unconfigured OAuth and no user', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/config' });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.oauthConfigured, false);
  assert.equal(body.smtpConfigured, false);
  assert.equal(body.user, null);
});

test('GET /badge/:login.svg returns an SVG streak badge from cached data', async () => {
  const res = await app.inject({ method: 'GET', url: '/badge/testuser.svg' });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /image\/svg\+xml/);
  assert.match(res.headers['cache-control'], /max-age=3600/);
  assert.match(res.payload, /<svg/);
  assert.match(res.payload, /streak/);
  // Cached data is a 3-day active run ending today.
  assert.match(res.payload, /3 days/);
});

test('GET /badge with an invalid name is rejected', async () => {
  const res = await app.inject({ method: 'GET', url: '/badge/not..valid.svg' });
  assert.equal(res.statusCode, 400);
});

test('GET /api/contributions/:login rejects invalid usernames', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/contributions/bad_name!' });
  assert.equal(res.statusCode, 400);
});

test('GET /api/contributions/:login serves cached public data without network', async () => {
  const res = await app.inject({ method: 'GET', url: '/api/contributions/testuser' });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.source, 'public');
  assert.equal(body.contributions.length, 3);
});

test('authenticated routes require a session', async () => {
  for (const url of ['/api/me/contributions', '/api/me/reminders']) {
    const res = await app.inject({ method: 'GET', url });
    assert.equal(res.statusCode, 401);
  }
});

test('GET /js/streaks.js serves the shared module', async () => {
  const res = await app.inject({ method: 'GET', url: '/js/streaks.js' });
  assert.equal(res.statusCode, 200);
  assert.match(res.headers['content-type'], /javascript/);
  assert.match(res.payload, /export function computeStats/);
});

test('GET / serves the SPA shell', async () => {
  const res = await app.inject({ method: 'GET', url: '/' });
  assert.equal(res.statusCode, 200);
  assert.match(res.payload, /GH Streaks/);
});

test('every kind of response carries the security headers', async () => {
  for (const url of ['/', '/js/app.js', '/api/config', '/auth/login', '/badge/testuser.svg', '/no-such-page']) {
    const { headers } = await app.inject({ method: 'GET', url });
    assert.match(headers['content-security-policy'], /default-src 'self'/, url);
    assert.match(headers['content-security-policy'], /frame-ancestors 'none'/, url);
    assert.equal(headers['x-content-type-options'], 'nosniff', url);
    assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin', url);
  }
});

function putReminders(payload) {
  return app.inject({
    method: 'PUT',
    url: '/api/me/reminders',
    headers: authHeaders({ 'content-type': 'application/json' }),
    payload: JSON.stringify(payload),
  });
}

test('PUT /api/me/reminders rejects an invalid email', async () => {
  const res = await putReminders({ enabled: true, email: 'a@b.com, c@d.com', hourLocal: 20, timezone: 'Europe/Warsaw' });
  assert.equal(res.statusCode, 400);
});

test('PUT /api/me/reminders rejects an invalid timezone', async () => {
  const res = await putReminders({ enabled: false, email: 'user@example.com', hourLocal: 20, timezone: 'Not/AZone' });
  assert.equal(res.statusCode, 400);
});

test('PUT /api/me/reminders rejects an out-of-range hour', async () => {
  const res = await putReminders({ enabled: false, email: 'user@example.com', hourLocal: 42, timezone: 'UTC' });
  assert.equal(res.statusCode, 400);
});

test('PUT /api/me/reminders saves and canonicalizes a valid payload', async () => {
  const res = await putReminders({ enabled: true, email: 'User@Example.COM', hourLocal: 8, timezone: 'America/New_York' });
  assert.equal(res.statusCode, 200);
  const body = res.json();
  assert.equal(body.enabled, true);
  assert.equal(body.email, 'User@example.com');
  assert.equal(body.hourLocal, 8);
  assert.equal(body.timezone, 'America/New_York');
});

test('enabling reminders without any email is rejected', async () => {
  // A fresh user with no GitHub email on file.
  upsertUser({ id: 5555, login: 'noemail', name: null, avatarUrl: null, email: null, accessToken: null });
  const s = createSession(5555);
  const cookie = app.signCookie(s.id);
  const res = await app.inject({
    method: 'PUT',
    url: '/api/me/reminders',
    headers: { cookie: `ghs_session=${cookie}`, 'content-type': 'application/json' },
    payload: JSON.stringify({ enabled: true, email: '', hourLocal: 20, timezone: 'UTC' }),
  });
  assert.equal(res.statusCode, 400);
});

test('claimReminder is idempotent per (user, date)', async () => {
  const date = '2024-06-15';
  assert.equal(claimReminder(4242, date), true); // first pass wins
  assert.equal(claimReminder(4242, date), false); // second pass is a no-op
  assert.equal(claimReminder(4242, '2024-06-16'), true); // different day is independent
});

test('rate limit returns 429 after the per-IP budget is exhausted', async () => {
  const ip = '203.0.113.7';
  let last;
  for (let i = 0; i < 31; i++) {
    last = await app.inject({
      method: 'GET',
      url: '/api/contributions/testuser',
      headers: { 'x-forwarded-for': ip },
    });
  }
  assert.equal(last.statusCode, 429);
  assert.match(last.headers['retry-after'], /60/);
});
