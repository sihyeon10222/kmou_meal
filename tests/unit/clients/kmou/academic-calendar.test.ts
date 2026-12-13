import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fetchAcademicCalendar, parseAcademicCalendar } from '../../../../src/clients/kmou/academic-calendar.js';
import { termsFromCalendar } from '../../../../src/domain/semester.js';
import { fastMenuRetries } from '../../../helpers/menu-retries.js';

const page = () => readFile(new URL('../../../fixtures/kmou/academic-calendar-2026.html', import.meta.url), 'utf8');

test('reads the 2026 semesters from the saved calendar page', async () => {
  const calendar = parseAcademicCalendar(await page());
  assert.equal(calendar?.year, 2026);
  assert.deepEqual(termsFromCalendar(calendar!), [{ start: '2026-03-03', end: '2026-06-22' }, { start: '2026-09-01', end: '2026-12-21' }]);
  assert.ok(calendar!.events.some(event => event.title === '겨울계절학기 수업' && event.month === 12 && event.day === 24), 'a range starts on its first date');
});

test('returns undefined when the calendar tables are gone', () => {
  assert.equal(parseAcademicCalendar('<html><body><p>점검 중</p></body></html>'), undefined);
  assert.equal(parseAcademicCalendar('<table><tr><th>일정</th><th>내용</th></tr></table>'), undefined);
});

test('accepts the page body the school serves with HTTP 404 and gives up after three tries', async t => {
  const html = await page();
  t.mock.method(globalThis, 'fetch', async () => new Response(html, { status: 404 }));
  assert.equal((await fetchAcademicCalendar())?.year, 2026);
  t.mock.restoreAll();

  fastMenuRetries(t);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response('', { status: 503 }); });
  await assert.rejects(fetchAcademicCalendar(), /HTTP 503 \(3회 시도\)/);
  assert.equal(calls, 3);
});
