import {
  addDays,
  diffCalendarDays,
  getLastNDays,
  getMonthGrid,
  parseLocalDateKey,
  toLocalDateKey,
  toMonthKey,
} from './dates.js';
import { createSampleData } from './sampleData.js';

import { createDefaultStreakState, normalizeStreakState } from './streak.js';

export const STORAGE_KEY = 'campus_pulse_state_v1';

export const CATEGORIES = [
  { id: 'academic', label: 'Assignments & Classes', shortLabel: 'Academic', color: '#6C5CE7' },
  { id: 'exam', label: 'Exams & Quizzes', shortLabel: 'Exams', color: '#FF5E7E' },
  { id: 'admin', label: 'Admin & Forms', shortLabel: 'Admin', color: '#00B8D9' },
  { id: 'club', label: 'Clubs & Events', shortLabel: 'Clubs', color: '#A855F7' },
  { id: 'personal', label: 'Personal & Life', shortLabel: 'Personal', color: '#10B981' },
];

export const PRIORITIES = [
  { id: 'urgent', label: 'Urgent', rank: 0 },
  { id: 'high', label: 'High', rank: 1 },
  { id: 'medium', label: 'Medium', rank: 2 },
  { id: 'low', label: 'Low', rank: 3 },
];

export const ROUTINE_CATEGORIES = [
  { id: 'study', label: 'Study Block' },
  { id: 'wellness', label: 'Meals & Wellness' },
  { id: 'campus', label: 'Campus & Email' },
  { id: 'life', label: 'Daily Life' },
];

const PRIORITY_RANK = Object.fromEntries(PRIORITIES.map((p) => [p.id, p.rank]));

export function getCategoryMeta(id) {
  return CATEGORIES.find((c) => c.id === id) || CATEGORIES[0];
}

export function getPriorityMeta(id) {
  return PRIORITIES.find((p) => p.id === id) || PRIORITIES[2];
}

export function createId(prefix = 'item') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function createInitialState(referenceDate = new Date()) {
  const todayKey = toLocalDateKey(referenceDate);
  const { tasks, routines } = createSampleData(todayKey);
  return {
    version: 1,
    tasks,
    routines,
    streak: createDefaultStreakState(todayKey),
    lastActiveDate: todayKey,
    sampleDismissed: false,
    preferences: {
      activeView: 'overview',
      pulseMonth: toMonthKey(referenceDate),
      includeSampleInCharts: true,
      pieScope: 'active', // 'active' | 'all'
      heatmapMode: 'study', // 'study' | 'tasks'
      taskFilters: {
        search: '',
        category: 'all',
        status: 'active', // 'active' | 'completed' | 'all' | 'overdue' | 'unscheduled'
        sort: 'smart', // 'smart' | 'dueDate' | 'newest'
      },
    },
  };
}

function normalizeTask(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = String(raw.title || '').trim();
  if (!title) return null;
  const completed = Boolean(raw.completed);
  return {
    id: String(raw.id || createId('task')),
    title,
    category: CATEGORIES.some((c) => c.id === raw.category) ? raw.category : 'academic',
    priority: PRIORITIES.some((p) => p.id === raw.priority) ? raw.priority : 'medium',
    dueDate: typeof raw.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.dueDate) ? raw.dueDate : null,
    dueTime: typeof raw.dueTime === 'string' && /^\d{2}:\d{2}$/.test(raw.dueTime) ? raw.dueTime : null,
    completed,
    completedDate: completed && typeof raw.completedDate === 'string' ? raw.completedDate : null,
    completedAt: completed && typeof raw.completedAt === 'string' ? raw.completedAt : null,
    sourceText: typeof raw.sourceText === 'string' ? raw.sourceText : null,
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    isSample: Boolean(raw.isSample),
    dateIsEstimate: Boolean(raw.dateIsEstimate),
    priorityIsEstimate: Boolean(raw.priorityIsEstimate),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
  };
}

function normalizeRoutine(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = String(raw.title || '').trim();
  if (!title) return null;
  const completedDates = {};
  if (raw.completedDates && typeof raw.completedDates === 'object') {
    for (const [k, v] of Object.entries(raw.completedDates)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && v) {
        completedDates[k] = true;
      }
    }
  }
  return {
    id: String(raw.id || createId('routine')),
    title,
    category: ROUTINE_CATEGORIES.some((c) => c.id === raw.category) ? raw.category : 'study',
    timeHint: typeof raw.timeHint === 'string' && raw.timeHint.trim() ? raw.timeHint.trim() : 'Anytime',
    isSample: Boolean(raw.isSample),
    completedDates,
  };
}

