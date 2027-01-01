import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asOf, closedCells, DEFAULT_SETTINGS, heldBy, normalizeHours, normalizePlace, normalizeTime, parseSettings, serializeSettings, settingsOn, withDated, type Settings } from '../../../src/domain/settings.js';

test('no stored settings means the defaults, which publish as before', () => {
  for (const text of [undefined, '', '  ', '{}']) assert.deepEqual(parseSettings(text), { settings: DEFAULT_SETTINGS, warnings: [] });
  assert.equal(DEFAULT_SETTINGS.posting.enabled, true);
  assert.deepEqual(Object.values(DEFAULT_SETTINGS.posting.restaurants), [true, true, true, true]);
  assert.deepEqual(DEFAULT_SETTINGS.restaurants.badaro.hours.weekend, { breakfast: '', lunch: '', dinner: '' }, 'unannounced hours are not guessed');
});

test('stored settings hold only what differs and read back the same', () => {
  const settings = structuredClone(DEFAULT_SETTINGS);
  assert.equal(serializeSettings(settings), '{}');
  settings.posting.enabled = false;
  settings.posting.pausedOn = '2027-01-03';
  settings.posting.resumeOn = '2027-01-10';
  settings.posting.restaurants.badaro = false;
  settings.posting.restaurants.snack = 'story';
  settings.posting.weeklyDay = 'mon';
  settings.posting.weeklyWeek = 'next';
  settings.posting.storyDays.sat = false;
  settings.art.monthlyBudget = 5;
  settings.notify = 'all';
  settings.restaurants.badaro.place = '승선생활관 2층';
  settings.restaurants.teacher.hours.weekday.dinner = '';
  settings.restaurants.teacher.hours.vacation = { breakfast: '', lunch: '12:00~13:00', dinner: '' };
  settings.restaurants.dormitory.hours.vacation = null;
  settings.restaurants.dormitory.vacationClosed.breakfast = false;
  settings.restaurants.snack.vacationClosed['set-meal'] = true;
  const text = serializeSettings(settings);
  assert.deepEqual(JSON.parse(text).posting, { enabled: false, pausedOn: '2027-01-03', resumeOn: '2027-01-10', restaurants: { badaro: false, snack: 'story' }, storyDays: { sat: false }, weeklyDay: 'mon', weeklyWeek: 'next' });
  assert.deepEqual(JSON.parse(text).restaurants.snack, { vacationClosed: { 'set-meal': true } });
  assert.deepEqual(parseSettings(text), { settings, warnings: [] });
  assert.equal(DEFAULT_SETTINGS.posting.enabled, true, 'the defaults are never edited in place');
});

test('a run that cannot tell whether it may post must fail', () => {
  assert.throws(() => parseSettings('{oops'), /올바른 JSON/);
  assert.throws(() => parseSettings('[]'), /JSON 객체/);
  assert.throws(() => parseSettings('{"posting":false}'), /posting/);
  assert.throws(() => parseSettings('{"posting":{"enabled":"off"}}'), /posting\.enabled/);
  assert.throws(() => parseSettings('{"posting":{"restaurants":{"snack":0}}}'), /posting\.restaurants\.snack/);
  assert.throws(() => parseSettings('{"posting":{"restaurants":{"snack":"feed"}}}'), /posting\.restaurants\.snack/);
  for (const day of ['월', 'Monday', 1]) assert.throws(() => parseSettings(JSON.stringify({ posting: { weeklyDay: day } })), /posting\.weeklyDay/);
  assert.throws(() => parseSettings('{"posting":{"weeklyWeek":"last"}}'), /posting\.weeklyWeek/);
  assert.throws(() => parseSettings('{"posting":{"storyDays":["mon"]}}'), /posting\.storyDays/);
  assert.throws(() => parseSettings('{"posting":{"storyDays":{"mon":"off"}}}'), /posting\.storyDays\.mon/);
  // A pause that ended on a misread day would post again on its own.
  for (const day of ['1/5', '2027-02-30', 5]) assert.throws(() => parseSettings(JSON.stringify({ posting: { enabled: false, resumeOn: day } })), /posting\.resumeOn/);
  // Misspelled by hand on GitHub: silently ignored, these would leave posting on.
  for (const text of ['{"posting":{"enable":false}}', '{"enabled":false}', '{"Posting":{"enabled":false}}', '{"posting.enabled":false}', '{"posting":{"restaurants":{"teachers":false}}}', '{"posting":{"weeklyDays":{"mon":false}}}', '{"posting":{"storyDays":{"Mon":false}}}']) {
    assert.throws(() => parseSettings(text), /알 수 없는 게시 항목/, text);
  }
});

