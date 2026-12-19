import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeStreakSummary,
  createDefaultStreakState,
  getMonthlyStudyHeatmap,
  getStreak7DayTracker,
  reconcileStreakForToday,
  recordStudyActivity,
  updateStreakGoal,
} from '../src/streak.js';

test('first day starts at 0 streak and reaches 1 when goal is met', () => {
  const today = '2026-12-20';
  let streak = createDefaultStreakState(today);
  let summary = computeStreakSummary(streak, today);

  assert.equal(summary.currentStreak, 0);
  assert.equal(summary.longestStreak, 0);
  assert.equal(summary.goalMetToday, false);
  assert.equal(summary.atRiskToday, false);
  assert.equal(summary.freezesRemaining, 1);

  // Reach 30m goal
  streak = recordStudyActivity(streak, { minutes: 30, sessions: 1 }, today);
  summary = computeStreakSummary(streak, today);
  assert.equal(summary.currentStreak, 1);
  assert.equal(summary.longestStreak, 1);
  assert.equal(summary.goalMetToday, true);
  assert.equal(summary.progressPercent, 100);
});

test('never counts the same day twice across multiple sessions', () => {
  const today = '2026-12-20';
  let streak = createDefaultStreakState(today);
  streak = recordStudyActivity(streak, { minutes: 30, sessions: 1 }, today);
  streak = recordStudyActivity(streak, { minutes: 45, sessions: 1 }, today);
  streak = recordStudyActivity(streak, { minutes: 20, sessions: 1 }, today);

  const summary = computeStreakSummary(streak, today);
  assert.equal(summary.currentStreak, 1);
  assert.equal(summary.minutesToday, 95);
  assert.equal(summary.sessionsToday, 3);
});

test('streak freeze protects a single missed day and breaks when freezes run out', () => {
  let streak = createDefaultStreakState('2026-12-14');
  // Day 1 (Mon) & Day 2 (Tue) qualified
  streak = recordStudyActivity(streak, { minutes: 30, sessions: 1 }, '2026-12-14');
  streak = recordStudyActivity(streak, { minutes: 35, sessions: 1 }, '2026-12-15');
  assert.equal(computeStreakSummary(streak, '2026-12-15').currentStreak, 2);

  // Miss Day 3 (Wed Dec 16), wake up on Thu Dec 17 -> freeze used
  streak = reconcileStreakForToday(streak, '2026-12-17');
  let s17 = computeStreakSummary(streak, '2026-12-17');
  assert.equal(streak.frozenDates['2026-12-16'], true);
  assert.equal(s17.freezesRemaining, 0);
  assert.equal(s17.currentStreak, 2);
  assert.equal(s17.atRiskToday, true);

  // Miss Thu Dec 17 too with 0 freezes left, wake up on Fri Dec 18 -> streak resets to 0
  streak = reconcileStreakForToday(streak, '2026-12-18');
  let s18 = computeStreakSummary(streak, '2026-12-18');
  assert.equal(s18.currentStreak, 0);
  assert.equal(s18.longestStreak, 2);
  assert.equal(s18.atRiskToday, false);
});

test('new week replenishes 1 freeze token and milestones trigger celebration once', () => {
  let streak = createDefaultStreakState('2026-12-14'); // Week starting Sun 2026-12-13
  streak = recordStudyActivity(streak, { minutes: 30, sessions: 1 }, '2026-12-14');
  streak = recordStudyActivity(streak, { minutes: 30, sessions: 1 }, '2026-12-15');
  streak = recordStudyActivity(streak, { minutes: 30, sessions: 1 }, '2026-12-16');

  const s16 = computeStreakSummary(streak, '2026-12-16');
  assert.equal(s16.currentStreak, 3);
  assert.equal(streak.pendingMilestone, 3);
  assert.ok(streak.celebratedMilestones.includes(3));

  // Clear pending milestone and miss Dec 17 -> uses freeze
  streak.pendingMilestone = null;
  streak = reconcileStreakForToday(streak, '2026-12-18');
  assert.equal(streak.freezesRemaining, 0);

  // Study Dec 18 and Dec 19, then roll into next Sunday week (2026-12-20) -> freeze replenished to 1
  streak = recordStudyActivity(streak, { minutes: 30, sessions: 1 }, '2026-12-18');
  streak = recordStudyActivity(streak, { minutes: 30, sessions: 1 }, '2026-12-19');
  streak = reconcileStreakForToday(streak, '2026-12-20');
  assert.equal(streak.freezesRemaining, 1);
  assert.equal(computeStreakSummary(streak, '2026-12-20').currentStreak, 5);
});

test('editable goal, 7-day tracker, and monthly study heatmap reflect logged minutes', () => {
  let streak = createDefaultStreakState('2026-12-20');
  streak = updateStreakGoal(streak, { dailyGoalMinutes: 60, dailyGoalSessions: 2, goalMode: 'minutes' }, '2026-12-20');
  streak = recordStudyActivity(streak, { minutes: 30, sessions: 1 }, '2026-12-20');

  let summary = computeStreakSummary(streak, '2026-12-20');
  assert.equal(summary.goalMetToday, false);
  assert.equal(summary.progressPercent, 50);

  streak = recordStudyActivity(streak, { minutes: 60, sessions: 1 }, '2026-12-20');
  summary = computeStreakSummary(streak, '2026-12-20');
  assert.equal(summary.goalMetToday, true);
  assert.equal(summary.currentStreak, 1);

  const week = getStreak7DayTracker(streak, '2026-12-20');
  assert.equal(week.length, 7);
  assert.equal(week[6].minutes, 90);
  assert.equal(week[6].qualified, true);

  const heatmap = getMonthlyStudyHeatmap(streak, '2026-12');
  const dec20 = heatmap.find((c) => c.dateKey === '2026-12-20');
  assert.equal(dec20.minutes, 90);
  assert.equal(dec20.heatLevel, 4);
});