export function normalizeState(raw, referenceDate = new Date()) {
  const defaults = createInitialState(referenceDate);
  if (!raw || typeof raw !== 'object') return defaults;

  const todayKey = toLocalDateKey(referenceDate);
  const tasks = Array.isArray(raw.tasks) ? raw.tasks.map(normalizeTask).filter(Boolean) : defaults.tasks;
  const routines = Array.isArray(raw.routines) ? raw.routines.map(normalizeRoutine).filter(Boolean) : defaults.routines;

  const validViews = new Set(['overview', 'tasks', 'schedule', 'progress', 'routines']);
  const prefs = raw.preferences && typeof raw.preferences === 'object' ? raw.preferences : {};
  const filters = prefs.taskFilters && typeof prefs.taskFilters === 'object' ? prefs.taskFilters : {};

  return {
    version: 1,
    tasks,
    routines,
    streak: normalizeStreakState(raw.streak, todayKey),
    lastActiveDate: todayKey,
    sampleDismissed: Boolean(raw.sampleDismissed),
    preferences: {
      activeView: validViews.has(prefs.activeView) ? prefs.activeView : 'overview',
      pulseMonth: /^\d{4}-\d{2}$/.test(prefs.pulseMonth || '') ? prefs.pulseMonth : toMonthKey(referenceDate),
      includeSampleInCharts: prefs.includeSampleInCharts !== undefined ? Boolean(prefs.includeSampleInCharts) : true,
      pieScope: prefs.pieScope === 'all' ? 'all' : 'active',
      heatmapMode: prefs.heatmapMode === 'tasks' ? 'tasks' : 'study',
      taskFilters: {
        search: typeof filters.search === 'string' ? filters.search : '',
        category: typeof filters.category === 'string' ? filters.category : 'all',
        status: typeof filters.status === 'string' ? filters.status : 'active',
        sort: typeof filters.sort === 'string' ? filters.sort : 'smart',
      },
    },
  };
}

export function loadState(storage = globalThis.localStorage, referenceDate = new Date()) {
  try {
    if (!storage) return createInitialState(referenceDate);
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState(referenceDate);
    const parsed = JSON.parse(raw);
    return normalizeState(parsed, referenceDate);
  } catch {
    return createInitialState(referenceDate);
  }
}

export function saveState(state, storage = globalThis.localStorage) {
  try {
    if (!storage) return;
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota or storage restriction errors cleanly
  }
}

/**
 * Compute urgency score for a task based on deadline proximity and priority.
 * Lower score = higher priority in the action plan.
 */
export function getTaskUrgencyScore(task, todayKey = toLocalDateKey()) {
  const basePriority = PRIORITY_RANK[task.priority] ?? 2;
  if (task.completed) return 1000 + basePriority;

  if (!task.dueDate) {
    // Tasks without a deadline sort after urgent/soon dated tasks, ordered by priority
    return 50 + basePriority * 5;
  }

  const days = diffCalendarDays(todayKey, task.dueDate);
  if (days !== null && days < 0) {
    // Overdue: always at the very top, ordered by priority then how overdue
    return -100 + basePriority * 5 + Math.max(days, -30) * 0.1;
  }
  if (days === 0) {
    // Due today
    return -20 + basePriority * 4;
  }
  if (days === 1) {
    // Due tomorrow
    return 0 + basePriority * 4;
  }
  if (days <= 7) {
    return 10 + days * 2 + basePriority * 3;
  }
  return 30 + Math.min(days, 60) + basePriority * 3;
}

export function sortTasks(tasks, sortMode = 'smart', todayKey = toLocalDateKey()) {
  const list = [...tasks];
  list.sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;

    if (sortMode === 'dueDate') {
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
        return a.dueDate.localeCompare(b.dueDate);
      }
      if (a.dueDate && !b.dueDate) return -1;
      if (!a.dueDate && b.dueDate) return 1;
      return (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2);
    }

    if (sortMode === 'newest') {
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    }

    // Default 'smart': urgency + deadline + priority
    const scoreA = getTaskUrgencyScore(a, todayKey);
    const scoreB = getTaskUrgencyScore(b, todayKey);
    if (scoreA !== scoreB) return scoreA - scoreB;
    if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
      return a.dueDate.localeCompare(b.dueDate);
    }
    return (a.title || '').localeCompare(b.title || '');
  });
  return list;
}

