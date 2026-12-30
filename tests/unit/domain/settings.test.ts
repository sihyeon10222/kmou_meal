import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asOf, DEFAULT_SETTINGS, heldBy, normalizeHours, normalizePlace, parseSettings, serializeSettings } from '../../../src/domain/settings.js';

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
