// Dashboard view: stats, heatmap with year navigation, charts, top streaks, badge.

import { computeStats, todayLocalStr, addDays } from '/js/streaks.js';
import { getPublicContributions, getMyContributions } from '/js/api.js';
import {
  el,
  clear,
  byDateMap,
  renderTiles,
  renderTopStreaks,
  renderCharts,
  renderBadgePromo,
  buildHeatmap,
} from '/js/ui.js';

const LS_KEY = 'gh-streaks-username';

function heatmapSection(map, todayStr, years) {
  const tabs = el('div', { class: 'year-tabs' });
  const body = el('div');
  let active = '365';

  const views = [{ key: '365', label: 'Last 365 days' }, ...years.map((y) => ({ key: String(y), label: String(y) }))];

  function draw() {
    clear(body);
    let start;
    let end;
    if (active === '365') {
      start = addDays(todayStr, -364);
      end = todayStr;
    } else {
      const y = Number(active);
      start = `${y}-01-01`;
      end = y === Number(todayStr.slice(0, 4)) ? todayStr : `${y}-12-31`;
    }
    body.appendChild(buildHeatmap(map, start, end));
    for (const b of tabs.children) b.classList.toggle('active', b.dataset.key === active);
  }

  for (const v of views) {
    tabs.appendChild(
      el('button', {
        dataset: { key: v.key },
        text: v.label,
        onclick: () => {
          active = v.key;
          draw();
        },
      })
    );
  }

  const section = el('section', { class: 'card' }, [
    el('h2', { text: 'Contribution heatmap' }),
    tabs,
    body,
  ]);
  draw();
  return section;
}

function renderResults(container, { contributions, login, source }) {
  const todayStr = todayLocalStr();
  const stats = computeStats(contributions, todayStr);
  const map = byDateMap(contributions);

  const years = [...new Set(contributions.filter((c) => c.date <= todayStr).map((c) => Number(c.date.slice(0, 4))))]
    .sort((a, b) => b - a);

  clear(container);
  if (source === 'private') {
    container.appendChild(
      el('div', { class: 'source-note', text: 'Includes private contributions' })
    );
  }
  container.appendChild(renderTiles(stats));
  container.appendChild(heatmapSection(map, todayStr, years));
  container.appendChild(renderCharts(map, todayStr));
  container.appendChild(renderTopStreaks(stats));
  if (login) container.appendChild(renderBadgePromo(login));
}

export async function renderDashboard(view, ctx) {
  const params = new URLSearchParams(location.search);
  const override = (params.get('user') || '').trim();
  const loggedIn = Boolean(ctx.config.user);
  const useMe = loggedIn && !override;

  clear(view);
  view.appendChild(
    el('div', { class: 'view-header' }, [
      el('h1', { text: 'GH Streaks' }),
      el('p', { class: 'tagline', text: 'Track your GitHub contribution streaks at a glance.' }),
    ])
  );

  const status = el('div', { class: 'status' });
  const results = el('div');

  let latestSearch = 0;

  async function loadPublic(username) {
    const search = ++latestSearch;
    username = (username || '').trim();
    if (!username) {
      status.textContent = 'Please enter a GitHub username.';
      status.className = 'status error';
      return;
    }
    localStorage.setItem(LS_KEY, username);
    status.textContent = 'Loading...';
    status.className = 'status';
    clear(results);
    try {
      const data = await getPublicContributions(username);
      if (search !== latestSearch) return; // a newer search replaced this one
      status.textContent = '';
      renderResults(results, { contributions: data.contributions, login: username, source: 'public' });
    } catch (err) {
      if (search !== latestSearch) return;
      status.textContent = err.message || 'Something went wrong.';
      status.className = 'status error';
    }
  }

  if (useMe) {
    view.appendChild(status);
    view.appendChild(results);
    status.textContent = 'Loading your contributions...';
    try {
      const data = await getMyContributions();
      status.textContent = '';
      renderResults(results, {
        contributions: data.contributions,
        login: data.login || ctx.config.user.login,
        source: data.source,
      });
    } catch (err) {
      status.textContent = err.message || 'Could not load your contributions.';
      status.className = 'status error';
    }
    return;
  }

  // Public username flow.
  const input = el('input', {
    type: 'text',
    placeholder: 'GitHub username',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const button = el('button', { text: 'Check streak' });
  const searchRow = el('div', { class: 'search-row' }, [input, button]);

  const initial = override || localStorage.getItem(LS_KEY) || (loggedIn ? ctx.config.user.login : 'greg606');
  input.value = initial;

  button.addEventListener('click', () => loadPublic(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadPublic(input.value);
  });

  view.appendChild(searchRow);
  view.appendChild(status);
  view.appendChild(results);

  loadPublic(initial);
}
