import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchCoopDailyMenu } from '../../../../src/clients/kmou/coop.js';
import { parseCoopMenu } from '../../../../src/clients/kmou/coop-page.js';
import { coopSections } from '../../../../src/domain/menu.js';
import { coopHtml, emptyCoopHtml } from '../../../helpers/menus.js';
import { fastMenuRetries } from '../../../helpers/menu-retries.js';
import { readFile } from 'node:fs/promises';

test('posts the snack bar date and body and parses all seven categories', async t => {
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.match(url, /coop\/dv\/dietView\/selectDietDateView.do\?mi=1189/);
    assert.equal(init.method, 'POST');
    assert.deepEqual(Object.fromEntries(init.body as URLSearchParams), { sys_id: 'coop', sch_date: '2026/09/18', gbn: '', streFileNm: '' });
    assert.ok(init.signal);
    return new Response(coopHtml);
  });
  const menu = await fetchCoopDailyMenu('2026-09-18');
  assert.equal(menu.date, '2026-09-18');
  assert.deepEqual(Object.values(menu.snackCorner).map(x => x.length), [8, 3, 1, 6]);
  assert.deepEqual(Object.values(menu.staffRestaurant).map(x => x.length), [1, 7, 7]);
  assert.equal(menu.snackCorner.western[0], '돈까스');
  assert.equal(menu.staffRestaurant.breakfast[0], '명란두부찌개');
});

test('identifies columns in any order, normalizes whitespace and <br>, strips prices and keeps partial blanks', () => {
  const html = coopHtml.replace('메밀소바+유부초밥', '').replace('돈까스<br>', ' 돈까스&nbsp;  (5,000원)<BR/>\r\n 6,000원 <br>');
  const menu = parseCoopMenu(html, '2026-09-18');
  assert.deepEqual(menu.snackCorner.snack, []);
  assert.equal(menu.snackCorner.western[0], '돈까스');
  assert.equal(menu.snackCorner.western.length, 8);
  const tables = html.match(/<table[\s\S]*?<\/table>/g)!;
  assert.deepEqual(parseCoopMenu(tables.reverse().join(''), '2026-09-18'), menu);
});

test('treats a date-only colspan row as an empty menu and a missing table as a structure error', () => {
  const menu = parseCoopMenu(emptyCoopHtml, '2026-09-19');
  assert.ok([...Object.values(menu.snackCorner), ...Object.values(menu.staffRestaurant)].every(x => x.length === 0));
  assert.throws(() => parseCoopMenu('<html>장애 페이지</html>', '2026-09-18'), /구조 오류/);
  assert.throws(() => parseCoopMenu(coopHtml.replace('양식코너', '변경됨').replace('라면코너', '가').replace('분식코너', '나').replace('<th>조식', '<th>다'), '2026-09-18'), /구조 오류/);
});

test('real 10/5 response: distinguishes the substitute-holiday notice from an empty staff tbody', async () => {
  const html = await readFile(new URL('../../../fixtures/kmou/coop-2026-10-05.html', import.meta.url), 'utf8');
  const menu = parseCoopMenu(html, '2026-10-05');
  assert.deepEqual(menu.snackCorner.western, ['*대체공휴일 미운영']);
  assert.deepEqual(menu.staffRestaurant, { breakfast: [], lunch: [], dinner: [] });
  assert.throws(() => parseCoopMenu(html, '2026-10-06'), /응답 날짜 오류/);
});

test('real 12/10 response: ignores empty cells appended without <tr>', async () => {
  const html = await readFile(new URL('../../../fixtures/kmou/coop-2026-12-10.html', import.meta.url), 'utf8');
  const menu = parseCoopMenu(html, '2026-12-10');
  assert.deepEqual(menu.staffRestaurant.breakfast, ['소고기뭇국']);
  assert.deepEqual(Object.values(menu.staffRestaurant).map(x => x.length), [1, 7, 7]);
  assert.equal(menu.snackCorner.snack[0], '간장불백');
});

test('never hides damaged menu columns or bodies as a normal empty menu', () => {
  // One damaged table fails its own restaurant only.
  for (const html of [
    coopHtml.replace('<td>명란두부찌개</td>', ''),
    coopHtml.replace('<td>명란두부찌개</td>', '<td colspan="3">명란두부찌개</td>'),
    coopHtml.replace('<td>명란두부찌개</td>', '<td rowspan="2">명란두부찌개</td>'),
  ]) {
    const menu = parseCoopMenu(html, '2026-09-18');
    assert.throws(() => coopSections(menu, 'teacher'), /구조 오류/);
    assert.equal(coopSections(menu, 'snack')[0]!.items[0], '돈까스');
  }
  for (const html of [
    coopHtml.replace(/<tbody>[\s\S]*?<\/tbody>/g, ''),
    emptyCoopHtml.replaceAll('2026년 09월 19일', '서버 점검중'),
  ]) assert.throws(() => parseCoopMenu(html, '2026-09-18'), /구조 오류/);
});

