import { DEFAULT_READERS } from '../../../../src/domain/reader-model.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SETTINGS, type Settings } from '../../../../src/domain/settings.js';
import type { StoryRenderData } from '../../../../src/domain/story.js';
import { emptyMenuStreaks } from '../../../../src/services/story/empty-watch.js';
import { storyArtwork } from '../../../../src/services/story/execute.js';
import { emptyMenuNotice } from '../../../../src/services/story/notifications.js';
import { runStories, type RunDependencies } from '../../../../src/services/story/run.js';
import { storySummary } from '../../../../src/services/story/summary.js';
import { emptyCoop } from '../../../helpers/menus.js';

const edited = (change: (settings: Settings) => void) => { const settings = structuredClone(DEFAULT_SETTINGS); change(settings); return settings; };
/** Records every dependency a run touches, so an untouched run is one with no calls at all. */
function dependencies(settings: Settings, terms = [{ start: '2026-09-01', end: '2026-12-21' }]) {
  const calls: string[] = [], rendered: StoryRenderData[] = [];
  const meals = (name: string) => async (date?: Date | string) => { calls.push(name); return { date: String(date), breakfast: ['밥'], lunch: ['국'], dinner: ['면'] }; };
  const deps: RunDependencies = {
    settings,
    fetchDormitory: meals('dormitory'), fetchBadaro: meals('badaro'),
    fetchCoop: async () => { calls.push('coop'); return { ...emptyCoop, staffRestaurant: { breakfast: ['닭곰탕'], lunch: ['제육볶음'], dinner: ['적어구이'] }, snackCorner: { ...emptyCoop.snackCorner, western: ['돈까스'] } }; },
    holidays: async () => { calls.push('holidays'); return { holidays: new Map(), terms, semester: '학기' }; },
    warmUp: () => { calls.push('warmUp'); },
    render: async data => { rendered.push(data); return 'image.jpg'; },
    stage: async data => async () => { calls.push(`publish:${data.request.restaurant}`); },
    healthCheck: async () => { calls.push('health'); },
  };
  return { deps, calls, rendered };
}
const published = (calls: string[]) => calls.flatMap(call => call.startsWith('publish:') ? call.slice(8) : []);

test('with posting switched off a real run touches nothing and finishes without a failure', async () => {
  for (const mode of ['today_full_batch', 'today_teacher_full'] as const) {
    const { deps, calls, rendered } = dependencies(edited(({ posting }) => { posting.enabled = false; }));
    const results = await runStories(mode, '2026-12-10', false, deps);
    assert.deepEqual([calls, rendered], [[], []], mode);
    assert.ok(results.every(result => result.status === 'skipped' && result.held === '자동 게시 꺼짐'));
    assert.match(storySummary(results, undefined, deps.settings), /꺼 둠: 자동 게시 꺼짐[\s\S]*바꾼 설정.*"enabled":false/);
  }
});

test('previews ignore the posting switches and still show the current settings', async () => {
  const { deps, calls, rendered } = dependencies(edited(settings => { settings.posting.enabled = settings.posting.restaurants.teacher = settings.display.hours = false; }));
  const results = await runStories('today_full_batch', '2026-12-10', true, deps);
  assert.ok(results.every(result => result.status === 'preview'));
  assert.deepEqual(published(calls), []);
  assert.deepEqual(rendered.find(data => data.request.restaurant === 'teacher')!.info, { place: '어울림관 5층', sections: { breakfast: { note: '천원의 아침밥' } } });
});

test('restaurant and Story switches shape scheduled runs; a run that names a restaurant is the operator\'s choice', async () => {
  const settings = edited(({ posting }) => { posting.restaurants.dormitory = posting.restaurants.snack = false; });
  const batch = dependencies(settings);
  const results = await runStories('today_full_batch', '2026-12-10', false, batch.deps);
  assert.deepEqual(published(batch.calls), ['badaro', 'teacher']);
  assert.ok(!batch.calls.includes('dormitory'), 'a switched-off restaurant is not even fetched');
  assert.deepEqual(results.map(result => result.held), ['식당 꺼짐', undefined, '식당 꺼짐', undefined]);
  const single = dependencies(settings);
  await runStories('today_dormitory_full', '2026-12-10', false, single.deps);
  assert.deepEqual(published(single.calls), ['dormitory']);
  const noStories = dependencies(edited(({ posting }) => { posting.story = false; }));
  assert.ok((await runStories('today_full_batch', '2026-12-10', false, noStories.deps)).every(result => result.held === 'Story 꺼짐'));
  assert.deepEqual(noStories.calls, []);
});

