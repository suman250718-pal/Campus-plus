import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STORAGE_KEY,
  filterTasks,
  getCategoryBreakdown,
  getMonthlyProgressSummary,
  getMonthlyPulseMap,
  getScheduleGroups,
  getTodayOverviewStats,
  getWeeklyProgressRows,
  getWeeklySeries,
  isRoutineDoneOnDate,
  loadState,
  saveState,
  sortTasks,
  toggleRoutineForDate,
} from '../src/store.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

test('loadState initializes sample data and persists across saves', () => {
  const storage = createMemoryStorage();
  const initial = loadState(storage, new Date(2026, 11, 8));
  assert.ok(initial.tasks.some((t) => t.isSample));
  assert.ok(initial.routines.some((r) => r.isSample));

  initial.tasks.push({
    id: 'user_1',
    title: 'User task',
    category: 'personal',
    priority: 'high',
    dueDate: '2026-12-08',
    dueTime: null,
    completed: false,
    completedDate: null,
    completedAt: null,
    sourceText: null,
    notes: '',
    isSample: false,
    dateIsEstimate: false,
    priorityIsEstimate: false,
    createdAt: '2026-12-08T00:00:00Z',
  });
  saveState(initial, storage);

  assert.ok(storage.getItem(STORAGE_KEY));
  const reloaded = loadState(storage, new Date(2026, 11, 8));
  assert.ok(reloaded.tasks.some((t) => t.id === 'user_1' && !t.isSample));
});

test('sortTasks places overdue and today urgent tasks ahead of undated/later tasks', () => {
  const today = '2026-12-08';
  const tasks = [
    { id: 'later', title: 'Later', priority: 'high', dueDate: '2026-12-20', completed: false },
    { id: 'undated', title: 'Undated', priority: 'urgent', dueDate: null, completed: false },
    { id: 'today', title: 'Today', priority: 'medium', dueDate: '2026-12-08', completed: false },
    { id: 'overdue', title: 'Overdue', priority: 'low', dueDate: '2026-12-06', completed: false },
  ];
  const sorted = sortTasks(tasks, 'smart', today);
  assert.deepEqual(sorted.map((t) => t.id), ['overdue', 'today', 'later', 'undated']);
});

test('routines reset automatically by local calendar day', () => {
  let routines = [{ id: 'r1', title: 'Study block', category: 'study', timeHint: 'Afternoon', isSample: false, completedDates: {} }];
  routines = toggleRoutineForDate(routines, 'r1', '2026-12-08');
  assert.equal(isRoutineDoneOnDate(routines[0], '2026-12-08'), true);
  assert.equal(isRoutineDoneOnDate(routines[0], '2026-12-09'), false);
});

test('weekly series, pulse map, and category breakdown separate sample vs user tasks', () => {
  const today = '2026-12-08';
  const tasks = [
    { id: 'u1', title: 'User done', category: 'academic', priority: 'medium', dueDate: '2026-12-08', completed: true, completedDate: '2026-12-08', isSample: false },
    { id: 's1', title: 'Sample done', category: 'club', priority: 'low', dueDate: '2026-12-08', completed: true, completedDate: '2026-12-08', isSample: true },
    { id: 'u2', title: 'User active', category: 'exam', priority: 'high', dueDate: '2026-12-10', completed: false, completedDate: null, isSample: false },
  ];

  const seriesWithSample = getWeeklySeries(tasks, today, true);
  const todayBar = seriesWithSample.find((d) => d.dateKey === today);
  assert.equal(todayBar.userCount, 1);
  assert.equal(todayBar.sampleCount, 1);

  const seriesUserOnly = getWeeklySeries(tasks, today, false);
  const todayBarUserOnly = seriesUserOnly.find((d) => d.dateKey === today);
  assert.equal(todayBarUserOnly.userCount, 1);
  assert.equal(todayBarUserOnly.sampleCount, 0);

  const pulse = getMonthlyPulseMap(tasks, '2026-12', true);
  const dec8 = pulse.find((c) => c.dateKey === '2026-12-08');
  assert.equal(dec8.userCount, 1);
  assert.equal(dec8.sampleCount, 1);

  const pieActive = getCategoryBreakdown(tasks, { scope: 'active', includeSample: true });
  assert.equal(pieActive.total, 1);
  assert.equal(pieActive.slices[0].id, 'exam');

  const filteredOverdue = filterTasks(
    [{ id: 'o1', title: 'Late', category: 'admin', completed: false, dueDate: '2026-12-07' }],
    { status: 'overdue', category: 'all', search: '' },
    today
  );
  assert.equal(filteredOverdue.length, 1);

  const sched = getScheduleGroups(
    [
      { id: 'o1', title: 'Late', category: 'admin', priority: 'high', completed: false, dueDate: '2026-12-07' },
      { id: 'd1', title: 'Soon', category: 'exam', priority: 'medium', completed: false, dueDate: '2026-12-09' },
      { id: 'n1', title: 'TBD', category: 'personal', priority: 'low', completed: false, dueDate: null },
    ],
    today
  );
  assert.equal(sched.overdue.length, 1);
  assert.equal(sched.dayGroups.length, 1);
  assert.equal(sched.unscheduled.length, 1);
});

test('today overview stats, weekly progress rows, and monthly progress summary compute accurately', () => {
  const today = '2026-12-20';
  const tasks = [
    { id: 't1', title: 'Done today', category: 'academic', priority: 'high', dueDate: today, completed: true, completedDate: today, completedAt: '2026-12-20T10:00:00Z', isSample: false },
    { id: 't2', title: 'Pending today', category: 'exam', priority: 'urgent', dueDate: today, completed: false, completedDate: null, isSample: false },
    { id: 't3', title: 'Pending Friday', category: 'admin', priority: 'medium', dueDate: '2026-12-18', completed: false, completedDate: null, isSample: false },
  ];

  const todayStats = getTodayOverviewStats(tasks, today);
  assert.equal(todayStats.completedTodayCount, 1);
  assert.equal(todayStats.pendingCount, 2);
  assert.equal(todayStats.totalActionCount, 3);
  assert.equal(todayStats.dailyPercent, 33);
  assert.ok(todayStats.actionPlanTasks.some((t) => t.id === 't1'));

  const weekly = getWeeklyProgressRows(tasks, 0, today, true);
  assert.equal(weekly.rows.length, 7);
  const sun = weekly.rows.find((r) => r.dateKey === today);
  assert.equal(sun.completed, 1);
  assert.equal(sun.total, 2);
  assert.equal(sun.percent, 50);

  const monthly = getMonthlyProgressSummary(tasks, '2026-12', today, true);
  assert.equal(monthly.totalCompleted, 1);
  assert.equal(monthly.totalPending, 2);
  assert.equal(monthly.bestDay.dateKey, today);
  assert.equal(monthly.dailyHistory.length, 2);
});
