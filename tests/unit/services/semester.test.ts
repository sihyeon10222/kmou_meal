import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sharedAcademicCalendar, storySemester, weeklySemester } from '../../../src/services/semester.js';
import { weeklyRange } from '../../../src/domain/dates.js';
import type { AcademicCalendar } from '../../../src/domain/semester.js';

const calendar: AcademicCalendar = { year: 2026, events: [
  { month: 3, day: 3, title: '제1학기 개강' }, { month: 6, day: 23, title: '여름방학 시작' },
  { month: 9, day: 1, title: '제2학기 개강' }, { month: 12, day: 22, title: '겨울방학 시작' },
] };

test('judges Story dates and weekly feeds by the official calendar', async () => {
  const official = async () => calendar;
  assert.deepEqual(await storySemester('2026-12-21', official), { inTerm: true, note: '학기 2026-03-03~2026-06-22, 2026-09-01~2026-12-21 (학사일정)' });
  assert.equal((await storySemester('2026-12-22', official)).inTerm, false);
  assert.equal((await weeklySemester(weeklyRange('2026-12-14'), '2026-12-13', official)).inTerm, true);
  assert.equal((await weeklySemester(weeklyRange('2026-12-21'), '2026-12-20', official)).inTerm, true, 'Monday 12/21 is still a semester day');
  assert.equal((await weeklySemester(weeklyRange('2026-12-21'), '2026-12-22', official)).inTerm, false, 'the vacation has begun');
  assert.equal((await weeklySemester(weeklyRange('2026-12-28'), '2026-12-27', official)).inTerm, false);
});

test('an unreachable calendar page falls back to the estimate instead of failing the run', async t => {
  const warnings = t.mock.method(console, 'warn', () => {});
  const verdict = await storySemester('2027-03-02', async () => { throw new Error('KMOU 학사일정 조회 실패: HTTP 503'); });
  assert.equal(verdict.inTerm, true);
  assert.match(verdict.note, /추정/);
  assert.equal(warnings.mock.callCount(), 1);
  assert.equal((await storySemester('2027-02-26', async () => undefined)).inTerm, false);
});

test('one run reads the calendar page once, and only a failed read is tried again', async () => {
  let reads = 0;
  const shared = sharedAcademicCalendar(async () => {
    if (++reads === 1) throw new Error('HTTP 503');
    return calendar;
  });
  await assert.rejects(shared(), /503/);
  assert.deepEqual(await Promise.all([shared(), shared()]), [calendar, calendar]);
  assert.equal(await shared(), calendar);
  assert.equal(reads, 2);
});
