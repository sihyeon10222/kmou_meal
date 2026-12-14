import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays } from '../../../src/domain/dates.js';
import { isWeeklyPageComplete, weeklyCompletion } from '../../../src/domain/weekly-completion.js';
import type { WeeklyPage, WeeklyPageKind } from '../../../src/domain/weekly.js';

const monday = '2026-10-26';
function fullPage(kind: WeeklyPageKind): WeeklyPage {
  const keys = kind === 'snack' ? ['western', 'ramen', 'snack', 'set-meal'] : ['breakfast', 'lunch', 'dinner'];
  return { kind, days: Array.from({ length: kind === 'snack' || kind === 'teacher' ? 5 : 7 }, (_, index) => ({
    date: addDays(monday, index), sections: keys.map(key => ({ key, label: key, items: ['식단'] })),
  })) };
}

test('completion requires every day and expected meal, including elapsed meals', () => {
  for (const kind of ['dormitory', 'badaro', 'snack', 'teacher'] as const) {
    assert.equal(isWeeklyPageComplete(fullPage(kind), monday), true);
    for (const missing of ['day', 'section', 'empty', 'whitespace', 'duplicate-day', 'duplicate-section'] as const) {
      const page = fullPage(kind);
      if (missing === 'day') page.days.shift();
      if (missing === 'section') page.days[0]!.sections.shift();
      if (missing === 'empty') page.days[0]!.sections[0]!.items = [];
      if (missing === 'whitespace') page.days[0]!.sections[0]!.items = [' ', '\t', '\n'];
      if (missing === 'duplicate-day') page.days[1]!.date = monday;
      if (missing === 'duplicate-section') page.days[0]!.sections.push(structuredClone(page.days[0]!.sections[0]!));
      assert.equal(isWeeklyPageComplete(page, monday), false, `${kind}: ${missing}`);
    }
    assert.equal(isWeeklyPageComplete({ kind, days: [] }, monday), false);
  }
});

test('registered closures count as available while a blank closure day remains incomplete', () => {
  const page = fullPage('snack');
  page.days[0]!.sections.forEach(section => { section.items = ['*공휴일 미운영']; });
  page.days[1]!.sections.forEach(section => { section.items = ['휴무']; });
  assert.equal(isWeeklyPageComplete(page), true);
  page.days[0]!.sections[1]!.items = [];
  assert.equal(isWeeklyPageComplete(page), false);
});

test('a holiday closure day counts as available even with blank cells', () => {
  const page = fullPage('teacher');
  page.days[2]!.sections.forEach(section => { section.items = []; });
  assert.equal(isWeeklyPageComplete(page, monday), false);
  page.days[2]!.closure = '한글날 휴무';
  assert.equal(isWeeklyPageComplete(page, monday), true);
});

test('combined completion is independent per restaurant and anchored to the requested week', () => {
  const snack = fullPage('snack');
  const teacher = fullPage('teacher');
  teacher.days[0]!.sections[0]!.items = [];
  const original = structuredClone([snack, teacher]);
  assert.deepEqual(weeklyCompletion([snack, teacher], monday), { snack: true, teacher: false });
  assert.deepEqual(weeklyCompletion([snack], monday), { snack: true });
  assert.deepEqual(weeklyCompletion([], monday), {});
  assert.deepEqual([snack, teacher], original, 'completion does not mutate saved source menus');
  assert.equal(isWeeklyPageComplete(snack, addDays(monday, 7)), false);
});