test('never hides invalid dates, HTTP errors or timeouts as an empty menu', async t => {
  fastMenuRetries(t);
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  await assert.rejects(fetchCoopDailyMenu('2026-02-30'), /존재하지 않는/);
  assert.equal(mock.mock.callCount(), 0);
  await assert.rejects(fetchCoopDailyMenu('2026-09-18'), /HTTP 503/);
  mock.mock.mockImplementation(async () => { throw new DOMException('Timeout', 'TimeoutError'); });
  await assert.rejects(fetchCoopDailyMenu('2026-09-18'), /coop, 2026-09-18.*TimeoutError.*총 5회/);
  assert.equal(mock.mock.callCount(), 10);
});

test('recovers from connection errors and failed bodies by fetching again', async t => {
  fastMenuRetries(t);
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    if (calls === 1) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
    if (calls === 2) return new Response(new ReadableStream({ start(controller) { controller.error(new Error('socket closed')); } }));
    return new Response(coopHtml);
  });
  assert.equal((await fetchCoopDailyMenu('2026-09-18')).staffRestaurant.dinner.length, 7);
  assert.equal(calls, 3);
});

test('recovers from transient HTTP errors but never retries permanent HTTP or parse errors', async t => {
  fastMenuRetries(t);
  let calls = 0;
  const mock = t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return calls < 3 ? new Response('', { status: calls === 1 ? 429 : 503 }) : new Response(coopHtml);
  });
  await fetchCoopDailyMenu('2026-09-18');
  assert.equal(mock.mock.callCount(), 3);
  mock.mock.mockImplementation(async () => new Response('', { status: 403 }));
  await assert.rejects(fetchCoopDailyMenu('2026-09-18'), /HTTP 403.*1회/);
  assert.equal(mock.mock.callCount(), 4);
  mock.mock.mockImplementation(async () => new Response('<html>변경된 표</html>'));
  await assert.rejects(fetchCoopDailyMenu('2026-09-18'), /구조 오류/);
  assert.equal(mock.mock.callCount(), 5);
});

const table = (heads: string[], rows: string[][]) => `<table><thead>${heads.map(head => `<th>${head}</th>`).join('')}</thead><tbody>${rows.flat().map(cell => `<td>${cell}</td>`).join('')}</tbody></table>`;
const staff = table(['조식', '중식', '석식'], [['죽', '비빔밥', '카레']]);

test('a renamed corner keeps its menu and shows the new name; one more corner is reported, one fewer stays blank', () => {
  const renamed = parseCoopMenu(table(['일품코너', '라면코너', '분식코너', '정식'], [['돈까스', '라면', '우동', '밥']]) + staff, '2026-09-18');
  assert.deepEqual(coopSections(renamed, 'snack').map(({ key, label, items }) => [key, label, items[0]]), [['western', '일품코너', '돈까스'], ['ramen', '라면코너', '라면'], ['snack', '분식코너', '우동'], ['set-meal', '정식', '밥']]);
  assert.equal(renamed.notes, undefined);
  const more = parseCoopMenu(table(['양식', '라면코너', '샐러드코너', '분식코너', '정식'], [['돈까스', '라면', '샐러드', '우동', '밥']]) + staff, '2026-09-18');
  assert.deepEqual(coopSections(more, 'snack').map(({ label, items }) => [label, items[0]]), [['양식', '돈까스'], ['라면코너', '라면'], ['분식코너', '우동'], ['정식', '밥']]);
  assert.deepEqual(more.notes?.map(({ key }) => key), ['corner:샐러드코너']);
  const fewer = parseCoopMenu(table(['양식코너', '분식코너', '정식'], [['돈까스', '우동', '밥']]) + staff, '2026-09-18');
  assert.deepEqual(fewer.snackCorner, { western: ['돈까스'], ramen: [], snack: ['우동'], setMeal: ['밥'] });
  assert.deepEqual(parseCoopMenu(table(['아침', '점심', '저녁'], [['죽', '비빔밥', '카레']]) + table(['가', '나'], [['1', '2']]), '2026-09-18').staffRestaurant.lunch, ['비빔밥']);
});

test('a day the school entered twice shows the later entry, cell by cell, and says so', () => {
  const heads = ['양식코너', '라면코너', '분식코너', '정식'];
  // As on 2024-05-31: the second entry changed one corner and left another blank.
  const twice = parseCoopMenu(table(heads, [['돈까스', '라면', '나베우동', '백미밥'], ['돈까스', '라면', '밀면', ' ']]) + staff, '2024-05-31');
  assert.deepEqual([twice.snackCorner.snack, twice.snackCorner.setMeal], [['밀면'], ['백미밥']]);
  assert.deepEqual(twice.notes?.map(({ key }) => key), ['twice:2024-05-31:snack']);
  assert.equal(parseCoopMenu(table(heads, [['돈까스', '라면', '우동', '밥'], ['돈까스', '라면', '우동', '밥']]) + staff, '2024-05-31').notes, undefined, 'the same twice is nothing to look at');
});
