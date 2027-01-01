import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coversDay, editSections, parseMenuEdits, readMenuBlock, readMenuLines, serializeMenuEdits, withCell, type MenuEdits } from '../../../src/domain/menu-edits.js';
import { mealSections } from '../../../src/domain/menu.js';

const today = '2027-01-06';

test('a cell is read line by line, and only an explicit word leaves it blank', () => {
  assert.deepEqual(readMenuLines(' 쌀밥 \r\n\n미역국\t(소고기)\n'), ['쌀밥', '미역국 (소고기)']);
  for (const text of ['없음', ' - ']) assert.deepEqual(readMenuLines(text), []);
  for (const text of ['', '  \n', 'ㄱ'.repeat(41), Array(21).fill('밥').join('\n')]) assert.equal(readMenuLines(text), undefined);
});

test('what cannot be read is left out, so the school\'s menu is posted instead', () => {
  assert.deepEqual(parseMenuEdits(undefined), { edits: {}, broken: false });
  assert.deepEqual(parseMenuEdits('{oops'), { edits: {}, broken: true });
  const { edits, broken } = parseMenuEdits(JSON.stringify({ '2027-01-06': { snack: { western: ['돈까스'], brunch: ['x'] }, cafe: {} }, '2027-13-01': { snack: {} }, '2027-01-07': { dormitory: { lunch: '밥' } } }));
  assert.deepEqual([edits, broken], [{ '2027-01-06': { snack: { western: ['돈까스'] } } }, true]);
});

test('weeks that are over are dropped on saving, and too much is refused instead of cut', () => {
  const day = { dormitory: { lunch: ['밥'] } };
  assert.equal(serializeMenuEdits({ '2027-01-05': day, '2027-01-03': day, '2027-01-04': day }, today), JSON.stringify({ '2027-01-04': day, '2027-01-05': day }));
  const long = Object.fromEntries(Array.from({ length: 14 }, (_, index) => [`2027-01-${String(index + 4).padStart(2, '0')}`, { dormitory: { lunch: Array<string>(20).fill('가'.repeat(40)), dinner: Array<string>(20).fill('가'.repeat(40)) } }]));
  assert.throws(() => serializeMenuEdits(long, today), /너무 많아/);
});

test('a day counts as typed whole only when every cell was, blank ones included', () => {
  let edits: MenuEdits = withCell({}, { restaurant: 'dormitory', date: today, cell: 'lunch' }, ['밥']);
  assert.equal(coversDay(edits, 'dormitory', today), false);
  for (const cell of ['breakfast', 'dinner']) edits = withCell(edits, { restaurant: 'dormitory', date: today, cell }, []);
  assert.equal(coversDay(edits, 'dormitory', today), true);
  assert.equal(coversDay(edits, 'badaro', today), false);
  const school = mealSections({ breakfast: ['빵'], lunch: ['국수'], dinner: ['죽'] });
  assert.deepEqual(editSections(school, edits, 'dormitory', today), { sections: mealSections({ breakfast: [], lunch: ['밥'], dinner: [] }), edited: ['breakfast', 'lunch', 'dinner'] });
  assert.deepEqual(editSections(school, edits, 'badaro', today), { sections: school, edited: [] });
  for (const cell of ['breakfast', 'lunch', 'dinner']) edits = withCell(edits, { restaurant: 'dormitory', date: today, cell }, undefined);
  assert.deepEqual(edits, {});
});

test('several cells are read from one message by their heads; a dish named like a corner is no head', () => {
  const read = (text: string, day?: string) => { const found = readMenuBlock(text, 'snack', today, day); return 'problem' in found ? found.problem : found.entries.map(({ place, lines }) => `${place.date} ${place.cell}: ${lines.join('/')}`); };
  assert.deepEqual(read('1/7 라면코너\n라면\n치즈라면\n\n분식코너\n우동\n내일 정식\n없음'), ['2027-01-07 ramen: 라면/치즈라면', '2027-01-07 snack: 우동', '2027-01-07 set-meal: ']);
  assert.deepEqual(read('1월 7일(목) 분식:\n우동'), ['2027-01-07 snack: 우동'].map(line => line));
  assert.deepEqual(read('양식코너\n돈까스', '2027-01-08'), ['2027-01-08 western: 돈까스']);
  assert.match(String(read('양식코너\n돈까스')), /날짜도/);
  assert.match(String(read('1/7 양식코너\n분식코너\n우동')), /양식코너의 메뉴를 읽지 못했습니다/);
});
