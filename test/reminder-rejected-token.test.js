import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nodemailer from 'nodemailer';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-streaks-token-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'test.db');
process.env.SESSION_SECRET = 'test-secret-not-for-production';
process.env.SMTP_HOST = 'smtp.invalid';

const sent = [];
nodemailer.createTransport = () => ({ sendMail: async (message) => sent.push(message) });

const { upsertUser, saveReminderSettings } = await import('../src/db.js');
const { encrypt } = await import('../src/crypto.js');
const { runReminderPass } = await import('../src/reminders.js');

const NOW = new Date('2024-06-15T20:05:00Z');
const quiet = { info() {}, warn() {} };
const realFetch = globalThis.fetch;

after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function addUser(id, login) {
  upsertUser({ id, login, email: `${login}@example.com`, accessToken: encrypt('token') });
  saveReminderSettings(id, {
    enabled: true,
    email: `${login}@example.com`,
    hourLocal: 20,
    timezone: 'UTC',
  });
}

function stubGitHub(graphqlStatus) {
  globalThis.fetch = async (url) =>
    String(url).includes('api.github.com')
      ? new Response('{}', { status: graphqlStatus })
      : Response.json({ contributions: [{ date: '2024-06-14', count: 3 }] });
}

test('a GitHub outage postpones the reminder', async () => {
  addUser(1, 'octocat');
  stubGitHub(503);
  assert.equal((await runReminderPass(NOW, quiet)).sent, 0);
  assert.equal(sent.length, 0);
});

test('a rejected token does not stop reminders', async () => {
  stubGitHub(401);
  assert.equal((await runReminderPass(NOW, quiet)).sent, 1);
  assert.equal(sent[0].to, 'octocat@example.com');
  assert.match(sent[0].subject, /1-day/);
});
