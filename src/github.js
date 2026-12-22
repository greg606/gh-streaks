// GitHub data client: public contributions via the jogruber API and
// private-inclusive contributions via the authenticated GraphQL API.
// Both are cached in SQLite for about an hour.

import { getSnapshot, saveSnapshot } from './db.js';

const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const FETCH_TIMEOUT_MS = 10_000; // abort slow upstream calls
const USER_AGENT = 'gh-streaks';

const LEVEL_MAP = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
  // Defensive aliases for the "quadrant" spelling.
  FIRST_QUADRANT: 1,
  SECOND_QUADRANT: 2,
  THIRD_QUADRANT: 3,
  FOURTH_QUADRANT: 4,
};

function fresh(snapshot) {
  return snapshot && Date.now() - snapshot.fetchedAt < CACHE_TTL_MS;
}

/**
 * Public contribution data for any login, cached ~1h.
 * @param {string} login
 * @param {{force?: boolean}} [opts]
 * @returns {Promise<{contributions: Array, fetchedAt: number, source: 'public'}>}
 */
export async function fetchPublicContributions(login, opts = {}) {
  const key = login.toLowerCase();
  const cached = getSnapshot(key, 'public');
  if (!opts.force && fresh(cached)) {
    return { contributions: cached.contributions, fetchedAt: cached.fetchedAt, source: 'public' };
  }

  const url = `https://github-contributions-api.jogruber.de/v4/${encodeURIComponent(login)}?y=all`;
  let res;
  try {
    res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (cause) {
    // Timeout or network failure: prefer stale data over an error.
    if (cached) {
      return { contributions: cached.contributions, fetchedAt: cached.fetchedAt, source: 'public' };
    }
    const err = new Error('Contributions service is unavailable. Please try again shortly.');
    err.statusCode = 504;
    throw err;
  }
  if (res.status === 404) {
    const err = new Error(`User "${login}" not found.`);
    err.statusCode = 404;
    throw err;
  }
  if (!res.ok) {
    // Fall back to a stale snapshot rather than failing outright.
    if (cached) {
      return { contributions: cached.contributions, fetchedAt: cached.fetchedAt, source: 'public' };
    }
    const err = new Error(`Failed to fetch contributions (status ${res.status}).`);
    err.statusCode = 502;
    throw err;
  }
  const data = await res.json();
  const contributions = Array.isArray(data.contributions)
    ? data.contributions.map((c) => ({ date: c.date, count: c.count || 0, level: c.level || 0 }))
    : [];
  const fetchedAt = Date.now();
  saveSnapshot(key, 'public', contributions, fetchedAt);
  return { contributions, fetchedAt, source: 'public' };
}

async function graphql(token, query, variables) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: {
      Authorization: `bearer ${token}`,
      'Content-Type': 'application/json',
      'User-Agent': USER_AGENT,
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    const err = new Error(`GitHub GraphQL error (status ${res.status}).`);
    err.statusCode = res.status === 401 ? 401 : 502;
    throw err;
  }
  const json = await res.json();
  if (json.errors && json.errors.length) {
    throw new Error(json.errors.map((e) => e.message).join('; '));
  }
  return json.data;
}

const CALENDAR_QUERY = `
  query($from: DateTime!, $to: DateTime!) {
    viewer {
      contributionsCollection(from: $from, to: $to) {
        contributionCalendar {
          weeks { contributionDays { date contributionCount contributionLevel } }
        }
      }
    }
  }
`;

/**
 * Private-inclusive contribution data for the authenticated viewer, fetched
 * year by year from account creation to now, cached ~1h under the login.
 * When GitHub fails, an older snapshot is served instead, except with `force`
 * or when the token itself was rejected (401).
 * @param {{login: string}} user
 * @param {string} token - decrypted GitHub access token
 * @param {{force?: boolean}} [opts]
 * @returns {Promise<{contributions: Array, fetchedAt: number, source: 'private'}>}
 */
export async function fetchPrivateContributions(user, token, opts = {}) {
  const key = user.login.toLowerCase();
  const cached = getSnapshot(key, 'private');
  if (!opts.force && fresh(cached)) {
    return { contributions: cached.contributions, fetchedAt: cached.fetchedAt, source: 'private' };
  }

  let contributions;
  try {
    contributions = await requestPrivateContributions(token);
  } catch (err) {
    if (err.statusCode !== 401 && cached && !opts.force) {
      return { contributions: cached.contributions, fetchedAt: cached.fetchedAt, source: 'private' };
    }
    throw err;
  }
  const fetchedAt = Date.now();
  saveSnapshot(key, 'private', contributions, fetchedAt);
  return { contributions, fetchedAt, source: 'private' };
}

async function requestPrivateContributions(token) {
  const meta = await graphql(token, 'query { viewer { createdAt } }', {});
  const startYear = new Date(meta.viewer.createdAt).getUTCFullYear();
  const endYear = new Date().getUTCFullYear();

  const byDate = new Map();
  for (let year = startYear; year <= endYear; year++) {
    const from = `${year}-01-01T00:00:00Z`;
    const to = `${year}-12-31T23:59:59Z`;
    const data = await graphql(token, CALENDAR_QUERY, { from, to });
    const weeks = data.viewer.contributionsCollection.contributionCalendar.weeks;
    for (const week of weeks) {
      for (const day of week.contributionDays) {
        byDate.set(day.date, {
          date: day.date,
          count: day.contributionCount || 0,
          level: LEVEL_MAP[day.contributionLevel] ?? 0,
        });
      }
    }
  }

  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}
