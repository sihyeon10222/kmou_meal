import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeklyRange } from '../../../../src/domain/dates.js';
import type { WeeklyRecord } from '../../../../src/domain/publishing.js';
import { DEFAULT_SETTINGS, withDated, type Settings, type Weekday } from '../../../../src/domain/settings.js';
import { isPanorama, type WeeklyData, type WeeklyKind } from '../../../../src/domain/weekly.js';
import { isWeeklyPageComplete } from '../../../../src/domain/weekly-completion.js';
import { runWeekly, runWeeks, type WeeklyDependencies } from '../../../../src/services/weekly/run.js';
import { menuSnapshot } from '../../../../src/services/weekly/snapshot.js';

const range = weeklyRange('2026-12-07'), today = '2026-12-08';
const edited = (change: (settings: Settings) => void) => { const settings = structuredClone(DEFAULT_SETTINGS); change(settings); return settings; };
const menus = (kind: WeeklyKind, dates: readonly string[]): WeeklyData => ({ kind, week: range.week, monday: dates[0]!, caption: 'caption',
  pages: [{ kind, days: dates.map(date => ({ date, sections: [{ key: 'lunch', label: 'Lunch', items: ['비빔밥'] }] })) }] });
const posted = (kind: WeeklyKind): WeeklyRecord => ({ week: range.week, kind, runId: 'old', status: 'published', startedAt: '2026-12-06T00:00:00Z', containerIds: [], images: [], caption: '', mediaId: 'old',
  // Wednesday was blank when it was posted and has a menu now.
  menuSnapshot: [{ kind, days: range.dates.slice(0, 5).map((date, index) => ({ date, sections: [{ key: 'lunch', label: 'Lunch', items: index === 2 ? [] : ['비빔밥'] }] })) }] });
function dependencies(settings: Settings, existing = false, target = range) {
  const calls: string[] = [], rendered: WeeklyData[] = [], sent: WeeklyData[] = [];
  const deps: WeeklyDependencies = {
    settings,
    fetch: async kind => { calls.push(`fetch:${kind}`); return menus(kind, target.dates.slice(0, 5)); },
    render: async data => { rendered.push(data); return { images: ['image.jpg'] }; },
    published: async (_, kind) => { calls.push(`record:${kind}`); return existing ? posted(kind) : undefined; },
    post: async data => { sent.push(data); return { mediaId: `new-${data.kind}`, skipped: false }; },
    holidays: async () => { calls.push('holidays'); return { holidays: new Map(), terms: [{ start: '2026-09-01', end: '2026-12-21' }], semester: '학기' }; },
  };
  return { deps, calls, rendered, sent };
}

test('with posting switched off no record is read, no lock taken and nothing fetched', async () => {
  for (const [settings, held] of [
    [edited(({ posting }) => { posting.enabled = false; }), '자동 게시 꺼짐'], [edited(({ posting }) => { posting.weekly = false; }), '주간 피드 꺼짐'],
  ] as const) {
    const { deps, calls, rendered, sent } = dependencies(settings);
    const results = await runWeekly(range, 'all', false, false, deps, today);
    assert.deepEqual([calls, rendered, sent], [[], [], []]);
    assert.ok(results.every(result => result.status === 'skipped' && result.held === held));
  }
});

test('one restaurant can rest while the others post, and a run that names it still posts it', async () => {
  const settings = edited(({ posting }) => { posting.restaurants.badaro = false; });
  const all = dependencies(settings);
  const results = await runWeekly(range, 'all', false, false, all.deps, today);
  assert.deepEqual(results.map(result => [result.kind, result.held ?? result.status]), [['teacher', 'published'], ['snack', 'published'], ['badaro', '식당 꺼짐'], ['dormitory', 'published']]);
  assert.ok(!all.calls.some(call => call.endsWith(':badaro')));
  const single = dependencies(settings);
  assert.equal((await runWeekly(range, 'badaro', false, false, single.deps, today))[0]!.status, 'published');
  const stopped = dependencies(edited(({ posting }) => { posting.enabled = false; }));
  assert.equal((await runWeekly(range, 'badaro', false, true, stopped.deps, today))[0]!.held, '자동 게시 꺼짐', 'the master switch stops even a forced run');
});

