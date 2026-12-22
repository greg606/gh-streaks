// Pure streak/stat computation, shared by the server and the browser.
// No DOM, no fetch, no Node-only APIs. Deterministic: "today" is passed in.
// Dates are local calendar strings in YYYY-MM-DD form. Date math is done in
// UTC purely as integer calendar arithmetic so DST never shifts a day.

/**
 * Add a number of days to a YYYY-MM-DD string and return a YYYY-MM-DD string.
 * @param {string} dateStr
 * @param {number} delta
 * @returns {string}
 */
export function addDays(dateStr, delta) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Local YYYY-MM-DD for a given Date (defaults to now), timezone-safe: reads the
 * local calendar fields directly instead of going through UTC/ISO.
 * @param {Date} [date]
 * @returns {string}
 */
export function todayLocalStr(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Day of week (0 = Sunday) for a YYYY-MM-DD string, computed in UTC so it is
 * stable regardless of the runtime timezone.
 * @param {string} dateStr
 * @returns {number}
 */
export function dayOfWeek(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Compute streak and contribution statistics.
 * @param {Array<{date: string, count: number, level?: number}>} contributions
 * @param {string} todayStr - the reference "today" as YYYY-MM-DD
 * @returns {{
 *   currentStreak: {length: number, start: string|null, end: string|null, atRisk: boolean},
 *   longestStreak: {length: number, start: string|null, end: string|null},
 *   topStreaks: Array<{length: number, start: string, end: string}>,
 *   totalLastYear: number,
 *   totalAllTime: number,
 *   busiestDay: {date: string|null, count: number},
 *   dailyAverageLastYear: number
 * }}
 */
export function computeStats(contributions, todayStr) {
  const byDate = new Map();
  for (const c of contributions || []) {
    if (!c || typeof c.date !== 'string') continue;
    byDate.set(c.date, Number(c.count) || 0);
  }

  const today = todayStr;
  const todayCount = byDate.get(today) || 0;

  // Current streak: anchor on today if it already has contributions, otherwise
  // on yesterday so an in-progress empty day does not break the streak.
  let anchor = todayCount > 0 ? today : addDays(today, -1);
  let curLen = 0;
  let curEnd = null;
  let cursor = anchor;
  while ((byDate.get(cursor) || 0) > 0) {
    if (curLen === 0) curEnd = cursor;
    curLen++;
    cursor = addDays(cursor, -1);
  }
  const curStart = curLen > 0 ? addDays(cursor, 1) : null;
  const atRisk = curLen > 0 && todayCount === 0;
  const currentStreak = { length: curLen, start: curStart, end: curEnd, atRisk };

  // All streaks (runs of consecutive active days), over dates up to today.
  const activeDates = [...byDate.keys()]
    .filter((d) => d <= today && byDate.get(d) > 0)
    .sort();

  const runs = [];
  for (let i = 0; i < activeDates.length; ) {
    const start = activeDates[i];
    let end = start;
    let len = 1;
    let j = i + 1;
    while (j < activeDates.length && activeDates[j] === addDays(end, 1)) {
      end = activeDates[j];
      len++;
      j++;
    }
    runs.push({ length: len, start, end });
    i = j;
  }

  // Longest first; ties broken by the more recent run.
  const topStreaks = runs
    .slice()
    .sort((a, b) => b.length - a.length || (a.end < b.end ? 1 : a.end > b.end ? -1 : 0))
    .slice(0, 5);

  const longestStreak = topStreaks[0]
    ? { length: topStreaks[0].length, start: topStreaks[0].start, end: topStreaks[0].end }
    : { length: 0, start: null, end: null };

  // Totals and daily figures.
  const oneYearAgo = addDays(today, -364); // 365-day inclusive window
  let totalLastYear = 0;
  let totalAllTime = 0;
  let busiestDay = { date: null, count: 0 };
  for (const [date, count] of byDate.entries()) {
    if (date > today) continue;
    totalAllTime += count;
    if (date >= oneYearAgo) totalLastYear += count;
    if (count > busiestDay.count) busiestDay = { date, count };
  }

  const dailyAverageLastYear = Math.round((totalLastYear / 365) * 10) / 10;

  return {
    currentStreak,
    longestStreak,
    topStreaks,
    totalLastYear,
    totalAllTime,
    busiestDay,
    dailyAverageLastYear,
  };
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Statistics for a user whose timezone is unknown. Local dates run from UTC-12
 * to UTC+14, so up to three calendar days are "today" somewhere. Use the latest
 * one on which the current streak is alive: it ends only once a day without
 * contributions is over everywhere.
 * @param {Array<{date: string, count: number}>} contributions
 * @param {Date} [now]
 * @returns {ReturnType<typeof computeStats>}
 */
export function computeOngoingStats(contributions, now = new Date()) {
  const dateAt = (hours) => new Date(now.getTime() + hours * HOUR_MS).toISOString().slice(0, 10);
  const earliest = dateAt(-12);
  let stats;
  for (let today = dateAt(14); today >= earliest; today = addDays(today, -1)) {
    stats = computeStats(contributions, today);
    if (stats.currentStreak.length > 0) break;
  }
  return stats;
}
