import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import Database from 'better-sqlite3';
import nodemailer from 'nodemailer';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-streaks-confirm-'));
process.env.DATABASE_PATH = path.join(tmpDir, 'test.db');
process.env.SESSION_SECRET = 'test-secret-not-for-production';
process.env.SMTP_HOST = 'smtp.invalid';

// A database from before addresses were confirmed, with reminders on and off.
const old = new Database(process.env.DATABASE_PATH);
old.exec(`
  CREATE TABLE users (id INTEGER PRIMARY KEY, login TEXT NOT NULL, name TEXT, avatar_url TEXT,
    email TEXT, access_token TEXT, created_at INTEGER NOT NULL);
  CREATE TABLE reminder_settings (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 0, email TEXT, hour_local INTEGER NOT NULL DEFAULT 20,
    timezone TEXT NOT NULL DEFAULT 'Europe/Warsaw');
  INSERT INTO users VALUES (9, 'longtimer', NULL, NULL, NULL, NULL, 0);
  INSERT INTO reminder_settings VALUES (9, 1, 'longtimer@example.com', 20, 'UTC');
  INSERT INTO users VALUES (8, 'switchedoff', NULL, NULL, NULL, NULL, 0);
  INSERT INTO reminder_settings VALUES (8, 0, 'switchedoff@example.com', 20, 'UTC');
`);
old.close();

const outbox = [];
let deliver = async () => {};
nodemailer.createTransport = () => ({
  sendMail: async (message) => {
    await deliver(message);
    outbox.push(message);
  },
});

const { buildApp } = await import('../src/server.js');
const { upsertUser, createSession, getReminderSettings } = await import('../src/db.js');
const { runReminderPass } = await import('../src/reminders.js');

const quiet = { info() {}, warn() {} };
const realFetch = globalThis.fetch;
let app;
before(async () => {
  app = await buildApp();
  globalThis.fetch = async () => Response.json({ contributions: [{ date: '2024-06-14', count: 1 }] });
});
after(async () => {
  globalThis.fetch = realFetch;
  await app.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function signIn(id, login, email = null) {
  upsertUser({ id, login, email });
  return { cookie: `ghs_session=${app.signCookie(createSession(id).id)}` };
}

async function save(headers, email, enabled = true) {
  const res = await app.inject({
    method: 'PUT',
    url: '/api/me/reminders',
    headers,
    payload: { enabled, email, hourLocal: 20, timezone: 'UTC' },
  });
  assert.equal(res.statusCode, 200);
  return res.json();
}

const open = (url, headers) => app.inject({ method: 'GET', url, headers });

/** The path of the link in the last e-mail. */
function mailedLink() {
  const { pathname, search } = new URL(outbox.at(-1).text.match(/https?:\S+/)[0]);
  return pathname + search;
}

/** Recipients of the reminders sent on the evening of the given day. */
async function remindersOn(date) {
  outbox.length = 0;
  await runReminderPass(new Date(`${date}T20:05:00Z`), quiet);
  return outbox.map((message) => message.to).sort();
}

test('reminders that were on before the upgrade continue', async () => {
  assert.deepEqual(await remindersOn('2024-06-15'), ['longtimer@example.com']);
});

test('an address whose reminders were off before the upgrade needs confirmation', async () => {
  const saved = await save(signIn(8, 'switchedoff'), 'switchedoff@example.com');
  assert.equal(saved.emailConfirmed, false);
  assert.ok(!(await remindersOn('2024-06-16')).includes('switchedoff@example.com'));
});

test('the public GitHub address needs no confirmation', async () => {
  const saved = await save(signIn(1, 'octocat', 'octocat@example.com'), 'octocat@example.com');
  assert.equal(saved.emailConfirmed, true);
  assert.equal(outbox.filter((m) => m.to === 'octocat@example.com').length, 0);
  assert.ok((await remindersOn('2024-06-16')).includes('octocat@example.com'));
});

test('another address gets reminders only after its link is opened', async () => {
  const headers = signIn(2, 'hubot');
  outbox.length = 0;
  const saved = await save(headers, 'hubot@example.com');
  assert.equal(saved.emailConfirmed, false);
  assert.equal(saved.confirmationSent, true);
  assert.equal(outbox[0].to, 'hubot@example.com');
  const link = mailedLink();
  assert.doesNotMatch(link, /hubot|aHVib3/); // the address must not end up in access logs
  assert.ok(!(await remindersOn('2024-06-17')).includes('hubot@example.com'));

  // Opened without the owner's session, for example by a mail scanner.
  assert.equal((await open(link, {})).statusCode, 401);
  assert.equal((await open(link, signIn(3, 'other'))).statusCode, 400);
  assert.ok(!(await remindersOn('2024-06-18')).includes('hubot@example.com'));

  assert.equal((await open(link, headers)).statusCode, 200);
  assert.ok((await remindersOn('2024-06-19')).includes('hubot@example.com'));

  // Changing the address starts over.
  await save(headers, 'hubot@example.org');
  assert.ok(!(await remindersOn('2024-06-20')).includes('hubot@example.org'));
});

test('altered, expired and outdated links are refused', async () => {
  const headers = signIn(4, 'monalisa');
  await save(headers, 'previous@example.com');
  const outdated = mailedLink();
  await save(headers, 'new@example.com');
  const link = mailedLink();
  for (const url of ['/auth/confirm-email', '/auth/confirm-email?token=x', `${link}x`, outdated]) {
    assert.equal((await open(url, headers)).statusCode, 400, url);
  }

  mock.timers.enable({ apis: ['Date'], now: Date.now() + 25 * 60 * 60 * 1000 });
  assert.equal((await open(link, headers)).statusCode, 400);
  mock.timers.reset();
  assert.equal((await open(link, headers)).statusCode, 200);
});

test('a link does not confirm an address saved later with reminders off', async () => {
  const headers = signIn(6, 'defunkt');
  await save(headers, 'first@example.com');
  const link = mailedLink();
  await save(headers, 'second@example.com', false);
  assert.equal((await open(link, headers)).statusCode, 400);
});

test('with overlapping saves the link of the latest one works', async () => {
  const headers = signIn(7, 'mojombo');
  let release;
  const slow = new Promise((resolve) => (release = resolve));
  deliver = (message) => (message.to === 'slow@example.com' ? slow : undefined);
  const first = save(headers, 'slow@example.com');
  while (getReminderSettings(7).email !== 'slow@example.com') await setImmediate();
  await save(headers, 'fast@example.com');
  const link = mailedLink();
  release();
  await first;
  assert.equal((await open(link, headers)).statusCode, 200);
});

test('confirmation e-mails are limited per user', async () => {
  const headers = signIn(5, 'busy');
  const sent = [];
  for (let i = 0; i < 4; i++) sent.push((await save(headers, `busy${i}@example.com`)).confirmationSent);
  assert.deepEqual(sent, [true, true, true, false]);
});