export function filterTasks(tasks, filters, todayKey = toLocalDateKey()) {
  const search = (filters.search || '').trim().toLowerCase();
  const category = filters.category || 'all';
  const status = filters.status || 'active';

  return tasks.filter((task) => {
    if (category !== 'all' && task.category !== category) return false;

    if (status === 'active' && task.completed) return false;
    if (status === 'completed' && !task.completed) return false;
    if (status === 'overdue') {
      if (task.completed || !task.dueDate) return false;
      const diff = diffCalendarDays(todayKey, task.dueDate);
      if (diff === null || diff >= 0) return false;
    }
    if (status === 'unscheduled') {
      if (task.completed || task.dueDate !== null) return false;
    }

    if (search) {
      const haystack = `${task.title} ${task.notes || ''} ${task.sourceText || ''}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }

    return true;
  });
}

export function isTaskOverdue(task, todayKey = toLocalDateKey()) {
  if (task.completed || !task.dueDate) return false;
  const diff = diffCalendarDays(todayKey, task.dueDate);
  return diff !== null && diff < 0;
}

/**
 * Group incomplete tasks for Schedule view: overdue, dated days, and unscheduled.
 */
export function getScheduleGroups(tasks, todayKey = toLocalDateKey(), includeCompleted = false) {
  const visible = tasks.filter((t) => (includeCompleted ? true : !t.completed));
  const overdue = [];
  const byDate = new Map();
  const unscheduled = [];

  for (const task of visible) {
    if (!task.dueDate) {
      unscheduled.push(task);
      continue;
    }
    const diff = diffCalendarDays(todayKey, task.dueDate);
    if (!task.completed && diff !== null && diff < 0) {
      overdue.push(task);
      continue;
    }
    if (!byDate.has(task.dueDate)) byDate.set(task.dueDate, []);
    byDate.get(task.dueDate).push(task);
  }

  overdue.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2));
  const sortedDates = [...byDate.keys()].sort((a, b) => a.localeCompare(b));
  const dayGroups = sortedDates.map((dateKey) => ({
    dateKey,
    tasks: sortTasks(byDate.get(dateKey), 'smart', todayKey),
  }));

  return {
    overdue,
    dayGroups,
    unscheduled: sortTasks(unscheduled, 'smart', todayKey),
  };
}

/**
 * Toggle routine check-in for a specific local calendar date key.
 */
export function isRoutineDoneOnDate(routine, dateKey = toLocalDateKey()) {
  return Boolean(routine?.completedDates?.[dateKey]);
}

export function toggleRoutineForDate(routines, routineId, dateKey = toLocalDateKey()) {
  return routines.map((routine) => {
    if (routine.id !== routineId) return routine;
    const nextDates = { ...(routine.completedDates || {}) };
    if (nextDates[dateKey]) {
      delete nextDates[dateKey];
    } else {
      nextDates[dateKey] = true;
    }
    return { ...routine, completedDates: nextDates };
  });
}

/**
 * Weekly progress series for the last 7 local calendar days.
 * Separates student-recorded completions from sample completions.
 */
export function getWeeklySeries(tasks, todayKey = toLocalDateKey(), includeSample = true) {
  const days = getLastNDays(7, todayKey);
  return days.map((dateKey) => {
    let userCount = 0;
    let sampleCount = 0;
    for (const task of tasks) {
      if (!task.completed || task.completedDate !== dateKey) continue;
      if (task.isSample) {
        if (includeSample) sampleCount += 1;
      } else {
        userCount += 1;
      }
    }
    return {
      dateKey,
      userCount,
      sampleCount,
      total: userCount + sampleCount,
    };
  });
}

/**
 * Monthly pulse map data for a given YYYY-MM month key.
 */
export function getMonthlyPulseMap(tasks, monthKey, includeSample = true) {
  const grid = getMonthGrid(monthKey);
  const completedByDate = new Map();

  for (const task of tasks) {
    if (!task.completed || !task.completedDate) continue;
    if (task.isSample && !includeSample) continue;
    if (!completedByDate.has(task.completedDate)) {
      completedByDate.set(task.completedDate, { userTasks: [], sampleTasks: [] });
    }
    const bucket = completedByDate.get(task.completedDate);
    if (task.isSample) bucket.sampleTasks.push(task);
    else bucket.userTasks.push(task);
  }

  return grid.map((cell) => {
    const entry = completedByDate.get(cell.dateKey) || { userTasks: [], sampleTasks: [] };
    const userCount = entry.userTasks.length;
    const sampleCount = entry.sampleTasks.length;
    const total = userCount + sampleCount;
    return {
      ...cell,
      userCount,
      sampleCount,
      total,
      userTasks: entry.userTasks,
      sampleTasks: entry.sampleTasks,
    };
  });
}

/**
 * Category breakdown for pie chart.
 */
export function getCategoryBreakdown(tasks, { scope = 'active', includeSample = true } = {}) {
  const filtered = tasks.filter((task) => {
    if (!includeSample && task.isSample) return false;
    if (scope === 'active' && task.completed) return false;
    return true;
  });

  const total = filtered.length;
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c.id, { user: 0, sample: 0, total: 0 }]));

  for (const task of filtered) {
    const bucket = counts[task.category] || counts.academic;
    if (task.isSample) bucket.sample += 1;
    else bucket.user += 1;
    bucket.total += 1;
  }

  const slices = CATEGORIES.map((cat) => {
    const c = counts[cat.id];
    const pct = total > 0 ? Math.round((c.total / total) * 100) : 0;
    return {
      ...cat,
      count: c.total,
      userCount: c.user,
      sampleCount: c.sample,
      percent: pct,
    };
  }).filter((s) => s.count > 0);

  return { total, slices };
}

/**
 * Compute Today's Overview & Remaining/Pending Tasks data.
 * Completed-today tasks remain visible in Today's Action Plan rather than disappearing.
 */
export function getTodayOverviewStats(tasks, todayKey = toLocalDateKey()) {
  const activeAll = sortTasks(
    tasks.filter((t) => !t.completed),
    'smart',
    todayKey
  );
  const completedToday = tasks
    .filter((t) => t.completed && t.completedDate === todayKey)
    .sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));

  const totalActionCount = activeAll.length + completedToday.length;
  const completedTodayCount = completedToday.length;
  const pendingCount = activeAll.length;
  const dailyPercent = totalActionCount > 0 ? Math.round((completedTodayCount / totalActionCount) * 100) : 0;

  // Keep active tasks first (or preserve a calm mixed list: active priority tasks + completed today)
  const actionPlanTasks = [...activeAll.slice(0, 6), ...completedToday];

  return {
    actionPlanTasks,
    pendingTasks: activeAll,
    completedToday,
    totalActionCount,
    completedTodayCount,
    pendingCount,
    dailyPercent,
  };
}

/**
 * Compute Mon-Sun Weekly Progress rows from real task data.
 * weekOffset: 0 = current Mon-Sun week, -1 = previous week, etc.
 */
export function getWeeklyProgressRows(tasks, weekOffset = 0, todayKey = toLocalDateKey(), includeSample = true) {
  const ref = parseLocalDateKey(todayKey) || new Date();
  // Convert JS Sun=0..Sat=6 to Mon=0..Sun=6
  const mondayShift = (ref.getDay() + 6) % 7;
  const mondayKey = addDays(todayKey, -mondayShift + weekOffset * 7);
  const days = [];
  for (let i = 0; i < 7; i += 1) {
    days.push(addDays(mondayKey, i));
  }

  const visible = tasks.filter((t) => includeSample || !t.isSample);
  const rows = days.map((dateKey) => {
    const dayTasks = visible.filter((t) => {
      if (t.completed && t.completedDate === dateKey) return true;
      if (t.dueDate === dateKey) return true;
      return false;
    });
    const completed = dayTasks.filter((t) => t.completed).length;
    const total = dayTasks.length;
    const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
    return {
      dateKey,
      completed,
      total,
      percent,
      isToday: dateKey === todayKey,
    };
  });

  return {
    startKey: days[0],
    endKey: days[6],
    rows,
  };
}

/**
 * Compute Monthly Progress summary & daily history table from real saved tasks.
 */
export function getMonthlyProgressSummary(tasks, monthKey = toMonthKey(), todayKey = toLocalDateKey(), includeSample = true) {
  const visible = tasks.filter((t) => includeSample || !t.isSample);
  const monthCompleted = visible.filter(
    (t) => t.completed && (t.completedDate?.startsWith(monthKey) || t.dueDate?.startsWith(monthKey))
  );
  const totalCompleted = monthCompleted.length;
  const totalPending = visible.filter((t) => !t.completed).length;

  const grid = getMonthGrid(monthKey).filter((c) => c.inMonth);
  const dailyHistory = [];
  let bestDay = null;
  let pctSum = 0;
  let activeDays = 0;

  for (const cell of grid) {
    const dayTasks = visible.filter(
      (t) => (t.completed && t.completedDate === cell.dateKey) || t.dueDate === cell.dateKey
    );
    if (dayTasks.length === 0) continue;

    const completed = dayTasks.filter((t) => t.completed).length;
    const total = dayTasks.length;
    const percent = Math.round((completed / total) * 100);
    pctSum += percent;
    activeDays += 1;

    const row = {
      dateKey: cell.dateKey,
      completed,
      total,
      percent,
      isToday: cell.dateKey === todayKey,
    };
    dailyHistory.push(row);

    if (
      completed > 0 &&
      (!bestDay || completed > bestDay.completed || (completed === bestDay.completed && percent > bestDay.percent))
    ) {
      bestDay = row;
    }
  }

  const totalCombined = totalCompleted + totalPending;
  const overallPercent = totalCombined > 0 ? Math.round((totalCompleted / totalCombined) * 100) : 0;
  const avgDailyPercent = activeDays > 0 ? Math.round(pctSum / activeDays) : 0;

  return {
    totalCompleted,
    totalPending,
    totalCombined,
    overallPercent,
    avgDailyPercent,
    bestDay,
    dailyHistory: dailyHistory.sort((a, b) => b.dateKey.localeCompare(a.dateKey)),
  };
}
