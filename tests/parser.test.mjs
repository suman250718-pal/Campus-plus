import test from 'node:test';
import assert from 'node:assert/strict';
import { extractDeadline, parsePastedText } from '../src/parser.js';

const REF_DATE = '2026-12-08'; // Tuesday, Dec 8, 2026

test('extractDeadline parses today, tomorrow, explicit dates, and weekdays', () => {
  const t1 = extractDeadline('Pay housing deposit today', REF_DATE);
  assert.equal(t1.dueDate, '2026-12-08');
  assert.equal(t1.dateIsEstimate, false);

  const t2 = extractDeadline('Email advisor tomorrow at 3pm', REF_DATE);
  assert.equal(t2.dueDate, '2026-12-09');

  const t3 = extractDeadline('Biology midterm on Dec 15', REF_DATE);
  assert.equal(t3.dueDate, '2026-12-15');
  assert.equal(t3.dateIsEstimate, false);

  const t4 = extractDeadline('Submit lab report by Friday', REF_DATE);
  assert.equal(t4.dueDate, '2026-12-11');
  assert.equal(t4.dateIsEstimate, true);
});

test('extractDeadline never invents a deadline for vague or missing dates', () => {
  const vague1 = extractDeadline('Start research paper next week', REF_DATE);
  assert.equal(vague1.dueDate, null);
  assert.equal(vague1.needsDateReview, true);

  const vague2 = extractDeadline('Pick up student ID soon', REF_DATE);
  assert.equal(vague2.dueDate, null);
  assert.equal(vague2.needsDateReview, true);

  const missing = extractDeadline('Buy graph paper for math', REF_DATE);
  assert.equal(missing.dueDate, null);
  assert.equal(missing.needsDateReview, true);
});

test('parsePastedText handles bullets, extra whitespace, and multiple items', () => {
  const raw = `
    Hi class,

    -   Submit CS 204 lab report by Friday at 5pm
    • Email advisor tomorrow about registration
    1) Study for Calculus final on Dec 18
    * Review syllabus notes soon

    Thanks,
  `;

  const items = parsePastedText(raw, REF_DATE);
  assert.equal(items.length, 4);

  assert.equal(items[0].category, 'academic');
  assert.equal(items[0].dueDate, '2026-12-11');
  assert.equal(items[0].dueTime, '17:00');
  assert.equal(items[0].dateIsEstimate, true);

  assert.equal(items[1].category, 'admin');
  assert.equal(items[1].dueDate, '2026-12-09');

  assert.equal(items[2].category, 'exam');
  assert.equal(items[2].dueDate, '2026-12-18');

  assert.equal(items[3].dueDate, null);
  assert.equal(items[3].needsDateReview, true);
  assert.ok(items[3].sourceText.includes('Review syllabus notes soon'));
});
