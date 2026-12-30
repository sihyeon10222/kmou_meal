import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lastDue, looksAgain, nextRun, nextWeeklyPost, normalizeResumeDate, postedWeek, storyDayOn, targetsOn, timeLabel, weeksOn } from '../../../src/domain/schedule.js';
import { DEFAULT_SETTINGS, type Settings, type Weekday } from '../../../src/domain/settings.js';

const edited = (change: (posting: Settings['posting']) => void) => { const settings = structuredClone(DEFAULT_SETTINGS); change(settings.posting); return settings; };
/** Tuesday, December 29 in Korea. */
const at = (time: string, date = '2026-12-29') => new Date(`${date}T${time}:00+09:00`);

test('the next run follows the clock: the Stories daily at 22:00, the feed at 18:00', () => {
  assert.deepEqual(nextRun(DEFAULT_SETTINGS, 'weekly', at('17:59')), { date: '2026-12-29', targets: ['2026-12-28'] });
  assert.deepEqual(nextRun(DEFAULT_SETTINGS, 'weekly', at('18:00')), { date: '2026-12-30', targets: ['2026-12-28'] });
  assert.deepEqual(nextRun(DEFAULT_SETTINGS, 'weekly', at('19:00', '2027-01-01')), { date: '2027-01-02', targets: ['2026-12-28'] }, 'Saturday still looks for a Sunday menu');
  assert.deepEqual(nextRun(DEFAULT_SETTINGS, 'story', at('21:59')), { date: '2026-12-29', targets: ['2026-12-30'] });
  assert.deepEqual(nextRun(DEFAULT_SETTINGS, 'story', at('00:30', '2026-12-30')), { date: '2026-12-30', targets: ['2026-12-31'] }, 'still the 29th in UTC');
});

const posting = (day: Weekday, week: 'auto' | 'this' | 'next' = 'auto') => edited(posting => { posting.weeklyDay = day; posting.weeklyWeek = week; });

test('the posting day decides the week, and the days after it keep looking until Saturday', () => {
  // Monday, December 28 to Sunday, January 3; then Monday the 4th.
  const dates = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'];
  const now = '2026-12-28', next = '2027-01-04';
  const weeks = (day: Weekday) => dates.map(date => weeksOn(posting(day), date));
  assert.deepEqual(weeks('sun'), [[now], [now], [now], [now], [now], [now], [next], [next]]);
  assert.deepEqual(weeks('mon'), [[now], [now], [now], [now], [now], [now], [], [next]], 'a Monday post is about its own week');
  assert.deepEqual(weeks('wed'), [[], [], [now], [now], [now], [now], [], []]);
  assert.deepEqual(weeks('thu'), [[now], [now], [now], [now, next], [now, next], [now, next], [next], [next]], 'the next week goes last, on top of the profile');
  assert.deepEqual(weeks('sat'), [[now], [now], [now], [now], [now], [now, next], [next], [next]]);
});

