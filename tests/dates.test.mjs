import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays,
  diffCalendarDays,
  formatHumanDate,
  getLastNDays,
  getMonthGrid,
  parseLocalDateKey,
  shiftMonthKey,
  toLocalDateKey,
} from '../src/dates.js';

test('toLocalDateKey and parseLocalDateKey roundtrip in local time', () => {
  const d = new Date(2026, 11, 8, 23, 45, 0); // Dec 8, 2026 local 11:45 PM
  const key = toLocalDateKey(d);
  assert.equal(key, '2026-12-08');
  const parsed = parseLocalDateKey(key);
  assert.equal(parsed.getFullYear(), 2026);
  assert.equal(parsed.getMonth(), 11);
  assert.equal(parsed.getDate(), 8);
});

test('parseLocalDateKey rejects invalid calendar dates', () => {
  assert.equal(parseLocalDateKey('2026-02-30'), null);
  assert.equal(parseLocalDateKey('not-a-date'), null);
});

test('addDays and diffCalendarDays stay exact across month/year boundaries', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(diffCalendarDays('2026-12-08', '2026-12-10'), 2);
  assert.equal(diffCalendarDays('2026-12-08', '2026-12-07'), -1);
});

test('formatHumanDate formats relative and standard dates', () => {
  assert.equal(formatHumanDate('2026-12-08', '2026-12-08'), 'Today (Dec 8)');
  assert.equal(formatHumanDate('2026-12-09', '2026-12-08'), 'Tomorrow (Dec 9)');
  assert.equal(formatHumanDate('2026-12-07', '2026-12-08'), 'Yesterday (Dec 7)');
  assert.equal(formatHumanDate(null, '2026-12-08'), 'No deadline');
});

test('getLastNDays returns N consecutive local calendar days ending at endKey', () => {
  const days = getLastNDays(7, '2026-12-08');
  assert.equal(days.length, 7);
  assert.equal(days[0], '2026-12-02');
  assert.equal(days[6], '2026-12-08');
});

test('getMonthGrid and shiftMonthKey produce full week rows', () => {
  const grid = getMonthGrid('2026-12');
  assert.equal(grid.length % 7, 0);
  const inMonth = grid.filter((c) => c.inMonth);
  assert.equal(inMonth.length, 31);
  assert.equal(shiftMonthKey('2026-12', 1), '2027-01');
  assert.equal(shiftMonthKey('2026-01', -1), '2025-12');
});