/** A run of the operator's schedule unless `change` says otherwise; `existing` weeks have been posted already. */
async function runOn(date: string, change: Partial<{ day: Weekday; week: typeof range; kind: WeeklyKind; preview: boolean; force: boolean; manual: boolean; existing: string[]; settings: Settings }> = {}) {
  const world = dependencies(change.settings ?? edited(({ posting }) => { posting.weeklyDay = change.day ?? 'sun'; }));
  world.deps.fetch = async (kind, target) => { world.calls.push(`fetch:${kind}`); return { ...menus(kind, target.dates.slice(0, isPanorama(kind) ? 7 : 5)), week: target.week }; };
  // As it was posted: every day of the restaurant's table, with Wednesday still blank.
  world.deps.published = async (week, kind) => change.existing?.includes(week) ? { ...posted(kind), week, menuSnapshot: menus(kind, weeklyRange(date, week).dates.slice(0, isPanorama(kind) ? 7 : 5)).pages
    .map(page => ({ ...page, days: page.days.map((day, index) => index === 2 ? { ...day, sections: day.sections.map(section => ({ ...section, items: [] })) } : day) })) } : undefined;
  const results = await runWeeks(change.week, change.kind ?? 'all', change.preview ?? false, change.force ?? false, world.deps, date, change.manual);
  return { ...world, results, weeks: [...new Set(world.sent.map(data => data.week))] };
}

test('the posting day picks its week by itself: Sunday the next one, Monday its own', async () => {
  const next = weeklyRange('2026-12-14');
  // Sunday the 6th, Monday the 7th, Friday the 11th and Sunday the 13th of December.
  assert.deepEqual((await runOn('2026-12-06')).weeks, [range.week]);
  assert.deepEqual((await runOn('2026-12-07', { day: 'mon' })).weeks, [range.week]);
  const sunday = await runOn('2026-12-13', { day: 'mon' });
  assert.ok(sunday.results.length === 4 && sunday.results.every(result => result.status === 'skipped' && result.held === '쉬는 요일'), 'nothing is due before Monday');
  assert.deepEqual([sunday.calls, sunday.rendered, sunday.sent], [[], [], []]);
  assert.deepEqual((await runOn('2026-12-13', { day: 'mon', force: true })).weeks, [], 'not even with force');
  const friday = await runOn('2026-12-11', { day: 'fri', existing: [range.week] });
  assert.deepEqual(friday.sent.map(data => `${data.week} ${data.kind}`), ['teacher', 'snack', 'badaro', 'dormitory'].map(kind => `${next.week} ${kind}`));
  const paused = await runOn('2026-12-13', { settings: edited(({ posting }) => { posting.enabled = false; posting.weeklyDay = 'mon'; }) });
  assert.ok(paused.results.every(result => result.held === '자동 게시 꺼짐'), 'the lasting reason is the one to tell');
});

test('the other days only complete what was posted, and catch up on what is missing', async () => {
  // The posted week was blank on Wednesday, December 9, and has a menu now.
  const tuesday = await runOn('2026-12-08', { day: 'mon', existing: [range.week] });
  assert.ok(tuesday.sent.length === 4 && tuesday.sent.every(data => data.updatedOn === '2026-12-08'), 'a filled blank posts it again');
  assert.deepEqual((await runOn('2026-12-09', { day: 'mon', existing: [range.week] })).results.map(result => result.status), Array(4).fill('skipped'), 'nothing new for a later day');
  assert.deepEqual((await runOn('2026-12-08', { day: 'mon' })).weeks, [range.week], 'a posting day that failed is made up for');
  const friday = await runOn('2026-12-11');
  assert.deepEqual(friday.sent.map(data => data.kind), ['badaro', 'dormitory'], 'the campus tables are over by Friday evening');
  assert.ok(!friday.calls.includes('fetch:teacher'));
});

test('a week the operator chose for the day goes out even when its days are over', async () => {
  const on = (day: Weekday, weeklyWeek: 'this' | 'next') => ({ settings: edited(({ posting }) => { posting.weeklyDay = day; posting.weeklyWeek = weeklyWeek; }) });
  const all = ['teacher', 'snack', 'badaro', 'dormitory'];
  // Monday the 7th posts the week of the 14th; Friday the 11th and Sunday the 13th their own.
  assert.deepEqual((await runOn('2026-12-07', { ...on('mon', 'next'), existing: [range.week] })).sent.filter(data => data.week === '2026-W51').map(data => data.kind), all);
  assert.deepEqual((await runOn('2026-12-11', on('fri', 'this'))).sent.map(data => `${data.week} ${data.kind}`), all.map(kind => `${range.week} ${kind}`), 'the campus tables too, though Friday was their last day');
  assert.deepEqual((await runOn('2026-12-13', on('sun', 'this'))).sent.map(data => `${data.week} ${data.kind}`), all.map(kind => `${range.week} ${kind}`));
  // In a vacation as well, but never a week without food.
  const vacation = await runOn('2027-01-08', on('fri', 'this'));
  assert.deepEqual(vacation.sent.map(data => data.kind), all);
  const closed = dependencies(on('fri', 'this').settings);
  closed.deps.fetch = async (kind, target) => ({ ...menus(kind, []), week: target.week });
  assert.ok((await runWeeks(undefined, 'all', false, false, closed.deps, '2027-01-08')).every(result => result.status === 'skipped' && result.vacation));
});

