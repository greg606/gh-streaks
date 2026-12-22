import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeStats, computeOngoingStats, addDays, dayOfWeek } from '../src/streaks.js';

const TODAY = '2024-06-15';

function day(date, count, level = count > 0 ? 2 : 0) {
  return { date, count, level };
}

test('addDays crosses month and year boundaries', () => {
  assert.equal(addDays('2024-06-15', 1), '2024-06-16');
  assert.equal(addDays('2024-06-30', 1), '2024-07-01');
  assert.equal(addDays('2023-12-31', 1), '2024-01-01');
  assert.equal(addDays('2024-01-01', -1), '2023-12-31');
  assert.equal(addDays('2024-03-01', -1), '2024-02-29'); // leap year
});

test('dayOfWeek is stable and correct', () => {
  assert.equal(dayOfWeek('2024-06-16'), 0); // Sunday
  assert.equal(dayOfWeek('2024-06-15'), 6); // Saturday
});

test('current streak includes today when today has contributions', () => {
  const contributions = [
    day(addDays(TODAY, -2), 1),
    day(addDays(TODAY, -1), 3),
    day(TODAY, 2),
  ];
  const stats = computeStats(contributions, TODAY);
  assert.equal(stats.currentStreak.length, 3);
  assert.equal(stats.currentStreak.start, addDays(TODAY, -2));
  assert.equal(stats.currentStreak.end, TODAY);
  assert.equal(stats.currentStreak.atRisk, false);
});

test('current streak survives an empty today by anchoring on yesterday, flagged at risk', () => {
  const contributions = [
    day(addDays(TODAY, -3), 1),
    day(addDays(TODAY, -2), 1),
    day(addDays(TODAY, -1), 5),
    day(TODAY, 0),
  ];
  const stats = computeStats(contributions, TODAY);
  assert.equal(stats.currentStreak.length, 3);
  assert.equal(stats.currentStreak.end, addDays(TODAY, -1));
  assert.equal(stats.currentStreak.start, addDays(TODAY, -3));
  assert.equal(stats.currentStreak.atRisk, true);
});

test('broken streak yields zero current streak and not at risk', () => {
  const contributions = [
    day(addDays(TODAY, -3), 3),
    day(addDays(TODAY, -2), 0),
    day(addDays(TODAY, -1), 0),
    day(TODAY, 0),
  ];
  const stats = computeStats(contributions, TODAY);
  assert.equal(stats.currentStreak.length, 0);
  assert.equal(stats.currentStreak.atRisk, false);
  assert.equal(stats.currentStreak.start, null);
});

test('longest streak can differ from and exceed the current streak', () => {
  const contributions = [
    day(addDays(TODAY, -10), 1),
    day(addDays(TODAY, -9), 1),
    day(addDays(TODAY, -8), 1),
    day(addDays(TODAY, -7), 1), // run of 4
    day(addDays(TODAY, -6), 0),
    day(addDays(TODAY, -2), 1),
    day(addDays(TODAY, -1), 1),
    day(TODAY, 1), // current run of 3
  ];
  const stats = computeStats(contributions, TODAY);
  assert.equal(stats.longestStreak.length, 4);
  assert.equal(stats.longestStreak.start, addDays(TODAY, -10));
  assert.equal(stats.longestStreak.end, addDays(TODAY, -7));
  assert.equal(stats.currentStreak.length, 3);
});

test('topStreaks are the five longest, ordered by length then recency', () => {
  const contributions = [];
  // Six separate runs of lengths 2,3,4,5,6,1 separated by gaps.
  const runs = [
    ['2024-01-01', 2],
    ['2024-02-01', 3],
    ['2024-03-01', 4],
    ['2024-04-01', 5],
    ['2024-05-01', 6],
    ['2024-05-20', 1],
  ];
  for (const [start, len] of runs) {
    let d = start;
    for (let i = 0; i < len; i++) {
      contributions.push(day(d, 1));
      d = addDays(d, 1);
    }
  }
  const stats = computeStats(contributions, TODAY);
  assert.equal(stats.topStreaks.length, 5);
  assert.deepEqual(
    stats.topStreaks.map((s) => s.length),
    [6, 5, 4, 3, 2]
  );
});

test('topStreaks tie-break prefers the more recent run', () => {
  const contributions = [
    day('2024-01-01', 1),
    day('2024-01-02', 1), // run A length 2 (older)
    day('2024-03-01', 1),
    day('2024-03-02', 1), // run B length 2 (newer)
  ];
  const stats = computeStats(contributions, TODAY);
  assert.equal(stats.topStreaks[0].start, '2024-03-01');
  assert.equal(stats.topStreaks[1].start, '2024-01-01');
});

test('totals, busiest day, and daily average over the last year', () => {
  const contributions = [
    day(addDays(TODAY, -400), 10), // outside last-year window
    day(addDays(TODAY, -30), 4),
    day(addDays(TODAY, -1), 7),
    day(TODAY, 3),
  ];
  const stats = computeStats(contributions, TODAY);
  assert.equal(stats.totalAllTime, 24);
  assert.equal(stats.totalLastYear, 14);
  assert.deepEqual(stats.busiestDay, { date: addDays(TODAY, -400), count: 10 });
  assert.equal(stats.dailyAverageLastYear, Math.round((14 / 365) * 10) / 10);
});

test('future-dated zero cells (from full weeks) do not affect stats', () => {
  const contributions = [
    day(addDays(TODAY, -1), 1),
    day(TODAY, 1),
    day(addDays(TODAY, 1), 0), // future padding
    day(addDays(TODAY, 2), 0),
  ];
  const stats = computeStats(contributions, TODAY);
  assert.equal(stats.currentStreak.length, 2);
  assert.equal(stats.currentStreak.end, TODAY);
});

test('empty input is handled gracefully', () => {
  const stats = computeStats([], TODAY);
  assert.equal(stats.currentStreak.length, 0);
  assert.equal(stats.longestStreak.length, 0);
  assert.deepEqual(stats.topStreaks, []);
  assert.equal(stats.totalAllTime, 0);
  assert.deepEqual(stats.busiestDay, { date: null, count: 0 });
});

test('computeOngoingStats: an evening in the Americas is not a missed day', () => {
  // 02:00 UTC on the 16th is still the 15th in Los Angeles, with hours to go.
  const contributions = [day('2024-06-13', 1), day('2024-06-14', 1), day('2024-06-15', 0), day('2024-06-16', 0)];
  assert.equal(computeOngoingStats(contributions, new Date('2024-06-16T02:00:00Z')).currentStreak.length, 2);
});

test('computeOngoingStats: contributions made on a later local date count', () => {
  // 20:00 UTC on the 15th is already the 16th in Tokyo.
  const contributions = [day('2024-06-14', 1), day('2024-06-15', 1), day('2024-06-16', 1)];
  assert.equal(computeOngoingStats(contributions, new Date('2024-06-15T20:00:00Z')).currentStreak.length, 3);
});

test('computeOngoingStats: a streak ends once the empty day is over everywhere', () => {
  const contributions = [day('2024-06-14', 1), day('2024-06-15', 0), day('2024-06-16', 0)];
  assert.equal(computeOngoingStats(contributions, new Date('2024-06-16T11:59:00Z')).currentStreak.length, 1);
  assert.equal(computeOngoingStats(contributions, new Date('2024-06-16T12:00:00Z')).currentStreak.length, 0);
});
