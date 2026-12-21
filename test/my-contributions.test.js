import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-streaks-mine-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'test.db');
process.env.SESSION_SECRET = 'test-secret-not-for-production';

const { buildApp } = await import('../src/server.js');
const { encrypt } = await import('../src/crypto.js');
const { saveSnapshot, upsertUser, createSession } = await import('../src/db.js');
const { fetchPrivateContributions } = await import('../src/github.js');

const USER = { id: 1, login: 'octocat' };
const PRIVATE = [{ date: '2024-06-14', count: 9, level: 4 }];
const PUBLIC = [{ date: '2024-06-14', count: 1, level: 1 }];

const realFetch = globalThis.fetch;
let app;
let headers;

// GitHub GraphQL and the public contributions service, stubbed separately.
function stub({ github, publicApi }) {
  globalThis.fetch = async (url) => (String(url).startsWith('https://api.github.com/') ? github() : publicApi());
}
const down = () => new Response('', { status: 502 });
const publicOk = () => Response.json({ contributions: PUBLIC });

before(async () => {
  app = await buildApp();
  upsertUser({ ...USER, name: null, avatarUrl: null, email: null, accessToken: encrypt('token') });
  headers = { cookie: `ghs_session=${app.signCookie(createSession(USER.id).id)}` };
});
beforeEach(() => saveSnapshot('octocat', 'private', PRIVATE, Date.now() - 3 * 60 * 60 * 1000));
after(async () => {
  globalThis.fetch = realFetch;
  await app.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const mine = () => app.inject({ method: 'GET', url: '/api/me/contributions', headers });

test('a GitHub outage serves the older private snapshot, not public-only numbers', async () => {
  for (const github of [
    down,
    () => Response.json({ errors: [{ message: 'API rate limit exceeded' }] }),
    () => {
      throw new TypeError('fetch failed');
    },
  ]) {
    stub({ github, publicApi: publicOk });
    const body = (await mine()).json();
    assert.equal(body.source, 'private');
    assert.deepEqual(body.contributions, PRIVATE);
  }
});

// Before any test that fills the public cache.
test('when both sources fail the user gets a readable error', async () => {
  stub({ github: () => new Response('', { status: 401 }), publicApi: down });
  const res = await mine();
  assert.equal(res.statusCode, 502);
  assert.deepEqual(res.json(), { error: 'Failed to fetch contributions (status 502).' });
});

test('a rejected token falls back to public data', async () => {
  stub({ github: () => new Response('', { status: 401 }), publicApi: publicOk });
  const body = (await mine()).json();
  assert.equal(body.source, 'public');
  assert.deepEqual(body.contributions, PUBLIC);
});

test('a forced fetch rejects instead of returning old data', async () => {
  stub({ github: down, publicApi: publicOk });
  await assert.rejects(fetchPrivateContributions(USER, 'token', { force: true }), { statusCode: 502 });
});