test('a run the operator asked for in the bot is held only by a restaurant\'s own switch', async () => {
  const settings = edited(({ posting }) => { posting.enabled = posting.weekly = posting.vacation = false; posting.restaurants.snack = 'story'; });
  const kinds = async (date: string, change: Parameters<typeof runOn>[1]) => (await runOn(date, { settings, ...change })).sent.map(data => data.kind);
  assert.deepEqual(await kinds('2026-12-08', { week: range }), []);
  assert.deepEqual(await kinds('2026-12-08', { week: range, manual: true }), ['teacher', 'badaro', 'dormitory']);
  assert.deepEqual(await kinds('2026-12-08', { week: range, manual: true, kind: 'snack' }), ['snack']);
  assert.deepEqual(await kinds('2026-12-11', { week: range, manual: true, kind: 'teacher' }), ['teacher'], 'even on the evening its table is over');
  assert.deepEqual(await kinds('2027-01-08', { week: weeklyRange('2027-01-04'), manual: true, kind: 'teacher' }), ['teacher'], 'in a vacation too');
  // The week's record still keeps it from going out twice, unless it is to be posted again.
  assert.deepEqual(await kinds('2026-12-09', { week: range, manual: true, existing: [range.week] }), []);
  assert.deepEqual(await kinds('2026-12-09', { week: range, manual: true, existing: [range.week], force: true }), ['teacher', 'badaro', 'dormitory']);
});

test('a week, a restaurant or a preview the operator asked for does not wait for the day', async () => {
  const next = weeklyRange('2026-12-14'), all = (week: string, status: string) => Array(4).fill([week, status]);
  const seen = async (...run: Parameters<typeof runOn>) => (await runOn(...run)).results.map(result => [result.week, result.status]);
  assert.deepEqual(await seen('2026-12-08', { week: next }), all(next.week, 'published'));
  assert.deepEqual(await seen('2026-12-07', { day: 'wed', kind: 'teacher' }), [[range.week, 'published']]);
  assert.deepEqual(await seen('2026-12-13', { day: 'mon', kind: 'teacher' }), [[next.week, 'published']], 'on a Sunday that is the week about to begin');
  assert.deepEqual(await seen('2026-12-07', { day: 'wed', preview: true }), all(range.week, 'preview'));
});

test('a restaurant can keep its Stories and leave the weekly feed', async () => {
  const { deps, calls } = dependencies(edited(({ posting }) => { posting.restaurants.snack = 'story'; posting.restaurants.badaro = 'weekly'; }));
  assert.deepEqual((await runWeekly(range, 'all', false, false, deps, today)).map(result => result.held ?? result.status), ['published', 'Story만 올리는 식당', 'published', 'published']);
  assert.ok(!calls.includes('fetch:snack'));
});

test('the caption promises an update only while a run is left that would make it', async () => {
  const caption = async (kind: WeeklyKind, date: string) => {
    const { deps, sent } = dependencies(DEFAULT_SETTINGS);
    await runWeekly(range, kind, false, false, deps, date);
    return /다시 올립니다/.test(sent[0]!.caption);
  };
  assert.deepEqual([await caption('teacher', '2026-12-06'), await caption('teacher', '2026-12-09'), await caption('teacher', '2026-12-10')], [true, true, false], 'Friday\'s run comes after the last menu of the table');
  assert.deepEqual([await caption('dormitory', '2026-12-11'), await caption('dormitory', '2026-12-12')], [true, false], 'the residence can still get a Sunday menu on Saturday');
});

test('vacation weeks can be switched off', async () => {
  const vacation = weeklyRange('2026-12-29');
  const { deps, sent } = dependencies(edited(({ posting }) => { posting.vacation = false; }), false, vacation);
  assert.ok((await runWeekly(vacation, 'all', false, false, deps, '2026-12-28')).every(result => result.held === '방학 게시 꺼짐'));
  assert.deepEqual(sent, []);
});

