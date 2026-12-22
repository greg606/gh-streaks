import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// A tiny SMTP server whose behaviour each test picks.
let mode = 'accept';
let received = 0;
const smtp = net.createServer((socket) => {
  let inData = false;
  socket.on('error', () => {});
  socket.write('220 test\r\n');
  socket.on('data', (chunk) => {
    const text = chunk.toString();
    if (inData) {
      if (!text.endsWith('\r\n.\r\n')) return;
      received++;
      if (mode === 'drop-after-message') return socket.destroy();
      inData = false;
      return socket.write('250 ok\r\n');
    }
    const verb = text.slice(0, 4).toUpperCase();
    if (verb === 'EHLO') return socket.write('250-test\r\n250 AUTH PLAIN\r\n');
    if (verb === 'AUTH') return socket.write(mode === 'refuse-login' ? '535 bad credentials\r\n' : '235 ok\r\n');
    if (verb === 'DATA') {
      inData = true;
      return socket.write('354 go\r\n');
    }
    if (verb === 'QUIT') return socket.end('221 bye\r\n');
    return socket.write('250 ok\r\n');
  });
});
const listen = (port) => new Promise((resolve) => smtp.listen(port, '127.0.0.1', resolve));
const close = () => new Promise((resolve) => smtp.close(resolve));
await listen(0);
const port = smtp.address().port;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-streaks-smtp-'));
Object.assign(process.env, {
  DATABASE_PATH: path.join(tmpDir, 'test.db'),
  SESSION_SECRET: 'test-secret-not-for-production',
  SMTP_HOST: '127.0.0.1',
  SMTP_PORT: String(port),
  SMTP_USER: 'user',
  SMTP_PASS: 'pass',
});

const { upsertUser, saveReminderSettings, wasReminderSent, releaseReminder } = await import('../src/db.js');
const { runReminderPass } = await import('../src/reminders.js');

const TODAY = '2024-06-15';
const NOW = new Date(`${TODAY}T20:05:00Z`);
const log = { info() {}, warn() {} };
const pass = () => runReminderPass(NOW, log);

const realFetch = globalThis.fetch;
before(() => {
  globalThis.fetch = async () => Response.json({ contributions: [{ date: '2024-06-14', count: 1, level: 1 }] });
  upsertUser({ id: 1, login: 'octocat', name: null, avatarUrl: null, email: 'octocat@example.com', accessToken: null });
  saveReminderSettings(1, { enabled: true, email: 'octocat@example.com', hourLocal: 20, timezone: 'UTC' });
});
beforeEach(() => {
  received = 0;
  releaseReminder(1, TODAY);
});
after(async () => {
  globalThis.fetch = realFetch;
  if (smtp.listening) await close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('a refused login leaves the day open, and the next pass delivers once', async () => {
  mode = 'refuse-login';
  assert.equal((await pass()).sent, 0);
  assert.equal(wasReminderSent(1, TODAY), false);

  mode = 'accept';
  assert.equal((await pass()).sent, 1);
  assert.equal((await pass()).sent, 0);
  assert.equal(received, 1);
});

test('a connection lost after the message was handed over is not retried', async () => {
  mode = 'drop-after-message';
  await pass();
  assert.equal(received, 1);
  assert.equal(wasReminderSent(1, TODAY), true);
});

test('an unreachable server leaves the day open for a retry', async () => {
  await close();
  await pass();
  assert.equal(wasReminderSent(1, TODAY), false);
});