test('a wrong decoration value costs only its default, and unknown keys from another version are ignored', () => {
  const { settings, warnings } = parseSettings(JSON.stringify({
    future: 1, display: { hours: 'yes', place: false }, art: { food: 'pro', sides: 3, model: '../x', monthlyBudget: 999 }, notify: 'loud',
    thousandWon: { restaurant: 'cafe' }, restaurants: { teacher: { place: '<b>어울림관</b>', hours: { weekday: { lunch: '25:00~26:00', dinner: '17:30~19:00' } } }, dormitory: { vacationClosed: { breakfast: 'no', lunch: true, brunch: true } } },
  }));
  assert.deepEqual(warnings.sort(), ['art.food', 'art.model', 'art.monthlyBudget', 'art.sides', 'display.hours', 'restaurants.dormitory.vacationClosed.breakfast', 'restaurants.teacher.hours.weekday.lunch', 'restaurants.teacher.place', 'settings.notify', 'thousandWon.restaurant']);
  assert.equal(settings.art.sides, 2);
  assert.equal(parseSettings('{"art":{"sides":0}}').settings.art.sides, 0);
  assert.equal(settings.display.place, false);
  assert.equal(settings.display.hours, true);
  assert.equal(settings.restaurants.teacher.hours.weekday.lunch, '11:30~13:30');
  assert.equal(settings.restaurants.teacher.hours.weekday.dinner, '17:30~19:00');
  assert.deepEqual(settings.restaurants.dormitory.vacationClosed, { breakfast: true, lunch: true, dinner: false });
});

test('a pause ends by itself on its day and not before', () => {
  const { settings } = parseSettings('{"posting":{"enabled":false,"pausedOn":"2026-12-29","resumeOn":"2027-01-05","story":false}}');
  assert.equal(asOf(settings, '2027-01-04'), settings);
  assert.deepEqual(asOf(settings, '2027-01-05').posting, { ...DEFAULT_SETTINGS.posting, story: false }, 'the other switches stay');
  assert.equal(asOf(settings, '2027-03-01').posting.enabled, true);
  assert.equal(settings.posting.enabled, false, 'what was stored is not edited');
  const { settings: open } = parseSettings('{"posting":{"enabled":false}}');
  assert.equal(asOf(open, '2030-01-01').posting.enabled, false, 'a pause without an end waits for the operator');
});

test('a menu day off and a feed switched off per restaurant hold scheduled runs only', () => {
  const { settings } = parseSettings('{"posting":{"restaurants":{"snack":"story","badaro":"weekly"},"storyDays":{"wed":false}}}');
  const tuesday = '2026-12-29', wednesday = '2026-12-30';
  assert.deepEqual([heldBy(settings, 'story', 'teacher', true, wednesday), heldBy(settings, 'story', 'teacher', true, tuesday), heldBy(settings, 'story', 'teacher', false, wednesday)], ['쉬는 요일', undefined, undefined]);
  assert.deepEqual([heldBy(settings, 'weekly', 'snack', true), heldBy(settings, 'story', 'snack', true), heldBy(settings, 'story', 'badaro', true), heldBy(settings, 'weekly', 'badaro', true)], ['Story만 올리는 식당', undefined, '주간 피드만 올리는 식당', undefined]);
});

test('typed hours are normalised; anything that is not a time range is refused', () => {
  assert.equal(normalizeHours('8:00 - 10:00'), '08:00~10:00');
  assert.equal(normalizeHours('11:30～13:30'), '11:30~13:30');
  assert.equal(normalizeHours('없음'), '');
  assert.equal(normalizeHours(' '), '');
  assert.equal(normalizeHours('20:00~24:00'), '20:00~24:00');
  for (const text of ['11시~1시', '13:00', '13:00~11:00', '10:00~10:00', '10:70~11:00', '23:00~25:00', '08:00~10:00 <b>']) assert.equal(normalizeHours(text), undefined, text);
});

