import { addDays, diffCalendarDays, pad2, parseLocalDateKey, toLocalDateKey } from './dates.js';

const MONTH_INDEX = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

const WEEKDAY_INDEX = {
  sun: 0, sunday: 0,
  mon: 1, monday: 1,
  tue: 2, tues: 2, tuesday: 2,
  wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4,
  fri: 5, friday: 5,
  sat: 6, saturday: 6,
};

const VAGUE_TIME_PATTERNS = [
  /\bnext week\b/i,
  /\bthis week\b/i,
  /\bsometime\b/i,
  /\bsoon\b/i,
  /\blater\b/i,
  /\btbd\b/i,
  /\bto be announced\b/i,
  /\btba\b/i,
  /\bend of (?:the )?(?:month|semester|term|week)\b/i,
  /\bbefore break\b/i,
  /\bearly next month\b/i,
  /\bin a few days\b/i,
];

function validateDateParts(year, monthIdx, day) {
  const d = new Date(year, monthIdx, day, 0, 0, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== monthIdx || d.getDate() !== day) {
    return null;
  }
  return toLocalDateKey(d);
}

/**
 * Extract an explicit or common-phrase deadline from a text snippet.
 * Never guesses a deadline if missing or vague.
 */
export function extractDeadline(text, referenceDate = new Date()) {
  const refKey = typeof referenceDate === 'string' ? referenceDate : toLocalDateKey(referenceDate);
  const refDate = parseLocalDateKey(refKey) || new Date();
  const refYear = refDate.getFullYear();

  // 1. ISO date YYYY-MM-DD
  const isoMatch = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoMatch) {
    const key = validateDateParts(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
    if (key) {
      return {
        dueDate: key,
        dateIsEstimate: false,
        needsDateReview: false,
        dateNote: `Matched date "${isoMatch[0]}"`,
      };
    }
  }

  // 2. Month name + day (+ optional year), e.g., "Dec 12", "December 12, 2026", "12 Dec"
  const monthDayRegex = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/i;
  const mdMatch = text.match(monthDayRegex);
  if (mdMatch) {
    const monthIdx = MONTH_INDEX[mdMatch[1].toLowerCase()];
    const day = Number(mdMatch[2]);
    let year = mdMatch[3] ? Number(mdMatch[3]) : refYear;
    let key = validateDateParts(year, monthIdx, day);
    let dateIsEstimate = false;
    let note = `Matched date "${mdMatch[0]}"`;
    if (key && !mdMatch[3]) {
      const diff = diffCalendarDays(refKey, key);
      // If a yearless date is more than 60 days in the past, assume next year and flag as estimate
      if (diff !== null && diff < -60) {
        year += 1;
        key = validateDateParts(year, monthIdx, day);
        dateIsEstimate = true;
        note = `Interpreted "${mdMatch[0]}" as ${year} (upcoming) — please verify`;
      }
    }
    if (key) {
      return { dueDate: key, dateIsEstimate, needsDateReview: false, dateNote: note };
    }
  }

  // Day + Month name, e.g., "14 Dec"
  const dayMonthRegex = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i;
  const dmMatch = text.match(dayMonthRegex);
  if (dmMatch) {
    const day = Number(dmMatch[1]);
    const monthIdx = MONTH_INDEX[dmMatch[2].toLowerCase()];
    const key = validateDateParts(refYear, monthIdx, day);
    if (key) {
      return {
        dueDate: key,
        dateIsEstimate: false,
        needsDateReview: false,
        dateNote: `Matched date "${dmMatch[0]}"`,
      };
    }
  }

  // 3. Numeric MM/DD(/YYYY)
  const slashMatch = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (slashMatch) {
    const m = Number(slashMatch[1]);
    const d = Number(slashMatch[2]);
    let y = refYear;
    if (slashMatch[3]) {
      y = slashMatch[3].length === 2 ? 2000 + Number(slashMatch[3]) : Number(slashMatch[3]);
    }
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const key = validateDateParts(y, m - 1, d);
      if (key) {
        return {
          dueDate: key,
          dateIsEstimate: !slashMatch[3],
          needsDateReview: false,
          dateNote: slashMatch[3]
            ? `Matched date "${slashMatch[0]}"`
            : `Interpreted "${slashMatch[0]}" as MM/DD/${y} — verify format`,
        };
      }
    }
  }

  // 4. Today / tonight
  if (/\b(?:today|tonight|eod|end of day)\b/i.test(text)) {
    const matched = text.match(/\b(?:today|tonight|eod|end of day)\b/i)?.[0] || 'today';
    return {
      dueDate: refKey,
      dateIsEstimate: false,
      needsDateReview: false,
      dateNote: `Matched "${matched}" → today's local date`,
    };
  }

  // 5. Tomorrow
  if (/\b(?:tomorrow|tmrw|tmw)\b/i.test(text)) {
    const matched = text.match(/\b(?:tomorrow|tmrw|tmw)\b/i)?.[0] || 'tomorrow';
    return {
      dueDate: addDays(refKey, 1),
      dateIsEstimate: false,
      needsDateReview: false,
      dateNote: `Matched "${matched}" → tomorrow's local date`,
    };
  }

  // 6. Named weekday, e.g., "by Friday", "on Monday", "next Wednesday", "this Thu"
  const weekdayMatch = text.match(
    /\b(?:(this|next)\s+)?(sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)\b/i
  );
  if (weekdayMatch) {
    const qualifier = weekdayMatch[1]?.toLowerCase() || '';
    const targetDay = WEEKDAY_INDEX[weekdayMatch[2].toLowerCase()];
    const currentDay = refDate.getDay();
    let delta = (targetDay - currentDay + 7) % 7;
    if (delta === 0) delta = 7; // upcoming occurrence rather than assuming same day unless "today" stated
    if (qualifier === 'next' && delta < 7) {
      // "next Monday" when today is Tue could mean the upcoming Mon (6 days) or the one after (13 days);
      // keep upcoming within 7 days if delta >= 4 or flag clearly as an estimate.
      if (delta <= 2) delta += 7;
    }
    const resolved = addDays(refKey, delta);
    return {
      dueDate: resolved,
      dateIsEstimate: true,
      needsDateReview: false,
      dateNote: `Estimated from "${weekdayMatch[0]}" → please verify`,
    };
  }

  // 7. Vague phrase check: explicitly leave unset!
  for (const pattern of VAGUE_TIME_PATTERNS) {
    const vague = text.match(pattern);
    if (vague) {
      return {
        dueDate: null,
        dateIsEstimate: false,
        needsDateReview: true,
        dateNote: `Unclear phrase ("${vague[0]}") — deadline left unset for you to review`,
      };
    }
  }

  // 8. No deadline stated
  return {
    dueDate: null,
    dateIsEstimate: false,
    needsDateReview: true,
    dateNote: 'No deadline stated — left unset so nothing is guessed',
  };
}