test('replacement can be switched off: a posted week stays, a new week still goes out and its caption promises no update', async () => {
  const settings = edited(({ posting }) => { posting.replaceWeekly = false; });
  const old = dependencies(settings, true);
  assert.deepEqual((await runWeekly(range, 'all', false, false, old.deps, today)).map(result => [result.held, result.mediaId]), Array(4).fill(['주간 재게시 꺼짐', 'old']));
  assert.deepEqual(old.sent, []);
  const fresh = dependencies(settings);
  await runWeekly(range, 'teacher', false, false, fresh.deps, today);
  assert.doesNotMatch(fresh.sent[0]!.caption, /다시 올립니다/);
  // Posted by hand while scheduled runs leave the restaurant out: nobody will replace it either.
  for (const [change, target, date] of [
    [({ posting }: Settings) => { posting.restaurants.teacher = false; }, range, today], [({ posting }: Settings) => { posting.weekly = false; }, range, today],
    [({ posting }: Settings) => { posting.vacation = false; }, weeklyRange('2026-12-29'), '2026-12-28'],
  ] as const) {
    const byHand = dependencies(edited(change), false, target);
    await runWeekly(target, 'teacher', false, false, byHand.deps, date);
    assert.equal(byHand.sent.length, 1);
    assert.doesNotMatch(byHand.sent[0]!.caption, /다시 올립니다/);
  }
  const replaced = dependencies(DEFAULT_SETTINGS, true);
  await runWeekly(range, 'teacher', false, false, replaced.deps, today);
  assert.match(replaced.sent[0]!.caption, /다시 올립니다/);
});

test('change dots and the completion mark are hidden on the image only; posting still sees the full data', async () => {
  const { deps, rendered, sent } = dependencies(edited(({ display }) => { display.changedDots = display.completion = false; }), true);
  await runWeekly(range, 'teacher', false, false, deps, today);
  assert.equal(rendered[0]!.menuChanges, undefined);
  assert.equal(rendered[0]!.completion, false);
  assert.equal(rendered[0]!.updatedOn, today);
  assert.equal(sent[0]!.menuChanges?.length, 1, 'postWeekly compares these before it publishes');
  assert.ok(!('completion' in sent[0]!));
  assert.equal(rendered[0]!.pages[0]!.info?.place, '어울림관 5층');
});

test('a meal that rests in the vacation is not waited for, unless the school enters one', async () => {
  const vacation = weeklyRange('2026-12-29'), before = '2026-12-27';
  const meals = (date: string, breakfast: string[]) => ({ date, sections: [['breakfast', breakfast], ['lunch', ['비빔밥']], ['dinner', ['국수']]].map(([key, items]) => ({ key: key as string, label: key as string, items: items as string[] })) });
  const run = async (settings: Settings, breakfasts: Record<string, string[]> = {}, target = vacation, date = before) => {
    const { deps, sent } = dependencies(settings, false, target);
    deps.fetch = async kind => ({ ...menus(kind, target.dates), pages: [{ kind, days: target.dates.map(day => meals(day, breakfasts[day] ?? [])) }] });
    await runWeekly(target, 'dormitory', false, false, deps, date);
    return sent[0]!.pages[0]!;
  };
  const resting = await run(DEFAULT_SETTINGS);
  assert.ok(resting.days.every(day => day.vacation && Object.keys(day.unserved ?? {}).join() === 'breakfast'));
  assert.equal(isWeeklyPageComplete(resting), true);
  assert.ok(menuSnapshot([resting])[0]!.days.every(day => !('unserved' in day)), 'the record keeps the menus only, so a breakfast entered later is still an addition');
  const entered = await run(DEFAULT_SETTINGS, { '2026-12-30': ['북엇국'] });
  assert.deepEqual(entered.days.map(day => Object.keys(day.unserved ?? {}).length), [1, 1, 0, 1, 1, 1, 1], 'an entered breakfast is shown');
  const served = await run(edited(({ restaurants }) => { restaurants.dormitory.vacationClosed.breakfast = false; }));
  assert.ok(served.days.every(day => !day.unserved));
  assert.equal(isWeeklyPageComplete(served), false);
  const semester = await run(DEFAULT_SETTINGS, {}, range, today);
  assert.ok(semester.days.every(day => !day.unserved), 'a semester day still waits for its breakfast');
  // Announced for a day in the middle of a semester week, whatever the season.
  const ended = withDated(DEFAULT_SETTINGS, range.dates[2]!, edited(({ restaurants }) => { restaurants.dormitory.closed.breakfast = true; }));
  const mixed = await run(ended, {}, range, today);
  assert.deepEqual(mixed.days.map(day => day.unserved?.breakfast), [undefined, undefined, '미운영', '미운영', '미운영', '미운영', '미운영']);
});
