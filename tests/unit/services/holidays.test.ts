import assert from 'node:assert/strict';
import { test } from 'node:test';
import { holidaysFor } from '../../../src/services/holidays.js';

const noAcademic = async () => undefined;
const noHolidays = async () => new Map<string, string>();

test('the calendar adds election days to the computed holidays, and its name wins on a shared date', async () => {
  const { holidays, note } = await holidaysFor(['2026-06-03'], async () => new Map([['2026-06-03', '지방선거일'], ['2026-10-09', '한글날(달력)']]), noAcademic);
  assert.equal(note, undefined);
  assert.equal(holidays.get('2026-06-03'), '지방선거일');
  assert.equal(holidays.get('2026-10-09'), '한글날(달력)');
  assert.equal(holidays.get('2026-09-25'), '추석', 'a day the calendar lacks still counts');
});

test('an unreadable calendar falls back to the computed holidays with a note, never an error', async () => {
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    const { holidays, note } = await holidaysFor(['2026-10-09'], async () => { throw new Error('HTTP 503'); }, noAcademic);
    assert.equal(holidays.get('2026-10-09'), '한글날');
    assert.match(note!, /계산한 공휴일/);
  } finally { console.warn = warn; }
});

test('the semesters come from the academic calendar, cover every year of the dates and fall back to the estimate', async () => {
  const calendar = { year: 2026, events: [
    { month: 3, day: 3, title: '제1학기 개강' }, { month: 6, day: 23, title: '여름방학 시작' },
    { month: 9, day: 1, title: '제2학기 개강' }, { month: 12, day: 22, title: '겨울방학 시작' },
  ] };
  const { terms, semester } = await holidaysFor(['2026-12-28', '2027-01-03'], noHolidays, async () => calendar);
  assert.deepEqual(terms!.slice(0, 2), [{ start: '2026-03-03', end: '2026-06-22' }, { start: '2026-09-01', end: '2026-12-21' }]);
  assert.equal(terms!.length, 4, 'the next year adds its estimated semesters');
  assert.match(semester!, /^학기 2026-03-03~2026-06-22, 2026-09-01~2026-12-21 \(학사일정\) \/ 학기 2027-03-02~.*\(추정/, 'the summary can tell where the dates came from');
  const warn = console.warn;
  console.warn = () => undefined;
  try {
    const fallback = await holidaysFor(['2026-07-21'], noHolidays, async () => { throw new Error('HTTP 503'); });
    assert.equal(fallback.terms!.length, 2, 'an unreadable page still gives the estimated semesters');
    assert.match(fallback.semester!, /추정/);
  } finally { console.warn = warn; }
});
