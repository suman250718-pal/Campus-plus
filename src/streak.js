import { addDays, diffCalendarDays, getLastNDays, getMonthGrid, parseLocalDateKey, toLocalDateKey } from './dates.js';

/**
 * Reusable Study Streak & Study Log module.
 * Handles daily study goals, streak freezes (1/week), local-date midnight rollovers,
 * milestone tracking (3, 7, 14, 30, 100 days), and study heatmap data.
 */

export const STREAK_MILESTONES = [
  { days: 3, label: '3-Day Spark', badge: 'Spark' },
  { days: 7, label: '7-Day Rhythm', badge: 'Week' },
  { days: 14, label: '14-Day Focus', badge: 'Fortnight' },
  { days: 30, label: '30-Day Habit', badge: 'Month' },
  { days: 100, label: '100-Day Legend', badge: 'Century' },
];

export const DEFAULT_GOAL_MINUTES = 30;
export const DEFAULT_GOAL_SESSIONS = 1;
export const DEFAULT_FREEZES_PER_WEEK = 1;

/**
 * Return a local Sunday-start week identifier "YYYY-MM-DD" (the Sunday starting that week).
 * Using the Sunday date key avoids ISO week-year edge cases and stays 100% local.
 */
export function getLocalWeekStartKey(dateKey) {
  const d = parseLocalDateKey(dateKey) || new Date();
  const sunday = new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay(), 0, 0, 0, 0);
  return toLocalDateKey(sunday);
}

export function createDefaultStreakState(referenceDate = new Date()) {
  const todayKey = typeof referenceDate === 'string' ? referenceDate : toLocalDateKey(referenceDate);
  return {
    dailyGoalMinutes: DEFAULT_GOAL_MINUTES,
    dailyGoalSessions: DEFAULT_GOAL_SESSIONS,
    goalMode: 'either', // 'either' (minutes OR sessions) | 'minutes' | 'sessions'
    freezesRemaining: DEFAULT_FREEZES_PER_WEEK,
    freezeWeekKey: getLocalWeekStartKey(todayKey),
    dailyLog: {}, // { 'YYYY-MM-DD': { minutes: number, sessions: number, qualified: boolean } }
    frozenDates: {}, // { 'YYYY-MM-DD': true }
    lastCheckedDate: todayKey,
    longestStreak: 0,
    celebratedMilestones: [],
    pendingMilestone: null,
  };
}

export function isGoalMetForEntry(entry, streak) {
  if (!entry) return false;
  const minMet = (entry.minutes || 0) >= (streak.dailyGoalMinutes || DEFAULT_GOAL_MINUTES);
  const sesMet = (entry.sessions || 0) >= (streak.dailyGoalSessions || DEFAULT_GOAL_SESSIONS);
  if (streak.goalMode === 'minutes') return minMet;
  if (streak.goalMode === 'sessions') return sesMet;
  return minMet || sesMet;
}