test('a place is short, plain text', () => {
  assert.equal(normalizePlace('  어울림관   5층 '), '어울림관 5층');
  assert.equal(normalizePlace('없음'), '');
  for (const text of ['어울림관 5층 교직원식당 입구', '<b>5층', '5층📍', '5층\u202e']) assert.equal(normalizePlace(text), undefined, text);
});

test('a typed time of day is read, unless no run may start then', () => {
  for (const [text, time] of [['21:30', '21:30'], ['7:05', '07:05'], ['밤 9시 30분', '21:30'], ['오후 6시', '18:00'], ['오전 7시 반', '07:30'], ['낮 12시', '12:00'], ['저녁 7시', '19:00'], ['22시', '22:00'], ['오후 18시', '18:00'], ['23:00', '23:00'], ['06:00', '06:00']]) assert.equal(normalizeTime(text!), time, text);
  for (const text of ['23:01', '5:59', '밤 12시 30분', '24:00', '21:60', '9', '곧', '', '21:30 이후']) assert.equal(normalizeTime(text), undefined, text);
});

test('the times are kept with the settings, and a wrong one stops a real run', () => {
  const { settings } = parseSettings('{"posting":{"storyTime":"07:30","weeklyTime":"17:00","storyMenu":"tomorrow","timesSetAt":"2026-12-29T03:00:00.000Z"}}');
  assert.deepEqual([settings.posting.storyTime, settings.posting.weeklyTime, settings.posting.storyMenu], ['07:30', '17:00', 'tomorrow']);
  assert.deepEqual(parseSettings(serializeSettings(settings)).settings, settings);
  for (const posting of [{ storyTime: '7:30' }, { storyTime: '24:00' }, { weeklyTime: 18 }, { storyMenu: 'yesterday' }]) assert.throws(() => parseSettings(JSON.stringify({ posting })), /KMOU_SETTINGS의 posting\./);
  assert.equal(asOf(settings, '2026-12-31').posting.timesSetAt, '2026-12-29T03:00:00.000Z');
  assert.deepEqual(asOf(settings, '2027-01-02').posting, { ...settings.posting, timesSetAt: '' }, 'nothing asks for it any more');
});

const edit = (settings: Settings, change: (settings: Settings) => void) => { const edited = structuredClone(settings); change(edited); return edited; };
test('an announced change begins on its day, may end by itself, and leaves later edits of the rest alone', () => {
  const place = (settings: Settings, date: string) => settingsOn(settings, date).restaurants.teacher.place;
  let settings = withDated(DEFAULT_SETTINGS, '2027-01-04', edit(DEFAULT_SETTINGS, ({ restaurants }) => { restaurants.teacher.place = '어울림관 2층'; }));
  assert.deepEqual(['2027-01-03', '2027-01-04', '2027-06-01'].map(date => place(settings, date)), ['어울림관 5층', '어울림관 2층', '어울림관 2층']);
  settings.restaurants.teacher.hours.weekday.lunch = '12:00~13:00';
  assert.equal(settingsOn(settings, '2027-01-04').restaurants.teacher.hours.weekday.lunch, '12:00~13:00');
  settings = withDated(settings, '2027-01-04', settingsOn(settings, '2027-01-04'), '2027-01-08');
  assert.deepEqual(['2027-01-08', '2027-01-09'].map(date => place(settings, date)), ['어울림관 2층', '어울림관 5층']);
  settings = withDated(settings, '2027-01-06', edit(settingsOn(settings, '2027-01-06'), ({ restaurants }) => { restaurants.teacher.place = '학생회관 1층'; }));
  assert.deepEqual(['2027-01-05', '2027-01-06', '2027-02-01'].map(date => place(settings, date)), ['어울림관 2층', '학생회관 1층', '학생회관 1층'], 'the later announcement wins');
  assert.deepEqual(parseSettings(serializeSettings(settings)).settings, settings);
  assert.deepEqual(withDated(settings, '2027-01-06', settingsOn({ ...settings, dated: settings.dated.slice(0, 1) }, '2027-01-06')).dated.length, 1, 'nothing changed is nothing to wait for');
});

