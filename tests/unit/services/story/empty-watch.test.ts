import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyMenuStreaks, expectedMenuDays } from '../../../../src/services/story/empty-watch.js';
import { emptyMenuNotice, notifyEmptyMenus } from '../../../../src/services/story/notifications.js';
import type { RunResult } from '../../../../src/services/story/run.js';
import type { HolidayLookup } from '../../../../src/services/holidays.js';

const lookup: HolidayLookup = {
  holidays: new Map([['2027-05-05', '어린이날']]),
  terms: [{ start: '2027-03-02', end: '2027-06-21' }],
};
const meals = { date: '', breakfast: ['밥'], lunch: ['국'], dinner: ['면'] };
const coop = (filled: boolean) => ({
  date: '', snackCorner: { western: filled ? ['돈까스'] : [], ramen: [], snack: [], setMeal: [] },
  staffRestaurant: { breakfast: [], lunch: filled ? ['백반'] : [], dinner: [] },
});
const empty = (mode: RunResult['mode'], targetDate: string): RunResult => ({ mode, targetDate, status: 'published', emptyMenu: true });

test('expected menu days skip weekends and holidays, and stop at the start of the semester', () => {
  // Thursday May 6: Wednesday is a holiday, so the two days before are Tuesday and Monday.
  assert.deepEqual(expectedMenuDays('2027-05-06', lookup, 2), ['2027-05-03', '2027-05-04']);
  assert.deepEqual(expectedMenuDays('2027-04-12', lookup, 2), ['2027-04-08', '2027-04-09']);
  assert.equal(expectedMenuDays('2027-05-05', lookup, 2), undefined, 'a holiday target');
  assert.equal(expectedMenuDays('2027-04-10', lookup, 2), undefined, 'a Saturday target');
  assert.equal(expectedMenuDays('2027-03-03', lookup, 2), undefined, 'the second day of the semester');
  assert.equal(expectedMenuDays('2027-07-01', lookup, 2), undefined, 'a vacation day');
  assert.deepEqual(expectedMenuDays('2027-07-01', lookup, 2, true), ['2027-06-29', '2027-06-30'], 'vacation weekdays are counted apart');
  assert.equal(expectedMenuDays('2027-06-23', lookup, 2, true), undefined, 'the second day of the vacation');
  assert.equal(expectedMenuDays('2027-04-12', { holidays: new Map() }, 2), undefined, 'no semesters to judge by');
});

test('a restaurant blank on the target and on the two expected days before it is a streak', async () => {
  const asked: string[] = [];
  const streaks = await emptyMenuStreaks(
    [empty('today_dormitory_full', '2027-04-14'), empty('today_badaro_full', '2027-04-14'), empty('today_snack', '2027-04-14'),
      { mode: 'today_teacher_full', targetDate: '2027-04-14', status: 'published' }],
    lookup, {
      // The response changed shape: every day reads as no data.
      fetchDormitory: async date => { asked.push(`dorm:${String(date)}`); return null; },
      // The school is only late with tomorrow's menu.
      fetchBadaro: async date => { asked.push(`badaro:${String(date)}`); return { ...meals }; },
      fetchCoop: async date => { asked.push(`coop:${date}`); return coop(false); },
    });
  assert.deepEqual(streaks.map(streak => [streak.restaurant, streak.dates]), [
    ['dormitory', ['2027-04-12', '2027-04-13', '2027-04-14']], ['snack', ['2027-04-12', '2027-04-13', '2027-04-14']],
  ]);
  assert.deepEqual(asked, ['dorm:2027-04-12', 'dorm:2027-04-13', 'badaro:2027-04-12', 'coop:2027-04-12', 'coop:2027-04-13']);
});

test('nothing is reported for single meals, unpublished Stories, a failed lookup or a missing holiday lookup', async () => {
  const fetchers = {
    fetchDormitory: async () => null, fetchBadaro: async () => { throw new Error('timeout'); }, fetchCoop: async () => coop(false),
  };
  const warn = console.warn; console.warn = () => undefined;
  try {
    assert.deepEqual(await emptyMenuStreaks([
      empty('today_dormitory_lunch', '2027-04-14'), empty('today_badaro_full', '2027-04-14'),
      { ...empty('today_snack', '2027-04-14'), status: 'failed' }, { mode: 'today_teacher_full', targetDate: '2027-04-14', status: 'published', closure: '식당 휴무' },
    ], lookup, fetchers), []);
    assert.deepEqual(await emptyMenuStreaks([empty('today_dormitory_full', '2027-04-14')], undefined, fetchers), []);
  } finally { console.warn = warn; }
});