export function normalizeStreakState(raw, referenceDate = new Date()) {
  const todayKey = typeof referenceDate === 'string' ? referenceDate : toLocalDateKey(referenceDate);
  const defaults = createDefaultStreakState(todayKey);
  if (!raw || typeof raw !== 'object') return defaults;

  const dailyGoalMinutes = clampInt(raw.dailyGoalMinutes, 5, 600, DEFAULT_GOAL_MINUTES);
  const dailyGoalSessions = clampInt(raw.dailyGoalSessions, 1, 20, DEFAULT_GOAL_SESSIONS);
  const goalMode = ['either', 'minutes', 'sessions'].includes(raw.goalMode) ? raw.goalMode : 'either';

  const dailyLog = {};
  if (raw.dailyLog && typeof raw.dailyLog === 'object') {
    for (const [k, v] of Object.entries(raw.dailyLog)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !v || typeof v !== 'object') continue;
      const minutes = Math.max(0, Math.round(Number(v.minutes) || 0));
      const sessions = Math.max(0, Math.round(Number(v.sessions) || 0));
      dailyLog[k] = {
        minutes,
        sessions,
        qualified: Boolean(v.qualified),
      };
    }
  }

  const frozenDates = {};
  if (raw.frozenDates && typeof raw.frozenDates === 'object') {
    for (const [k, v] of Object.entries(raw.frozenDates)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && v) {
        frozenDates[k] = true;
      }
    }
  }

  const celebratedMilestones = Array.isArray(raw.celebratedMilestones)
    ? [...new Set(raw.celebratedMilestones.map(Number).filter((n) => STREAK_MILESTONES.some((m) => m.days === n)))]
    : [];

  const normalized = {
    dailyGoalMinutes,
    dailyGoalSessions,
    goalMode,
    freezesRemaining: clampInt(raw.freezesRemaining, 0, DEFAULT_FREEZES_PER_WEEK, DEFAULT_FREEZES_PER_WEEK),
    freezeWeekKey: /^\d{4}-\d{2}-\d{2}$/.test(raw.freezeWeekKey || '')
      ? raw.freezeWeekKey
      : getLocalWeekStartKey(todayKey),
    dailyLog,
    frozenDates,
    lastCheckedDate: /^\d{4}-\d{2}-\d{2}$/.test(raw.lastCheckedDate || '')
      ? raw.lastCheckedDate
      : todayKey,
    longestStreak: Math.max(0, Math.round(Number(raw.longestStreak) || 0)),
    celebratedMilestones,
    pendingMilestone: STREAK_MILESTONES.some((m) => m.days === raw.pendingMilestone) ? raw.pendingMilestone : null,
  };

  return reconcileStreakForToday(normalized, todayKey);
}

