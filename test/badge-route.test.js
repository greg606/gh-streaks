import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-streaks-badge-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'test.db');
process.env.SESSION_SECRET = 'test-secret-not-for-production';

const { buildApp } = await import('../src/server.js');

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

const badge = () => app.inject({ method: 'GET', url: '/badge/octocat.svg' });

test('an upstream failure renders "unavailable", cached briefly, never "0 days"', async () => {
  for (const fetchStub of [
    async () => new Response('', { status: 503 }),
    async () => {
      throw new TypeError('fetch failed');
    },
  ]) {
    globalThis.fetch = fetchStub;
    const res = await badge();
    assert.equal(res.statusCode, 200); // an image, so README pages do not show a broken icon
    assert.match(res.headers['content-type'], /image\/svg\+xml/);
    assert.match(res.payload, /unavailable/);
    assert.doesNotMatch(res.payload, /0 days/);
    assert.equal(res.headers['cache-control'], 'public, max-age=60');
  }
});

test('an unknown user still renders a zero-day badge', async () => {
  globalThis.fetch = async () => new Response('', { status: 404 });
  const res = await badge();
  assert.match(res.payload, /0 days/);
  assert.equal(res.headers['cache-control'], 'public, max-age=3600');
});