test('the operator can post the other week on any day', () => {
  const dates = ['2026-12-28', '2026-12-29', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04'], now = '2026-12-28', next = '2027-01-04', after = '2027-01-11';
  const weeks = (day: Weekday, week: 'this' | 'next') => dates.map(date => weeksOn(posting(day, week), date));
  assert.deepEqual(weeks('mon', 'next'), [[now, next], [now, next], [now, next], [now, next], [next], [next, after]], 'a week ahead, and looked after for all of it');
  assert.deepEqual(weeks('fri', 'this'), [[], [], [now], [now], [], []]);
  assert.deepEqual(weeks('sun', 'this'), [[], [], [], [], [now], []], 'a week that is over goes out when that is what was chosen');
  assert.deepEqual([posting('mon'), posting('sun'), posting('mon', 'next'), posting('sun', 'this')].map(settings => nextWeeklyPost(settings, at('19:00'))), [
    { date: '2027-01-04', targets: [next] }, { date: '2027-01-03', targets: [next] }, { date: '2027-01-04', targets: [after] }, { date: '2027-01-03', targets: [now] }]);
  assert.deepEqual((['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const).map(day => postedWeek(posting(day))), ['this', 'this', 'this', 'next', 'next', 'next', 'next']);
});

test('the next post is on the posting day, about this week until Wednesday and the next one from Thursday', () => {
  const post = (day: Weekday) => { const { date, targets } = nextWeeklyPost(posting(day), at('19:00'))!; return [date, ...targets]; };
  assert.deepEqual((['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const).map(post), [
    ['2027-01-04', '2027-01-04'], ['2027-01-05', '2027-01-04'], ['2026-12-30', '2026-12-28'], ['2026-12-31', '2027-01-04'], ['2027-01-01', '2027-01-04'], ['2027-01-02', '2027-01-04'], ['2027-01-03', '2027-01-04'],
  ]);
  assert.equal(nextWeeklyPost(edited(settings => { settings.weekly = false; }), at('19:00')), undefined);
});

test('a post is looked at again only while a later day of its table can still get a menu', () => {
  const monday = '2027-01-04', again = (restaurant: 'teacher' | 'dormitory') => ['2027-01-03', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09'].map(today => looksAgain(DEFAULT_SETTINGS, restaurant, monday, today));
  assert.deepEqual(again('teacher'), [true, true, false, false, false], 'Friday\'s run comes after Friday\'s menu');
  assert.deepEqual(again('dormitory'), [true, true, true, true, false]);
});

test('Story days, switches and a pause that ends all move the next run', () => {
  assert.deepEqual(nextRun(edited(posting => { posting.storyDays.wed = false; }), 'story', at('12:00')), { date: '2026-12-30', targets: ['2026-12-31'] }, 'a Story day is the day of the menu');
  assert.equal(nextRun(edited(posting => { posting.weekly = false; }), 'weekly', at('12:00')), undefined);
  assert.equal(nextRun(edited(posting => { posting.enabled = false; }), 'story', at('12:00')), undefined);
  assert.equal(nextRun(edited(posting => { posting.enabled = false; posting.resumeOn = '2027-01-05'; }), 'weekly', at('12:00'))!.date, '2027-01-05');
  // Only the residences have weekend menus.
  const campus = edited(posting => { posting.restaurants.dormitory = 'weekly'; posting.restaurants.badaro = false; });
  assert.deepEqual([targetsOn(campus, 'story', '2027-01-01'), targetsOn(campus, 'story', '2027-01-03'), targetsOn(campus, 'weekly', '2027-01-01'), targetsOn(campus, 'weekly', '2027-01-03')], [[], ['2027-01-04'], ['2026-12-28'], ['2027-01-04']]);
});

test('a typed date is the next such day, never today, the past or a day far away', () => {
  const read = (text: string) => normalizeResumeDate(text, '2026-12-29');
  for (const text of ['1/5', '01/05', '1.5', '1월 5일', '2027-01-05', '2027년 1월 5일', ' 1 / 5 ']) assert.equal(read(text), '2027-01-05', text);
  assert.deepEqual([read('12/30'), read('7/17'), read('내일')], ['2026-12-30', '2027-07-17', '2026-12-30']);
  for (const text of ['12/29', '12/28', '2026-12-29', '2/30', '13/1', '7/18', '오늘', '어제', 'constructor', '5', '', '1/5/3']) assert.equal(read(text), undefined, text);
});

test('the times and whose menu is shown are the operator\'s', () => {
  assert.deepEqual(['07:00', '07:30', '12:00', '18:00', '19:05', '20:00', '22:00'].map(timeLabel), ['오전 7시', '오전 7시 30분', '낮 12시', '오후 6시', '오후 7시 5분', '밤 8시', '밤 10시']);
  const morning = edited(posting => { posting.storyTime = '07:30'; }), noon = edited(posting => { posting.storyTime = '12:00'; }), chosen = edited(posting => { posting.storyTime = '07:30'; posting.storyMenu = 'tomorrow'; });
  assert.deepEqual([DEFAULT_SETTINGS, morning, noon, chosen].map(settings => storyDayOn(settings, '2026-12-31')), ['2027-01-01', '2026-12-31', '2027-01-01', '2027-01-01']);
  assert.deepEqual([nextRun(morning, 'story', at('07:29')), nextRun(morning, 'story', at('07:30'))], [{ date: '2026-12-29', targets: ['2026-12-29'] }, { date: '2026-12-30', targets: ['2026-12-30'] }]);
  assert.deepEqual(nextRun(edited(posting => { posting.storyTime = '07:30'; posting.storyDays.wed = false; }), 'story', at('12:00')), { date: '2026-12-31', targets: ['2026-12-31'] }, 'a Story day stays the day of the menu');
  assert.equal(nextWeeklyPost(edited(posting => { posting.weeklyTime = '09:00'; posting.weeklyDay = 'tue'; }), at('08:00'))!.date, '2026-12-29');
  assert.deepEqual([lastDue(DEFAULT_SETTINGS, 'story', at('22:19')).date, lastDue(DEFAULT_SETTINGS, 'story', at('22:20')).date], ['2026-12-28', '2026-12-29'], 'GitHub gets some time to begin');
});
