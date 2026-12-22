// Hourly reminder job: for every user with reminders enabled whose local hour
// matches their configured hour, email them if today has no contributions yet.

import cron from 'node-cron';
import { config, smtpConfigured } from './config.js';
import {
  listEnabledReminderUsers,
  claimReminder,
  releaseReminder,
} from './db.js';
import { fetchPublicContributions, fetchPrivateContributions } from './github.js';
import { userToken } from './auth.js';
import { sendStreakReminder } from './mailer.js';
import { computeStats } from './streaks.js';

/** Current local hour (0-23) in an IANA timezone. */
function localHour(timezone, now = new Date()) {
  try {
    const s = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour: '2-digit',
      hour12: false,
    }).format(now);
    return Number(s.slice(0, 2)) % 24;
  } catch {
    return null;
  }
}

/** Current local date YYYY-MM-DD in an IANA timezone. */
function localDate(timezone, now = new Date()) {
  try {
    // en-CA formats as YYYY-MM-DD.
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now);
  } catch {
    return null;
  }
}

/**
 * True only for errors that are raised before the message is handed over. A
 * timeout or a dropped connection is not on the list: it can happen after the
 * server accepted the message.
 */
function failedBeforeSending(err) {
  return err.syscall === 'connect' || err.code === 'EDNS' || err.code === 'EAUTH';
}

/** Run one reminder pass. Exported for manual triggering and testing. */
export async function runReminderPass(now = new Date(), log = console) {
  if (!smtpConfigured()) return { checked: 0, sent: 0, skipped: 'smtp-not-configured' };

  const users = listEnabledReminderUsers();
  let sent = 0;
  for (const user of users) {
    const tz = user.timezone || 'Europe/Warsaw';
    const hour = localHour(tz, now);
    // Fire at or after the configured hour on the same local day, so a missed
    // pass (restart, downtime) still retries later instead of skipping the day.
    if (hour === null || hour < user.hour_local) continue;

    const today = localDate(tz, now);
    if (!today) continue;

    // Claim first: exactly one pass wins the (user, day) row. Others skip.
    if (!claimReminder(user.id, today)) continue;

    let result;
    try {
      const token = userToken(user);
      // Bypass the cache so a stale hour-old snapshot cannot trigger a false alarm.
      result = token
        ? await fetchPrivateContributions(user, token, { force: true })
        : await fetchPublicContributions(user.login, { force: true });
    } catch (err) {
      // No email was sent yet; release the claim so a later pass can retry.
      releaseReminder(user.id, today);
      log.warn?.(`Reminder fetch failed for ${user.login}: ${err.message}`);
      continue;
    }

    const todayEntry = result.contributions.find((c) => c.date === today);
    const todayCount = todayEntry ? todayEntry.count : 0;
    if (todayCount > 0) continue; // already contributed today; claim consumed, nothing to send

    const to = user.reminder_email || user.email;
    if (!to) continue; // no recipient; keep the claim so we do not busy-retry

    const stats = computeStats(result.contributions, today);
    try {
      const ok = await sendStreakReminder(to, {
        login: user.login,
        streakLength: stats.currentStreak.length,
      });
      if (ok) {
        sent++;
        log.info?.(`Sent streak reminder to ${user.login}`);
      } else {
        // Nothing was delivered (no transport/recipient); release for a retry.
        releaseReminder(user.id, today);
      }
    } catch (err) {
      // Keep the claim to avoid duplicate emails if delivery actually happened.
      // It cannot have when the server was never reached or refused the login.
      if (failedBeforeSending(err)) releaseReminder(user.id, today);
      log.warn?.(`Reminder send failed for ${user.login}: ${err.message}`);
    }
  }
  return { checked: users.length, sent };
}

let task = null;

/** Start the hourly cron schedule (:05 every hour). No-op if already started. */
export function startReminderScheduler(log = console) {
  if (task) return task;
  if (!smtpConfigured()) {
    log.info?.('SMTP not configured; reminder scheduler disabled.');
    return null;
  }
  task = cron.schedule('5 * * * *', () => {
    runReminderPass(new Date(), log).catch((err) => log.error?.(err));
  });
  log.info?.('Reminder scheduler started (hourly at :05).');
  return task;
}

export function stopReminderScheduler() {
  if (task) {
    task.stop();
    task = null;
  }
}
