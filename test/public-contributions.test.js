import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-streaks-public-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'test.db');
process.env.SESSION_SECRET = 'test-secret-not-for-production';
// Reminders only run with SMTP configured; port 1 on loopback is never listening.
process.env.SMTP_HOST = '127.0.0.1';
process.env.SMTP_PORT = '1';

const { fetchPublicContributions } = await import('../src/github.js');
const { saveSnapshot, getSnapshot, upsertUser, saveReminderSettings, wasReminderSent } = await import('../src/db.js');
const { runReminderPass } = await import('../src/reminders.js');

const NOW = new Date('2024-06-15T20:05:00Z');
const OLD = [{ date: '2024-06-14', count: 1, level: 1 }];
const HOURS_AGO = () => Date.now() - 3 * 60 * 60 * 1000;

const realFetch = globalThis.fetch;
beforeEach(() => saveSnapshot('octocat', 'public', OLD, HOURS_AGO()));
after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const FAILURES = {
  'network failure': async () => {
    throw new TypeError('fetch failed');
  },
  'server error': async () => new Response('oops', { status: 503 }),
  'HTML with status 200': async () => new Response('<html>'),
  'JSON without contributions': async () => Response.json({ error: 'busy' }),
};

for (const [name, fetchStub] of Object.entries(FAILURES)) {
  test(`${name}: pages get the older snapshot, which stays cached`, async () => {
    globalThis.fetch = fetchStub;
    const result = await fetchPublicContributions('octocat');
    assert.deepEqual(result.contributions, OLD);
    assert.deepEqual(getSnapshot('octocat', 'public').contributions, OLD);
  });

  test(`${name}: a forced fetch rejects instead of returning old data`, async () => {
    globalThis.fetch = fetchStub;
    await assert.rejects(fetchPublicContributions('octocat', { force: true }), (err) => err.statusCode >= 500);
  });
}

test('an unknown user is reported even when a snapshot exists', async () => {
  globalThis.fetch = async () => new Response('', { status: 404 });
  await assert.rejects(fetchPublicContributions('octocat'), { statusCode: 404 });
});

test('a reminder is not attempted on old data, and the day stays open for a retry', async () => {
  upsertUser({ id: 1, login: 'octocat', name: null, avatarUrl: null, email: 'octocat@example.com', accessToken: null });
  saveReminderSettings(1, { enabled: true, email: 'octocat@example.com', hourLocal: 20, timezone: 'UTC' });

  const warnings = [];
  const log = { info() {}, warn: (m) => warnings.push(m) };
  globalThis.fetch = FAILURES['server error'];
  await runReminderPass(NOW, log);

  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /Reminder fetch failed/);
  assert.equal(wasReminderSent(1, '2024-06-15'), false);
});
