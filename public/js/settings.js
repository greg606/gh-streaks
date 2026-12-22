// Settings view (logged-in only): streak reminder preferences.

import { getReminders, putReminders } from '/js/api.js';
import { el, clear } from '/js/ui.js';

const COMMON_ZONES = [
  'Europe/Warsaw',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'Europe/Madrid',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Sao_Paulo',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'UTC',
];

function savedMessage({ enabled, email, emailConfirmed, confirmationSent, smtpConfigured }) {
  if (!enabled || emailConfirmed || !smtpConfigured) return 'Saved.';
  return confirmationSent
    ? `Saved. Reminders start once you open the link we sent to ${email}.`
    : `Saved, but ${email} is not confirmed and we could not send the confirmation e-mail. Please save again later.`;
}

export async function renderSettings(view, ctx) {
  clear(view);
  view.appendChild(
    el('div', { class: 'view-header' }, [
      el('h1', { text: 'Settings' }),
      el('p', { class: 'tagline', text: 'Streak reminders and account preferences.' }),
    ])
  );

  if (!ctx.config.user) {
    view.appendChild(
      el('p', { class: 'note' }, [
        'You need to sign in to manage reminders. ',
        el('a', { href: '/auth/login', text: 'Sign in with GitHub' }),
      ])
    );
    return;
  }

  const status = el('div', { class: 'status' });
  view.appendChild(status);

  let settings;
  try {
    settings = await getReminders();
  } catch (err) {
    status.textContent = err.message || 'Could not load settings.';
    status.className = 'status error';
    return;
  }

  const enabled = el('input', { type: 'checkbox' });
  enabled.checked = Boolean(settings.enabled);

  const email = el('input', { type: 'email', placeholder: 'you@example.com' });
  email.value = settings.email || '';

  const hour = el('select');
  for (let h = 0; h < 24; h++) {
    const label = `${String(h).padStart(2, '0')}:00`;
    hour.appendChild(el('option', { value: String(h), text: label }));
  }
  hour.value = String(settings.hourLocal ?? 20);

  const tzList = el('datalist', { id: 'tzList' }, COMMON_ZONES.map((z) => el('option', { value: z })));
  const timezone = el('input', { type: 'text', list: 'tzList', placeholder: 'Europe/Warsaw' });
  timezone.value = settings.timezone || 'Europe/Warsaw';

  const smtpNote = !settings.smtpConfigured
    ? el('p', { class: 'note', text: 'Reminders need SMTP configured on the server. Your preferences are saved, but no emails will be sent until then.' })
    : null;

  if (settings.enabled && !settings.emailConfirmed && settings.smtpConfigured) {
    status.textContent = `${settings.email} is not confirmed yet, so no reminders are sent. Open the link in the confirmation e-mail, or save again to get a new one.`;
  }

  const saveBtn = el('button', { text: 'Save settings' });
  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    status.textContent = 'Saving...';
    status.className = 'status';
    try {
      const saved = await putReminders({
        enabled: enabled.checked,
        email: email.value.trim(),
        hourLocal: Number(hour.value),
        timezone: timezone.value.trim() || 'Europe/Warsaw',
      });
      settings = saved;
      status.textContent = savedMessage(saved);
    } catch (err) {
      status.textContent = err.message || 'Could not save.';
      status.className = 'status error';
    } finally {
      saveBtn.disabled = false;
    }
  });

  view.appendChild(
    el('section', { class: 'card' }, [
      el('h2', { text: 'Streak reminders' }),
      smtpNote,
      el('div', { class: 'field' }, [
        el('div', { class: 'switch' }, [enabled, el('label', { text: 'Email me when my streak is at risk' })]),
        el('div', { class: 'hint', text: 'Checked once an hour; sent only if you have no contributions yet that day.' }),
      ]),
      el('div', { class: 'field' }, [
        el('label', { text: 'Email address' }),
        email,
        el('div', { class: 'hint', text: 'Prefilled from your GitHub profile when available.' }),
      ]),
      el('div', { class: 'field' }, [
        el('label', { text: 'Reminder hour (local)' }),
        hour,
        el('div', { class: 'hint', text: 'The reminder is sent around this hour in your timezone.' }),
      ]),
      el('div', { class: 'field' }, [
        el('label', { text: 'Timezone' }),
        timezone,
        tzList,
        el('div', { class: 'hint', text: 'IANA name, e.g. Europe/Warsaw or America/New_York.' }),
      ]),
      saveBtn,
    ])
  );
}
