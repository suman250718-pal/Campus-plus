import test from 'node:test';
import assert from 'node:assert/strict';
import { renderCategoryPieSvg, renderWeeklyChartSvg } from '../src/charts.js';

test('renderWeeklyChartSvg renders empty state when no completions exist', () => {
  const empty = renderWeeklyChartSvg(
    [
      { dateKey: '2026-12-07', userCount: 0, sampleCount: 0, total: 0 },
      { dateKey: '2026-12-08', userCount: 0, sampleCount: 0, total: 0 },
    ],
    '2026-12-08'
  );
  assert.equal(empty.isEmpty, true);
  assert.match(empty.html, /No completed tasks in the last 7 days/);
});

test('renderWeeklyChartSvg renders accessible SVG bars for user and sample completions', () => {
  const res = renderWeeklyChartSvg(
    [
      { dateKey: '2026-12-07', userCount: 0, sampleCount: 1, total: 1 },
      { dateKey: '2026-12-08', userCount: 2, sampleCount: 0, total: 2 },
    ],
    '2026-12-08'
  );
  assert.equal(res.isEmpty, false);
  assert.match(res.html, /<svg/);
  assert.match(res.html, /Your completions \(2\)/);
  assert.match(res.html, /Sample completions \(1\)/);
});

test('renderCategoryPieSvg renders empty state and non-empty accessible SVG donut', () => {
  const empty = renderCategoryPieSvg({ total: 0, slices: [] });
  assert.equal(empty.isEmpty, true);

  const nonEmpty = renderCategoryPieSvg({
    total: 4,
    slices: [
      { id: 'academic', shortLabel: 'Academic', color: '#3b5bdb', count: 3, percent: 75 },
      { id: 'exam', shortLabel: 'Exams', color: '#d9480f', count: 1, percent: 25 },
    ],
  });
  assert.equal(nonEmpty.isEmpty, false);
  assert.match(nonEmpty.html, /<svg/);
  assert.match(nonEmpty.html, /Academic/);
  assert.match(nonEmpty.html, /75%/);
});
