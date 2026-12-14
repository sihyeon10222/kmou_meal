import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { computedHolidays, computedHolidaysFor } from '../../../src/domain/holidays.js';
import { parseHolidayIcs } from '../../../src/clients/google/holidays.js';

const calendar = async () => parseHolidayIcs(await readFile(new URL('../../fixtures/calendar/korean-holidays-2026-2027.ics', import.meta.url), 'utf8'));
const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

test('computed holidays match the published calendar on weekdays, except election days', async () => {
  const published = await calendar();
  for (const year of [2026, 2027]) {
    const computed = computedHolidays(year);
    const weekdays = (dates: Iterable<string>) => [...dates].filter(date => date.startsWith(String(year)) && weekday(date) % 6 !== 0).sort();
    assert.deepEqual(weekdays(computed.keys()), weekdays([...published].filter(([, name]) => !name.includes('선거')).map(([date]) => date)), String(year));
  }
});

test('lunar holidays and substitute days follow the rules', () => {
  const y2026 = computedHolidays(2026);
  assert.deepEqual(['2026-02-16', '2026-02-17', '2026-02-18'].map(date => y2026.has(date)), [true, true, true]);
  assert.equal(y2026.get('2026-09-25'), '추석');
  assert.equal(y2026.get('2026-03-02'), '쉬는 날 삼일절');
  assert.equal(y2026.get('2026-10-05'), '쉬는 날 개천절');
  assert.equal(y2026.get('2026-05-25'), '쉬는 날 부처님오신날');
  // 어린이날 and 부처님오신날 shared 2025-05-05: one substitute day only.
  const y2025 = computedHolidays(2025);
  assert.equal(y2025.get('2025-05-06'), '쉬는 날 어린이날');
  assert.equal(y2025.has('2025-05-07'), false);
  // Chuseok over a Sunday and 개천절 in 2025: 10/8 is the substitute day.
  assert.equal(y2025.get('2025-10-08'), '쉬는 날 추석');
  assert.equal(computedHolidaysFor(['2026-12-31', '2027-01-01']).has('2027-01-01'), true);
});

test('the calendar keeps public holidays and leaves observances out', async () => {
  const published = await calendar();
  assert.equal(published.get('2026-06-03'), '지방선거일');
  assert.equal(published.get('2026-07-17'), '제헌절');
  assert.equal(published.has('2026-05-08'), false, '어버이날 is an observance');
  assert.equal(published.has('2026-12-24'), false);
  assert.deepEqual(parseHolidayIcs('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20261009\r\nDESCRIPTION:공휴일\r\nSUMMARY:한\r\n 글날\r\nEND:VEVENT\r\nEND:VCALENDAR'),
    new Map([['2026-10-09', '한글날']]), 'folded lines are joined');
});