test('during a vacation only all four restaurants staying blank is reported', async () => {
  const target = '2027-07-01';
  const closed = (['today_dormitory_full', 'today_badaro_full', 'today_snack', 'today_teacher_full'] as const)
    .map((mode): RunResult => ({ mode, targetDate: target, status: 'skipped', vacation: '학기' }));
  const blank = { fetchDormitory: async () => null, fetchBadaro: async () => null, fetchCoop: async () => coop(false) };
  assert.deepEqual(await emptyMenuStreaks(closed, lookup, blank),
    [{ restaurant: 'all', title: '네 식당 모두', dates: ['2027-06-29', '2027-06-30', target] }]);
  // One restaurant open on any of the days, or on the target, means the school's pages are still read.
  assert.deepEqual(await emptyMenuStreaks(closed, lookup, { ...blank, fetchCoop: async date => coop(date === '2027-06-30') }), []);
  assert.deepEqual(await emptyMenuStreaks([{ ...closed[0]!, status: 'published', vacation: undefined! }, ...closed.slice(1)], lookup, blank), []);
  assert.deepEqual(await emptyMenuStreaks(closed.slice(0, 1), lookup, blank), [], 'a run of one restaurant');
  const notice = emptyMenuNotice([{ restaurant: 'all', title: '네 식당 모두', dates: ['2027-06-29', '2027-06-30', target] }]);
  assert.match(notice, /방학 평일인데 네 식당의 식단이 모두 3일 연속 비어 있습니다/);
  assert.doesNotMatch(notice, /학교 업데이트 전/);
});

test('the notice names the restaurants and days, and a restaurant is reported once a week', async t => {
  const streak = { restaurant: 'dormitory' as const, title: '기숙사 식단', dates: ['2027-04-12', '2027-04-13', '2027-04-14'] };
  const notice = emptyMenuNotice([streak], 'https://github.com/owner/repo/actions/runs/42');
  assert.match(notice, /^@sihyeon10222 학기 중 평일인데 식단이 3일 연속 비어 있습니다\./);
  assert.match(notice, /\| 기숙사 식단 \| 4\/12, 4\/13, 4\/14 \|/);
  assert.match(notice, /실행 기록: https:\/\/github\.com\/owner\/repo\/actions\/runs\/42/);

  const comments: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    if (init?.method === 'POST') { comments.push((JSON.parse(String(init.body)) as { body: string }).body); return Response.json({}); }
    if (path.endsWith('/comments')) return Response.json(comments.map(body => ({ body })));
    return Response.json([{ number: 9, title: 'KMOU 빈 식단 알림' }]);
  });
  const env = { GITHUB_TOKEN: 'token', GITHUB_REPOSITORY: 'owner/repo', GITHUB_RUN_ID: '42' };
  assert.equal(await notifyEmptyMenus([streak], env), true);
  assert.equal(await notifyEmptyMenus([{ ...streak, dates: ['2027-04-13', '2027-04-14', '2027-04-15'] }], env), false);
  assert.equal(comments.length, 1, 'the same week is not reported twice');
  assert.match(comments[0]!, /kmou-empty-menu:dormitory:2027-W15/);
  await notifyEmptyMenus([{ ...streak, dates: ['2027-04-15', '2027-04-16', '2027-04-19'] },
    { restaurant: 'snack', title: '학식 식단', dates: ['2027-04-15', '2027-04-16', '2027-04-19'] }], env);
  assert.equal(comments.length, 2);
  assert.match(comments[1]!, /kmou-empty-menu:dormitory:2027-W16.*kmou-empty-menu:snack:2027-W16/);
  await notifyEmptyMenus([streak], { GITHUB_REPOSITORY: 'owner/repo' });
  await notifyEmptyMenus([], env);
  assert.equal(comments.length, 2, 'no comment without a token or without a streak');
});
