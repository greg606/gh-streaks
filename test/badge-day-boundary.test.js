import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-streaks-badge-day-'));
process.env.TZ = 'UTC';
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
  mock.timers.reset();
  await app.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('the badge keeps a streak alive until the day is over for the user', async () => {
  // 02:00 UTC on the 16th: still the evening of the 15th in the Americas.
  mock.timers.enable({ apis: ['Date'], now: new Date('2024-06-16T02:00:00Z') });
  globalThis.fetch = async () =>
    Response.json({
      contributions: [
        { date: '2024-06-13', count: 1 },
        { date: '2024-06-14', count: 1 },
        { date: '2024-06-15', count: 0 },
        { date: '2024-06-16', count: 0 },
      ],
    });
  const res = await app.inject({ method: 'GET', url: '/badge/octocat.svg' });
  assert.match(res.payload, /2 days/);
});