/**
 * Extract optional 24h time string HH:MM if clearly stated (e.g. "at 5pm", "11:59 PM", "14:00").
 */
export function extractTime(text) {
  const ampm = text.match(/\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\b/i);
  if (ampm) {
    let hour = Number(ampm[1]);
    const min = Number(ampm[2] || '0');
    const meridiem = ampm[3].toLowerCase();
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    return `${pad2(hour)}:${pad2(min)}`;
  }
  const h24 = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (h24) {
    return `${pad2(Number(h24[1]))}:${h24[2]}`;
  }
  return null;
}

export function detectCategory(text) {
  const lower = text.toLowerCase();
  if (/\b(exam|midterm|final|quiz|test|practical|viva|assessment)\b/.test(lower)) {
    return 'exam';
  }
  if (/\b(club|society|meeting|rehearsal|practice|intramural|volunteer|hackathon|workshop|mixer|audition|orientation)\b/.test(lower)) {
    return 'club';
  }
  if (/\b(registration|register|tuition|financial aid|fafsa|advisor|advising|transcript|scholarship|form|waiver|permit|housing|id card|immunization|drop\/add|enroll|bursar|registrar)\b/.test(lower)) {
    return 'admin';
  }
  if (/\b(groceries|laundry|dentist|doctor|clinic|rent|clean|pack|gym|workout|call mom|call dad|roommate|cook|meal prep|buy|pick up|pharmacy)\b/.test(lower)) {
    return 'personal';
  }
  return 'academic';
}

