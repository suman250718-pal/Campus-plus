import {
  diffCalendarDays,
  formatHumanDate,
  formatMonthTitle,
  formatShortDate,
  getGreeting,
  getLastNDays,
  getWeekdayShort,
  pad2,
  shiftMonthKey,
  toLocalDateKey,
  toMonthKey,
} from './dates.js';
import { parsePastedText } from './parser.js';
import { createSampleData } from './sampleData.js';
import { isSoundEnabled, setSoundEnabled, triggerFeedback } from './feedback.js';
import {
  CATEGORIES,
  PRIORITIES,
  ROUTINE_CATEGORIES,
  createId,
  filterTasks,
  getCategoryBreakdown,
  getCategoryMeta,
  getMonthlyProgressSummary,
  getMonthlyPulseMap,
  getPriorityMeta,
  getScheduleGroups,
  getTodayOverviewStats,
  getWeeklyProgressRows,
  getWeeklySeries,
  isRoutineDoneOnDate,
  isTaskOverdue,
  loadState,
  saveState,
  sortTasks,
  toggleRoutineForDate,
} from './store.js';
import {
  STREAK_MILESTONES,
  computeStreakSummary,
  getMonthlyStudyHeatmap,
  getStreak7DayTracker,
  reconcileStreakForToday,
  recordStudyActivity,
  updateStreakGoal,
} from './streak.js';
import { renderCategoryPieSvg, renderWeeklyChartSvg } from './charts.js';

const THEME_STORAGE_KEY = 'campus_pulse_theme_v1';

const SAMPLE_PASTE_TEXT = `- Submit CS 204 lab report by Friday at 5pm
- Email advisor tomorrow about spring honors credit
* Study for Biology midterm on Dec 15
• Pick up free campus planner at student union soon
- Urgent: pay housing deposit today`;

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatTime12h(hhmm) {
  if (!hhmm) return '';
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${mStr} ${suffix}`;
}

function formatCountdown(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${pad2(m)}:${pad2(s)}`;
}

function getSystemTheme() {
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

function getSavedTheme() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // ignore
  }
  return null;
}

class CampusPulseApp {
  constructor() {
    this.state = loadState();
    this.scheduleShowCompleted = false;
    this.selectedPulseDate = toLocalDateKey();
    this.weeklyProgressOffset = 0; // 0 = This week, -1 = Last week, -2 = 2 wks ago
    this.pasteDraftText = '';
    this.pasteSuggestions = [];
    this.lastFocusedElement = null;
    this.toastTimer = null;

    // Completion & exit animation tracking
    this.justCompletedIds = new Set();
    this.pendingExitingIds = new Set();

    // Study focus timer state
    this.timerPresetMinutes = 30;
    this.timerTotalSeconds = 30 * 60;
    this.timerRemainingSeconds = 30 * 60;
    this.timerRunning = false;
    this.timerInterval = null;

    this.viewRoot = document.getElementById('view-root');
    this.sampleBannerSlot = document.getElementById('sample-banner-slot');
    this.modalBackdrop = document.getElementById('modal-backdrop');
    this.modalTitle = document.getElementById('modal-title');
    this.modalBody = document.getElementById('modal-body');
    this.modalCloseBtn = document.getElementById('modal-close-btn');
    this.toastRegion = document.getElementById('toast-region');
    this.themeToggleBtn = document.getElementById('theme-toggle-btn');
    this.soundToggleBtn = document.getElementById('sound-toggle-btn');
    this.headerStreakBtn = document.getElementById('header-streak-btn');
    this.headerStreakCount = document.getElementById('header-streak-count');
  }

  init() {
    this.applyTheme(getSavedTheme() || getSystemTheme(), false);
    this.syncSoundButton();
    requestAnimationFrame(() => {
      document.documentElement.classList.add('theme-ready');
    });
    this.bindThemeWatcher();
    this.bindGlobalEvents();
    this.startMidnightResetWatcher();
    this.render();
  }

  todayKey() {
    return toLocalDateKey();
  }

  syncSoundButton() {
    if (!this.soundToggleBtn) return;
    const enabled = isSoundEnabled();
    this.soundToggleBtn.classList.toggle('is-muted', !enabled);
    this.soundToggleBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    this.soundToggleBtn.setAttribute(
      'aria-label',
      enabled ? 'Mute soft tactile sounds' : 'Enable soft tactile sounds'
    );
  }

  toggleSound() {
    const next = !isSoundEnabled();
    setSoundEnabled(next);
    this.syncSoundButton();
    if (next) triggerFeedback('toggle');
    this.toast(next ? 'Soft tactile sounds enabled.' : 'Sound muted (haptics still active).');
  }

  pulseTactileElement(el) {
    if (!el || typeof el.classList === 'undefined') return;
    el.classList.remove('haptic-bump');
    // Force reflow so rapid taps replay bump
    void el.offsetWidth;
    el.classList.add('haptic-bump');
    setTimeout(() => el.classList.remove('haptic-bump'), 200);
  }

