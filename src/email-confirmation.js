// Confirmation of reminder addresses. A reminder goes to an address only once
// the account owner has opened the link sent there, or when it is the public
// address of their GitHub profile, which GitHub has already verified.

import crypto from 'node:crypto';
import { config } from './config.js';
import { confirmReminderEmail, getReminderSettings, saveConfirmationHash } from './db.js';
import { getSessionUser } from './auth.js';
import { sendEmailConfirmation } from './mailer.js';
import { createRateLimiter } from './ratelimit.js';
import { canonicalizeEmail } from './validate.js';

const LINK_TTL_MS = 24 * 60 * 60 * 1000; // 1 day

// Three confirmation e-mails per user, refilling over a day.
const mailLimiter = createRateLimiter({ capacity: 3, windowMs: LINK_TTL_MS });

/** Whether reminders for this user may be sent to `email`. */
export function isConfirmedAddress(user, email, confirmedEmail) {
  if (!email) return false;
  return email === confirmedEmail || email === canonicalizeEmail(user.email);
}

// Covers the address too, so a link stops working once another one is saved.
function hashToken(token, email) {
  return crypto.createHash('sha256').update(`${token} ${email}`).digest('hex');
}

/** Mail the confirmation link. Resolves to whether it was sent. */
export async function requestConfirmation(user, email, log) {
  if (!mailLimiter.take(user.id)) return false;
  const token = crypto.randomBytes(32).toString('base64url');
  // Before sending: with overlapping saves the latest one must win, not the slowest mail.
  saveConfirmationHash(user.id, hashToken(token, email), Date.now() + LINK_TTL_MS);
  const url = `${config.baseUrl}/auth/confirm-email?token=${token}`;
  try {
    return await sendEmailConfirmation(email, { login: user.login, url });
  } catch (err) {
    log?.warn?.(`Confirmation e-mail failed for ${user.login}: ${err.message}`);
    return false;
  }
}

export function registerEmailConfirmationRoute(app) {
  // Requires the session of the user who asked, so a mail scanner that opens
  // the link, or another recipient, cannot confirm the address.
  app.get('/auth/confirm-email', async (request, reply) => {
    reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-store');
    const user = getSessionUser(request);
    if (!user) {
      return reply.code(401).send(
        '<p>Please <a href="/auth/login">sign in</a> in this browser, then open the link from the e-mail again.</p>'
      );
    }
    const settings = getReminderSettings(user.id);
    const valid =
      hashToken(request.query.token, settings.email) === settings.confirm_hash &&
      Date.now() < settings.confirm_expires_at;
    if (!valid) {
      return reply.code(400).send(
        '<p>This link has expired or belongs to other settings. <a href="/#/settings">Save your settings again</a> to get a new one.</p>'
      );
    }
    confirmReminderEmail(user.id);
    return '<p>Your address is confirmed. <a href="/#/settings">Back to settings</a></p>';
  });
}
