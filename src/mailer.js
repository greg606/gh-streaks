// Email delivery via nodemailer SMTP. When SMTP is not configured the mailer
// is a no-op so the rest of the app keeps working.

import nodemailer from 'nodemailer';
import { config, smtpConfigured } from './config.js';

let transporter = null;

function getTransport() {
  if (!smtpConfigured()) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: config.smtp.host,
      port: config.smtp.port,
      secure: config.smtp.port === 465,
      auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
    });
  }
  return transporter;
}

/**
 * Ask the owner of an address to confirm that reminders may be sent there.
 * @param {string} to
 * @param {{login: string, url: string}} data
 * @returns {Promise<boolean>} whether the email was sent
 */
export async function sendEmailConfirmation(to, { login, url }) {
  const t = getTransport();
  if (!t || !to) return false;

  const text = `The GitHub user ${login} asked GH Streaks to send streak reminders to this address.

If that was you, confirm it within 24 hours, in the browser where you are signed in:
${url}

If not, ignore this message. No reminders will be sent here.`;

  await t.sendMail({ from: config.smtp.from, to, subject: 'Confirm your address for streak reminders', text });
  return true;
}

/**
 * Send the "streak at risk" reminder.
 * @param {string} to
 * @param {{login: string, streakLength: number}} data
 * @returns {Promise<boolean>} whether the email was sent
 */
export async function sendStreakReminder(to, { login, streakLength }) {
  const t = getTransport();
  if (!t || !to) return false;

  const subject =
    streakLength > 0
      ? `Your ${streakLength}-day GitHub streak is at risk`
      : 'Keep your GitHub streak alive';

  const line =
    streakLength > 0
      ? `You have a ${streakLength}-day contribution streak going, but there are no contributions recorded for today yet.`
      : 'There are no contributions recorded for today yet.';

  const text = `Hi ${login},

${line}

Make a contribution before the day ends to keep it going.

Open GH Streaks: ${config.baseUrl}/?user=${encodeURIComponent(login)}

You are receiving this because you enabled streak reminders. Turn them off any time in Settings.`;

  const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;color:#1f2328">
  <h2 style="margin:0 0 .5rem">${streakLength > 0 ? `Your ${streakLength}-day streak is at risk` : 'Keep your streak alive'}</h2>
  <p style="line-height:1.6">Hi ${login}, ${line}</p>
  <p style="line-height:1.6">Make a contribution before the day ends to keep it going.</p>
  <p><a href="${config.baseUrl}/?user=${encodeURIComponent(login)}"
    style="display:inline-block;background:#216e39;color:#fff;padding:.6rem 1.1rem;border-radius:6px;text-decoration:none">Open GH Streaks</a></p>
  <p style="color:#656d76;font-size:.85rem;line-height:1.6">You are receiving this because you enabled streak reminders. Turn them off any time in Settings.</p>
</div>`;

  await t.sendMail({ from: config.smtp.from, to, subject, text, html });
  return true;
}
