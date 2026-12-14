import assert from 'node:assert/strict';
import { test } from 'node:test';
import { estimatedTerms, inTerm, termsFor, termsFromCalendar, weekInTerm, type AcademicCalendar } from '../../../src/domain/semester.js';
import { weeklyRange } from '../../../src/domain/dates.js';

const calendar2026: AcademicCalendar = { year: 2026, events: [
  { month: 3, day: 3, title: '제1학기 개강' }, { month: 6, day: 23, title: '여름방학 시작' },
  { month: 9, day: 1, title: '제2학기 개강' }, { month: 12, day: 22, title: '겨울방학 시작' },
  { month: 2, day: 1, title: '2027학년도 제1학기 수강신청' },
] };

test('estimates 16-week semesters from the first weekday after March 2 and September 1', () => {
  // Published calendars: 2025-1 3/4~6/23, 2026 3/3~6/22 and 9/1~12/21.
  assert.deepEqual(estimatedTerms(2025)[0], { start: '2025-03-04', end: '2025-06-23' });
  assert.deepEqual(estimatedTerms(2026), [{ start: '2026-03-03', end: '2026-06-22' }, { start: '2026-09-01', end: '2026-12-21' }]);
  // March 1 on a Monday leaves March 2 a school day; a weekend September 1 moves to Monday.
  assert.equal(estimatedTerms(2027)[0].start, '2027-03-02');
  assert.equal(estimatedTerms(2029)[1].start, '2029-09-03');
  // March 1 on a Saturday makes Monday the 3rd a substitute holiday.
  assert.equal(estimatedTerms(2031)[0].start, '2031-03-04');
});

test('reads both semesters from the published calendar and rejects implausible dates', () => {
  assert.deepEqual(termsFromCalendar(calendar2026), [{ start: '2026-03-03', end: '2026-06-22' }, { start: '2026-09-01', end: '2026-12-21' }]);
  const without = (title: string) => ({ ...calendar2026, events: calendar2026.events.filter(event => event.title !== title) });
  assert.equal(termsFromCalendar(without('겨울방학 시작')), undefined);
  const moved = (title: string, month: number, day: number) => ({ ...calendar2026,
    events: calendar2026.events.map(event => event.title === title ? { ...event, month, day } : event) });
  assert.equal(termsFromCalendar(moved('제1학기 개강', 5, 1)), undefined, 'opening outside its window');
  assert.equal(termsFromCalendar(moved('여름방학 시작', 4, 1)), undefined, 'semester too short');
  assert.equal(termsFromCalendar(moved('겨울방학 시작', 2, 30)), undefined, 'impossible date');
  const twice = { ...calendar2026, events: [...calendar2026.events, { month: 9, day: 2, title: '제2학기  개강' }] };
  assert.equal(termsFromCalendar(twice), undefined, 'ambiguous rows');
});

test('uses the official calendar only for its own year and estimates other years', () => {
  assert.equal(termsFor('2026-12-21', calendar2026).source, 'official');
  const early = termsFor('2027-02-10', calendar2026);
  assert.equal(early.source, 'estimated');
  assert.equal(early.terms[0].start, '2027-03-02');
  const broken = termsFor('2026-10-01', { year: 2026, events: [] });
  assert.equal(broken.source, 'estimated');
});

test('semester days run from the opening day through the day before the vacation', () => {
  const { terms } = termsFor('2026-12-01', calendar2026);
  assert.equal(inTerm('2026-08-31', terms), false);
  assert.equal(inTerm('2026-09-01', terms), true);
  assert.equal(inTerm('2026-12-21', terms), true);
  assert.equal(inTerm('2026-12-22', terms), false);
  assert.equal(inTerm('2026-07-15', terms), false);
});

test('a weekly feed needs one semester weekday', () => {
  const { terms } = termsFor('2026-12-01', calendar2026);
  assert.equal(weekInTerm(weeklyRange('2026-12-14').dates, terms), true);
  assert.equal(weekInTerm(weeklyRange('2026-12-21').dates, terms), true, 'Monday 12/21 is the last semester day');
  assert.equal(weekInTerm(weeklyRange('2026-12-28').dates, terms), false, 'the first whole vacation week');
  assert.equal(weekInTerm(weeklyRange('2026-09-01').dates, terms), true, 'opening week from Tuesday');
  assert.equal(weekInTerm(weeklyRange('2026-06-22').dates, terms), true, 'Monday 6/22 is the last spring day');
  assert.equal(weekInTerm(weeklyRange('2026-06-29').dates, terms), false);
  assert.equal(weekInTerm(weeklyRange('2026-08-24').dates, terms), false, 'the week before the opening');
  const spring = termsFor('2027-03-02').terms;
  assert.equal(weekInTerm(weeklyRange('2027-03-02').dates, spring), true);
});