test('a Story day is the day of its menu, and a restaurant can keep the weekly feed only', async () => {
  // Thursday, December 10: its Stories go out on Wednesday evening.
  const thursday = dependencies(edited(({ posting }) => { posting.storyDays.thu = false; }));
  assert.ok((await runStories('today_full_batch', '2026-12-10', false, thursday.deps)).every(result => result.held === '쉬는 요일'));
  assert.deepEqual(thursday.calls, []);
  const other = dependencies(edited(({ posting }) => { posting.storyDays.wed = false; posting.restaurants.teacher = 'weekly'; posting.restaurants.snack = 'story'; }));
  const results = await runStories('today_full_batch', '2026-12-10', false, other.deps);
  assert.deepEqual(published(other.calls), ['dormitory', 'badaro', 'snack']);
  assert.equal(results.at(-1)!.held, '주간 피드만 올리는 식당');
  const single = dependencies(edited(({ posting }) => { posting.storyDays.thu = false; }));
  await runStories('today_teacher_full', '2026-12-10', false, single.deps);
  assert.deepEqual(published(single.calls), ['teacher']);
});

test('a Story that is up already is left alone, whoever posted it, unless it is to be posted again', async () => {
  const run = async (up: string[], mode: 'today_full_batch' | 'today_teacher_full' = 'today_full_batch', options = {}) => {
    const { deps, calls } = dependencies(DEFAULT_SETTINGS);
    deps.published = async (date, story) => { assert.equal(date, '2026-12-10'); if (up.includes('error')) throw new Error('기록 조회 실패'); return up.includes(story); };
    const results = await runStories(mode, '2026-12-10', false, deps, options);
    return { posted: published(calls), held: results.map(result => result.held), results };
  };
  const evening = await run(['today_dormitory_full', 'today_snack']);
  assert.deepEqual([evening.posted, evening.held], [['badaro', 'teacher'], ['이미 올림', undefined, '이미 올림', undefined]], 'the operator posted two by hand before the clock did');
  assert.match(storySummary(evening.results), /이미 올라가 있어 건너뜀/);
  assert.deepEqual((await run(['today_teacher_full'], 'today_teacher_full')).posted, []);
  assert.deepEqual((await run(['today_teacher_full'], 'today_teacher_full', { force: true, manual: true })).posted, ['teacher']);
  const unread = await run(['error']);
  assert.deepEqual([unread.posted, unread.results.map(result => `${result.status} ${result.stage}`)], [[], Array(4).fill('failed fetch')], 'not knowing is no reason to post twice');
});

test('a run the operator asked for ignores the switches of the automatic posts, but not a restaurant\'s own', async () => {
  const settings = edited(({ posting }) => { posting.enabled = posting.story = posting.vacation = posting.storyDays.thu = false; posting.restaurants.snack = false; posting.restaurants.badaro = 'weekly'; });
  const run = async (mode: 'today_full_batch' | 'today_snack', manual: boolean) => { const { deps, calls } = dependencies(settings); await runStories(mode, '2026-12-10', false, deps, { manual }); return published(calls); };
  assert.deepEqual(await run('today_full_batch', false), []);
  assert.deepEqual(await run('today_full_batch', true), ['dormitory', 'teacher']);
  assert.deepEqual(await run('today_snack', true), ['snack'], 'a named one is posted whatever its switch says');
});

