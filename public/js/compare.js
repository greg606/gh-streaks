// Compare view: rank several users by current streak using public data.

import { computeStats, todayLocalStr } from '/js/streaks.js';
import { getPublicContributions } from '/js/api.js';
import { el, clear, fmtRange } from '/js/ui.js';

const LS_KEY = 'gh-streaks-compare';

function loadList() {
  try {
    const v = JSON.parse(localStorage.getItem(LS_KEY));
    if (Array.isArray(v)) return v;
  } catch {
    /* ignore */
  }
  // Seed with a few well-known accounts on first visit.
  return ['torvalds', 'sindresorhus', 'gaearon'];
}

function saveList(list) {
  localStorage.setItem(LS_KEY, JSON.stringify(list));
}

export function renderCompare(view, _ctx) {
  const todayStr = todayLocalStr();
  let list = loadList();
  const cache = new Map(); // login -> { stats } | { error }

  clear(view);
  view.appendChild(
    el('div', { class: 'view-header' }, [
      el('h1', { text: 'Compare streaks' }),
      el('p', { class: 'tagline', text: 'Add GitHub usernames to see who has the hottest streak. Uses public contribution data.' }),
    ])
  );

  const input = el('input', { type: 'text', placeholder: 'GitHub username', 'aria-label': 'GitHub username', autocomplete: 'off', spellcheck: 'false' });
  const addBtn = el('button', { text: 'Add' });
  const addRow = el('div', { class: 'search-row' }, [input, addBtn]);
  const tableWrap = el('div');
  view.appendChild(addRow);
  view.appendChild(tableWrap);

  async function ensure(login) {
    if (cache.has(login)) return;
    try {
      const data = await getPublicContributions(login);
      cache.set(login, { stats: computeStats(data.contributions, todayStr) });
    } catch (err) {
      cache.set(login, { error: err.message || 'Failed to load.' });
    }
  }

  function draw() {
    clear(tableWrap);
    if (list.length === 0) {
      tableWrap.appendChild(el('p', { class: 'note', text: 'Add a username above to start comparing.' }));
      return;
    }

    const ranked = list
      .map((login) => ({ login, entry: cache.get(login) }))
      .sort((a, b) => {
        const av = a.entry && a.entry.stats ? a.entry.stats.currentStreak.length : -1;
        const bv = b.entry && b.entry.stats ? b.entry.stats.currentStreak.length : -1;
        return bv - av;
      });

    const leaderStreak = ranked.length && ranked[0].entry && ranked[0].entry.stats
      ? ranked[0].entry.stats.currentStreak.length
      : 0;

    const rows = ranked.map(({ login, entry }) => {
      const removeBtn = el('button', {
        class: 'small secondary',
        text: 'Remove',
        'aria-label': `Remove ${login}`,
        onclick: () => {
          list = list.filter((l) => l !== login);
          saveList(list);
          draw();
        },
      });

      const userCell = el('td', {}, [
        el('div', { class: 'user-cell' }, [
          el('img', { src: `https://github.com/${login}.png?size=48`, alt: '', loading: 'lazy' }),
          el('a', { href: `https://github.com/${login}`, target: '_blank', rel: 'noopener', text: login }),
          leaderStreak > 0 && entry && entry.stats && entry.stats.currentStreak.length === leaderStreak
            ? el('span', { title: 'Current leader', text: ' 👑' })
            : null,
        ]),
      ]);

      if (!entry) {
        return el('tr', {}, [userCell, el('td', { colspan: '3', class: 'note', text: 'Loading...' }), el('td', {}, [removeBtn])]);
      }
      if (entry.error) {
        return el('tr', {}, [userCell, el('td', { colspan: '3', class: 'note', text: entry.error }), el('td', {}, [removeBtn])]);
      }
      const s = entry.stats;
      return el('tr', {}, [
        userCell,
        el('td', { class: 'num', text: `${s.currentStreak.length}`, title: fmtRange(s.currentStreak.start, s.currentStreak.end) }),
        el('td', { class: 'num', text: `${s.longestStreak.length}` }),
        el('td', { class: 'num', text: `${s.totalLastYear}` }),
        el('td', {}, [removeBtn]),
      ]);
    });

    tableWrap.appendChild(
      el('div', { class: 'table-scroll' }, [
        el('table', {}, [
          el('thead', {}, [
            el('tr', {}, [
              el('th', { text: 'User' }),
              el('th', { class: 'num', text: 'Current' }),
              el('th', { class: 'num', text: 'Longest' }),
              el('th', { class: 'num', text: 'Last year' }),
              el('th', { text: '' }),
            ]),
          ]),
          el('tbody', {}, rows),
        ]),
      ])
    );
  }

  async function add(login) {
    login = (login || '').trim().replace(/^@/, '');
    if (!login) return;
    if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) return;
    if (!list.includes(login)) {
      list.push(login);
      saveList(list);
    }
    input.value = '';
    draw();
    await ensure(login);
    draw();
  }

  addBtn.addEventListener('click', () => add(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') add(input.value);
  });

  saveList(list);
  draw();
  Promise.all(list.map(ensure)).then(draw);
}