export function estimatePriority(text, dueDate, refKey) {
  const lower = text.toLowerCase();
  if (/\b(urgent|asap|immediately|overdue|mandatory|critical|tonight|today)\b/.test(lower)) {
    return { priority: 'urgent', reason: 'Urgent wording or due today' };
  }
  if (dueDate) {
    const days = diffCalendarDays(refKey, dueDate);
    if (days !== null && days <= 0) {
      return { priority: 'urgent', reason: 'Deadline is today or past' };
    }
    if (days !== null && days <= 2) {
      return { priority: 'high', reason: 'Deadline is within 2 days' };
    }
  }
  if (/\b(exam|midterm|final|important|required|worth \d+%|graded)\b/.test(lower)) {
    return { priority: 'high', reason: 'High-impact academic or required item' };
  }
  if (/\b(optional|if time|maybe|consider|fyi|whenever|bonus)\b/.test(lower)) {
    return { priority: 'low', reason: 'Optional or low-urgency wording' };
  }
  return { priority: 'medium', reason: 'Default estimate (adjust if needed)' };
}

function cleanTaskTitle(raw) {
  let title = raw
    .replace(/^\s*(?:[-*•●▪︎◦‣]|\[[ xX]?\]|\d{1,2}[.)\]])\s+/, '')
    .replace(/^(?:reminder|action item|action|todo|to-do|note|fyi|announcement|update|important)\s*[:\-–]\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip trailing punctuation except ? or !
  title = title.replace(/[;,]+$/, '').trim();

  // Capitalize first letter if lowercase
  if (title.length > 0 && /^[a-z]/.test(title)) {
    title = title[0].toUpperCase() + title.slice(1);
  }

  // Keep titles concise if a long email sentence was pasted
  if (title.length > 88) {
    const cut = title.slice(0, 85);
    const lastSpace = cut.lastIndexOf(' ');
    title = `${(lastSpace > 45 ? cut.slice(0, lastSpace) : cut).trim()}…`;
  }

  return title;
}

/**
 * Split multi-line or multi-item pasted text into candidate task chunks.
 * Tolerant of bullets, numbered lists, extra whitespace, and multi-sentence reminders.
 */
function splitIntoItems(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];

  // Normalize line endings and split inline numbered items like "1) Foo 2) Bar"
  const normalized = rawText
    .replace(/\r\n?/g, '\n')
    .replace(/([.;!?])\s+(?=(?:\d{1,2}[.)]|[-*•])\s+)/g, '$1\n');

  const lines = normalized
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const items = [];
  for (const line of lines) {
    // Ignore pure greeting/sign-off lines common in pasted emails
    if (/^(hi|hello|dear|thanks|thank you|best|regards|sincerely|cheers|sent from)\b[^.!?]{0,35}[,!]?$/i.test(line)) {
      continue;
    }

    // If a single line contains multiple clear sentences (e.g. "Submit lab by Fri. Email advisor tomorrow."),
    // split only when sentence boundaries look like independent tasks.
    const sentences = line
      .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 4);

    if (sentences.length > 1) {
      for (const s of sentences) {
        items.push(s);
      }
    } else {
      items.push(line);
    }
  }

  return items;
}

/**
 * Parse raw pasted text into reviewable task suggestions.
 * Runs 100% locally with zero network/API keys.
 */
export function parsePastedText(rawText, referenceDate = new Date()) {
  const refKey = typeof referenceDate === 'string' ? referenceDate : toLocalDateKey(referenceDate);
  const chunks = splitIntoItems(rawText);

  return chunks
    .map((chunk, index) => {
      const title = cleanTaskTitle(chunk);
      if (!title || title.length < 3) return null;

      const deadlineInfo = extractDeadline(chunk, refKey);
      const dueTime = extractTime(chunk);
      const category = detectCategory(chunk);
      const priorityInfo = estimatePriority(chunk, deadlineInfo.dueDate, refKey);

      return {
        tempId: `suggestion_${index + 1}`,
        included: true,
        title,
        category,
        priority: priorityInfo.priority,
        priorityIsEstimate: true,
        priorityNote: priorityInfo.reason,
        dueDate: deadlineInfo.dueDate,
        dueTime,
        dateIsEstimate: deadlineInfo.dateIsEstimate,
        needsDateReview: deadlineInfo.needsDateReview,
        dateNote: deadlineInfo.dateNote,
        sourceText: chunk,
      };
    })
    .filter(Boolean);
}