  applyTheme(theme, persist = true) {
    const resolved = theme === 'dark' ? 'dark' : 'light';
    const root = document.documentElement;
    root.setAttribute('data-theme', resolved);
    root.style.colorScheme = resolved;
    root.style.backgroundColor = resolved === 'dark' ? '#000000' : '#f4f6fc';
    if (this.themeToggleBtn) {
      this.themeToggleBtn.setAttribute('aria-pressed', resolved === 'dark' ? 'true' : 'false');
      this.themeToggleBtn.setAttribute(
        'aria-label',
        resolved === 'dark' ? 'Switch to light theme' : 'Switch to true black dark theme'
      );
    }
    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, resolved);
      } catch {
        // ignore
      }
    }
  }

  toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    this.applyTheme(current === 'dark' ? 'light' : 'dark', true);
    triggerFeedback('toggle');
  }

  bindThemeWatcher() {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e) => {
      if (!getSavedTheme()) {
        this.applyTheme(e.matches ? 'dark' : 'light', false);
      }
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
    }
  }

  commit(mutator) {
    mutator(this.state);
    this.state.lastActiveDate = this.todayKey();
    saveState(this.state);
    this.render();
  }

  toast(message) {
    this.toastRegion.innerHTML = `<div class="toast">${escapeHtml(message)}</div>`;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastRegion.innerHTML = '';
    }, 3400);
  }

  startMidnightResetWatcher() {
    const checkDateRollover = () => {
      const current = this.todayKey();
      if (current !== this.state.lastActiveDate || current !== this.state.streak.lastCheckedDate) {
        this.state.lastActiveDate = current;
        this.state.streak = reconcileStreakForToday(this.state.streak, current);
        this.selectedPulseDate = current;
        saveState(this.state);
        this.render();
        this.toast('New local day — routines and study streak updated.');
      }
    };
    setInterval(checkDateRollover, 30000);
    window.addEventListener('focus', checkDateRollover);
  }

  /* ---------------- Focus Timer ---------------- */

  setTimerPreset(minutes) {
    this.pauseTimer();
    this.timerPresetMinutes = minutes;
    this.timerTotalSeconds = minutes * 60;
    this.timerRemainingSeconds = minutes * 60;
    this.render();
  }

  startTimer() {
    if (this.timerRunning) return;
    if (this.timerRemainingSeconds <= 0) {
      this.timerRemainingSeconds = this.timerTotalSeconds;
    }
    this.timerRunning = true;
    this.timerInterval = setInterval(() => {
      this.timerRemainingSeconds -= 1;
      if (this.timerRemainingSeconds <= 0) {
        this.timerRemainingSeconds = 0;
        this.pauseTimer();
        this.logStudySession(this.timerPresetMinutes, 1, 'Timer complete!');
        this.timerRemainingSeconds = this.timerTotalSeconds;
        return;
      }
      const display = document.getElementById('focus-timer-display');
      if (display) {
        display.textContent = formatCountdown(this.timerRemainingSeconds);
      }
    }, 1000);
    this.render();
  }

  pauseTimer() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    this.timerRunning = false;
  }

  resetTimer() {
    this.pauseTimer();
    this.timerRemainingSeconds = this.timerTotalSeconds;
    this.render();
  }

  completeTimerEarly() {
    const elapsedSec = this.timerTotalSeconds - this.timerRemainingSeconds;
    const elapsedMin = Math.max(1, Math.round(elapsedSec / 60));
    const loggedMinutes = elapsedSec >= 60 ? elapsedMin : this.timerPresetMinutes;
    this.pauseTimer();
    this.timerRemainingSeconds = this.timerTotalSeconds;
    this.logStudySession(loggedMinutes, 1, `Logged ${loggedMinutes}m study session!`);
  }

  logStudySession(minutes, sessions = 1, customMsg = null) {
    const today = this.todayKey();
    const prevMilestone = this.state.streak.pendingMilestone;
    this.commit((s) => {
      s.streak = recordStudyActivity(s.streak, { minutes, sessions }, today);
    });
    const newMilestone = this.state.streak.pendingMilestone;
    if (newMilestone && newMilestone !== prevMilestone) {
      triggerFeedback('milestone');
      this.toast(`Milestone unlocked: ${newMilestone}-day study streak!`);
    } else {
      triggerFeedback('complete');
      this.toast(customMsg || `Logged ${minutes} min of study.`);
    }
  }

  bindGlobalEvents() {
    // Tactile visual + soft sound on interactive touches
    document.addEventListener('pointerdown', (e) => {
      const btn = e.target.closest('button, .chip-btn, .nav-btn, .mobile-nav-btn, .stat-card');
      if (btn && !btn.disabled) {
        this.pulseTactileElement(btn);
        // Avoid double sound when clicking action buttons that fire their own specialized feedback
        if (
          !btn.matches('[data-action="mark-pending-done"]') &&
          !btn.matches('[data-action="delete-task"]') &&
          !btn.matches('[data-action="delete-routine"]') &&
          !btn.matches('[data-action="quick-study-log"]') &&
          !btn.matches('[data-action="timer-complete"]') &&
          btn.id !== 'theme-toggle-btn' &&
          btn.id !== 'sound-toggle-btn'
        ) {
          triggerFeedback('tap');
        }
      }
    });

    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = btn.getAttribute('data-nav');
        this.navigate(view);
      });
    });

    if (this.themeToggleBtn) {
      this.themeToggleBtn.addEventListener('click', () => this.toggleTheme());
    }

    if (this.soundToggleBtn) {
      this.soundToggleBtn.addEventListener('click', () => this.toggleSound());
    }

    if (this.headerStreakBtn) {
      this.headerStreakBtn.addEventListener('click', () => this.navigate('progress'));
    }

    document.getElementById('open-add-task-btn').addEventListener('click', () => {
      this.openTaskModal();
    });

    document.getElementById('open-paste-btn').addEventListener('click', () => {
      this.openPasteModal();
    });

    this.modalCloseBtn.addEventListener('click', () => this.closeModal());
    this.modalBackdrop.addEventListener('click', (e) => {
      if (e.target === this.modalBackdrop) this.closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.modalBackdrop.hidden) {
        this.closeModal();
      }
    });

    this.sampleBannerSlot.addEventListener('click', (e) => {
      if (e.target.closest('[data-action="clear-samples"]')) {
        this.clearSampleData();
      }
    });

    this.viewRoot.addEventListener('click', (e) => this.handleViewClick(e));
    this.viewRoot.addEventListener('change', (e) => this.handleViewChange(e));
    this.viewRoot.addEventListener('input', (e) => this.handleViewInput(e));
    this.viewRoot.addEventListener('submit', (e) => this.handleViewSubmit(e));
  }

  navigate(view, filterPatch = null) {
    this.commit((s) => {
      s.preferences.activeView = view;
      if (filterPatch) {
        s.preferences.taskFilters = { ...s.preferences.taskFilters, ...filterPatch };
      }
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  clearSampleData() {
    triggerFeedback('delete');
    this.commit((s) => {
      s.tasks = s.tasks.filter((t) => !t.isSample);
      s.routines = s.routines.filter((r) => !r.isSample);
      s.sampleDismissed = true;
    });
    this.toast('Sample data cleared. You have a clean slate.');
  }

  restoreSampleData() {
    triggerFeedback('toggle');
    const { tasks, routines } = createSampleData(this.todayKey());
    this.commit((s) => {
      const existingTaskIds = new Set(s.tasks.map((t) => t.id));
      const existingRoutineIds = new Set(s.routines.map((r) => r.id));
      for (const t of tasks) {
        if (!existingTaskIds.has(t.id)) s.tasks.push(t);
      }
      for (const r of routines) {
        if (!existingRoutineIds.has(r.id)) s.routines.push(r);
      }
      s.sampleDismissed = false;
    });
    this.toast('Sample campus week restored.');
  }

  toggleTaskComplete(taskId, { fromPendingCard = false } = {}) {
    const today = this.todayKey();
    const targetTask = this.state.tasks.find((t) => t.id === taskId);
    if (!targetTask) return;
    const willComplete = !targetTask.completed;

    if (willComplete) {
      triggerFeedback('complete');
      this.justCompletedIds.add(taskId);
      setTimeout(() => {
        if (this.justCompletedIds.delete(taskId) && this.state.preferences.activeView === 'tasks') {
          this.render();
        }
      }, 1250);
    } else {
      triggerFeedback('uncomplete');
      this.justCompletedIds.delete(taskId);
    }

    const applyUpdate = () => {
      this.commit((s) => {
        s.tasks = s.tasks.map((t) => {
          if (t.id !== taskId) return t;
          return {
            ...t,
            completed: willComplete,
            completedDate: willComplete ? today : null,
            completedAt: willComplete ? new Date().toISOString() : null,
          };
        });
      });
      this.toast(willComplete ? 'Task completed! Progress updated.' : 'Task marked pending.');
    };

    if (fromPendingCard && willComplete) {
      this.pendingExitingIds.add(taskId);
      const itemEl = this.viewRoot.querySelector(`[data-pending-item="${CSS.escape(taskId)}"]`);
      if (itemEl) itemEl.classList.add('is-exiting');
      setTimeout(() => {
        this.pendingExitingIds.delete(taskId);
        applyUpdate();
      }, 240);
    } else {
      applyUpdate();
    }
  }

  deleteTask(taskId) {
    triggerFeedback('delete');
    this.commit((s) => {
      s.tasks = s.tasks.filter((t) => t.id !== taskId);
    });
    this.toast('Task deleted.');
  }

  handleViewClick(e) {
    const actionEl = e.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.getAttribute('data-action');
    const id = actionEl.getAttribute('data-id');

    switch (action) {
      case 'mark-pending-done':
        if (id) this.toggleTaskComplete(id, { fromPendingCard: true });
        break;
      case 'goto-tasks-filter': {
        const status = actionEl.getAttribute('data-status') || 'active';
        this.navigate('tasks', { status });
        break;
      }
      case 'goto-view': {
        const view = actionEl.getAttribute('data-target') || 'overview';
        this.navigate(view);
        break;
      }
      case 'open-add-task':
        this.openTaskModal();
        break;
      case 'open-paste':
        this.openPasteModal();
        break;
      case 'edit-task': {
        const task = this.state.tasks.find((t) => t.id === id);
        if (task) this.openTaskModal(task);
        break;
      }
      case 'delete-task':
        this.deleteTask(id);
        break;
      case 'restore-samples':
        this.restoreSampleData();
        break;
      case 'clear-samples':
        this.clearSampleData();
        break;
      case 'filter-category-chip': {
        const cat = actionEl.getAttribute('data-category');
        this.commit((s) => {
          s.preferences.taskFilters.category = cat;
        });
        break;
      }
      case 'reset-filters':
        this.commit((s) => {
          s.preferences.taskFilters = { search: '', category: 'all', status: 'active', sort: 'smart' };
        });
        break;
      case 'open-add-routine':
        this.openRoutineModal();
        break;
      case 'edit-routine': {
        const routine = this.state.routines.find((r) => r.id === id);
        if (routine) this.openRoutineModal(routine);
        break;
      }
      case 'delete-routine':
        triggerFeedback('delete');
        this.commit((s) => {
          s.routines = s.routines.filter((r) => r.id !== id);
        });
        this.toast('Routine removed.');
        break;
      case 'pulse-prev-month':
        this.commit((s) => {
          s.preferences.pulseMonth = shiftMonthKey(s.preferences.pulseMonth, -1);
        });
        break;
      case 'pulse-next-month':
        this.commit((s) => {
          s.preferences.pulseMonth = shiftMonthKey(s.preferences.pulseMonth, 1);
        });
        break;
      case 'pulse-this-month':
        this.selectedPulseDate = this.todayKey();
        this.commit((s) => {
          s.preferences.pulseMonth = toMonthKey();
        });
        break;
      case 'select-pulse-day':
        this.selectedPulseDate = actionEl.getAttribute('data-date');
        this.render();
        break;
      case 'pie-scope': {
        const scope = actionEl.getAttribute('data-scope');
        this.commit((s) => {
          s.preferences.pieScope = scope === 'all' ? 'all' : 'active';
        });
        break;
      }
      case 'heatmap-mode': {
        const mode = actionEl.getAttribute('data-mode');
        this.commit((s) => {
          s.preferences.heatmapMode = mode === 'tasks' ? 'tasks' : 'study';
        });
        break;
      }
      case 'weekly-prog-offset': {
        this.weeklyProgressOffset = Number(actionEl.getAttribute('data-offset')) || 0;
        this.render();
        break;
      }
      case 'timer-preset': {
        const mins = Number(actionEl.getAttribute('data-minutes')) || 25;
        this.setTimerPreset(mins);
        break;
      }
      case 'timer-toggle':
        if (this.timerRunning) {
          this.pauseTimer();
          this.render();
        } else {
          this.startTimer();
        }
        break;
      case 'timer-reset':
        this.resetTimer();
        break;
      case 'timer-complete':
        this.completeTimerEarly();
        break;
      case 'quick-study-log': {
        const mins = Number(actionEl.getAttribute('data-minutes')) || 15;
        const sessions = Number(actionEl.getAttribute('data-sessions')) || 1;
        this.logStudySession(mins, sessions);
        break;
      }
      case 'open-goal-modal':
        this.openGoalModal();
        break;
      case 'dismiss-milestone':
        this.commit((s) => {
          s.streak.pendingMilestone = null;
        });
        break;
      default:
        break;
    }
  }

  handleViewChange(e) {
    const target = e.target;
    if (target.matches('[data-toggle-task]')) {
      this.toggleTaskComplete(target.getAttribute('data-toggle-task'));
      return;
    }
    if (target.matches('[data-toggle-routine]')) {
      const id = target.getAttribute('data-toggle-routine');
      const today = this.todayKey();
      const wasDone = isRoutineDoneOnDate(
        this.state.routines.find((r) => r.id === id),
        today
      );
      triggerFeedback(wasDone ? 'uncomplete' : 'complete');
      this.commit((s) => {
        s.routines = toggleRoutineForDate(s.routines, id, today);
      });
      return;
    }
    if (target.matches('[data-filter-field]')) {
      triggerFeedback('toggle');
      const field = target.getAttribute('data-filter-field');
      this.commit((s) => {
        s.preferences.taskFilters[field] = target.value;
      });
      return;
    }
    if (target.id === 'schedule-show-completed') {
      triggerFeedback('toggle');
      this.scheduleShowCompleted = target.checked;
      this.render();
      return;
    }
    if (target.id === 'toggle-sample-charts') {
      triggerFeedback('toggle');
      this.commit((s) => {
        s.preferences.includeSampleInCharts = target.checked;
      });
    }
  }

  handleViewInput(e) {
    const target = e.target;
    if (target.matches('[data-filter-search]')) {
      const caret = target.selectionStart;
      this.state.preferences.taskFilters.search = target.value;
      saveState(this.state);
      this.render();
      const restored = this.viewRoot.querySelector('[data-filter-search]');
      if (restored) {
        restored.focus();
        restored.setSelectionRange(caret, caret);
      }
    }
  }

  handleViewSubmit(e) {
    const form = e.target;
    if (form.id === 'overview-quick-add-form') {
      e.preventDefault();
      const fd = new FormData(form);
      const title = String(fd.get('title') || '').trim();
      if (!title) return;
      const dueDateRaw = String(fd.get('dueDate') || '').trim();
      const newTask = {
        id: createId('task'),
        title,
        category: String(fd.get('category') || 'academic'),
        priority: String(fd.get('priority') || 'medium'),
        dueDate: dueDateRaw || null,
        dueTime: null,
        completed: false,
        completedDate: null,
        completedAt: null,
        sourceText: null,
        notes: '',
        isSample: false,
        dateIsEstimate: false,
        priorityIsEstimate: false,
        createdAt: new Date().toISOString(),
      };
      triggerFeedback('complete');
      this.commit((s) => {
        s.tasks.unshift(newTask);
      });
      this.toast(`Added "${title}"`);
      return;
    }

    if (form.id === 'overview-paste-form') {
      e.preventDefault();
      const text = form.querySelector('textarea')?.value || '';
      this.openPasteModal(text);
    }
  }

  /* ---------------- Modals ---------------- */

  openModal(title, bodyHtml) {
    this.lastFocusedElement = document.activeElement;
    this.modalTitle.textContent = title;
    this.modalBody.innerHTML = bodyHtml;
    this.modalBackdrop.hidden = false;
    const firstInput = this.modalBody.querySelector('input, textarea, select, button');
    if (firstInput) firstInput.focus();
  }

  closeModal() {
    this.modalBackdrop.hidden = true;
    this.modalBody.innerHTML = '';
    if (this.lastFocusedElement && typeof this.lastFocusedElement.focus === 'function') {
      this.lastFocusedElement.focus();
    }
  }

  openGoalModal() {
    const s = this.state.streak;
    const html = `
      <form id="goal-modal-form" class="stack-md">
        <div class="notice-box">
          A day counts toward your study streak when you hit your minimum daily goal.
          Your weekly <strong>Streak Freeze</strong> (1/week) automatically protects your streak if you miss one day.
        </div>

        <div class="form-grid form-grid-2">
          <div class="field">
            <label class="field-label" for="goal-minutes-input">Daily study goal (minutes)</label>
            <input class="input" id="goal-minutes-input" name="dailyGoalMinutes" type="number" min="5" max="600" step="5" required value="${s.dailyGoalMinutes}" />
          </div>
          <div class="field">
            <label class="field-label" for="goal-sessions-input">Daily session goal</label>
            <input class="input" id="goal-sessions-input" name="dailyGoalSessions" type="number" min="1" max="20" required value="${s.dailyGoalSessions}" />
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="goal-mode-select">When does a day count?</label>
          <select class="select" id="goal-mode-select" name="goalMode">
            <option value="either" ${s.goalMode === 'either' ? 'selected' : ''}>Reach minutes OR complete sessions (default)</option>
            <option value="minutes" ${s.goalMode === 'minutes' ? 'selected' : ''}>Reach study minutes target</option>
            <option value="sessions" ${s.goalMode === 'sessions' ? 'selected' : ''}>Complete session target</option>
          </select>
        </div>

        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" id="cancel-goal-modal">Cancel</button>
          <button type="submit" class="btn btn-primary">Save goal</button>
        </div>
      </form>
    `;

    this.openModal('Edit daily study goal', html);
    this.modalBody.querySelector('#cancel-goal-modal').addEventListener('click', () => this.closeModal());
    this.modalBody.querySelector('#goal-modal-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      triggerFeedback('complete');
      this.commit((st) => {
        st.streak = updateStreakGoal(
          st.streak,
          {
            dailyGoalMinutes: fd.get('dailyGoalMinutes'),
            dailyGoalSessions: fd.get('dailyGoalSessions'),
            goalMode: fd.get('goalMode'),
          },
          this.todayKey()
        );
      });
      this.closeModal();
      this.toast('Daily study goal updated.');
    });
  }

  openTaskModal(existingTask = null) {
    const isEdit = Boolean(existingTask);
    const t = existingTask || {
      title: '',
      category: 'academic',
      priority: 'medium',
      dueDate: '',
      dueTime: '',
      notes: '',
    };

    const html = `
      <form id="task-modal-form" class="stack-md">
        <div class="field">
          <label class="field-label" for="modal-task-title">Task title *</label>
          <input class="input" id="modal-task-title" name="title" type="text" required value="${escapeHtml(t.title)}" placeholder="e.g., Submit lab report or email advisor" />
        </div>

        <div class="form-grid form-grid-2">
          <div class="field">
            <label class="field-label" for="modal-task-category">Category</label>
            <select class="select" id="modal-task-category" name="category">
              ${CATEGORIES.map((c) => `<option value="${c.id}" ${t.category === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="modal-task-priority">Priority</label>
            <select class="select" id="modal-task-priority" name="priority">
              ${PRIORITIES.map((p) => `<option value="${p.id}" ${t.priority === p.id ? 'selected' : ''}>${escapeHtml(p.label)}</option>`).join('')}
            </select>
          </div>
        </div>

        <div class="form-grid form-grid-2">
          <div class="field">
            <label class="field-label" for="modal-task-date">Deadline (optional — leave blank if unknown)</label>
            <div style="display:flex;gap:6px;">
              <input class="input" id="modal-task-date" name="dueDate" type="date" value="${escapeHtml(t.dueDate || '')}" />
              <button type="button" class="btn btn-secondary btn-sm" id="clear-modal-date-btn">Clear</button>
            </div>
          </div>
          <div class="field">
            <label class="field-label" for="modal-task-time">Due time (optional)</label>
            <input class="input" id="modal-task-time" name="dueTime" type="time" value="${escapeHtml(t.dueTime || '')}" />
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="modal-task-notes">Notes (optional)</label>
          <textarea class="textarea" id="modal-task-notes" name="notes" placeholder="Room number, Canvas link reminder, or syllabus details...">${escapeHtml(t.notes || '')}</textarea>
        </div>

        ${existingTask?.sourceText ? `<div class="source-quote"><strong>Original pasted text:</strong> ${escapeHtml(existingTask.sourceText)}</div>` : ''}

        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" id="cancel-task-modal">Cancel</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Save changes' : 'Add task'}</button>
        </div>
      </form>
    `;

    this.openModal(isEdit ? 'Edit task' : 'Add a task', html);

    this.modalBody.querySelector('#clear-modal-date-btn').addEventListener('click', () => {
      this.modalBody.querySelector('#modal-task-date').value = '';
    });
    this.modalBody.querySelector('#cancel-task-modal').addEventListener('click', () => this.closeModal());

    this.modalBody.querySelector('#task-modal-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const title = String(fd.get('title') || '').trim();
      if (!title) return;
      const dueDate = String(fd.get('dueDate') || '').trim() || null;
      const dueTime = String(fd.get('dueTime') || '').trim() || null;
      const category = String(fd.get('category') || 'academic');
      const priority = String(fd.get('priority') || 'medium');
      const notes = String(fd.get('notes') || '').trim();

      triggerFeedback('complete');
      if (isEdit) {
        this.commit((s) => {
          s.tasks = s.tasks.map((item) =>
            item.id === existingTask.id
              ? {
                  ...item,
                  title,
                  category,
                  priority,
                  dueDate,
                  dueTime,
                  notes,
                  isSample: false,
                  dateIsEstimate: false,
                  priorityIsEstimate: false,
                }
              : item
          );
        });
        this.toast('Task updated.');
      } else {
        this.commit((s) => {
          s.tasks.unshift({
            id: createId('task'),
            title,
            category,
            priority,
            dueDate,
            dueTime,
            completed: false,
            completedDate: null,
            completedAt: null,
            sourceText: null,
            notes,
            isSample: false,
            dateIsEstimate: false,
            priorityIsEstimate: false,
            createdAt: new Date().toISOString(),
          });
        });
        this.toast(`Added "${title}".`);
      }
      this.closeModal();
    });
  }

  openRoutineModal(existingRoutine = null) {
    const isEdit = Boolean(existingRoutine);
    const r = existingRoutine || { title: '', category: 'study', timeHint: 'Morning' };

    const html = `
      <form id="routine-modal-form" class="stack-md">
        <div class="field">
          <label class="field-label" for="routine-title-input">Routine name *</label>
          <input class="input" id="routine-title-input" name="title" type="text" required value="${escapeHtml(r.title)}" placeholder="e.g., 45-min library review or lunch break" />
        </div>
        <div class="form-grid form-grid-2">
          <div class="field">
            <label class="field-label" for="routine-category-select">Category</label>
            <select class="select" id="routine-category-select" name="category">
              ${ROUTINE_CATEGORIES.map((c) => `<option value="${c.id}" ${r.category === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field-label" for="routine-time-select">Preferred time of day</label>
            <select class="select" id="routine-time-select" name="timeHint">
              ${['Morning', 'Afternoon', 'Evening', 'Anytime'].map((t) => `<option value="${t}" ${r.timeHint === t ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary" id="cancel-routine-modal">Cancel</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Save routine' : 'Add routine'}</button>
        </div>
      </form>
    `;

    this.openModal(isEdit ? 'Edit daily routine' : 'Add daily routine', html);
    this.modalBody.querySelector('#cancel-routine-modal').addEventListener('click', () => this.closeModal());
    this.modalBody.querySelector('#routine-modal-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const title = String(fd.get('title') || '').trim();
      if (!title) return;
      const category = String(fd.get('category') || 'study');
      const timeHint = String(fd.get('timeHint') || 'Anytime');

      triggerFeedback('complete');
      if (isEdit) {
        this.commit((s) => {
          s.routines = s.routines.map((item) =>
            item.id === existingRoutine.id
              ? { ...item, title, category, timeHint, isSample: false }
              : item
          );
        });
        this.toast('Routine updated.');
      } else {
        this.commit((s) => {
          s.routines.push({
            id: createId('routine'),
            title,
            category,
            timeHint,
            isSample: false,
            completedDates: {},
          });
        });
        this.toast(`Added routine "${title}".`);
      }
      this.closeModal();
    });
  }

  openPasteModal(initialText = '') {
    if (initialText) {
      this.pasteDraftText = initialText;
      this.pasteSuggestions = parsePastedText(initialText, this.todayKey());
    } else if (!this.pasteDraftText) {
      this.pasteDraftText = '';
      this.pasteSuggestions = [];
    }

    const renderModalContent = () => {
      const includedCount = this.pasteSuggestions.filter((s) => s.included && s.title.trim()).length;
      const html = `
        <div class="stack-md">
          <div class="notice-box">
            <strong>Local offline parser:</strong> Runs 100% in your browser with no API key or network calls.
            Relative dates (like “Friday”) and priorities are <strong>estimates</strong>. Missing or vague dates (like “soon” or “next week”) stay <strong>unset</strong> for you to review—nothing is guessed.
          </div>

          <div class="field">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <label class="field-label" for="paste-raw-textarea">Paste announcements, syllabus lines, or reminders</label>
              <button type="button" class="btn btn-ghost btn-sm" id="fill-sample-paste-btn">Try sample announcements</button>
            </div>
            <textarea class="textarea" id="paste-raw-textarea" rows="5" placeholder="- Submit lab report by Friday at 5pm&#10;- Email advisor tomorrow&#10;- Read chapter 4 soon">${escapeHtml(this.pasteDraftText)}</textarea>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
              <button type="button" class="btn btn-primary btn-sm" id="run-local-parser-btn">Find reviewable tasks</button>
              ${this.pasteDraftText ? `<button type="button" class="btn btn-secondary btn-sm" id="clear-paste-input-btn">Clear text</button>` : ''}
            </div>
          </div>

          ${
            this.pasteSuggestions.length > 0
              ? `
            <div class="stack-sm">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong>Found ${this.pasteSuggestions.length} item${this.pasteSuggestions.length === 1 ? '' : 's'} — review &amp; edit before adding</strong>
                <span class="muted">${includedCount} selected</span>
              </div>
              ${this.pasteSuggestions
                .map(
                  (sug, idx) => `
                <div class="suggestion-card ${sug.included ? '' : 'is-excluded'}" data-sug-idx="${idx}">
                  <div class="suggestion-top">
                    <span class="task-check-wrap">
                      <input type="checkbox" class="task-check" aria-label="Include suggestion ${idx + 1}" data-sug-include="${idx}" ${sug.included ? 'checked' : ''} />
                    </span>
                    <input type="text" class="input" aria-label="Task title for suggestion ${idx + 1}" data-sug-field="title" data-idx="${idx}" value="${escapeHtml(sug.title)}" />
                    <button type="button" class="icon-btn" aria-label="Remove suggestion ${idx + 1}" data-sug-remove="${idx}">✕</button>
                  </div>

                  <div class="form-grid form-grid-3">
                    <div class="field">
                      <label class="field-label" for="sug-cat-${idx}">Category</label>
                      <select class="select" id="sug-cat-${idx}" data-sug-field="category" data-idx="${idx}">
                        ${CATEGORIES.map((c) => `<option value="${c.id}" ${sug.category === c.id ? 'selected' : ''}>${escapeHtml(c.shortLabel)}</option>`).join('')}
                      </select>
                    </div>

                    <div class="field">
                      <label class="field-label" for="sug-pri-${idx}">
                        Priority
                        ${sug.priorityIsEstimate ? '<span class="badge badge-estimate">Estimated</span>' : ''}
                      </label>
                      <select class="select" id="sug-pri-${idx}" data-sug-field="priority" data-idx="${idx}">
                        ${PRIORITIES.map((p) => `<option value="${p.id}" ${sug.priority === p.id ? 'selected' : ''}>${escapeHtml(p.label)}</option>`).join('')}
                      </select>
                    </div>

                    <div class="field">
                      <label class="field-label" for="sug-date-${idx}">
                        Deadline
                        ${
                          !sug.dueDate
                            ? '<span class="badge badge-estimate">Unset — review</span>'
                            : sug.dateIsEstimate
                            ? '<span class="badge badge-estimate">Estimated</span>'
                            : '<span class="badge badge-today">Matched</span>'
                        }
                      </label>
                      <div style="display:flex;gap:5px;">
                        <input type="date" class="input" id="sug-date-${idx}" data-sug-field="dueDate" data-idx="${idx}" value="${escapeHtml(sug.dueDate || '')}" />
                        ${sug.dueDate ? `<button type="button" class="btn btn-secondary btn-sm" data-sug-clear-date="${idx}" title="Clear deadline">Clear</button>` : ''}
                      </div>
                    </div>
                  </div>

                  <div class="muted" style="font-size:0.78rem;">
                    ${escapeHtml(sug.dateNote)}${sug.dueTime ? ` • Time: ${escapeHtml(formatTime12h(sug.dueTime))}` : ''}
                  </div>
                  <div class="source-quote"><strong>Source:</strong> ${escapeHtml(sug.sourceText)}</div>
                </div>
              `
                )
                .join('')}
            </div>
          `
              : this.pasteDraftText.trim()
              ? `<div class="empty-state"><p>Click <strong>Find reviewable tasks</strong> above to preview tasks from your pasted text.</p></div>`
              : ''
          }

          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" id="close-paste-modal-btn">Cancel</button>
            <button type="button" class="btn btn-primary" id="commit-paste-tasks-btn" ${includedCount === 0 ? 'disabled' : ''}>
              Add ${includedCount} approved task${includedCount === 1 ? '' : 's'}
            </button>
          </div>
        </div>
      `;

      this.modalTitle.textContent = 'Paste announcements & turn into tasks';
      this.modalBody.innerHTML = html;

      const textarea = this.modalBody.querySelector('#paste-raw-textarea');
      textarea.addEventListener('input', () => {
        this.pasteDraftText = textarea.value;
      });

      this.modalBody.querySelector('#fill-sample-paste-btn').addEventListener('click', () => {
        this.pasteDraftText = SAMPLE_PASTE_TEXT;
        this.pasteSuggestions = parsePastedText(this.pasteDraftText, this.todayKey());
        renderModalContent();
      });

      this.modalBody.querySelector('#run-local-parser-btn').addEventListener('click', () => {
        this.pasteDraftText = textarea.value;
        this.pasteSuggestions = parsePastedText(this.pasteDraftText, this.todayKey());
        if (this.pasteSuggestions.length === 0) {
          this.toast('No task lines detected yet — try pasting a sentence or bullet list.');
        }
        renderModalContent();
      });

      const clearBtn = this.modalBody.querySelector('#clear-paste-input-btn');
      if (clearBtn) {
        clearBtn.addEventListener('click', () => {
          this.pasteDraftText = '';
          this.pasteSuggestions = [];
          renderModalContent();
        });
      }

      this.modalBody.querySelectorAll('[data-sug-include]').forEach((cb) => {
        cb.addEventListener('change', () => {
          triggerFeedback('toggle');
          const idx = Number(cb.getAttribute('data-sug-include'));
          this.pasteSuggestions[idx].included = cb.checked;
          renderModalContent();
        });
      });

      this.modalBody.querySelectorAll('[data-sug-field]').forEach((input) => {
        const updateField = () => {
          const idx = Number(input.getAttribute('data-idx'));
          const field = input.getAttribute('data-sug-field');
          if (field === 'dueDate') {
            this.pasteSuggestions[idx].dueDate = input.value || null;
            this.pasteSuggestions[idx].dateIsEstimate = false;
            this.pasteSuggestions[idx].needsDateReview = !input.value;
            this.pasteSuggestions[idx].dateNote = input.value ? 'Set by you' : 'Left unset';
            renderModalContent();
          } else if (field === 'priority') {
            this.pasteSuggestions[idx].priority = input.value;
            this.pasteSuggestions[idx].priorityIsEstimate = false;
            renderModalContent();
          } else {
            this.pasteSuggestions[idx][field] = input.value;
          }
        };
        input.addEventListener('change', updateField);
        if (input.tagName === 'INPUT' && input.type === 'text') {
          input.addEventListener('input', () => {
            const idx = Number(input.getAttribute('data-idx'));
            this.pasteSuggestions[idx].title = input.value;
          });
        }
      });

      this.modalBody.querySelectorAll('[data-sug-clear-date]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-sug-clear-date'));
          this.pasteSuggestions[idx].dueDate = null;
          this.pasteSuggestions[idx].dateIsEstimate = false;
          this.pasteSuggestions[idx].needsDateReview = true;
          this.pasteSuggestions[idx].dateNote = 'Cleared — left unset';
          renderModalContent();
        });
      });

      this.modalBody.querySelectorAll('[data-sug-remove]').forEach((btn) => {
        btn.addEventListener('click', () => {
          triggerFeedback('delete');
          const idx = Number(btn.getAttribute('data-sug-remove'));
          this.pasteSuggestions.splice(idx, 1);
          renderModalContent();
        });
      });

      this.modalBody.querySelector('#close-paste-modal-btn').addEventListener('click', () => this.closeModal());

      this.modalBody.querySelector('#commit-paste-tasks-btn').addEventListener('click', () => {
        const approved = this.pasteSuggestions.filter((s) => s.included && s.title.trim());
        if (approved.length === 0) return;

        const nowIso = new Date().toISOString();
        const newTasks = approved.map((s) => ({
          id: createId('task'),
          title: s.title.trim(),
          category: s.category,
          priority: s.priority,
          dueDate: s.dueDate || null,
          dueTime: s.dueTime || null,
          completed: false,
          completedDate: null,
          completedAt: null,
          sourceText: s.sourceText,
          notes: '',
          isSample: false,
          dateIsEstimate: Boolean(s.dateIsEstimate),
          priorityIsEstimate: Boolean(s.priorityIsEstimate),
          createdAt: nowIso,
        }));

        triggerFeedback('complete');
        this.commit((st) => {
          st.tasks = [...newTasks, ...st.tasks];
        });
        this.pasteDraftText = '';
        this.pasteSuggestions = [];
        this.closeModal();
        this.toast(`Added ${newTasks.length} task${newTasks.length === 1 ? '' : 's'} to your plan.`);
      });
    };

    this.lastFocusedElement = document.activeElement;
    this.modalBackdrop.hidden = false;
    renderModalContent();
    const ta = this.modalBody.querySelector('#paste-raw-textarea');
    if (ta) ta.focus();
  }

  /* ---------------- Renderers ---------------- */

  render() {
    const today = this.todayKey();
    const streakSummary = computeStreakSummary(this.state.streak, today);

    const activeView = this.state.preferences.activeView;
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      if (btn.getAttribute('data-nav') === activeView) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });

    if (this.headerStreakBtn && this.headerStreakCount) {
      this.headerStreakCount.textContent = `${streakSummary.currentStreak}d`;
      this.headerStreakBtn.classList.toggle('is-lit', streakSummary.currentStreak > 0);
      this.headerStreakBtn.setAttribute(
        'aria-label',
        `Study streak: ${streakSummary.currentStreak} ${streakSummary.currentStreak === 1 ? 'day' : 'days'}. Open progress`
      );
      const flameWrap = this.headerStreakBtn.querySelector('.streak-flame-wrap');
      if (flameWrap) {
        flameWrap.classList.toggle('pulse-halo', streakSummary.currentStreak > 0);
      }
    }

    this.renderSampleBanner();

    switch (activeView) {
      case 'tasks':
        this.viewRoot.innerHTML = this.renderTasksView();
        break;
      case 'schedule':
        this.viewRoot.innerHTML = this.renderScheduleView();
        break;
      case 'progress':
        this.viewRoot.innerHTML = this.renderProgressView(streakSummary);
        break;
      case 'routines':
        this.viewRoot.innerHTML = this.renderRoutinesView();
        break;
      case 'overview':
      default:
        this.viewRoot.innerHTML = this.renderOverviewView(streakSummary);
        break;
    }
  }

  renderSampleBanner() {
    const hasSamples =
      this.state.tasks.some((t) => t.isSample) || this.state.routines.some((r) => r.isSample);
    if (!hasSamples) {
      this.sampleBannerSlot.innerHTML = '';
      return;
    }
    this.sampleBannerSlot.innerHTML = `
      <div class="sample-banner glass-surface" role="region" aria-label="Sample data notice">
        <p class="sample-banner-text">
          <strong>Sample campus items loaded:</strong> Items tagged <span class="badge badge-sample">Sample</span> help you explore Campus Pulse. Edit them to make them yours, or clear them anytime.
        </p>
        <button type="button" class="btn btn-secondary btn-sm" data-action="clear-samples">Clear sample data</button>
      </div>
    `;
  }

  renderGoalRingSvg(streakSummary) {
    const r = 30;
    const circ = 2 * Math.PI * r;
    const offset = circ * (1 - streakSummary.progressRatio);
    return `
      <svg class="goal-ring-svg" viewBox="0 0 78 78" role="img" aria-label="Today's study goal progress: ${streakSummary.progressPercent}%">
        <defs>
          <linearGradient id="cpGoalGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#6C5CE7" />
            <stop offset="100%" stop-color="#00D4FF" />
          </linearGradient>
        </defs>
        <circle cx="39" cy="39" r="${r}" fill="none" stroke-width="7" class="goal-ring-track" />
        <circle
          cx="39"
          cy="39"
          r="${r}"
          fill="none"
          stroke-width="7"
          stroke-linecap="round"
          stroke-dasharray="${circ.toFixed(2)}"
          stroke-dashoffset="${offset.toFixed(2)}"
          transform="rotate(-90 39 39)"
          class="goal-ring-fill"
        />
        <text x="39" y="44" text-anchor="middle" class="goal-ring-pct">${streakSummary.progressPercent}%</text>
      </svg>
    `;
  }

  renderStreakCard(streakSummary) {
    const today = this.todayKey();
    const s = this.state.streak;
    const weekDays = getStreak7DayTracker(s, today);
    const ringActive = streakSummary.currentStreak > 0 || streakSummary.goalMetToday;

    return `
      <section class="card" aria-labelledby="streak-card-heading">
        <div class="card-header">
          <div>
            <h2 class="card-title" id="streak-card-heading">Study streak &amp; daily goal</h2>
            <p class="card-subtitle">
              Goal: ${s.dailyGoalMinutes} min or ${s.dailyGoalSessions} session${s.dailyGoalSessions === 1 ? '' : 's'} per day
            </p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-action="open-goal-modal">Edit goal</button>
        </div>

        <div class="streak-hero">
          <div class="streak-flame-ring ${ringActive ? 'pulse-halo' : ''}" aria-label="Current streak: ${streakSummary.currentStreak} days">
            <svg class="icon-flame" viewBox="0 0 24 24" width="26" height="26" fill="none" aria-hidden="true">
              <path d="M12 2.5c.4 3.1-1.7 5-3 6.7-1.4 1.8-2.2 3.4-2.2 5.4A5.2 5.2 0 0 0 12 19.8a5.2 5.2 0 0 0 5.2-5.2c0-2.6-1.4-4.7-3.1-6.5-.4 1.3-1.2 2.1-2.1 2.4.5-2.1.4-5.2 0-8Z" fill="currentColor" />
            </svg>
            <span class="streak-flame-num">${streakSummary.currentStreak}d</span>
          </div>

          <div class="streak-kpis">
            <div class="streak-kpi-box">
              <span class="streak-kpi-val">${streakSummary.currentStreak}</span>
              <span class="streak-kpi-lbl">Current streak</span>
            </div>
            <div class="streak-kpi-box">
              <span class="streak-kpi-val">${streakSummary.longestStreak}</span>
              <span class="streak-kpi-lbl">Longest streak</span>
            </div>
            <div class="streak-kpi-box">
              <span class="streak-kpi-val">${streakSummary.freezesRemaining}/1</span>
              <span class="streak-kpi-lbl">Weekly freeze</span>
            </div>
          </div>

          <div class="goal-ring-wrap">
            ${this.renderGoalRingSvg(streakSummary)}
            <div style="font-size:0.82rem;">
              <div style="font-weight:700;">Today: ${streakSummary.minutesToday}m · ${streakSummary.sessionsToday} ses</div>
              <div class="muted">${streakSummary.goalMetToday ? 'Goal reached today!' : `Need ${Math.max(0, s.dailyGoalMinutes - streakSummary.minutesToday)}m or ${Math.max(0, s.dailyGoalSessions - streakSummary.sessionsToday)} ses`}</div>
            </div>
          </div>
        </div>

        <div class="week-tracker-row" role="list" aria-label="7-day study streak tracker">
          ${weekDays
            .map((d) => {
              const cls = d.qualified ? 'is-qualified' : d.frozen ? 'is-frozen' : '';
              const statusIcon = d.qualified ? '✓' : d.frozen ? '❄' : '·';
              const label = `${formatHumanDate(d.dateKey, today)}: ${d.minutes} minutes, ${d.qualified ? 'goal met' : d.frozen ? 'freeze used' : 'not met'}`;
              return `
                <div class="week-day-pill ${cls} ${d.isToday ? 'is-today' : ''}" role="listitem" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">
                  <span>${escapeHtml(getWeekdayShort(d.dateKey))}</span>
                  <span class="week-day-status">${statusIcon}</span>
                  <span class="muted" style="font-size:0.68rem;">${d.minutes}m</span>
                </div>
              `;
            })
            .join('')}
        </div>

        <div class="milestone-strip" aria-label="Study streak milestones">
          ${STREAK_MILESTONES.map((m) => {
            const unlocked = streakSummary.unlockedMilestones.some((u) => u.days === m.days);
            return `<span class="milestone-chip ${unlocked ? 'is-unlocked' : ''}">${unlocked ? '★' : '○'} ${m.days}d ${escapeHtml(m.badge)}</span>`;
          }).join('')}
        </div>
      </section>
    `;
  }

  renderFocusTimerCard() {
    const presets = [15, 25, 30, 45];
    return `
      <section class="card" aria-labelledby="focus-timer-heading">
        <div class="card-header">
          <div>
            <h2 class="card-title" id="focus-timer-heading">Focus study timer</h2>
            <p class="card-subtitle">Complete a session or quick-log study time</p>
          </div>
        </div>

        <div class="timer-body">
          <div class="timer-ring-shell pulse-halo ${this.timerRunning ? 'is-timer-running' : ''}">
            <span class="timer-display" id="focus-timer-display">${formatCountdown(this.timerRemainingSeconds)}</span>
            <span class="timer-sub">${this.timerRunning ? 'Focus active' : `${this.timerPresetMinutes}m session`}</span>
          </div>

          <div class="timer-presets" role="group" aria-label="Timer duration presets">
            ${presets
              .map(
                (m) => `
              <button
                type="button"
                class="chip-btn"
                data-action="timer-preset"
                data-minutes="${m}"
                aria-pressed="${this.timerPresetMinutes === m}"
              >${m}m</button>
            `
              )
              .join('')}
          </div>

          <div class="timer-controls">
            <button type="button" class="btn btn-primary btn-sm" data-action="timer-toggle">
              ${this.timerRunning ? 'Pause' : 'Start focus'}
            </button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="timer-complete">
              Finish &amp; log
            </button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="timer-reset">Reset</button>
          </div>

          <div class="quick-log-row" aria-label="Quick log study time">
            <button type="button" class="btn btn-secondary btn-sm" data-action="quick-study-log" data-minutes="15" data-sessions="1">+15m study</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="quick-study-log" data-minutes="30" data-sessions="1">+30m (goal)</button>
          </div>
        </div>
      </section>
    `;
  }

  renderTaskRow(task, { compact = false, showStatusBadge = false } = {}) {
    const today = this.todayKey();
    const cat = getCategoryMeta(task.category);
    const pri = getPriorityMeta(task.priority);
    const overdue = isTaskOverdue(task, today);
    const isToday = !task.completed && task.dueDate === today;
    const justCompleted = this.justCompletedIds.has(task.id);

    let dueBadge = '';
    if (task.dueDate) {
      const dateText = `${formatHumanDate(task.dueDate, today)}${task.dueTime ? ` • ${formatTime12h(task.dueTime)}` : ''}`;
      if (overdue) {
        dueBadge = `<span class="badge badge-overdue">Overdue: ${escapeHtml(dateText)}</span>`;
      } else if (isToday) {
        dueBadge = `<span class="badge badge-today">${escapeHtml(dateText)}</span>`;
      } else {
        dueBadge = `<span class="badge badge-neutral">${escapeHtml(dateText)}</span>`;
      }
    } else {
      dueBadge = `<span class="badge badge-neutral">No deadline</span>`;
    }

    const statusBadge = showStatusBadge
      ? task.completed
        ? '<span class="badge badge-status-completed">Completed</span>'
        : '<span class="badge badge-status-pending">Pending</span>'
      : '';

    return `
      <li class="task-row ${overdue ? 'is-overdue' : ''} ${task.completed ? 'is-completed' : ''} ${justCompleted ? 'is-just-completed' : ''}">
        <span class="task-check-wrap">
          <input
            type="checkbox"
            class="task-check"
            data-toggle-task="${escapeHtml(task.id)}"
            aria-label="Mark ${escapeHtml(task.title)} as ${task.completed ? 'pending' : 'completed'}"
            ${task.completed ? 'checked' : ''}
          />
        </span>
        <div class="task-body">
          <div class="task-title-line">
            <span class="task-title">${escapeHtml(task.title)}</span>
            ${task.isSample ? '<span class="badge badge-sample">Sample</span>' : ''}
          </div>
          <div class="task-meta">
            <span class="badge badge-cat-${escapeHtml(cat.id)}">${escapeHtml(cat.shortLabel)}</span>
            ${statusBadge}
            <span class="badge badge-priority-${pri.id}">${escapeHtml(pri.label)}</span>
            ${dueBadge}
            ${task.dateIsEstimate ? '<span class="badge badge-estimate" title="Relative date was estimated by the local parser">Est. date</span>' : ''}
          </div>
          ${!compact && task.notes ? `<p class="task-notes">${escapeHtml(task.notes)}</p>` : ''}
          ${!compact && !task.notes && task.sourceText ? `<p class="task-notes">From: “${escapeHtml(task.sourceText)}”</p>` : ''}
        </div>
        <div class="task-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-action="edit-task" data-id="${escapeHtml(task.id)}" aria-label="Edit ${escapeHtml(task.title)}">Edit</button>
          <button type="button" class="btn btn-danger-ghost btn-sm" data-action="delete-task" data-id="${escapeHtml(task.id)}" aria-label="Delete ${escapeHtml(task.title)}">Delete</button>
        </div>
      </li>
    `;
  }

  renderPendingTasksWindow(pendingTasks) {
    return `
      <section class="card" aria-labelledby="pending-window-heading">
        <div class="card-header">
          <div>
            <h2 class="card-title" id="pending-window-heading">Pending Tasks</h2>
            <p class="card-subtitle">Incomplete tasks left to finish</p>
          </div>
          <span class="badge badge-status-pending">${pendingTasks.length} left</span>
        </div>
        ${
          pendingTasks.length > 0
            ? `
          <div class="pending-list">
            ${pendingTasks
              .slice(0, 6)
              .map((t) => {
                const cat = getCategoryMeta(t.category);
                const dateLabel = t.dueDate
                  ? `${formatHumanDate(t.dueDate, this.todayKey())}${t.dueTime ? ` · ${formatTime12h(t.dueTime)}` : ''}`
                  : 'No deadline set';
                return `
                  <div class="pending-item ${this.pendingExitingIds.has(t.id) ? 'is-exiting' : ''}" data-pending-item="${escapeHtml(t.id)}">
                    <div class="pending-item-info">
                      <div class="pending-item-title">${escapeHtml(t.title)}</div>
                      <div class="pending-item-sub">${escapeHtml(cat.shortLabel)} · ${escapeHtml(dateLabel)}</div>
                    </div>
                    <button
                      type="button"
                      class="mark-done-btn"
                      data-action="mark-pending-done"
                      data-id="${escapeHtml(t.id)}"
                      aria-label="Mark ${escapeHtml(t.title)} done"
                    >Mark Done</button>
                  </div>
                `;
              })
              .join('')}
          </div>
          ${
            pendingTasks.length > 6
              ? `<div style="margin-top:10px;text-align:right;"><button type="button" class="btn btn-ghost btn-sm" data-action="goto-tasks-filter" data-status="active">View all ${pendingTasks.length} pending →</button></div>`
              : ''
          }
        `
            : `
          <div class="empty-state" style="padding:20px 14px;">
            <h3 class="empty-state-title">All caught up!</h3>
            <p style="margin-bottom:0;">No pending tasks left right now.</p>
          </div>
        `
        }
      </section>
    `;
  }

  renderWeeklyAndMonthlyProgressWindows() {
    const today = this.todayKey();
    const { includeSampleInCharts, pulseMonth } = this.state.preferences;
    const weekly = getWeeklyProgressRows(this.state.tasks, this.weeklyProgressOffset, today, includeSampleInCharts);
    const monthly = getMonthlyProgressSummary(this.state.tasks, pulseMonth, today, includeSampleInCharts);

    return `
      <div class="grid-2 grid-2-equal" style="margin-bottom:16px;">
        <!-- Weekly Progress Window -->
        <section class="card" aria-labelledby="weekly-window-heading">
          <div class="card-header">
            <div>
              <h2 class="card-title" id="weekly-window-heading">Weekly Progress</h2>
              <p class="card-subtitle">${escapeHtml(formatShortDate(weekly.startKey))} – ${escapeHtml(formatShortDate(weekly.endKey))} (Mon–Sun)</p>
            </div>
            <div style="display:inline-flex;gap:4px;flex-wrap:wrap;" role="group" aria-label="Select week">
              <button type="button" class="chip-btn" data-action="weekly-prog-offset" data-offset="0" aria-pressed="${this.weeklyProgressOffset === 0}">This wk</button>
              <button type="button" class="chip-btn" data-action="weekly-prog-offset" data-offset="-1" aria-pressed="${this.weeklyProgressOffset === -1}">Last wk</button>
              <button type="button" class="chip-btn" data-action="weekly-prog-offset" data-offset="-2" aria-pressed="${this.weeklyProgressOffset === -2}">2w ago</button>
            </div>
          </div>

          <div class="weekly-prog-list">
            ${weekly.rows
              .map(
                (row) => `
              <div class="weekly-prog-row ${row.isToday ? 'is-today' : ''}">
                <div class="weekly-prog-top">
                  <strong>${escapeHtml(getWeekdayShort(row.dateKey))}, ${escapeHtml(formatShortDate(row.dateKey))}${row.isToday ? ' (Today)' : ''}</strong>
                  <span class="muted">${row.total > 0 ? `${row.completed}/${row.total} tasks · ${row.percent}%` : 'No tasks scheduled'}</span>
                </div>
                <div class="weekly-prog-track" role="progressbar" aria-valuenow="${row.percent}" aria-valuemin="0" aria-valuemax="100" aria-label="${escapeHtml(formatShortDate(row.dateKey))} completion ${row.percent}%">
                  <div class="weekly-prog-fill" style="width:${row.percent}%"></div>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        </section>

        <!-- Monthly Progress Window -->
        <section class="card" aria-labelledby="monthly-window-heading">
          <div class="card-header">
            <div>
              <h2 class="card-title" id="monthly-window-heading">Monthly Progress</h2>
              <p class="card-subtitle">Saved task activity in ${escapeHtml(formatMonthTitle(pulseMonth))}</p>
            </div>
          </div>

          <div class="monthly-mini-grid">
            <div class="monthly-mini-tile is-success">
              <span class="stat-label">Total Completed</span>
              <span class="monthly-mini-val" style="color:var(--success);">${monthly.totalCompleted}</span>
            </div>
            <div class="monthly-mini-tile is-warn">
              <span class="stat-label">Total Pending</span>
              <span class="monthly-mini-val" style="color:var(--warn);">${monthly.totalPending}</span>
            </div>
            <div class="monthly-mini-tile">
              <span class="stat-label">Avg. Daily Completion</span>
              <span class="monthly-mini-val" style="color:var(--accent-ink);">${monthly.avgDailyPercent}%</span>
            </div>
            <div class="monthly-mini-tile is-indigo">
              <span class="stat-label">Best Productive Day</span>
              <span class="monthly-mini-val" style="font-size:1rem;">
                ${
                  monthly.bestDay
                    ? `${escapeHtml(getWeekdayShort(monthly.bestDay.dateKey))}, ${escapeHtml(formatShortDate(monthly.bestDay.dateKey))} (${monthly.bestDay.percent}%)`
                    : 'No tasks done yet'
                }
              </span>
            </div>
          </div>

          <div class="daily-progress-wrap" style="margin-top:0;">
            <div class="daily-progress-head">
              <strong>Overall Completion (${escapeHtml(formatMonthTitle(pulseMonth))})</strong>
              <span class="muted">${monthly.totalCompleted} / ${monthly.totalCombined} tasks (${monthly.overallPercent}%)</span>
            </div>
            <div class="daily-progress-track">
              <div class="daily-progress-fill" style="width:${monthly.overallPercent}%"></div>
            </div>
          </div>

          ${
            monthly.dailyHistory.length > 0
              ? `
            <div class="history-table-wrap">
              <table class="history-table" aria-label="Daily task history">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Completed</th>
                    <th>Productivity</th>
                  </tr>
                </thead>
                <tbody>
                  ${monthly.dailyHistory
                    .slice(0, 6)
                    .map(
                      (row) => `
                    <tr class="${row.isToday ? 'is-today-row' : ''}">
                      <td>${escapeHtml(getWeekdayShort(row.dateKey))}, ${escapeHtml(formatShortDate(row.dateKey))}${row.isToday ? ' · Today' : ''}</td>
                      <td>${row.completed} / ${row.total}</td>
                      <td>${row.percent}%</td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          `
              : `<p class="muted" style="margin:12px 0 0;">Complete or schedule tasks in this month to populate your daily history.</p>`
          }
        </section>
      </div>
    `;
  }

  renderEmptyTasksState(context = 'general') {
    return `
      <div class="empty-state">
        <h3 class="empty-state-title">${context === 'filtered' ? 'No tasks match your filters' : 'Your task list is empty'}</h3>
        <p>${context === 'filtered' ? 'Try clearing your search or switching status filters.' : 'Paste an announcement or syllabus snippet, or add a task manually to build today’s plan.'}</p>
        <div class="empty-actions">
          ${
            context === 'filtered'
              ? '<button type="button" class="btn btn-secondary btn-sm" data-action="reset-filters">Reset filters</button>'
              : `
                <button type="button" class="btn btn-primary btn-sm" data-action="open-paste">Paste announcements</button>
                <button type="button" class="btn btn-secondary btn-sm" data-action="open-add-task">Add task manually</button>
                <button type="button" class="btn btn-ghost btn-sm" data-action="restore-samples">Load sample week</button>
              `
          }
        </div>
      </div>
    `;
  }

  /* -------- 1. Overview -------- */
  renderOverviewView(streakSummary) {
    const today = this.todayKey();
    const overviewStats = getTodayOverviewStats(this.state.tasks, today);
    const activeTasks = overviewStats.pendingTasks;
    const overdueCount = activeTasks.filter((t) => isTaskOverdue(t, today)).length;
    const undatedCount = activeTasks.filter((t) => !t.dueDate).length;

    const routinesTotal = this.state.routines.length;
    const routinesDone = this.state.routines.filter((r) => isRoutineDoneOnDate(r, today)).length;

    const upcomingTasks = activeTasks
      .filter((t) => t.dueDate && (diffCalendarDays(today, t.dueDate) ?? 999) > 0)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, 5);

    const pendingMilestone = this.state.streak.pendingMilestone;
    const milestoneMeta = pendingMilestone ? STREAK_MILESTONES.find((m) => m.days === pendingMilestone) : null;

    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">${escapeHtml(getGreeting())}</h1>
          <p class="page-subtitle">${escapeHtml(formatHumanDate(today, today))} — calm focus for today</p>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" data-action="goto-view" data-target="progress">
          View weekly &amp; monthly progress →
        </button>
      </div>

      ${
        milestoneMeta
          ? `
        <div class="celebration-banner" role="status">
          <div>
            <strong>Milestone reached: ${escapeHtml(milestoneMeta.label)}!</strong>
            <span class="muted">You’ve stayed consistent for ${milestoneMeta.days} days. Keep your rhythm steady.</span>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-action="dismiss-milestone">Celebrate &amp; dismiss</button>
        </div>
      `
          : ''
      }

      ${
        streakSummary.atRiskToday
          ? `
        <div class="risk-banner" role="status">
          <div>
            <strong>Streak at risk today:</strong> Your ${streakSummary.currentStreak}-day study streak needs today’s goal before midnight${streakSummary.freezesRemaining > 0 ? ' (or 1 freeze token will be used)' : ' (0 freezes left)'}.
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="quick-study-log" data-minutes="${this.state.streak.dailyGoalMinutes}" data-sessions="1">
            Log ${this.state.streak.dailyGoalMinutes}m now
          </button>
        </div>
      `
          : ''
      }

      <!-- Today's Overview & Daily Progress Card (Screenshot 1) -->
      <section class="card" style="margin-bottom:16px;" aria-labelledby="today-overview-heading">
        <div class="card-header" style="margin-bottom:12px;">
          <div>
            <h2 class="card-title" id="today-overview-heading">Today’s Overview</h2>
            <p class="card-subtitle">${escapeHtml(formatHumanDate(today, today))} · ${routinesDone}/${routinesTotal} routines checked · ${overdueCount} overdue</p>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-action="goto-tasks-filter" data-status="${overdueCount > 0 ? 'overdue' : 'active'}">
            ${overdueCount > 0 ? `${overdueCount} overdue` : 'All tasks'}
          </button>
        </div>

        <div class="stats-grid" style="margin-bottom:0;" aria-label="Today's summary stats">
          <button type="button" class="stat-card stat-indigo" data-action="goto-tasks-filter" data-status="all">
            <span class="stat-value">${overviewStats.totalActionCount}</span>
            <span class="stat-label">Today’s Action Items</span>
          </button>
          <button type="button" class="stat-card stat-success" data-action="goto-tasks-filter" data-status="completed">
            <span class="stat-value">${overviewStats.completedTodayCount}</span>
            <span class="stat-label">Completed Today</span>
          </button>
          <button type="button" class="stat-card ${overdueCount > 0 ? 'stat-danger' : ''}" data-action="goto-tasks-filter" data-status="active">
            <span class="stat-value">${overviewStats.pendingCount}</span>
            <span class="stat-label">Pending Tasks</span>
          </button>
          <button type="button" class="stat-card stat-cyan" data-action="goto-view" data-target="progress">
            <span class="stat-value">${overviewStats.dailyPercent}%</span>
            <span class="stat-label">Daily Productivity</span>
          </button>
        </div>

        <div class="daily-progress-wrap">
          <div class="daily-progress-head">
            <strong>Daily Progress</strong>
            <span class="muted">${overviewStats.completedTodayCount} / ${overviewStats.totalActionCount} tasks completed (${overviewStats.dailyPercent}%)</span>
          </div>
          <div class="daily-progress-track" role="progressbar" aria-valuenow="${overviewStats.dailyPercent}" aria-valuemin="0" aria-valuemax="100" aria-label="Daily task progress">
            <div class="daily-progress-fill" style="width:${overviewStats.dailyPercent}%"></div>
          </div>
        </div>
      </section>

      <!-- Today's Action Plan (left) + Pending Tasks Window (right) -->
      <div class="grid-2" style="margin-bottom:16px;">
        <div class="stack-md">
          <section class="card" aria-labelledby="priorities-heading">
            <div class="card-header">
              <div>
                <h2 class="card-title" id="priorities-heading">Today’s Action Plan</h2>
                <p class="card-subtitle">Completed tasks stay visible with status &amp; strikethrough</p>
              </div>
              <button type="button" class="btn btn-primary btn-sm" data-action="open-add-task">+ Add Task</button>
            </div>
            ${
              overviewStats.actionPlanTasks.length > 0
                ? `<ul class="task-list">${overviewStats.actionPlanTasks.map((t) => this.renderTaskRow(t, { compact: true, showStatusBadge: true })).join('')}</ul>`
                : this.renderEmptyTasksState('general')
            }
          </section>
        </div>

        <div class="stack-md">
          ${this.renderPendingTasksWindow(overviewStats.pendingTasks)}
        </div>
      </div>

      <!-- Study Streak & Focus Timer -->
      <div class="streak-timer-grid">
        ${this.renderStreakCard(streakSummary)}
        ${this.renderFocusTimerCard()}
      </div>

      <!-- Capture & Upcoming Deadlines -->
      <div class="grid-2" style="margin-bottom:16px;">
        <section class="card" aria-labelledby="paste-box-heading">
          <div class="card-header">
            <div>
              <h2 class="card-title" id="paste-box-heading">Paste campus announcements</h2>
              <p class="card-subtitle">Turn syllabus lines, emails, or notes into reviewable tasks locally</p>
            </div>
          </div>
          <form id="overview-paste-form" class="stack-sm">
            <label class="sr-only" for="overview-paste-textarea">Paste announcements or notes</label>
            <textarea
              id="overview-paste-textarea"
              class="textarea"
              rows="4"
              placeholder="Paste multi-line reminders here, e.g.&#10;- Submit lab report by Friday&#10;- Email advisor tomorrow&#10;- Review reading notes soon"
            ></textarea>
            <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:space-between;align-items:center;">
              <span class="muted" style="font-size:0.78rem;">Offline parser • Unclear dates stay unset</span>
              <button type="submit" class="btn btn-primary btn-sm">Review &amp; parse tasks</button>
            </div>
          </form>
        </section>

        <section class="card" aria-labelledby="quick-add-heading">
          <div class="card-header">
            <div>
              <h2 class="card-title" id="quick-add-heading">Quick task entry</h2>
              <p class="card-subtitle">Saved immediately to your browser</p>
            </div>
          </div>
          <form id="overview-quick-add-form" class="stack-sm">
            <div class="field">
              <label class="field-label" for="quick-title">What needs doing?</label>
              <input class="input" id="quick-title" name="title" type="text" required placeholder="e.g., Turn in financial aid verification" />
            </div>
            <div class="form-grid form-grid-3">
              <div class="field">
                <label class="field-label" for="quick-cat">Category</label>
                <select class="select" id="quick-cat" name="category">
                  ${CATEGORIES.map((c) => `<option value="${c.id}">${escapeHtml(c.shortLabel)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label class="field-label" for="quick-pri">Priority</label>
                <select class="select" id="quick-pri" name="priority">
                  ${PRIORITIES.map((p) => `<option value="${p.id}" ${p.id === 'medium' ? 'selected' : ''}>${escapeHtml(p.label)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label class="field-label" for="quick-date">Due date</label>
                <input class="input" id="quick-date" name="dueDate" type="date" />
              </div>
            </div>
            <div style="display:flex;justify-content:flex-end;">
              <button type="submit" class="btn btn-secondary btn-sm">+ Add to tasks</button>
            </div>
          </form>
        </section>
      </div>

      <section class="card" aria-labelledby="upcoming-heading">
        <div class="card-header">
          <div>
            <h2 class="card-title" id="upcoming-heading">Upcoming deadlines</h2>
            <p class="card-subtitle">
              ${undatedCount > 0 ? `${undatedCount} task${undatedCount === 1 ? '' : 's'} left without a deadline` : 'Explicit deadlines coming up next'}
            </p>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-action="goto-view" data-target="schedule">Full schedule →</button>
        </div>
        ${
          upcomingTasks.length > 0
            ? `<ul class="task-list">${upcomingTasks.map((t) => this.renderTaskRow(t, { compact: true })).join('')}</ul>`
            : `<p class="muted" style="margin:0;">No future dated tasks yet. Add a deadline when one is announced—we never guess dates.</p>`
        }
      </section>
    `;
  }

  /* -------- 2. Tasks -------- */
  renderTasksView() {
    const today = this.todayKey();
    const filters = this.state.preferences.taskFilters;
    let filtered = filterTasks(this.state.tasks, filters, today);

    // Keep newly completed tasks briefly visible with strikethrough animation before filtering out
    if (filters.status === 'active' && this.justCompletedIds.size > 0) {
      const animatingCompleted = this.state.tasks.filter(
        (t) => t.completed && this.justCompletedIds.has(t.id) && !filtered.some((f) => f.id === t.id)
      );
      filtered = [...animatingCompleted, ...filtered];
    }

    const sorted = sortTasks(filtered, filters.sort, today);

    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Tasks</h1>
          <p class="page-subtitle">Search, filter, prioritize, and edit your action plan</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-sm" data-action="open-paste">Paste text</button>
          <button type="button" class="btn btn-primary btn-sm" data-action="open-add-task">+ Add task</button>
        </div>
      </div>

      <section class="card">
        <div class="filter-bar">
          <div class="field">
            <label class="field-label" for="tasks-search-input">Search</label>
            <input
              id="tasks-search-input"
              class="input"
              type="search"
              data-filter-search
              value="${escapeHtml(filters.search)}"
              placeholder="Search titles, notes, or pasted text..."
            />
          </div>

          <div class="field">
            <label class="field-label" for="tasks-status-select">Status</label>
            <select id="tasks-status-select" class="select" data-filter-field="status">
              <option value="active" ${filters.status === 'active' ? 'selected' : ''}>Active</option>
              <option value="overdue" ${filters.status === 'overdue' ? 'selected' : ''}>Overdue</option>
              <option value="unscheduled" ${filters.status === 'unscheduled' ? 'selected' : ''}>No deadline</option>
              <option value="completed" ${filters.status === 'completed' ? 'selected' : ''}>Completed</option>
              <option value="all" ${filters.status === 'all' ? 'selected' : ''}>All tasks</option>
            </select>
          </div>

          <div class="field">
            <label class="field-label" for="tasks-category-select">Category</label>
            <select id="tasks-category-select" class="select" data-filter-field="category">
              <option value="all" ${filters.category === 'all' ? 'selected' : ''}>All categories</option>
              ${CATEGORIES.map((c) => `<option value="${c.id}" ${filters.category === c.id ? 'selected' : ''}>${escapeHtml(c.shortLabel)}</option>`).join('')}
            </select>
          </div>

          <div class="field">
            <label class="field-label" for="tasks-sort-select">Sort by</label>
            <select id="tasks-sort-select" class="select" data-filter-field="sort">
              <option value="smart" ${filters.sort === 'smart' ? 'selected' : ''}>Urgency &amp; deadline</option>
              <option value="dueDate" ${filters.sort === 'dueDate' ? 'selected' : ''}>Soonest deadline</option>
              <option value="newest" ${filters.sort === 'newest' ? 'selected' : ''}>Recently added</option>
            </select>
          </div>
        </div>

        <div class="chip-row" role="group" aria-label="Quick category filter">
          <button type="button" class="chip-btn" data-action="filter-category-chip" data-category="all" aria-pressed="${filters.category === 'all'}">All</button>
          ${CATEGORIES.map(
            (c) =>
              `<button type="button" class="chip-btn" data-action="filter-category-chip" data-category="${c.id}" aria-pressed="${filters.category === c.id}">${escapeHtml(c.shortLabel)}</button>`
          ).join('')}
        </div>

        ${
          sorted.length > 0
            ? `<ul class="task-list">${sorted.map((t) => this.renderTaskRow(t, { showStatusBadge: true })).join('')}</ul>`
            : this.renderEmptyTasksState(this.state.tasks.length === 0 ? 'general' : 'filtered')
        }
      </section>
    `;
  }

  /* -------- 3. Schedule -------- */
  renderScheduleView() {
    const today = this.todayKey();
    const { overdue, dayGroups, unscheduled } = getScheduleGroups(
      this.state.tasks,
      today,
      this.scheduleShowCompleted
    );

    const hasAnything = overdue.length > 0 || dayGroups.length > 0 || unscheduled.length > 0;

    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Schedule</h1>
          <p class="page-subtitle">Deadlines grouped by local calendar day, with overdue items highlighted</p>
        </div>
        <label class="inline-check-label">
          <input type="checkbox" class="task-check" id="schedule-show-completed" ${this.scheduleShowCompleted ? 'checked' : ''} />
          Show completed
        </label>
      </div>

      ${
        !hasAnything
          ? `<section class="card">${this.renderEmptyTasksState('general')}</section>`
          : `
        <div class="stack-md">
          ${
            overdue.length > 0
              ? `
            <section class="schedule-group is-overdue" aria-labelledby="sched-overdue">
              <div class="schedule-group-header">
                <h2 class="schedule-group-title" id="sched-overdue" style="color:var(--danger);">
                  Overdue (${overdue.length})
                </h2>
                <span class="badge badge-overdue">Needs attention</span>
              </div>
              <ul class="task-list">${overdue.map((t) => this.renderTaskRow(t, { compact: true, showStatusBadge: true })).join('')}</ul>
            </section>
          `
              : ''
          }

          ${
            dayGroups.length > 0
              ? dayGroups
                  .map(
                    (grp) => `
              <section class="schedule-group" aria-labelledby="sched-day-${grp.dateKey}">
                <div class="schedule-group-header">
                  <h2 class="schedule-group-title" id="sched-day-${grp.dateKey}">${escapeHtml(formatHumanDate(grp.dateKey, today))}</h2>
                  <span class="badge badge-neutral">${grp.tasks.length} task${grp.tasks.length === 1 ? '' : 's'}</span>
                </div>
                <ul class="task-list">${grp.tasks.map((t) => this.renderTaskRow(t, { compact: true, showStatusBadge: true })).join('')}</ul>
              </section>
            `
                  )
                  .join('')
              : `<section class="card"><p class="muted" style="margin:0;">No upcoming dated tasks scheduled yet.</p></section>`
          }

          ${
            unscheduled.length > 0
              ? `
            <section class="schedule-group" aria-labelledby="sched-unscheduled">
              <div class="schedule-group-header">
                <div>
                  <h2 class="schedule-group-title" id="sched-unscheduled">Unscheduled / No deadline (${unscheduled.length})</h2>
                  <p class="card-subtitle">Tasks without an explicit deadline—click Edit whenever you want to assign a date.</p>
                </div>
              </div>
              <ul class="task-list">${unscheduled.map((t) => this.renderTaskRow(t, { compact: true, showStatusBadge: true })).join('')}</ul>
            </section>
          `
              : ''
          }
        </div>
      `
      }
    `;
  }

  /* -------- 4. Routines -------- */
  renderRoutinesView() {
    const today = this.todayKey();
    const last7 = getLastNDays(7, today);
    const total = this.state.routines.length;
    const done = this.state.routines.filter((r) => isRoutineDoneOnDate(r, today)).length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Daily Routines</h1>
          <p class="page-subtitle">Check-ins for ${escapeHtml(formatHumanDate(today, today))} • Resets automatically by local calendar day (${escapeHtml(today)})</p>
        </div>
        <button type="button" class="btn btn-primary btn-sm" data-action="open-add-routine">+ Add routine</button>
      </div>

      <section class="card stack-md">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong>Today’s check-ins: ${done} of ${total}</strong>
            <span class="muted">${pct}%</span>
          </div>
          <div class="progress-track" role="progressbar" aria-valuenow="${done}" aria-valuemin="0" aria-valuemax="${Math.max(1, total)}" aria-label="Today's routine completion">
            <div class="progress-fill" style="width:${pct}%"></div>
          </div>
        </div>

        ${
          total === 0
            ? `
          <div class="empty-state">
            <h3 class="empty-state-title">No daily routines yet</h3>
            <p>Add steady habits like meals, a 45-minute study block, or checking campus announcements.</p>
            <button type="button" class="btn btn-primary btn-sm" data-action="open-add-routine">Add your first routine</button>
          </div>
        `
            : `
          <div class="stack-sm">
            ${this.state.routines
              .map((r) => {
                const isDoneToday = isRoutineDoneOnDate(r, today);
                const catLabel = ROUTINE_CATEGORIES.find((c) => c.id === r.category)?.label || 'Routine';
                return `
                  <div class="routine-row">
                    <div class="routine-main">
                      <span class="task-check-wrap">
                        <input
                          type="checkbox"
                          class="task-check"
                          data-toggle-routine="${escapeHtml(r.id)}"
                          aria-label="Check in ${escapeHtml(r.title)} for today (${escapeHtml(today)})"
                          ${isDoneToday ? 'checked' : ''}
                        />
                      </span>
                      <div>
                        <div class="task-title-line">
                          <span class="task-title" style="${isDoneToday ? 'text-decoration:line-through;color:var(--ink-muted);' : ''}">${escapeHtml(r.title)}</span>
                          ${r.isSample ? '<span class="badge badge-sample">Sample</span>' : ''}
                        </div>
                        <div class="task-meta">
                          <span class="badge badge-neutral">${escapeHtml(catLabel)}</span>
                          <span class="badge badge-neutral">${escapeHtml(r.timeHint)}</span>
                          <span class="badge ${isDoneToday ? 'badge-status-completed' : 'badge-status-pending'}">${isDoneToday ? 'Completed' : 'Pending'}</span>
                        </div>
                      </div>
                    </div>

                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                      <div class="routine-dots" aria-label="Last 7 days for ${escapeHtml(r.title)}">
                        ${last7
                          .map((dKey) => {
                            const checked = isRoutineDoneOnDate(r, dKey);
                            const isT = dKey === today;
                            const dayChar = getWeekdayShort(dKey).slice(0, 1);
                            return `<span class="routine-dot ${checked ? 'is-done' : ''} ${isT ? 'is-today' : ''}" title="${escapeHtml(formatHumanDate(dKey, today))}: ${checked ? 'Done' : 'Not checked'}">${escapeHtml(dayChar)}</span>`;
                          })
                          .join('')}
                      </div>
                      <button type="button" class="btn btn-ghost btn-sm" data-action="edit-routine" data-id="${escapeHtml(r.id)}">Edit</button>
                      <button type="button" class="btn btn-danger-ghost btn-sm" data-action="delete-routine" data-id="${escapeHtml(r.id)}">Delete</button>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
        }
      </section>
    `;
  }

  /* -------- 5. Progress -------- */
  renderProgressView(streakSummary) {
    const today = this.todayKey();
    const { includeSampleInCharts, pulseMonth, pieScope, heatmapMode } = this.state.preferences;

    const userCompleted = this.state.tasks.filter((t) => !t.isSample && t.completed).length;
    const totalStudyMinutes = Object.values(this.state.streak.dailyLog || {}).reduce(
      (sum, entry) => sum + (entry.minutes || 0),
      0
    );

    const weeklySeries = getWeeklySeries(this.state.tasks, today, includeSampleInCharts);
    const weeklyChart = renderWeeklyChartSvg(weeklySeries, today);

    const studyCells = getMonthlyStudyHeatmap(this.state.streak, pulseMonth);
    const taskCells = getMonthlyPulseMap(this.state.tasks, pulseMonth, includeSampleInCharts);
    const taskCellMap = new Map(taskCells.map((c) => [c.dateKey, c]));

    const selectedDateKey =
      studyCells.find((c) => c.dateKey === this.selectedPulseDate)?.dateKey ||
      studyCells.find((c) => c.dateKey === today)?.dateKey ||
      studyCells[0]?.dateKey;
    const selectedStudy = studyCells.find((c) => c.dateKey === selectedDateKey);
    const selectedTasks = taskCellMap.get(selectedDateKey) || { userCount: 0, sampleCount: 0, total: 0, userTasks: [], sampleTasks: [] };

    const pieBreakdown = getCategoryBreakdown(this.state.tasks, {
      scope: pieScope,
      includeSample: includeSampleInCharts,
    });
    const pieChart = renderCategoryPieSvg(pieBreakdown);

    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Progress &amp; Streaks</h1>
          <p class="page-subtitle">Calculated from your saved study sessions and tasks using local calendar dates</p>
        </div>
        <label class="inline-check-label">
          <input type="checkbox" class="task-check" id="toggle-sample-charts" ${includeSampleInCharts ? 'checked' : ''} />
          Include sample activity in task charts
        </label>
      </div>

      <section class="stats-grid" aria-label="Study streak and recorded activity counts">
        <div class="stat-card stat-indigo">
          <span class="stat-value">${streakSummary.currentStreak}d</span>
          <span class="stat-label">Current study streak</span>
        </div>
        <div class="stat-card stat-cyan">
          <span class="stat-value">${streakSummary.longestStreak}d</span>
          <span class="stat-label">Longest study streak</span>
        </div>
        <div class="stat-card">
          <span class="stat-value">${totalStudyMinutes}m</span>
          <span class="stat-label">Total study time logged</span>
        </div>
        <div class="stat-card stat-success">
          <span class="stat-value">${userCompleted}</span>
          <span class="stat-label">Your completed tasks</span>
        </div>
      </section>

      <div style="margin-bottom:16px;">
        ${this.renderStreakCard(streakSummary)}
      </div>

      <!-- Weekly Progress & Monthly Progress Windows (Screenshot 2) -->
      ${this.renderWeeklyAndMonthlyProgressWindows()}

      ${
        userCompleted === 0
          ? `<div class="notice-box">You haven’t checked off one of your own tasks yet. Complete any personal or pasted task to record your own task completions alongside your study sessions.</div>`
          : ''
      }

      <div class="grid-2 grid-2-equal">
        <section class="card" aria-labelledby="weekly-chart-heading">
          <div class="card-header">
            <div>
              <h2 class="card-title" id="weekly-chart-heading">Weekly completion graph</h2>
              <p class="card-subtitle">Completed tasks per day (last 7 local days)</p>
            </div>
          </div>
          ${weeklyChart.html}
        </section>

        <section class="card" aria-labelledby="pie-chart-heading">
          <div class="card-header">
            <div>
              <h2 class="card-title" id="pie-chart-heading">Task mix by category</h2>
              <p class="card-subtitle">${pieScope === 'active' ? 'Currently active tasks' : 'All saved tasks (active + completed)'}</p>
            </div>
            <div style="display:inline-flex;gap:4px;" role="group" aria-label="Pie chart task scope">
              <button type="button" class="chip-btn" data-action="pie-scope" data-scope="active" aria-pressed="${pieScope === 'active'}">Active</button>
              <button type="button" class="chip-btn" data-action="pie-scope" data-scope="all" aria-pressed="${pieScope === 'all'}">All</button>
            </div>
          </div>
          ${pieChart.html}
        </section>
      </div>

      <section class="card" style="margin-top:16px;" aria-labelledby="pulse-map-heading">
        <div class="pulse-header">
          <div>
            <h2 class="card-title" id="pulse-map-heading">Monthly calendar heatmap — ${escapeHtml(formatMonthTitle(pulseMonth))}</h2>
            <p class="card-subtitle">
              ${heatmapMode === 'study' ? 'Darker color means more study time logged. Select any date to inspect.' : 'Completed tasks per local calendar date. Select any date to inspect.'}
            </p>
          </div>
          <div class="pulse-nav">
            <div style="display:inline-flex;gap:4px;" role="group" aria-label="Heatmap metric">
              <button type="button" class="chip-btn" data-action="heatmap-mode" data-mode="study" aria-pressed="${heatmapMode === 'study'}">Study time</button>
              <button type="button" class="chip-btn" data-action="heatmap-mode" data-mode="tasks" aria-pressed="${heatmapMode === 'tasks'}">Tasks done</button>
            </div>
            <button type="button" class="btn btn-secondary btn-sm" data-action="pulse-prev-month" aria-label="Previous month">‹ Prev</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="pulse-this-month">Today</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="pulse-next-month" aria-label="Next month">Next ›</button>
          </div>
        </div>

        <div class="pulse-weekdays" aria-hidden="true">
          <span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span>
        </div>

        <div class="pulse-grid" role="grid" aria-label="Monthly heatmap for ${escapeHtml(formatMonthTitle(pulseMonth))}">
          ${studyCells
            .map((cell) => {
              const tCell = taskCellMap.get(cell.dateKey) || { userCount: 0, sampleCount: 0, total: 0 };
              let levelClass = '';
              let subText = '';

              if (heatmapMode === 'study') {
                if (cell.heatLevel > 0) levelClass = `level-${cell.heatLevel}`;
                else if (cell.frozen) levelClass = 'is-frozen-cell';
                subText = cell.minutes > 0 ? `${cell.minutes}m` : cell.frozen ? '❄' : '';
              } else {
                if (tCell.userCount >= 3 || (tCell.total >= 3 && tCell.userCount > 0)) levelClass = 'level-4';
                else if (tCell.userCount === 2 || (tCell.total === 2 && tCell.userCount > 0)) levelClass = 'level-3';
                else if (tCell.userCount === 1) levelClass = 'level-1';
                else if (tCell.sampleCount > 0) levelClass = 'is-sample-only';
                subText = tCell.total > 0 ? `${tCell.total}✓` : '';
              }

              const isToday = cell.dateKey === today;
              const isSelected = selectedDateKey === cell.dateKey;
              const ariaText = `${formatHumanDate(cell.dateKey, today)}: ${cell.minutes} min study${cell.frozen ? ' (streak freeze used)' : ''}, ${tCell.userCount} your tasks, ${tCell.sampleCount} sample tasks completed`;

              return `
                <button
                  type="button"
                  class="pulse-cell ${cell.inMonth ? '' : 'is-outside'} ${levelClass} ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}"
                  data-action="select-pulse-day"
                  data-date="${escapeHtml(cell.dateKey)}"
                  aria-label="${escapeHtml(ariaText)}"
                >
                  <span>${cell.dayOfMonth}</span>
                  ${subText ? `<span class="pulse-count">${escapeHtml(subText)}</span>` : ''}
                </button>
              `;
            })
            .join('')}
        </div>

        <div class="chart-legend" style="margin-top:12px;">
          ${
            heatmapMode === 'study'
              ? `
            <span class="legend-item"><span class="legend-swatch" style="background:var(--heat-0);border:1px solid var(--border);"></span>0m</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--heat-1);"></span>1–29m</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--heat-2);"></span>30–59m</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--heat-3);"></span>60–89m</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--heat-4);"></span>90m+</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--cyan-soft);border:1px dashed var(--accent-secondary);"></span>Freeze used</span>
          `
              : `
            <span class="legend-item"><span class="legend-swatch" style="background:var(--heat-0);border:1px solid var(--border);"></span>0 completed</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--heat-1);"></span>1 yours</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--heat-3);"></span>2 yours</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--heat-4);"></span>3+ yours</span>
            <span class="legend-item"><span class="legend-swatch" style="background:var(--sample-bg);border:1px dashed var(--sample-border);"></span>Sample only</span>
          `
          }
        </div>

        ${
          selectedStudy
            ? `
          <div class="pulse-detail" aria-live="polite">
            <strong>${escapeHtml(formatHumanDate(selectedStudy.dateKey, today))}</strong>:
            <span>${selectedStudy.minutes} min study (${selectedStudy.sessions} session${selectedStudy.sessions === 1 ? '' : 's'})${selectedStudy.frozen ? ' • Streak freeze applied' : ''}</span>
            <span class="muted"> · </span>
            ${
              selectedTasks.total === 0
                ? '<span class="muted">No completed tasks recorded on this date.</span>'
                : `<span>${selectedTasks.userCount} task${selectedTasks.userCount === 1 ? '' : 's'} by you${selectedTasks.sampleCount > 0 ? `, ${selectedTasks.sampleCount} sample` : ''}.</span>
                   <ul style="margin:6px 0 0;padding-left:18px;">
                     ${selectedTasks.userTasks.map((t) => `<li>${escapeHtml(t.title)}</li>`).join('')}
                     ${selectedTasks.sampleTasks.map((t) => `<li>${escapeHtml(t.title)} <span class="badge badge-sample">Sample</span></li>`).join('')}
                   </ul>`
            }
          </div>
        `
            : ''
        }
      </section>
    `;
  }
}

const app = new CampusPulseApp();
app.init();
