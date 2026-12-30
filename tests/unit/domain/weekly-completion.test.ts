import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays } from '../../../src/domain/dates.js';
import { isWeeklyPageComplete } from '../../../src/domain/weekly-completion.js';
import type { WeeklyKind, WeeklyPage } from '../../../src/domain/weekly.js';

const monday = '2026-10-26';
function fullPage(kind: WeeklyKind): WeeklyPage {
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

test('a blank vacation day may still get a menu, so the week is not complete', () => {
  const page = fullPage('snack');
  page.days[1]!.sections.forEach(section => { section.items = []; });
  assert.equal(isWeeklyPageComplete({ ...page, days: page.days.map(day => ({ ...day, vacation: true as const })) }), false);
  page.days[1]!.closure = '신정 휴무';
  assert.equal(isWeeklyPageComplete(page), true);
});

test('a cell that is not served does not keep the week open, but the other blank cells still do', () => {
  const page = fullPage('dormitory');
  for (const day of page.days) { day.sections[0]!.items = []; day.unserved = { breakfast: '미운영' }; }
  assert.equal(isWeeklyPageComplete(page), true);
  page.days[5]!.sections[1]!.items = [];
  assert.equal(isWeeklyPageComplete(page), false);
});

test('a holiday closure day counts as available even with blank cells', () => {
  const page = fullPage('teacher');
  page.days[2]!.sections.forEach(section => { section.items = []; });
  assert.equal(isWeeklyPageComplete(page, monday), false);
  page.days[2]!.closure = '한글날 휴무';
  assert.equal(isWeeklyPageComplete(page, monday), true);
});

test('completion is anchored to the requested week and leaves the saved menus alone', () => {
  const snack = fullPage('snack');
  const original = structuredClone(snack);
  assert.equal(isWeeklyPageComplete(snack, monday), true);
  assert.equal(isWeeklyPageComplete(snack, addDays(monday, 7)), false);
  assert.deepEqual(snack, original, 'completion does not mutate saved source menus');
});
