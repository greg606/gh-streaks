import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-streaks-oauth-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'test.db');
process.env.SESSION_SECRET = 'test-secret-not-for-production';
process.env.GITHUB_CLIENT_ID = 'client-id';
process.env.GITHUB_CLIENT_SECRET = 'client-secret';

const { buildApp } = await import('../src/server.js');
const { getUserById } = await import('../src/db.js');

const realFetch = globalThis.fetch;
let app;
before(async () => {
  app = await buildApp();
});
after(async () => {
  globalThis.fetch = realFetch;
  await app.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const tokenOk = async () => Response.json({ access_token: 'gho_test' });
const profileOk = async () => Response.json({ id: 7, login: 'octocat', name: 'Octo', avatar_url: null, email: null });
const timeout = async () => {
  throw new DOMException('timed out', 'TimeoutError');
};
const html = async () => new Response('<html>Unicorn!</html>', { status: 502 });

// Go through /auth/login for a real state cookie, then hit the callback.
async function signIn({ token = tokenOk, profile = profileOk, state } = {}) {
  globalThis.fetch = (url) => (String(url).includes('access_token') ? token() : profile());
  const login = await app.inject({ method: 'GET', url: '/auth/login' });
  const cookie = login.cookies.find((c) => c.name === 'ghs_oauth_state');
  const sentState = new URL(login.headers.location).searchParams.get('state');
  return app.inject({
    method: 'GET',
    url: `/auth/callback?code=abc&state=${state ?? sentState}`,
    cookies: { ghs_oauth_state: cookie.value },
  });
}

const session = (res) => res.cookies.find((c) => c.name === 'ghs_session');

test('a successful sign-in stores an encrypted token and opens a session', async () => {
  const res = await signIn();
  assert.equal(res.statusCode, 302);
  assert.equal(res.headers.location, '/');
  assert.equal(session(res).httpOnly, true);
  const stored = getUserById(7).access_token;
  assert.ok(stored);
  assert.ok(!stored.includes('gho_test'));
});

test('a state that does not match the cookie is rejected before any GitHub call', async () => {
  let called = false;
  const res = await signIn({
    state: 'someone-elses-state',
    token: () => {
      called = true;
      return tokenOk();
    },
  });
  assert.equal(res.statusCode, 400);
  assert.equal(called, false);
  assert.equal(session(res), undefined);
});

for (const [name, stubs] of Object.entries({
  'token request times out': { token: timeout },
  'token response is not JSON': { token: html },
  'profile request times out': { profile: timeout },
  'profile response is an error': { profile: html },
})) {
  test(`${name}: the user gets a page with a way back, and no session`, async () => {
    const res = await signIn(stubs);
    assert.equal(res.statusCode, 502);
    assert.match(res.headers['content-type'], /text\/html/);
    assert.match(res.payload, /Try again/);
    assert.equal(session(res), undefined);
  });
}