function clampInt(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function isDayQualified(streak, dateKey) {
  return Boolean(streak.dailyLog?.[dateKey]?.qualified);
}

function isDayFrozen(streak, dateKey) {
  return Boolean(streak.frozenDates?.[dateKey]);
}

/**
 * Determine if an unbroken streak reached the day immediately before `dateKey`.
 */
function hasActiveStreakEntering(streak, dateKey) {
  let cursor = addDays(dateKey, -1);
  let steps = 0;
  while (cursor && steps < 3650) {
    if (isDayQualified(streak, cursor)) return true;
    if (isDayFrozen(streak, cursor)) {
      cursor = addDays(cursor, -1);
      steps += 1;
      continue;
    }
    return false;
  }
  return false;
}

/**
 * Reconcile missed days, weekly freeze token replenishment, and longest streak
 * when the local calendar date advances to `todayKey`.
 */
export function reconcileStreakForToday(streak, todayKey = toLocalDateKey()) {
  const next = {
    ...streak,
    dailyLog: { ...(streak.dailyLog || {}) },
    frozenDates: { ...(streak.frozenDates || {}) },
    celebratedMilestones: [...(streak.celebratedMilestones || [])],
  };

  const startKey = next.lastCheckedDate || todayKey;
  const gapDays = diffCalendarDays(startKey, todayKey);

  if (gapDays !== null && gapDays > 0) {
    // Process each day from startKey up to yesterday (todayKey - 1)
    const yesterday = addDays(todayKey, -1);
    const daysToCheck = diffCalendarDays(startKey, yesterday);
    if (daysToCheck !== null && daysToCheck >= 0) {
      const limit = Math.min(daysToCheck, 365);
      for (let i = 0; i <= limit; i += 1) {
        const dayKey = addDays(startKey, i);
        const weekKey = getLocalWeekStartKey(dayKey);
        if (weekKey !== next.freezeWeekKey) {
          next.freezeWeekKey = weekKey;
          next.freezesRemaining = DEFAULT_FREEZES_PER_WEEK;
        }

        if (!isDayQualified(next, dayKey) && !isDayFrozen(next, dayKey)) {
          if (hasActiveStreakEntering(next, dayKey) && next.freezesRemaining > 0) {
            next.frozenDates[dayKey] = true;
            next.freezesRemaining -= 1;
          }
        }
      }
    }
  }

  // Replenish freeze if todayKey starts a new local week
  const todayWeek = getLocalWeekStartKey(todayKey);
  if (todayWeek !== next.freezeWeekKey) {
    next.freezeWeekKey = todayWeek;
    next.freezesRemaining = DEFAULT_FREEZES_PER_WEEK;
  }

  next.lastCheckedDate = todayKey;
  const summary = computeStreakSummary(next, todayKey);
  next.longestStreak = Math.max(next.longestStreak || 0, summary.currentStreak, summary.computedLongest);
  return next;
}

/**
 * Compute current streak, longest streak, today's progress, and risk state
 * strictly from local calendar dates without double-counting any day.
 */
export function computeStreakSummary(streak, todayKey = toLocalDateKey()) {
  const yesterday = addDays(todayKey, -1);
  let qualifiedBeforeToday = 0;
  let cursor = yesterday;
  let guard = 0;

  while (cursor && guard < 3650) {
    if (isDayQualified(streak, cursor)) {
      qualifiedBeforeToday += 1;
      cursor = addDays(cursor, -1);
      guard += 1;
    } else if (isDayFrozen(streak, cursor)) {
      // Freeze preserves the streak across a missed day without inflating the day count
      cursor = addDays(cursor, -1);
      guard += 1;
    } else {
      break;
    }
  }

  const todayEntry = streak.dailyLog?.[todayKey] || { minutes: 0, sessions: 0, qualified: false };
  const goalMetToday = Boolean(todayEntry.qualified) || isGoalMetForEntry(todayEntry, streak);
  const currentStreak = qualifiedBeforeToday + (goalMetToday ? 1 : 0);

  // Also compute historical longest across all recorded dates
  const allDates = [...new Set([
    ...Object.keys(streak.dailyLog || {}),
    ...Object.keys(streak.frozenDates || {}),
  ])].sort();

  let computedLongest = currentStreak;
  if (allDates.length > 0) {
    let run = 0;
    let prevDate = null;
    for (const d of allDates) {
      if (prevDate && diffCalendarDays(prevDate, d) > 1) {
        run = 0;
      }
      if (isDayQualified(streak, d)) {
        run += 1;
        if (run > computedLongest) computedLongest = run;
        prevDate = d;
      } else if (isDayFrozen(streak, d)) {
        // Bridge only if run already active
        prevDate = run > 0 ? d : null;
      } else {
        run = 0;
        prevDate = null;
      }
    }
  }

  const longestStreak = Math.max(streak.longestStreak || 0, computedLongest);
  const minutesToday = todayEntry.minutes || 0;
  const sessionsToday = todayEntry.sessions || 0;

  const minRatio = streak.dailyGoalMinutes > 0 ? Math.min(1, minutesToday / streak.dailyGoalMinutes) : 0;
  const sesRatio = streak.dailyGoalSessions > 0 ? Math.min(1, sessionsToday / streak.dailyGoalSessions) : 0;
  let progressRatio = Math.max(minRatio, sesRatio);
  if (streak.goalMode === 'minutes') progressRatio = minRatio;
  if (streak.goalMode === 'sessions') progressRatio = sesRatio;
  if (goalMetToday) progressRatio = 1;

  const atRiskToday = qualifiedBeforeToday > 0 && !goalMetToday;
  const frozenYesterday = isDayFrozen(streak, yesterday);

  const nextMilestone = STREAK_MILESTONES.find((m) => m.days > currentStreak) || null;
  const unlockedMilestones = STREAK_MILESTONES.filter(
    (m) => longestStreak >= m.days || (streak.celebratedMilestones || []).includes(m.days)
  );

  return {
    currentStreak,
    longestStreak,
    computedLongest,
    qualifiedBeforeToday,
    goalMetToday,
    atRiskToday,
    frozenYesterday,
    minutesToday,
    sessionsToday,
    progressRatio,
    progressPercent: Math.round(progressRatio * 100),
    freezesRemaining: streak.freezesRemaining ?? DEFAULT_FREEZES_PER_WEEK,
    nextMilestone,
    unlockedMilestones,
  };
}

/**
 * Record study minutes and/or sessions on `dateKey` (defaults to today).
 * Ensures the same day is never counted twice toward streak length, and
 * detects newly reached milestones (3, 7, 14, 30, 100).
 */
export function recordStudyActivity(streak, { minutes = 0, sessions = 1 } = {}, dateKey = toLocalDateKey()) {
  const reconciled = reconcileStreakForToday(streak, dateKey);
  const addMin = Math.max(0, Math.round(Number(minutes) || 0));
  const addSes = Math.max(0, Math.round(Number(sessions) || 0));
  if (addMin === 0 && addSes === 0) return reconciled;

  const prev = reconciled.dailyLog[dateKey] || { minutes: 0, sessions: 0, qualified: false };
  const updatedEntry = {
    minutes: prev.minutes + addMin,
    sessions: prev.sessions + addSes,
    qualified: prev.qualified,
  };
  updatedEntry.qualified = prev.qualified || isGoalMetForEntry(updatedEntry, reconciled);

  // If this day was previously marked frozen and the student studied today, remove freeze mark
  const nextFrozen = { ...reconciled.frozenDates };
  if (updatedEntry.qualified && nextFrozen[dateKey]) {
    delete nextFrozen[dateKey];
  }

  const next = {
    ...reconciled,
    dailyLog: {
      ...reconciled.dailyLog,
      [dateKey]: updatedEntry,
    },
    frozenDates: nextFrozen,
  };

  const summary = computeStreakSummary(next, dateKey);
  next.longestStreak = Math.max(next.longestStreak || 0, summary.currentStreak, summary.longestStreak);

  // Check newly crossed milestone
  const celebrated = new Set(next.celebratedMilestones || []);
  let newlyEarned = null;
  for (const m of STREAK_MILESTONES) {
    if (summary.currentStreak >= m.days && !celebrated.has(m.days)) {
      celebrated.add(m.days);
      newlyEarned = m.days;
    }
  }
  next.celebratedMilestones = [...celebrated].sort((a, b) => a - b);
  if (newlyEarned !== null) {
    next.pendingMilestone = newlyEarned;
  }

  return next;
}

/**
 * Update the student's daily goal settings and re-evaluate today's qualification.
 */
export function updateStreakGoal(streak, { dailyGoalMinutes, dailyGoalSessions, goalMode }, todayKey = toLocalDateKey()) {
  const next = {
    ...streak,
    dailyGoalMinutes: clampInt(dailyGoalMinutes, 5, 600, streak.dailyGoalMinutes),
    dailyGoalSessions: clampInt(dailyGoalSessions, 1, 20, streak.dailyGoalSessions),
    goalMode: ['either', 'minutes', 'sessions'].includes(goalMode) ? goalMode : streak.goalMode,
    dailyLog: { ...(streak.dailyLog || {}) },
  };

  const todayEntry = next.dailyLog[todayKey];
  if (todayEntry) {
    const qualifiedNow = todayEntry.qualified || isGoalMetForEntry(todayEntry, next);
    next.dailyLog[todayKey] = { ...todayEntry, qualified: qualifiedNow };
  }

  return reconcileStreakForToday(next, todayKey);
}

/**
 * Return last 7 local calendar days for the weekly streak tracker.
 */
export function getStreak7DayTracker(streak, todayKey = toLocalDateKey()) {
  const days = getLastNDays(7, todayKey);
  return days.map((dateKey) => {
    const entry = streak.dailyLog?.[dateKey] || { minutes: 0, sessions: 0, qualified: false };
    const qualified = Boolean(entry.qualified) || isGoalMetForEntry(entry, streak);
    const frozen = !qualified && isDayFrozen(streak, dateKey);
    return {
      dateKey,
      minutes: entry.minutes || 0,
      sessions: entry.sessions || 0,
      qualified,
      frozen,
      isToday: dateKey === todayKey,
    };
  });
}

/**
 * Return monthly calendar grid enriched with study time, sessions, and streak status.
 * Darker heat level corresponds to more study minutes on that day.
 */
export function getMonthlyStudyHeatmap(streak, monthKey) {
  const grid = getMonthGrid(monthKey);
  return grid.map((cell) => {
    const entry = streak.dailyLog?.[cell.dateKey] || { minutes: 0, sessions: 0, qualified: false };
    const minutes = entry.minutes || 0;
    const sessions = entry.sessions || 0;
    const qualified = Boolean(entry.qualified) || isGoalMetForEntry(entry, streak);
    const frozen = !qualified && isDayFrozen(streak, cell.dateKey);

    let heatLevel = 0;
    if (minutes >= 90) heatLevel = 4;
    else if (minutes >= 60) heatLevel = 3;
    else if (minutes >= 30) heatLevel = 2;
    else if (minutes > 0 || sessions > 0) heatLevel = 1;

    return {
      ...cell,
      minutes,
      sessions,
      qualified,
      frozen,
      heatLevel,
    };
  });
}