test('a change becomes the setting itself once its week is over, and one that ended is dropped', () => {
  const moved = (from: string, until = '') => withDated(DEFAULT_SETTINGS, from, edit(DEFAULT_SETTINGS, ({ restaurants }) => { restaurants.teacher.closed.breakfast = true; }), until);
  const friday = moved('2027-01-08');
  assert.equal(asOf(friday, '2027-01-10'), friday, 'a repost on Sunday may still draw Thursday');
  const later = asOf(friday, '2027-01-11');
  assert.deepEqual([later.dated, later.restaurants.teacher.closed.breakfast], [[], true]);
  assert.equal(asOf(moved('2027-01-04'), '2027-01-04').dated.length, 0, 'no image of that Monday\'s week shows a day before it');
  const ended = asOf(moved('2027-01-04', '2027-01-08'), '2027-01-11');
  assert.deepEqual(ended, DEFAULT_SETTINGS);
  assert.equal(asOf(moved('2027-01-04', '2027-01-08'), '2027-01-10').dated.length, 1);
});

test('a wrong announced change costs only itself', () => {
  const { settings, warnings } = parseSettings(JSON.stringify({ dated: [{ from: '2027-01-04', thousandWon: { restaurant: 'cafe' }, restaurants: { teacher: { place: '어울림관 2층' } } }, { from: '1/5' }, { from: '2027-02-01', until: '2027-01-01' }, 'x'] }));
  assert.deepEqual(settings.dated, [{ from: '2027-01-04', until: '', change: { restaurants: { teacher: { place: '어울림관 2층' } } } }]);
  assert.deepEqual(warnings, ['dated.2027-01-04.thousandWon.restaurant', 'dated.1', 'dated.2', 'dated.3']);
  assert.deepEqual(parseSettings('{"dated":{}}').warnings, ['dated']);
});

test('a cell rests all year or in the vacation only', () => {
  const settings = edit(DEFAULT_SETTINGS, ({ restaurants }) => { restaurants.dormitory.closed.dinner = true; });
  assert.deepEqual([closedCells(settings, 'dormitory', '2026-12-10', false), closedCells(settings, 'dormitory', '2026-12-30', true)], [{ breakfast: false, lunch: false, dinner: true }, { breakfast: true, lunch: false, dinner: true }]);
});

test('dish rules, model names, words and muted news are checked one by one, and none of them can stop posting', () => {
  const stored = { art: { reader: '@cf/google/gemma-4-26b-a4b-it', judge: 'https://evil.test', dishes: { 적도제: 'hide', 콩불고기: 'as:제육볶음', 'a=b': 'hide', 밥: 'pro' } },
    caption: { note: 3, tags: { snack: '#학식', teacher: 'a b!' } }, muted: { updates: true, art: 'yes' }, restartMissed: true, restaurants: { snack: { name: '학생식당' }, teacher: { name: '아주아주 긴 이름' } } };
  const { settings, warnings } = parseSettings(JSON.stringify(stored));
  assert.deepEqual([settings.art.reader, settings.art.judge, settings.art.dishes], [stored.art.reader, DEFAULT_SETTINGS.art.judge, { 적도제: 'hide', 콩불고기: 'as:제육볶음' }]);
  assert.deepEqual([settings.caption.note, settings.caption.tags.snack, settings.caption.tags.teacher], ['', '#학식', DEFAULT_SETTINGS.caption.tags.teacher]);
  assert.deepEqual([settings.muted.updates, settings.muted.art, settings.restartMissed, settings.restaurants.snack.name, settings.restaurants.teacher.name], [true, false, true, '학생식당', '']);
  assert.deepEqual(warnings.sort(), ['art.dishes.a=b', 'art.dishes.밥', 'art.judge', 'caption.note', 'caption.tags.teacher', 'muted.art', 'restaurants.teacher.name'].sort());
  assert.deepEqual(parseSettings(serializeSettings(settings)), { settings, warnings: [] });
  assert.deepEqual(DEFAULT_SETTINGS.art.dishes, {}, 'the defaults are never edited in place');
});
