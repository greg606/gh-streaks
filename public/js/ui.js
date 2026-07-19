// Shared DOM builders and renderers (tiles, heatmap, charts, tables, badge).

import { addDays, dayOfWeek } from '/js/streaks.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Minimal hyperscript-style element builder. */
export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else node.setAttribute(k, v);
  }
  for (const child of [].concat(children)) {
    if (child == null || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

export function clear(node) {
  node.replaceChildren();
}

/** Human-friendly date, e.g. "Jun 15, 2024". */
export function fmtDate(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

export function fmtRange(start, end) {
  if (!start || !end) return '';
  return start === end ? fmtDate(start) : `${fmtDate(start)} - ${fmtDate(end)}`;
}

export function byDateMap(contributions) {
  const map = new Map();
  for (const c of contributions) map.set(c.date, c);
  return map;
}

// --- Stat tiles ------------------------------------------------------------

function tile({ value, label, sub, atRisk, riskText }) {
  return el('div', { class: 'tile' + (atRisk ? ' at-risk' : '') }, [
    el('div', { class: 'value', text: String(value) }),
    el('div', { class: 'label', text: label }),
    el('div', { class: 'sub', text: sub || '' }),
    atRisk ? el('div', { class: 'risk-pill', text: riskText || 'At risk' }) : null,
  ]);
}

export function renderTiles(stats) {
  const cs = stats.currentStreak;
  return el('div', { class: 'tiles' }, [
    tile({
      value: `${cs.length}`,
      label: cs.length === 1 ? 'Current streak (day)' : 'Current streak (days)',
      sub: cs.length > 0 ? fmtRange(cs.start, cs.end) : 'No active streak',
      atRisk: cs.atRisk,
      riskText: 'No contributions yet today',
    }),
    tile({
      value: `${stats.longestStreak.length}`,
      label: 'Longest streak (days)',
      sub: stats.longestStreak.length > 0 ? fmtRange(stats.longestStreak.start, stats.longestStreak.end) : '',
    }),
    tile({ value: stats.totalLastYear, label: 'Contributions (last year)' }),
    tile({ value: stats.totalAllTime, label: 'Contributions (all time)' }),
    tile({
      value: stats.busiestDay.count,
      label: 'Busiest day',
      sub: stats.busiestDay.date ? fmtDate(stats.busiestDay.date) : '',
    }),
    tile({ value: stats.dailyAverageLastYear, label: 'Daily average (last year)' }),
  ]);
}

// --- Top streaks table -----------------------------------------------------

export function renderTopStreaks(stats) {
  const rows = stats.topStreaks.map((s, i) =>
    el('tr', {}, [
      el('td', { class: 'num', text: String(i + 1) }),
      el('td', { class: 'num', text: `${s.length}` }),
      el('td', { text: fmtRange(s.start, s.end) }),
    ])
  );
  const body = rows.length
    ? rows
    : [el('tr', {}, [el('td', { colspan: '3', class: 'note', text: 'No streaks yet.' })])];

  return el('section', { class: 'card' }, [
    el('h2', { text: 'Top 5 longest streaks' }),
    el('div', { class: 'table-scroll' }, [
      el('table', {}, [
        el('thead', {}, [
          el('tr', {}, [
            el('th', { class: 'num', text: '#' }),
            el('th', { class: 'num', text: 'Length' }),
            el('th', { text: 'Date range' }),
          ]),
        ]),
        el('tbody', {}, body),
      ]),
    ]),
  ]);
}

// --- Heatmap ---------------------------------------------------------------

/** Build a heatmap for the inclusive date range [startStr, endStr]. */
export function buildHeatmap(map, startStr, endStr) {
  const days = [];
  for (let d = startStr; d <= endStr; d = addDays(d, 1)) {
    const entry = map.get(d);
    days.push({ date: d, count: entry ? entry.count : 0, level: entry ? entry.level : 0 });
  }

  const firstDow = dayOfWeek(days[0].date);
  const padded = new Array(firstDow).fill(null).concat(days);
  const weekCount = Math.ceil(padded.length / 7);

  const grid = el('div', { class: 'grid' });
  const monthsRow = el('div', { class: 'months' });
  let lastMonth = -1;

  for (let w = 0; w < weekCount; w++) {
    for (let dow = 0; dow < 7; dow++) {
      const idx = w * 7 + dow;
      const day = padded[idx];
      if (!day) {
        const empty = el('div', { class: 'cell' });
        empty.style.background = 'transparent';
        grid.appendChild(empty);
        continue;
      }
      const plural = day.count === 1 ? '' : 's';
      const cell = el('div', {
        class: `cell level-${day.level}`,
        title: `${day.count} contribution${plural} on ${fmtDate(day.date)}`,
      });
      grid.appendChild(cell);
      if (dow === 0 || idx === firstDow) {
        const month = Number(day.date.slice(5, 7)) - 1;
        if (month !== lastMonth) {
          lastMonth = month;
          const label = el('div', { text: MONTHS[month] });
          label.style.gridColumn = String(w + 1);
          monthsRow.appendChild(label);
        }
      }
    }
  }

  const legend = el('div', { class: 'legend' }, [
    'Less',
    ...[0, 1, 2, 3, 4].map((l) => el('span', { class: `cell level-${l}` })),
    'More',
  ]);

  return el('div', {}, [
    el('div', { class: 'heatmap-scroll' }, [
      el('div', { class: 'heatmap-inner' }, [monthsRow, grid]),
    ]),
    legend,
  ]);
}

// --- Charts (inline SVG bars) ----------------------------------------------

function svgBars(items) {
  const SLOT = 30;
  const BARW = 18;
  const CHART_H = 100;
  const TOP = 6;
  const LABEL_H = 18;
  const width = Math.max(items.length * SLOT, SLOT);
  const height = TOP + CHART_H + LABEL_H;
  const max = Math.max(1, ...items.map((i) => i.value));

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('role', 'img');

  items.forEach((item, i) => {
    const barH = (item.value / max) * CHART_H;
    const x = i * SLOT + (SLOT - BARW) / 2;
    const y = TOP + (CHART_H - barH);

    const rect = document.createElementNS(svgNS, 'rect');
    rect.setAttribute('class', 'bar');
    rect.setAttribute('x', x.toFixed(1));
    rect.setAttribute('y', y.toFixed(1));
    rect.setAttribute('width', BARW);
    rect.setAttribute('height', Math.max(barH, 0).toFixed(1));
    rect.setAttribute('rx', '2');
    const title = document.createElementNS(svgNS, 'title');
    title.textContent = item.title;
    rect.appendChild(title);
    svg.appendChild(rect);

    const label = document.createElementNS(svgNS, 'text');
    label.setAttribute('class', 'axis');
    label.setAttribute('x', (i * SLOT + SLOT / 2).toFixed(1));
    label.setAttribute('y', TOP + CHART_H + 13);
    label.setAttribute('text-anchor', 'middle');
    label.textContent = item.label;
    svg.appendChild(label);
  });

  return svg;
}

/** Contributions grouped by weekday over the last 365 days. */
export function buildWeekdayChart(map, todayStr) {
  const totals = new Array(7).fill(0);
  const start = addDays(todayStr, -364);
  for (const [date, entry] of map.entries()) {
    if (date < start || date > todayStr) continue;
    totals[dayOfWeek(date)] += entry.count;
  }
  const items = totals.map((value, i) => ({
    label: WEEKDAYS[i],
    value,
    title: `${WEEKDAYS[i]}: ${value} contributions`,
  }));
  return el('div', { class: 'chart' }, [svgBars(items)]);
}

/** Contributions grouped by calendar month over the last 12 months. */
export function buildMonthChart(map, todayStr) {
  const [ty, tm] = todayStr.split('-').map(Number);
  const buckets = [];
  for (let i = 11; i >= 0; i--) {
    let y = ty;
    let m = tm - i;
    while (m <= 0) {
      m += 12;
      y -= 1;
    }
    buckets.push({ key: `${y}-${String(m).padStart(2, '0')}`, label: MONTHS[m - 1], value: 0 });
  }
  const index = new Map(buckets.map((b) => [b.key, b]));
  for (const [date, entry] of map.entries()) {
    const b = index.get(date.slice(0, 7));
    if (b) b.value += entry.count;
  }
  const items = buckets.map((b) => ({
    label: b.label,
    value: b.value,
    title: `${b.label}: ${b.value} contributions`,
  }));
  return el('div', { class: 'chart' }, [svgBars(items)]);
}

export function renderCharts(map, todayStr) {
  return el('section', { class: 'card' }, [
    el('h2', { text: 'Contribution patterns' }),
    el('div', { class: 'charts' }, [
      el('div', {}, [
        el('div', { class: 'note', text: 'By weekday (last year)' }),
        buildWeekdayChart(map, todayStr),
      ]),
      el('div', {}, [
        el('div', { class: 'note', text: 'By month (last 12 months)' }),
        buildMonthChart(map, todayStr),
      ]),
    ]),
  ]);
}

// --- Badge promo -----------------------------------------------------------

export function renderBadgePromo(login) {
  const origin = location.origin;
  const badgeUrl = `${origin}/badge/${login}.svg`;
  const linkUrl = `${origin}/?user=${login}`;
  const markdown = `[![GitHub streak](${badgeUrl})](${linkUrl})`;

  const copyBtn = el('button', {
    class: 'small secondary',
    text: 'Copy',
    onclick: async () => {
      try {
        await navigator.clipboard.writeText(markdown);
        copyBtn.textContent = 'Copied';
        setTimeout(() => (copyBtn.textContent = 'Copy'), 1500);
      } catch {
        copyBtn.textContent = 'Copy failed';
      }
    },
  });

  return el('section', { class: 'card' }, [
    el('h2', { text: 'Streak badge' }),
    el('div', { class: 'badge-promo' }, [
      el('img', { src: `/badge/${login}.svg`, alt: `${login} streak badge`, height: '20' }),
      el('div', { class: 'snippet' }, [el('code', { text: markdown }), copyBtn]),
    ]),
    el('p', { class: 'note', text: 'Paste the Markdown into any README to show your live streak.' }),
  ]);
}