test('vacation posting can be switched off without touching semester days', async () => {
  const settings = edited(({ posting }) => { posting.vacation = false; });
  const vacation = dependencies(settings);
  const results = await runStories('today_full_batch', '2026-12-30', false, vacation.deps);
  assert.ok(results.every(result => result.status === 'skipped' && result.held === '방학 게시 꺼짐' && !result.stage && !result.vacation));
  assert.deepEqual([published(vacation.calls), vacation.rendered], [[], []]);
  const semester = dependencies(settings);
  assert.ok((await runStories('today_full_batch', '2026-12-10', false, semester.deps)).every(result => result.status === 'published'));
});

test('a Story marks the blank meals that rest in the vacation, and only those', async () => {
  const story = async (date: string, settings: Settings, breakfast: string[] = []) => {
    const { deps, rendered } = dependencies(settings);
    deps.fetchDormitory = async () => ({ date, breakfast, lunch: [], dinner: ['면'] });
    await runStories('today_dormitory_full', date, false, deps);
    return rendered[0]!.unserved;
  };
  assert.deepEqual(await story('2026-12-30', DEFAULT_SETTINGS), { breakfast: '미운영' }, 'the blank lunch may still get a menu');
  assert.equal(await story('2026-12-30', DEFAULT_SETTINGS, ['북엇국']), undefined);
  assert.equal(await story('2026-12-30', edited(({ restaurants }) => { restaurants.dormitory.vacationClosed.breakfast = false; })), undefined);
  assert.equal(await story('2026-12-10', DEFAULT_SETTINGS), undefined, 'in a semester breakfast is served');
});

test('the blank-menu watch judges the restaurants that are switched on', async () => {
  const target = '2027-07-01', modes = ['today_dormitory_full', 'today_badaro_full', 'today_snack', 'today_teacher_full'] as const;
  const results = modes.map(mode => ({ mode, targetDate: target, status: 'skipped' as const, ...(mode === 'today_badaro_full' ? { held: '식당 꺼짐' } : { vacation: '학기' }) }));
  const lookup = { holidays: new Map(), terms: [{ start: '2027-03-02', end: '2027-06-21' }] };
  const blank = { fetchDormitory: async () => null, fetchBadaro: async () => assert.fail('꺼 둔 식당은 조회하지 않음'), fetchCoop: async () => emptyCoop };
  const streaks = await emptyMenuStreaks(results, lookup, blank);
  assert.deepEqual(streaks.map(streak => streak.title), ['켜 둔 식당 모두']);
  assert.match(emptyMenuNotice(streaks), /켜 둔 식당의 식단이 모두 3일 연속/);
  assert.deepEqual(await emptyMenuStreaks(results.map(result => ({ mode: result.mode, targetDate: target, status: 'skipped', held: '식당 꺼짐' })), lookup, blank), []);
  assert.deepEqual(await emptyMenuStreaks(results.map(result => result.mode === 'today_badaro_full' ? { ...result, held: '이미 올림' } : result), lookup, blank), [], 'one that was posted by hand had a menu');
});

test('art follows the settings only when the run leaves it to them, and a preview never draws', () => {
  const settings = edited(({ art }) => { art.food = 'off'; }), names = { dishes: {}, readers: DEFAULT_READERS };
  assert.deepEqual(storyArtwork('auto', DEFAULT_SETTINGS, false), { mode: 'generate', food: true, sides: 2, mascots: true, ...names });
  assert.deepEqual(storyArtwork('auto', DEFAULT_SETTINGS, true), { mode: 'library', food: true, sides: 2, mascots: true, ...names });
  assert.deepEqual(storyArtwork('auto', settings, false), { mode: 'library', food: false, sides: 2, mascots: true, ...names });
  assert.deepEqual(storyArtwork('auto', edited(({ art }) => { art.food = 'off'; art.mascot = false; }), false), { mode: 'off' });
  assert.deepEqual(storyArtwork('auto', edited(({ art }) => { art.food = 'library'; art.mascot = false; }), false), { mode: 'library', food: true, sides: 2, mascots: false, ...names });
  assert.deepEqual(storyArtwork('generate', settings, false), { mode: 'generate', ...names }, 'a chosen input wins');
  assert.deepEqual(storyArtwork(undefined, DEFAULT_SETTINGS, false), { mode: 'library', ...names }, 'a local run without a choice never pays');
});
