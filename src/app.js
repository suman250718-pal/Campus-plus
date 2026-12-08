import {
  diffCalendarDays,
  formatHumanDate,
  formatMonthTitle,
  getGreeting,
  getLastNDays,
  getWeekdayShort,
  shiftMonthKey,
  toLocalDateKey,
  toMonthKey,
} from './dates.js';
import { parsePastedText } from './parser.js';
import { createSampleData } from './sampleData.js';
import {
  CATEGORIES,
  PRIORITIES,
  ROUTINE_CATEGORIES,
  createId,
  filterTasks,
  getCategoryBreakdown,
  getCategoryMeta,
  getMonthlyPulseMap,
  getPriorityMeta,
  getScheduleGroups,
  getWeeklySeries,
  isRoutineDoneOnDate,
  isTaskOverdue,
  loadState,
  saveState,
  sortTasks,
  toggleRoutineForDate,
} from './store.js';
import { renderCategoryPieSvg, renderWeeklyChartSvg } from './charts.js';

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

class CampusPulseApp {
  constructor() {
    this.state = loadState();
    this.scheduleShowCompleted = false;
    this.selectedPulseDate = toLocalDateKey();
    this.pasteDraftText = '';
    this.pasteSuggestions = [];
    this.lastFocusedElement = null;
    this.toastTimer = null;

    this.viewRoot = document.getElementById('view-root');
    this.sampleBannerSlot = document.getElementById('sample-banner-slot');
    this.modalBackdrop = document.getElementById('modal-backdrop');
    this.modalTitle = document.getElementById('modal-title');
    this.modalBody = document.getElementById('modal-body');
    this.modalCloseBtn = document.getElementById('modal-close-btn');
    this.toastRegion = document.getElementById('toast-region');
  }

  init() {
    this.bindGlobalEvents();
    this.startMidnightResetWatcher();
    this.render();
  }

