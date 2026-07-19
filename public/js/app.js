// App bootstrap: load config, render the header, route between views, register PWA.

import { getConfig, logout } from '/js/api.js';
import { el, clear } from '/js/ui.js';
import { renderDashboard } from '/js/dashboard.js';
import { renderCompare } from '/js/compare.js';
import { renderSettings } from '/js/settings.js';

const view = document.getElementById('view');
const mainnav = document.getElementById('mainnav');
const authArea = document.getElementById('authArea');

const state = { config: { oauthConfigured: false, smtpConfigured: false, user: null } };

const routes = {
  '/': renderDashboard,
  '/compare': renderCompare,
  '/settings': renderSettings,
};

function currentPath() {
  const hash = location.hash.replace(/^#/, '');
  const path = hash.split('?')[0] || '/';
  return path.startsWith('/') ? path : '/';
}

function renderHeader() {
  const path = currentPath();
  const links = [
    { href: '#/', label: 'Dashboard', path: '/' },
    { href: '#/compare', label: 'Compare', path: '/compare' },
  ];
  if (state.config.user) links.push({ href: '#/settings', label: 'Settings', path: '/settings' });

  clear(mainnav);
  for (const l of links) {
    mainnav.appendChild(
      el('a', { href: l.href, text: l.label, class: l.path === path ? 'active' : '' })
    );
  }

  clear(authArea);
  const user = state.config.user;
  if (user) {
    authArea.appendChild(
      el('img', { class: 'avatar', src: user.avatarUrl || '', alt: '', title: user.login })
    );
    authArea.appendChild(el('span', { class: 'who', text: user.name || user.login }));
    authArea.appendChild(
      el('button', {
        class: 'small secondary',
        text: 'Sign out',
        onclick: async () => {
          try {
            await logout();
          } catch {
            /* ignore */
          }
          location.hash = '#/';
          location.reload();
        },
      })
    );
  } else if (state.config.oauthConfigured) {
    authArea.appendChild(
      el('a', { href: '/auth/login' }, [el('button', { text: 'Sign in with GitHub' })])
    );
  }
  // When OAuth is not configured, no sign-in control is shown.
}

async function route() {
  renderHeader();
  const handler = routes[currentPath()] || renderDashboard;
  try {
    await handler(view, { config: state.config });
  } catch (err) {
    clear(view);
    view.appendChild(el('p', { class: 'status error', text: err.message || 'Something went wrong.' }));
  }
}

async function boot() {
  try {
    state.config = await getConfig();
  } catch {
    /* fall back to defaults; public features still work */
  }
  window.addEventListener('hashchange', route);
  route();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

boot();
