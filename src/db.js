// better-sqlite3 setup, idempotent migrations, and typed data-access helpers.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { config } from './config.js';

let db;

/** Open the database (once) and run migrations. */
export function getDb() {
  if (db) return db;
  const dir = path.dirname(config.databasePath);
  if (dir && dir !== '.') fs.mkdirSync(dir, { recursive: true });
  db = new Database(config.databasePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

function migrate(d) {
  d.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY,
      login         TEXT NOT NULL,
      name          TEXT,
      avatar_url    TEXT,
      email         TEXT,
      access_token  TEXT,
      created_at    INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id          TEXT PRIMARY KEY,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at  INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contributions_cache (
      login       TEXT NOT NULL,
      source      TEXT NOT NULL,
      data        TEXT NOT NULL,
      fetched_at  INTEGER NOT NULL,
      PRIMARY KEY (login, source)
    );

    CREATE TABLE IF NOT EXISTS reminder_settings (
      user_id     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      enabled     INTEGER NOT NULL DEFAULT 0,
      email       TEXT,
      hour_local  INTEGER NOT NULL DEFAULT 20,
      timezone    TEXT NOT NULL DEFAULT 'Europe/Warsaw'
    );

    CREATE TABLE IF NOT EXISTS reminders_sent (
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      date        TEXT NOT NULL,
      PRIMARY KEY (user_id, date)
    );
  `);

  const reminderColumns = d.pragma('table_info(reminder_settings)').map((c) => c.name);
  if (!reminderColumns.includes('confirmed_email')) {
    // Reminders that were on before confirmation existed keep working.
    // One transaction: a partial upgrade would look finished on the next start.
    d.transaction(() => d.exec(`
      ALTER TABLE reminder_settings ADD COLUMN confirmed_email TEXT;
      ALTER TABLE reminder_settings ADD COLUMN confirm_hash TEXT;
      ALTER TABLE reminder_settings ADD COLUMN confirm_expires_at INTEGER;
      UPDATE reminder_settings SET confirmed_email = email WHERE enabled = 1;
    `))();
  }
}

// --- Users -----------------------------------------------------------------

export function upsertUser({ id, login, name, avatarUrl, email, accessToken }) {
  getDb()
    .prepare(
      `INSERT INTO users (id, login, name, avatar_url, email, access_token, created_at)
       VALUES (@id, @login, @name, @avatarUrl, @email, @accessToken, @createdAt)
       ON CONFLICT(id) DO UPDATE SET
         login = excluded.login,
         name = excluded.name,
         avatar_url = excluded.avatar_url,
         email = excluded.email,
         access_token = excluded.access_token`
    )
    .run({
      id,
      login,
      name: name ?? null,
      avatarUrl: avatarUrl ?? null,
      email: email ?? null,
      accessToken: accessToken ?? null,
      createdAt: Date.now(),
    });
  return getUserById(id);
}

export function getUserById(id) {
  return getDb().prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
}

// --- Sessions --------------------------------------------------------------

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function pruneExpiredSessions() {
  getDb().prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}

export function createSession(userId) {
  // Opportunistically clear out expired sessions on each new sign-in.
  pruneExpiredSessions();
  const id = crypto.randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  getDb()
    .prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)')
    .run(id, userId, expiresAt);
  return { id, expiresAt };
}

export function getUserBySession(sessionId) {
  if (!sessionId) return null;
  const row = getDb()
    .prepare(
      `SELECT u.*, s.expires_at AS session_expires
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`
    )
    .get(sessionId);
  if (!row) return null;
  if (row.session_expires < Date.now()) {
    deleteSession(sessionId);
    return null;
  }
  return row;
}

export function deleteSession(sessionId) {
  getDb().prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
}

// --- Contributions cache ---------------------------------------------------

export function getSnapshot(login, source) {
  const row = getDb()
    .prepare('SELECT data, fetched_at FROM contributions_cache WHERE login = ? AND source = ?')
    .get(login, source);
  if (!row) return null;
  return { contributions: JSON.parse(row.data), fetchedAt: row.fetched_at };
}

export function saveSnapshot(login, source, contributions, fetchedAt = Date.now()) {
  getDb()
    .prepare(
      `INSERT INTO contributions_cache (login, source, data, fetched_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(login, source) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at`
    )
    .run(login, source, JSON.stringify(contributions), fetchedAt);
}

const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/** Remove cache rows older than the retention window (default 7 days). */
export function pruneContributionsCache(maxAgeMs = CACHE_MAX_AGE_MS) {
  getDb()
    .prepare('DELETE FROM contributions_cache WHERE fetched_at < ?')
    .run(Date.now() - maxAgeMs);
}

// --- Reminder settings -----------------------------------------------------

export function getReminderSettings(userId) {
  let row = getDb().prepare('SELECT * FROM reminder_settings WHERE user_id = ?').get(userId);
  if (!row) {
    getDb().prepare('INSERT INTO reminder_settings (user_id) VALUES (?)').run(userId);
    row = getDb().prepare('SELECT * FROM reminder_settings WHERE user_id = ?').get(userId);
  }
  return row;
}

export function saveReminderSettings(userId, { enabled, email, hourLocal, timezone }) {
  getReminderSettings(userId); // ensure row exists
  getDb()
    .prepare(
      `UPDATE reminder_settings
       SET enabled = @enabled, email = @email, hour_local = @hourLocal, timezone = @timezone
       WHERE user_id = @userId`
    )
    .run({
      userId,
      enabled: enabled ? 1 : 0,
      email: email ?? null,
      hourLocal: hourLocal,
      timezone: timezone,
    });
  return getReminderSettings(userId);
}

/** Remember the hash of the latest confirmation link. */
export function saveConfirmationHash(userId, hash, expiresAt) {
  getDb()
    .prepare('UPDATE reminder_settings SET confirm_hash = ?, confirm_expires_at = ? WHERE user_id = ?')
    .run(hash, expiresAt, userId);
}

/** Mark the currently saved address as confirmed. */
export function confirmReminderEmail(userId) {
  getDb()
    .prepare('UPDATE reminder_settings SET confirmed_email = email WHERE user_id = ?')
    .run(userId);
}

export function listEnabledReminderUsers() {
  return getDb()
    .prepare(
      `SELECT u.*, r.enabled, r.email AS reminder_email, r.confirmed_email, r.hour_local, r.timezone
       FROM reminder_settings r JOIN users u ON u.id = r.user_id
       WHERE r.enabled = 1`
    )
    .all();
}

// --- Reminders sent --------------------------------------------------------

export function wasReminderSent(userId, date) {
  return Boolean(
    getDb().prepare('SELECT 1 FROM reminders_sent WHERE user_id = ? AND date = ?').get(userId, date)
  );
}

export function markReminderSent(userId, date) {
  getDb()
    .prepare('INSERT OR IGNORE INTO reminders_sent (user_id, date) VALUES (?, ?)')
    .run(userId, date);
}

/**
 * Atomically claim today's reminder for a user. The (user_id, date) primary key
 * guarantees at most one claim per day; returns true only for the caller that
 * actually inserted the row, so exactly one pass sends the email.
 * @returns {boolean}
 */
export function claimReminder(userId, date) {
  const info = getDb()
    .prepare('INSERT OR IGNORE INTO reminders_sent (user_id, date) VALUES (?, ?)')
    .run(userId, date);
  return info.changes === 1;
}

/** Release a claim so a later pass can retry (used when the work fails). */
export function releaseReminder(userId, date) {
  getDb().prepare('DELETE FROM reminders_sent WHERE user_id = ? AND date = ?').run(userId, date);
}
