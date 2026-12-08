/**
 * Local calendar date utilities.
 * Uses local year/month/day consistently so timezone offsets never shift dates.
 */

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const FULL_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function pad2(num) {
  return String(num).padStart(2, '0');
}

/**
 * Format a Date object into local YYYY-MM-DD.
 */
export function toLocalDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * Parse a YYYY-MM-DD string into a local Date at midnight (00:00:00).
 * Returns null if invalid.
 */
export function parseLocalDateKey(key) {
  if (typeof key !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return d;
}

/**
 * Add deltaDays to a local Date or YYYY-MM-DD key, returning a YYYY-MM-DD key.
 */
export function addDays(dateOrKey, deltaDays) {
  const base = typeof dateOrKey === 'string' ? parseLocalDateKey(dateOrKey) : new Date(dateOrKey);
  if (!base) return null;
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays, 0, 0, 0, 0);
  return toLocalDateKey(next);
}

/**
 * Whole calendar days between two YYYY-MM-DD keys (b - a).
 */
export function diffCalendarDays(fromKey, toKey) {
  const a = parseLocalDateKey(fromKey);
  const b = parseLocalDateKey(toKey);
  if (!a || !b) return null;
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcB - utcA) / 86400000);
}

/**
 * Format a YYYY-MM-DD key into a friendly student-readable label.
 */
export function formatHumanDate(key, todayKey = toLocalDateKey()) {
  const d = parseLocalDateKey(key);
  if (!d) return 'No deadline';
  const diff = diffCalendarDays(todayKey, key);
  const shortLabel = `${SHORT_WEEKDAYS[d.getDay()]}, ${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`;
  if (diff === 0) return `Today (${SHORT_MONTHS[d.getMonth()]} ${d.getDate()})`;
  if (diff === 1) return `Tomorrow (${SHORT_MONTHS[d.getMonth()]} ${d.getDate()})`;
  if (diff === -1) return `Yesterday (${SHORT_MONTHS[d.getMonth()]} ${d.getDate()})`;
  if (d.getFullYear() !== parseLocalDateKey(todayKey)?.getFullYear()) {
    return `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
  }
  return shortLabel;
}

export function formatShortDate(key) {
  const d = parseLocalDateKey(key);
  if (!d) return '';
  return `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`;
}

export function getWeekdayShort(key) {
  const d = parseLocalDateKey(key);
  return d ? SHORT_WEEKDAYS[d.getDay()] : '';
}

export function getWeekdayFull(key) {
  const d = parseLocalDateKey(key);
  return d ? FULL_WEEKDAYS[d.getDay()] : '';
}

export function toMonthKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

export function shiftMonthKey(monthKey, deltaMonths) {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey || '');
  const base = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, 1)
    : new Date();
  const next = new Date(base.getFullYear(), base.getMonth() + deltaMonths, 1);
  return toMonthKey(next);
}

export function formatMonthTitle(monthKey) {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey || '');
  if (!match) return '';
  const year = Number(match[1]);
  const monthIdx = Number(match[2]) - 1;
  return `${FULL_MONTHS[monthIdx]} ${year}`;
}

/**
 * Return array of the last N local calendar date keys ending at endKey (inclusive).
 */
export function getLastNDays(n, endKey = toLocalDateKey()) {
  const out = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    out.push(addDays(endKey, -i));
  }
  return out;
}

/**
 * Build a 6-row (or 5-row) calendar grid (Sunday-start) for a YYYY-MM month key.
 * Leading/trailing cells outside the month have inMonth: false.
 */
export function getMonthGrid(monthKey) {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey || '');
  const now = new Date();
  const year = match ? Number(match[1]) : now.getFullYear();
  const monthIdx = match ? Number(match[2]) - 1 : now.getMonth();

  const firstDay = new Date(year, monthIdx, 1);
  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const startOffset = firstDay.getDay(); // 0 = Sun
  const totalCells = Math.ceil((startOffset + daysInMonth) / 7) * 7;

  const cells = [];
  for (let i = 0; i < totalCells; i += 1) {
    const dayNum = i - startOffset + 1;
    const cellDate = new Date(year, monthIdx, dayNum);
    const key = toLocalDateKey(cellDate);
    cells.push({
      dateKey: key,
      dayOfMonth: cellDate.getDate(),
      inMonth: dayNum >= 1 && dayNum <= daysInMonth,
      weekday: cellDate.getDay(),
    });
  }
  return cells;
}

export function getGreeting(now = new Date()) {
  const hour = now.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}