  todayKey() {
    return toLocalDateKey();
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
    }, 3200);
  }

  startMidnightResetWatcher() {
    const checkDateRollover = () => {
      const current = this.todayKey();
      if (current !== this.state.lastActiveDate) {
        this.state.lastActiveDate = current;
        this.selectedPulseDate = current;
        saveState(this.state);
        this.render();
        this.toast('New local day started — daily routines reset for today.');
      }
    };
    setInterval(checkDateRollover, 30000);
    window.addEventListener('focus', checkDateRollover);
  }

  bindGlobalEvents() {
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = btn.getAttribute('data-nav');
        this.navigate(view);
      });
    });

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

    // Delegated clicks inside main view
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
    this.commit((s) => {
      s.tasks = s.tasks.filter((t) => !t.isSample);
      s.routines = s.routines.filter((r) => !r.isSample);
      s.sampleDismissed = true;
    });
    this.toast('Sample data cleared. You have a clean slate.');
  }

  restoreSampleData() {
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

  toggleTaskComplete(taskId) {
    const today = this.todayKey();
    let nowDone = false;
    this.commit((s) => {
      s.tasks = s.tasks.map((t) => {
        if (t.id !== taskId) return t;
        nowDone = !t.completed;
        return {
          ...t,
          completed: nowDone,
          completedDate: nowDone ? today : null,
          completedAt: nowDone ? new Date().toISOString() : null,
        };
      });
    });
    this.toast(nowDone ? 'Task completed! Progress updated.' : 'Task marked active.');
  }

  deleteTask(taskId) {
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
      this.commit((s) => {
        s.routines = toggleRoutineForDate(s.routines, id, today);
      });
      return;
    }
    if (target.matches('[data-filter-field]')) {
      const field = target.getAttribute('data-filter-field');
      this.commit((s) => {
        s.preferences.taskFilters[field] = target.value;
      });
      return;
    }
    if (target.id === 'schedule-show-completed') {
      this.scheduleShowCompleted = target.checked;
      this.render();
      return;
    }
    if (target.id === 'toggle-sample-charts') {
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
                  isSample: false, // Edited by student -> now student's own task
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
                <strong>Found ${this.pasteSuggestions.length} item${this.pasteSuggestions.length === 1 ? '' : 's'} — review & edit before adding</strong>
                <span class="muted">${includedCount} selected</span>
              </div>
              ${this.pasteSuggestions
                .map(
                  (sug, idx) => `
                <div class="suggestion-card ${sug.included ? '' : 'is-excluded'}" data-sug-idx="${idx}">
                  <div class="suggestion-top">
                    <input type="checkbox" class="task-check" aria-label="Include suggestion ${idx + 1}" data-sug-include="${idx}" ${sug.included ? 'checked' : ''} />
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

      // Wire paste modal events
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
    const activeView = this.state.preferences.activeView;
    document.querySelectorAll('[data-nav]').forEach((btn) => {
      if (btn.getAttribute('data-nav') === activeView) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });

    this.renderSampleBanner();

    switch (activeView) {
      case 'tasks':
        this.viewRoot.innerHTML = this.renderTasksView();
        break;
      case 'schedule':
        this.viewRoot.innerHTML = this.renderScheduleView();
        break;
      case 'progress':
        this.viewRoot.innerHTML = this.renderProgressView();
        break;
      case 'routines':
        this.viewRoot.innerHTML = this.renderRoutinesView();
        break;
      case 'overview':
      default:
        this.viewRoot.innerHTML = this.renderOverviewView();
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
      <div class="sample-banner" role="region" aria-label="Sample data notice">
        <p class="sample-banner-text">
          <strong>Sample campus items loaded:</strong> Items tagged <span class="badge badge-sample">Sample</span> help you explore Campus Pulse. Edit them to make them yours, or clear them anytime.
        </p>
        <button type="button" class="btn btn-secondary btn-sm" data-action="clear-samples">Clear sample data</button>
      </div>
    `;
  }

  renderTaskRow(task, { compact = false } = {}) {
    const today = this.todayKey();
    const cat = getCategoryMeta(task.category);
    const pri = getPriorityMeta(task.priority);
    const overdue = isTaskOverdue(task, today);
    const isToday = !task.completed && task.dueDate === today;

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

    return `
      <li class="task-row ${overdue ? 'is-overdue' : ''} ${task.completed ? 'is-completed' : ''}">
        <input
          type="checkbox"
          class="task-check"
          data-toggle-task="${escapeHtml(task.id)}"
          aria-label="Mark ${escapeHtml(task.title)} as ${task.completed ? 'active' : 'completed'}"
          ${task.completed ? 'checked' : ''}
        />
        <div class="task-body">
          <div class="task-title-line">
            <span class="task-title">${escapeHtml(task.title)}</span>
            ${task.isSample ? '<span class="badge badge-sample">Sample</span>' : ''}
          </div>
          <div class="task-meta">
            <span class="badge" style="background:${cat.color}18;color:${cat.color};border-color:${cat.color}40;">${escapeHtml(cat.shortLabel)}</span>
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
  renderOverviewView() {
    const today = this.todayKey();
    const activeTasks = sortTasks(
      this.state.tasks.filter((t) => !t.completed),
      'smart',
      today
    );
    const overdueCount = activeTasks.filter((t) => isTaskOverdue(t, today)).length;
    const dueTodayCount = activeTasks.filter((t) => t.dueDate === today).length;
    const upcoming7Count = activeTasks.filter((t) => {
      if (!t.dueDate) return false;
      const diff = diffCalendarDays(today, t.dueDate);
      return diff !== null && diff >= 0 && diff <= 7;
    }).length;
    const undatedCount = activeTasks.filter((t) => !t.dueDate).length;

    const routinesTotal = this.state.routines.length;
    const routinesDone = this.state.routines.filter((r) => isRoutineDoneOnDate(r, today)).length;

    const priorityTasks = activeTasks.slice(0, 5);
    const upcomingTasks = activeTasks
      .filter((t) => t.dueDate && (diffCalendarDays(today, t.dueDate) ?? 999) > 0)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, 5);

    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">${escapeHtml(getGreeting())}</h1>
          <p class="page-subtitle">${escapeHtml(formatHumanDate(today, today))} — your campus action plan</p>
        </div>
      </div>

      <section class="stats-grid" aria-label="At a glance summary">
        <button type="button" class="stat-card ${overdueCount > 0 ? 'stat-danger' : ''}" data-action="goto-tasks-filter" data-status="${overdueCount > 0 ? 'overdue' : 'active'}">
          <span class="stat-value">${overdueCount}</span>
          <span class="stat-label">${overdueCount === 1 ? 'Overdue task' : 'Overdue tasks'}</span>
        </button>
        <button type="button" class="stat-card" data-action="goto-tasks-filter" data-status="active">
          <span class="stat-value">${dueTodayCount}</span>
          <span class="stat-label">Due today</span>
        </button>
        <button type="button" class="stat-card" data-action="goto-view" data-target="schedule">
          <span class="stat-value">${upcoming7Count}</span>
          <span class="stat-label">Next 7 days</span>
        </button>
        <button type="button" class="stat-card" data-action="goto-view" data-target="routines">
          <span class="stat-value">${routinesDone}/${routinesTotal}</span>
          <span class="stat-label">Routines today</span>
        </button>
      </section>

      <div class="grid-2">
        <div class="stack-md">
          <section class="card" aria-labelledby="priorities-heading">
            <div class="card-header">
              <div>
                <h2 class="card-title" id="priorities-heading">Today’s priorities</h2>
                <p class="card-subtitle">Sorted by overdue status, deadline, and urgency</p>
              </div>
              <button type="button" class="btn btn-ghost btn-sm" data-action="goto-tasks-filter" data-status="active">All (${activeTasks.length})</button>
            </div>
            ${
              priorityTasks.length > 0
                ? `<ul class="task-list">${priorityTasks.map((t) => this.renderTaskRow(t, { compact: true })).join('')}</ul>`
                : this.renderEmptyTasksState('general')
            }
          </section>

          <section class="card" aria-labelledby="upcoming-heading">
            <div class="card-header">
              <div>
                <h2 class="card-title" id="upcoming-heading">Upcoming deadlines</h2>
                <p class="card-subtitle">
                  ${undatedCount > 0 ? `${undatedCount} task${undatedCount === 1 ? '' : 's'} left without a deadline` : 'Explicit deadlines coming up next'}
                </p>
              </div>
              <button type="button" class="btn btn-ghost btn-sm" data-action="goto-view" data-target="schedule">Schedule</button>
            </div>
            ${
              upcomingTasks.length > 0
                ? `<ul class="task-list">${upcomingTasks.map((t) => this.renderTaskRow(t, { compact: true })).join('')}</ul>`
                : `<p class="muted" style="margin:0;">No future dated tasks yet. Add a deadline when one is announced—we never guess dates.</p>`
            }
          </section>
        </div>

        <div class="stack-md">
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
                <button type="submit" class="btn btn-primary btn-sm">Review & parse tasks</button>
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
      </div>
    `;
  }

  /* -------- 2. Tasks -------- */
  renderTasksView() {
    const today = this.todayKey();
    const filters = this.state.preferences.taskFilters;
    const filtered = sortTasks(filterTasks(this.state.tasks, filters, today), filters.sort, today);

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
              <option value="smart" ${filters.sort === 'smart' ? 'selected' : ''}>Urgency & deadline</option>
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
          filtered.length > 0
            ? `<ul class="task-list">${filtered.map((t) => this.renderTaskRow(t)).join('')}</ul>`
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
        <label style="display:inline-flex;align-items:center;gap:8px;font-size:0.86rem;font-weight:600;cursor:pointer;">
          <input type="checkbox" id="schedule-show-completed" ${this.scheduleShowCompleted ? 'checked' : ''} />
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
              <ul class="task-list">${overdue.map((t) => this.renderTaskRow(t, { compact: true })).join('')}</ul>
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
                <ul class="task-list">${grp.tasks.map((t) => this.renderTaskRow(t, { compact: true })).join('')}</ul>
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
              <ul class="task-list">${unscheduled.map((t) => this.renderTaskRow(t, { compact: true })).join('')}</ul>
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
                      <input
                        type="checkbox"
                        class="task-check"
                        data-toggle-routine="${escapeHtml(r.id)}"
                        aria-label="Check in ${escapeHtml(r.title)} for today (${escapeHtml(today)})"
                        ${isDoneToday ? 'checked' : ''}
                      />
                      <div>
                        <div class="task-title-line">
                          <span class="task-title" style="${isDoneToday ? 'text-decoration:line-through;color:var(--ink-muted);' : ''}">${escapeHtml(r.title)}</span>
                          ${r.isSample ? '<span class="badge badge-sample">Sample</span>' : ''}
                        </div>
                        <div class="task-meta">
                          <span class="badge badge-neutral">${escapeHtml(catLabel)}</span>
                          <span class="badge badge-neutral">${escapeHtml(r.timeHint)}</span>
                        </div>
                      </div>
                    </div>

                    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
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
  renderProgressView() {
    const today = this.todayKey();
    const { includeSampleInCharts, pulseMonth, pieScope } = this.state.preferences;

    const userCompleted = this.state.tasks.filter((t) => !t.isSample && t.completed).length;
    const userActive = this.state.tasks.filter((t) => !t.isSample && !t.completed).length;
    const sampleCompleted = this.state.tasks.filter((t) => t.isSample && t.completed).length;
    const routinesDone = this.state.routines.filter((r) => isRoutineDoneOnDate(r, today)).length;

    const weeklySeries = getWeeklySeries(this.state.tasks, today, includeSampleInCharts);
    const weeklyChart = renderWeeklyChartSvg(weeklySeries, today);

    const pulseCells = getMonthlyPulseMap(this.state.tasks, pulseMonth, includeSampleInCharts);
    const selectedCell = pulseCells.find((c) => c.dateKey === this.selectedPulseDate) || pulseCells.find((c) => c.dateKey === today) || pulseCells[0];

    const pieBreakdown = getCategoryBreakdown(this.state.tasks, {
      scope: pieScope,
      includeSample: includeSampleInCharts,
    });
    const pieChart = renderCategoryPieSvg(pieBreakdown);

    return `
      <div class="page-header">
        <div>
          <h1 class="page-title">Progress</h1>
          <p class="page-subtitle">Calculated directly from your saved tasks using local calendar dates</p>
        </div>
        <label style="display:inline-flex;align-items:center;gap:8px;font-size:0.86rem;font-weight:600;cursor:pointer;">
          <input type="checkbox" id="toggle-sample-charts" ${includeSampleInCharts ? 'checked' : ''} />
          Include sample activity in charts
        </label>
      </div>

      <section class="stats-grid" aria-label="Recorded activity counts">
        <div class="stat-card">
          <span class="stat-value">${userCompleted}</span>
          <span class="stat-label">Your completed tasks</span>
        </div>
        <div class="stat-card">
          <span class="stat-value">${userActive}</span>
          <span class="stat-label">Your active tasks</span>
        </div>
        <div class="stat-card">
          <span class="stat-value">${sampleCompleted}</span>
          <span class="stat-label">Sample completed</span>
        </div>
        <div class="stat-card">
          <span class="stat-value">${routinesDone}/${this.state.routines.length}</span>
          <span class="stat-label">Routines checked today</span>
        </div>
      </section>

      ${
        userCompleted === 0
          ? `<div class="notice-box">You haven’t checked off one of your own tasks yet. Complete any personal or pasted task to record your own progress alongside (or without) sample items.</div>`
          : ''
      }

      <div class="grid-2 grid-2-equal">
        <section class="card" aria-labelledby="weekly-chart-heading">
          <div class="card-header">
            <div>
              <h2 class="card-title" id="weekly-chart-heading">Weekly progress</h2>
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
            <h2 class="card-title" id="pulse-map-heading">Monthly pulse map — ${escapeHtml(formatMonthTitle(pulseMonth))}</h2>
            <p class="card-subtitle">Completed tasks per local calendar date. Select any day to inspect details.</p>
          </div>
          <div class="pulse-nav">
            <button type="button" class="btn btn-secondary btn-sm" data-action="pulse-prev-month" aria-label="Previous month">‹ Prev</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="pulse-this-month">Today</button>
            <button type="button" class="btn btn-secondary btn-sm" data-action="pulse-next-month" aria-label="Next month">Next ›</button>
          </div>
        </div>

        <div class="pulse-weekdays" aria-hidden="true">
          <span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span>
        </div>

        <div class="pulse-grid" role="grid" aria-label="Monthly completion heatmap for ${escapeHtml(formatMonthTitle(pulseMonth))}">
          ${pulseCells
            .map((cell) => {
              let levelClass = '';
              if (cell.userCount >= 3 || (cell.total >= 3 && cell.userCount > 0)) levelClass = 'level-3';
              else if (cell.userCount === 2 || (cell.total === 2 && cell.userCount > 0)) levelClass = 'level-2';
              else if (cell.userCount === 1) levelClass = 'level-1';
              else if (cell.sampleCount > 0) levelClass = 'is-sample-only';

              const isToday = cell.dateKey === today;
              const isSelected = selectedCell && cell.dateKey === selectedCell.dateKey;
              const ariaText = `${formatHumanDate(cell.dateKey, today)}: ${cell.userCount} yours, ${cell.sampleCount} sample completed`;

              return `
                <button
                  type="button"
                  class="pulse-cell ${cell.inMonth ? '' : 'is-outside'} ${levelClass} ${isToday ? 'is-today' : ''} ${isSelected ? 'is-selected' : ''}"
                  data-action="select-pulse-day"
                  data-date="${escapeHtml(cell.dateKey)}"
                  aria-label="${escapeHtml(ariaText)}"
                >
                  <span>${cell.dayOfMonth}</span>
                  ${cell.total > 0 ? `<span class="pulse-count">${cell.total}✓</span>` : ''}
                </button>
              `;
            })
            .join('')}
        </div>

        <div class="chart-legend" style="margin-top:12px;">
          <span class="legend-item"><span class="legend-swatch" style="background:var(--surface-subtle);border:1px solid var(--border);"></span>0 completed</span>
          <span class="legend-item"><span class="legend-swatch" style="background:#dbe4ff;"></span>1 yours</span>
          <span class="legend-item"><span class="legend-swatch" style="background:#91a7ff;"></span>2 yours</span>
          <span class="legend-item"><span class="legend-swatch" style="background:#3b5bdb;"></span>3+ yours</span>
          <span class="legend-item"><span class="legend-swatch" style="background:#f3f0ff;border:1px dashed #9775fa;"></span>Sample only</span>
        </div>

        ${
          selectedCell
            ? `
          <div class="pulse-detail" aria-live="polite">
            <strong>${escapeHtml(formatHumanDate(selectedCell.dateKey, today))}</strong>:
            ${
              selectedCell.total === 0
                ? '<span class="muted">No completed tasks recorded on this date.</span>'
                : `<span>${selectedCell.userCount} recorded by you${selectedCell.sampleCount > 0 ? `, ${selectedCell.sampleCount} sample` : ''}.</span>
                   <ul style="margin:6px 0 0;padding-left:18px;">
                     ${selectedCell.userTasks.map((t) => `<li>${escapeHtml(t.title)}</li>`).join('')}
                     ${selectedCell.sampleTasks.map((t) => `<li>${escapeHtml(t.title)} <span class="badge badge-sample">Sample</span></li>`).join('')}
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
