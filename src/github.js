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
 * Public contribution data for any login, cached ~1h. When the upstream fails,
 * an older snapshot is served instead, except with `force`: that caller asked
 * for current data, so it gets the error.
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

  let contributions;
  try {
    contributions = await requestPublicContributions(login);
  } catch (err) {
    if (err.statusCode !== 404 && cached && !opts.force) {
      return { contributions: cached.contributions, fetchedAt: cached.fetchedAt, source: 'public' };
    }
    throw err;
  }
  const fetchedAt = Date.now();
  saveSnapshot(key, 'public', contributions, fetchedAt);
  return { contributions, fetchedAt, source: 'public' };
}

function upstreamError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

async function requestPublicContributions(login) {
  const url = `https://github-contributions-api.jogruber.de/v4/${encodeURIComponent(login)}?y=all`;
  let res;
  let data;
  try {
    res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (res.ok) data = await res.json();
  } catch {
    // Timeout, network failure, or a body that is not JSON.
    throw upstreamError('Contributions service is unavailable. Please try again shortly.', 504);
  }
  if (res.status === 404) throw upstreamError(`User "${login}" not found.`, 404);
  if (!res.ok) throw upstreamError(`Failed to fetch contributions (status ${res.status}).`, 502);
  if (!Array.isArray(data?.contributions)) {
    // Never cache this: an empty snapshot would read as "no streak" for an hour.
    throw upstreamError('Contributions service returned an unexpected response.', 502);
  }
  return data.contributions.map((c) => ({ date: c.date, count: c.count || 0, level: c.level || 0 }));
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

  const contributions = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  const fetchedAt = Date.now();
  saveSnapshot(key, 'private', contributions, fetchedAt);
  return { contributions, fetchedAt, source: 'private' };
}
