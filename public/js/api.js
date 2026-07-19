// Thin fetch wrappers around the server API.

async function json(url, opts) {
  const res = await fetch(url, { credentials: 'same-origin', ...opts });
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON response */
  }
  if (!res.ok) {
    const message = (body && body.error) || `Request failed (${res.status}).`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return body;
}

export function getConfig() {
  return json('/api/config');
}

export function getPublicContributions(login) {
  return json(`/api/contributions/${encodeURIComponent(login)}`);
}

export function getMyContributions() {
  return json('/api/me/contributions');
}

export function getReminders() {
  return json('/api/me/reminders');
}

export function putReminders(settings) {
  return json('/api/me/reminders', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  });
}

export function logout() {
  return json('/auth/logout', { method: 'POST' });
}
