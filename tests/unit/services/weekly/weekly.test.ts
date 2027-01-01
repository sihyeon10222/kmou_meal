import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mondayOf, weeklyRange } from '../../../../src/domain/dates.js';
import { weeklyCaption } from '../../../../src/services/weekly/caption.js';
import { createWeeklyFetcher } from '../../../../src/services/weekly/fetch.js';
import { WEEKLY_KINDS, type WeeklyData, type WeeklyKind } from '../../../../src/domain/weekly.js';
import { runWeekly, type WeeklyDependencies } from '../../../../src/services/weekly/run.js';
import { postWeekly as postWeeklyRaw, publishedWeekly } from '../../../../src/services/weekly/post.js';
import type { WeeklyRecord } from '../../../../src/domain/publishing.js';
import { coopMenu, emptyCoop } from '../../../helpers/menus.js';
import { weeklyMenuHash, prepareWeekly, hasFutureAddition, menuSnapshot } from '../../../../src/services/weekly/snapshot.js';
import { notifyWeeklyReplacements } from '../../../../src/services/weekly/notifications.js';
import { fastMenuRetries } from '../../../helpers/menu-retries.js';

const today = '2026-09-20';
const range = weeklyRange('2026-09-20');
function data(kind: WeeklyKind = 'dormitory'): WeeklyData {
  return { kind, week: range.week, monday: range.monday, caption: 'caption', pages: [{ kind, days: [
    { date: range.monday, sections: [{ key: 'lunch', label: 'Lunch', items: ['비빔밥'] }] },
  ] }] };
}
async function runWeeklyAt(...args: Parameters<typeof runWeekly>) {
  const [targetRange, kind, preview, force, deps, date = today] = args;
  return runWeekly(targetRange, kind, preview, force, deps, date);
}
async function postWeekly(...args: Parameters<typeof postWeeklyRaw>) {
  const [input, images, force, storage, instagram, receipt] = args;
  const date = args[6] ?? today;
  const old = await publishedWeekly(storage, input.week, input.kind);
  const prepared = prepareWeekly(input, old?.menuSnapshot, date, !!old);
  return postWeeklyRaw(prepared, images, force, storage, instagram, receipt, date);
}
function oldRecord(kind: WeeklyKind, mediaId = 'old'): WeeklyRecord {
  return { week: range.week, kind, runId: 'legacy', status: 'published', startedAt: '2026-09-20T00:00:00Z',
    containerIds: [], images: [], caption: 'caption', mediaId };
}
test('current week Monday–Saturday, following week Sunday, and ISO boundaries', () => {
  assert.equal(range.monday, '2026-09-21'); assert.equal(range.week, '2026-W39');
  assert.equal(range.dates.at(-1), '2026-09-27');
  for (const date of ['2026-09-21', '2026-09-22', '2026-09-23', '2026-09-24', '2026-09-25', '2026-09-26']) {
    assert.equal(weeklyRange(date).monday, '2026-09-21');
  }
  assert.equal(weeklyRange('2026-09-27').monday, '2026-09-28');
  assert.equal(weeklyRange('2026-09-28').monday, '2026-09-28');
  assert.deepEqual(['2026-12-28', '2026-12-31', '2027-01-03', '2027-01-04'].map(mondayOf), ['2026-12-28', '2026-12-28', '2026-12-28', '2027-01-04'], 'the calendar week keeps its Sunday');
  assert.equal(weeklyRange('2026-12-31').week, '2026-W53');
  assert.equal(weeklyRange('2026-12-27').week, '2026-W53');
  assert.equal(weeklyRange('2027-01-03').week, '2027-W01');
  assert.equal(weeklyRange('2026-01-01', '2026-W01').monday, '2025-12-29');
  for (const week of ['2025-W53', '2026-W00', '2026-W54', '2026-W1']) assert.throws(() => weeklyRange('2026-01-01', week));
  assert.throws(() => weeklyRange('2026-02-30'));
});
test('captions omit the weekly date introduction and retain kind hashtags', () => {
  const notice = "학교 측에서 아직 식단을 올리지 않은 날은 '학교 업데이트 전'으로 표시됩니다. 식단이 올라오면 식단표를 다시 올립니다.";
  assert.equal(weeklyCaption('dormitory'), `${notice}\n\n#해양대학교 #해양대기숙사`);
  assert.equal(weeklyCaption('snack'), `${notice}\n\n#해양대학교 #해양대학식`);
  assert.equal(weeklyCaption('teacher'), `${notice}\n\n#해양대학교 #해양대교직원식당`);
  assert.equal(weeklyCaption('badaro'), `${notice}\n\n#해양대학교 #해양대승선생활관`);
});
test('weekly fetch preserves all cells, uses 5/7 days and shares coop responses', async () => {
  const calls: string[] = [];
  const fetcher = createWeeklyFetcher({
    dormitory: async date => { calls.push(`d:${date}`); return null; },
    badaro: async date => { calls.push(`b:${date}`); return { date: String(date), breakfast: ['승선 조식'], lunch: ['승선 중식'], dinner: ['승선 석식'] }; },
    coop: async date => { calls.push(`c:${date}`); return date === range.monday ? emptyCoop : coopMenu; },
  });
  // Both feeds are fetched at once, as in a run, yet each school day is requested once.
  const [snackData, teacherData] = await Promise.all([fetcher('snack', range), fetcher('teacher', range)]);
  const [snack, teacher] = [snackData.pages[0], teacherData.pages[0]];
  const dorm = (await fetcher('dormitory', range)).pages[0]!;
  const badaro = (await fetcher('badaro', range)).pages[0]!;
  assert.equal(calls.filter(call => call.startsWith('c:')).length, 5);
  assert.equal(calls.filter(call => call.startsWith('d:')).length, 7);
  assert.equal(calls.filter(call => call.startsWith('b:')).length, 7);
  assert.deepEqual([snackData, teacherData].map(item => [item.kind, item.pages.map(page => page.kind)]), [['snack', ['snack']], ['teacher', ['teacher']]]);
  assert.equal(snack!.days.length, 5); assert.equal(teacher!.days.length, 5); assert.equal(dorm.days.length, 7);
  assert.deepEqual(teacher!.days[0]!.sections.map(section => section.label), ['Breakfast', 'Lunch', 'Dinner']);
  assert.deepEqual(snack!.days[0]!.sections.map(section => section.key), ['western', 'ramen', 'snack', 'set-meal']);
  assert.deepEqual(snack!.days[0]!.sections.map(section => section.label), ['양식코너', '라면코너', '분식코너', '정식']);
  assert.deepEqual(snack!.days[1]!.sections.map(section => section.items), [coopMenu.snackCorner.western, coopMenu.snackCorner.ramen, coopMenu.snackCorner.snack, coopMenu.snackCorner.setMeal]);
  assert.deepEqual(teacher!.days[1]!.sections.map(section => section.items), [coopMenu.staffRestaurant.breakfast, coopMenu.staffRestaurant.lunch, coopMenu.staffRestaurant.dinner]);
  assert.deepEqual(badaro.days[0]!.sections[0]!.items, ['승선 조식']);
  assert.ok(dorm.days.every(day => day.sections.length === 3 && day.sections.every(section => !section.items.length)));
});
test('old two-corner snapshots use the latest four-corner menus for every date', async () => {
  const fetcher = createWeeklyFetcher({ dormitory: async () => null, badaro: async () => null, coop: async () => coopMenu });
  const data = await fetcher('snack', range);
  const previous = structuredClone(data.pages);
  previous[0]!.days.forEach(day => { day.sections = day.sections.slice(2); });
  const prepared = prepareWeekly(data, previous, range.monday, true);
  assert.deepEqual(prepared.pages, data.pages);
  assert.deepEqual(prepared.pages[0]!.days[0]!.sections.map(section => section.key), ['western', 'ramen', 'snack', 'set-meal']);
  assert.deepEqual(prepared.menuChanges?.filter(change => change.date === range.monday).map(change => change.section), ['western', 'ramen']);
});
test('API errors propagate instead of becoming empty menu data', async () => {
  const fetcher = createWeeklyFetcher({ badaro: async () => { throw new Error('badaro network'); }, dormitory: async () => { throw new Error('network'); }, coop: async () => { throw new Error('parser'); } });
  await assert.rejects(fetcher('snack', range), /parser/);
  await assert.rejects(fetcher('teacher', range), /parser/);
  await assert.rejects(fetcher('badaro', range), /badaro network/);
  await assert.rejects(fetcher('dormitory', range), /network/);
});
test('fetches the dormitory and Badaro weeks once each while keeping per-date menus', async t => {
  const requested: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: unknown) => {
    const site = String(url).includes('/badaro/') ? 'badaro' : 'dorm';
    requested.push(site);
    return Response.json(range.dates.map((date, index) => ({
      dietSeq: index, dietDate: date.replaceAll('-', '/'), dietAditCn1: `${site} ${date} 조식`,
      dietAditCn2: `${site} ${date} 중식`, dietAditCn3: `${site} ${date} 석식`,
    })));
  });
  const fetcher = createWeeklyFetcher();
  for (const kind of ['badaro', 'dormitory'] as const) {
    const result = await fetcher(kind, range);
    assert.equal(result.pages[0]!.days.length, 7);
    for (const day of result.pages[0]!.days) {
      assert.equal(day.sections.length, 3);
      assert.ok(day.sections.every(section => section.items[0]!.includes(day.date)));
    }
  }
  assert.deepEqual(requested, ['badaro', 'dorm']);
});

test('a failed coop fetch fails both of its feeds but is not cached, so the same run can fetch again', async () => {
  let calls = 0;
  const fetcher = createWeeklyFetcher({
    badaro: async () => null, dormitory: async () => null,
    coop: async () => { if (++calls === 1) throw new Error('network'); return coopMenu; },
  });
  const both = await Promise.allSettled([fetcher('snack', range), fetcher('teacher', range)]);
  assert.deepEqual(both.map(result => result.status), ['rejected', 'rejected']);
  assert.equal(calls, 1);
  assert.equal((await fetcher('snack', range)).pages[0]!.days.length, 5);
  assert.equal((await fetcher('teacher', range)).pages[0]!.days.length, 5);
  assert.equal(calls, 6);
});

test('a persistent school outage fails instead of publishing empty or stale menus', async t => {
  fastMenuRetries(t);
  const requests = t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('fetch failed', { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });
  });
  const deps = runDeps([]);
  deps.fetch = createWeeklyFetcher();
  deps.render = async () => assert.fail('조회 실패 후 렌더 금지');
  deps.post = async () => assert.fail('조회 실패 후 게시 금지');
  const results = await runWeeklyAt(range, 'all', false, false, deps);
  assert.deepEqual(results.map(result => result.status), ['failed', 'failed', 'failed', 'failed']);
  assert.ok(results.every(result => /2026-09-21.*UND_ERR_CONNECT_TIMEOUT.*총 5회/.test(result.error!)));
  // Five attempts per school page: each residence's, and the one the snack corner and staff restaurant share.
  assert.equal(requests.mock.callCount(), 15);
});
function runDeps(events: string[]): WeeklyDependencies {
  return {
    fetch: async kind => { events.push(`fetch:${kind}`); return data(kind); },
    render: async value => { events.push(`render:${value.kind}`); return { images: ['image.jpg'] }; },
    published: async (_, kind) => { events.push(`lookup:${kind}`); return undefined; },
    post: async value => { events.push(`post:${value.kind}`); return { mediaId: 'id', skipped: false }; },
  };
}
test('sequential feed order, normal dedup and force override', async () => {
  const events: string[] = []; const deps = runDeps(events);
  deps.published = async (_, kind) => kind === 'snack' ? oldRecord(kind) : undefined;
  const results = await runWeeklyAt(range, 'all', false, false, deps);
  assert.deepEqual(results.map(result => result.kind), ['teacher', 'snack', 'badaro', 'dormitory'], 'the profile shows them the other way round');
  assert.deepEqual(results.map(result => result.status), ['published', 'skipped', 'published', 'published']);
  assert.deepEqual(events.filter(value => value.startsWith('post:')), ['post:teacher', 'post:badaro', 'post:dormitory']);
  events.length = 0;
  await runWeeklyAt(range, 'snack', false, true, deps);
  assert.deepEqual(events, ['fetch:snack', 'render:snack', 'post:snack']);
});
/** The semester ended on 2026-12-21; 1/1 is a holiday. */
const vacationLookup = { holidays: new Map([['2027-01-01', '신정']]), terms: [{ start: '2026-09-01', end: '2026-12-21' }], semester: '학기 2026-09-01~2026-12-21' };
const vacationWeek = weeklyRange('2027-01-04');
type CoopMenus = Partial<Record<'snack' | 'teacher', Record<string, string>>>;
/** A vacation week of one coop restaurant, with one lunch per date. */
const coopWeek = (kind: WeeklyKind, menus: CoopMenus): WeeklyData => ({
  kind, week: vacationWeek.week, monday: vacationWeek.monday, caption: '',
  pages: [{ kind, days: vacationWeek.dates.slice(0, 5).map(date => {
    const menu = menus[kind as 'snack' | 'teacher']?.[date];
    return { date, sections: [{ key: 'lunch', label: 'Lunch', items: menu ? [menu] : [] }] };
  }) }],
});
test('in a vacation week each restaurant waits for its own menu and is replaced on its own', async () => {
  const s = services();
  const posts: { tag: string; caption: string; images: number }[] = [];
  s.instagram.publishFeed = async (urls, caption, onContainer, beforePublish) => {
    posts.push({ tag: caption.split(' ').at(-1)!, caption, images: urls.length });
    await onContainer('container'); await beforePublish(); return `media-${posts.length}`;
  };
  let menus: CoopMenus = {};
  const rendered = new Map<WeeklyKind, WeeklyData>();
  const run = async (day: string, force = false) => {
    const results = await Promise.all((['snack', 'teacher'] as const).map(kind => runWeeklyAt(vacationWeek, kind, false, force, {
      fetch: async current => coopWeek(current, menus),
      holidays: async () => vacationLookup,
      published: (week, current) => publishedWeekly(s.storage, week, current),
      render: async value => { rendered.set(value.kind, value); return { images: [`${value.kind}.jpg`] }; },
      post: (value, images, forced) => postWeeklyRaw(value, images, forced, s.storage, s.instagram, async () => {}, day),
    }, day)));
    return results.map(([result]) => result!);
  };
  const statuses = async (day: string, force = false) => (await run(day, force)).map(result => result.status);

  const [monday, tuesday, wednesday, thursday, friday] = vacationWeek.dates as [string, string, string, string, string];
  for (const force of [false, true]) {
    const sunday = await run('2027-01-03', force);
    assert.deepEqual(sunday.map(result => [result.status, result.vacation]), Array(2).fill(['skipped', vacationLookup.semester]), 'a blank week is never posted');
  }
  assert.equal(rendered.size, 0);

  menus = { snack: { [monday]: '우동', [tuesday]: '라멘', [wednesday]: '쌀국수' } };
  assert.deepEqual(await statuses(monday), ['published', 'skipped'], 'only the open restaurant is posted');
  assert.equal(rendered.get('snack')!.updatedOn, undefined);
  assert.deepEqual(rendered.get('snack')!.pages[0]!.days.map(day => [day.closure, day.vacation]).at(3), [undefined, true]);
  assert.deepEqual(posts, [{ tag: '#해양대학식', images: 1,
    caption: "방학 중 식단표입니다. 식단이 없는 날은 '등록된 식단 없음'으로 표시됩니다. 식단이 새로 올라오면 식단표를 다시 올립니다.\n\n#해양대학교 #해양대학식" }]);

  // `미운영` closes a restaurant; it is not a menu to post.
  menus = { snack: { ...menus.snack, [thursday]: '미운영' }, teacher: { [thursday]: '미운영' } };
  assert.deepEqual(await statuses(monday), ['skipped', 'skipped']);

  menus = { snack: menus.snack!, teacher: { [wednesday]: '백반' } };
  assert.deepEqual(await statuses(tuesday), ['skipped', 'published'], 'the other post stays as it is');
  assert.deepEqual([posts.length, posts[1]!.tag, posts[1]!.images], [2, '#해양대교직원식당', 1]);
  assert.doesNotMatch(posts[1]!.caption, /재업로드/, 'a restaurant that opens later gets a first post, not a republished one');

  menus = { snack: menus.snack!, teacher: { ...menus.teacher, [friday]: '비빔밥' } };
  const replaced = await run(wednesday);
  assert.deepEqual(replaced.map(result => [result.status, result.replacedMediaId]), [['skipped', undefined], ['replaced', 'media-2']]);
  assert.match(posts[2]!.caption, /^1\/6 \(수\)에 .*\n\n방학 중 식단표입니다\..*#해양대교직원식당$/s);
  assert.deepEqual(await statuses(thursday), ['skipped', 'skipped']);
  assert.equal(posts.length, 3);
});
test('a vacation week whose menus are already over is not posted for the first time', async () => {
  const events: string[] = []; const deps = runDeps(events);
  deps.holidays = async () => vacationLookup;
  deps.fetch = async kind => coopWeek(kind, { snack: { '2027-01-04': '우동', '2027-01-05': '라멘' } });
  const [late] = await runWeeklyAt(vacationWeek, 'snack', false, false, deps, '2027-01-05');
  assert.deepEqual([late!.status, late!.vacation], ['skipped', vacationLookup.semester]);
  assert.deepEqual(events, ['lookup:snack'], 'nothing is rendered or posted');
  const preview = await runWeeklyAt(vacationWeek, 'all', true, false, deps, '2027-01-05');
  assert.deepEqual(preview.map(result => result.status), Array(4).fill('preview'), 'a preview always renders, open or closed');
  assert.deepEqual(preview.filter(result => !result.unposted).map(result => result.kind), ['snack'], 'and says what a real run would leave out');
  assert.ok(preview.every(result => /방학 중 식단표/.test(result.caption!)));
});
test('a menu added after the vacation began replaces the last semester week', async () => {
  // 2026-12-24: the dormitory stayed open during the vacation and added menus to the week of 12/21.
  const lastWeek = weeklyRange('2026-12-21');
  const page = (menus: Record<string, string[]>) => [{ kind: 'dormitory' as const, days: lastWeek.dates.map(date => (
    { date, sections: [{ key: 'lunch' as const, label: 'Lunch', items: menus[date] ?? [] }] })) }];
  const events: string[] = []; const deps = runDeps(events);
  let rendered: WeeklyData | undefined;
  deps.holidays = async () => vacationLookup;
  deps.render = async value => { rendered = value; return { images: ['image.jpg'] }; };
  deps.fetch = async () => ({ kind: 'dormitory', week: lastWeek.week, monday: lastWeek.monday, caption: '', pages: page({ '2026-12-21': ['잔치국수'], '2026-12-25': ['볶음밥'] }) });
  deps.published = async () => ({ ...oldRecord('dormitory'), week: lastWeek.week, menuSnapshot: page({ '2026-12-21': ['잔치국수'] }) });
  await runWeeklyAt(lastWeek, 'dormitory', false, false, deps, '2026-12-24');
  assert.deepEqual(events, ['post:dormitory']);
  assert.equal(rendered!.updatedOn, '2026-12-24');
  assert.match(rendered!.caption, /학교 업데이트 전/, 'a week with a semester day keeps the semester caption');
  // Before the vacation the same week is posted for every restaurant, blank or not.
  deps.published = async () => undefined;
  deps.fetch = async () => ({ kind: 'badaro', week: lastWeek.week, monday: lastWeek.monday, caption: '', pages: [{ ...page({})[0]!, kind: 'badaro' }] });
  assert.equal((await runWeeklyAt(lastWeek, 'badaro', false, false, deps, '2026-12-20'))[0]!.status, 'published');
});
test('preview never initializes posting or dedup storage, even with force', async () => {
  const events: string[] = []; const deps = runDeps(events);
  deps.published = deps.post = async () => { throw new Error('must not call'); };
  const results = await runWeeklyAt(range, 'all', true, true, deps);
  assert.equal(results.length, 4);
});
test('failed feed does not stop later feeds; rerun skips published kinds', async () => {
  const events: string[] = []; const deps = runDeps(events);
  const published = new Map<WeeklyKind, WeeklyRecord>();
  let teacherReady = false;
  deps.published = async (_, kind) => published.get(kind);
  deps.post = async value => {
    events.push(`post:${value.kind}`);
    if (value.kind === 'teacher' && !teacherReady) throw new Error('failed');
    published.set(value.kind, { ...oldRecord(value.kind, 'id'), menuHash: weeklyMenuHash(value), menuSnapshot: structuredClone(value.pages) });
    return { mediaId: 'id', skipped: false };
  };
  const first = await runWeeklyAt(range, 'all', false, false, deps);
  assert.deepEqual(first.map(result => result.status), ['failed', 'published', 'published', 'published']);
  events.length = 0;
  teacherReady = true;
  const second = await runWeeklyAt(range, 'all', false, false, deps);
  assert.deepEqual(second.map(result => result.status), ['published', 'skipped', 'skipped', 'skipped']);
  // Every kind is fetched up front; only the failed kind is rendered and posted again.
  assert.deepEqual(events.slice(0, 4).sort(), ['fetch:badaro', 'fetch:dormitory', 'fetch:snack', 'fetch:teacher']);
  assert.deepEqual(events.slice(4), ['render:teacher', 'post:teacher']);
});
test('every kind is fetched and rendered while the first posts; posts stay in order, one at a time', async () => {
  const events: string[] = []; const deps = runDeps(events);
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  // The first kind's school response is the slowest, yet the others do not wait for it.
  deps.fetch = async kind => { events.push(`fetch:${kind}`); await pause(kind === 'teacher' ? 20 : 1); return data(kind); };
  let posting = 0;
  deps.post = async value => {
    assert.equal(++posting, 1, 'only one feed is posted at a time');
    events.push(`post:${value.kind}`);
    await pause(20);
    events.push(`posted:${value.kind}`);
    posting--;
    return { mediaId: 'id', skipped: false };
  };
  const results = await runWeeklyAt(range, 'all', false, false, deps);
  assert.deepEqual(results.map(result => [result.kind, result.status]), WEEKLY_KINDS.map(kind => [kind, 'published']));
  assert.deepEqual(events.filter(event => event.startsWith('post:')), ['post:teacher', 'post:snack', 'post:badaro', 'post:dormitory']);
  for (const kind of ['snack', 'badaro', 'dormitory']) {
    assert.ok(events.indexOf(`render:${kind}`) < events.indexOf('render:teacher'), `${kind} does not wait for the slow teacher response`);
    assert.ok(events.indexOf(`render:${kind}`) < events.indexOf('posted:teacher'), `${kind} is rendered before the first post finishes`);
  }
});

test('holiday days render as closures, but the stored menus and the repost rule ignore them', async () => {
  const events: string[] = []; const deps = runDeps(events);
  let rendered: WeeklyData | undefined;
  deps.fetch = async kind => ({ ...data(kind), pages: [{ kind: 'badaro', days: [
    { date: range.monday, sections: [{ key: 'breakfast', label: 'Breakfast', items: [] }] },
    { date: range.dates[1]!, sections: [{ key: 'breakfast', label: 'Breakfast', items: [] }] },
  ] }] });
  deps.holidays = async () => ({ holidays: new Map([[range.monday, '추석']]) });
  deps.render = async value => { rendered = value; return { images: ['image.jpg'] }; };
  const result = await runWeeklyAt(range, 'badaro', false, false, deps);
  assert.equal(result[0]?.status, 'published');
  assert.deepEqual(rendered!.pages[0]!.days.map(day => day.closure), ['추석 연휴 휴무', undefined]);
  assert.equal(weeklyMenuHash(rendered!), weeklyMenuHash({ ...rendered!, pages: menuSnapshot(rendered!.pages) }), 'the closure is not part of the menu');
  assert.deepEqual(menuSnapshot(rendered!.pages)[0]!.days.map(day => Object.keys(day)), [['date', 'sections'], ['date', 'sections']]);
  // A menu entered later for the holiday is still a future addition, so the post is replaced.
  const later = structuredClone(rendered!);
  later.pages[0]!.days[0]!.sections[0]!.items = ['떡국'];
  assert.equal(hasFutureAddition(later, menuSnapshot(rendered!.pages), '2026-09-01'), true);
});

test('days outside the semesters are marked for rendering, and the stored menus ignore the mark', async () => {
  const events: string[] = []; const deps = runDeps(events);
  let rendered: WeeklyData | undefined;
  deps.fetch = async kind => ({ ...data(kind), pages: [{ kind: 'badaro', days: range.dates.slice(0, 3).map(date => ({
    date, sections: [{ key: 'breakfast', label: 'Breakfast', items: date === range.dates[2] ? [] : date === range.monday ? ['밥'] : [] }],
  })) }] });
  // The semester starts on the week's third day.
  deps.holidays = async () => ({ holidays: new Map(), terms: [{ start: range.dates[2]!, end: '2099-12-31' }] });
  deps.render = async value => { rendered = value; return { images: ['image.jpg'] }; };
  await runWeeklyAt(range, 'badaro', true, false, deps);
  assert.deepEqual(rendered!.pages[0]!.days.map(day => [day.closure, day.vacation]), [[undefined, true], [undefined, true], [undefined, undefined]],
    'no day is claimed to be closed, and a blank semester day waits for the school');
  assert.deepEqual(menuSnapshot(rendered!.pages)[0]!.days.map(day => Object.keys(day)), Array.from({ length: 3 }, () => ['date', 'sections']));
});

test('a week the school has not entered yet is still posted', async () => {
  const events: string[] = []; const deps = runDeps(events);
  deps.fetch = async kind => ({ ...data(kind), pages: [{ kind: 'badaro', days: [
    { date: range.monday, sections: [{ key: 'breakfast', label: 'Breakfast', items: [] }] },
  ] }] });
  const result = await runWeeklyAt(range, 'badaro', false, false, deps);
  assert.equal(result[0]?.status, 'published');
  assert.deepEqual(events.filter(event => event.startsWith('post:')), ['post:badaro']);
});
test('in a semester a restaurant the school has not entered is posted next to the one with menus', async () => {
  const events: string[] = []; const deps = runDeps(events);
  const captions = new Map<WeeklyKind, string>();
  deps.fetch = async kind => {
    const value = data(kind);
    if (kind === 'snack') value.pages[0]!.days[0]!.sections[0]!.items = [];
    return value;
  };
  deps.post = async value => { events.push(`post:${value.kind}`); captions.set(value.kind, value.caption); return { mediaId: 'id', skipped: false }; };
  const result = await runWeeklyAt(range, 'all', false, false, deps);
  assert.deepEqual(result.map(item => item.status), Array(4).fill('published'));
  assert.deepEqual(events.filter(event => event.startsWith('post:')), ['post:teacher', 'post:snack', 'post:badaro', 'post:dormitory']);
  assert.match(captions.get('snack')!, /학교 업데이트 전.*\n\n#해양대학교 #해양대학식$/s);
  assert.match(captions.get('teacher')!, /\n\n#해양대학교 #해양대교직원식당$/);
});
function services() {
  const records = new Map<string, unknown>(); const events: string[] = [];
  const storage = {
    readWeeklyJson: async (path: string) => records.get(path),
    writeWeeklyJson: async (path: string, record: unknown, upsert = true) => {
      if (!upsert && records.has(path)) throw new Error('lock conflict');
      records.set(path, structuredClone(record)); events.push(`save:${path}`);
    },
    removeWeeklyLock: async (path: string) => { records.delete(`${path}/lock.json`); },
    uploadImage: async () => 'https://example.com/image.jpg',
  };
  const instagram = {
    publishFeed: async (_urls: string[], _caption: string, onContainer: (id: string) => Promise<void>, beforePublish: () => Promise<void>) => {
      await onContainer('container'); await beforePublish(); events.push('publish'); return 'media';
    },
    verifyFeed: async () => { events.push('verify'); },
  };
  return { records, events, storage, instagram };
}
test('success marker is written after publish; rerun skips; force republishes', async () => {
  const s = services();
  const first = await postWeekly(data(), ['a', 'b'], false, s.storage, s.instagram, async () => {});
  assert.equal(first.mediaId, 'media');
  assert.ok(s.events.indexOf('publish') < s.events.indexOf(`save:${range.week}/dormitory/success.json`));
  const again = await postWeekly(data(), ['a', 'b'], false, s.storage, s.instagram, async () => {});
  assert.equal(again.skipped, true);
  assert.equal(s.events.filter(event => event === 'publish').length, 1);
  await postWeekly(data(), ['a', 'b'], true, s.storage, s.instagram, async () => {});
  assert.equal(s.events.filter(event => event === 'publish').length, 2);
});
test('concurrent lock prevents duplicate publishing', async () => {
  const s = services(); s.records.set(`${range.week}/dormitory/lock.json`, { runId: 'another' });
  await assert.rejects(postWeekly(data(), ['a', 'b'], true, s.storage, s.instagram, async () => {}), /lock conflict/);
  assert.ok(!s.events.includes('publish'));
});
test('ambiguous publish failure retains lock and never writes success', async () => {
  const s = services();
  s.instagram.publishFeed = async (_urls, _caption, onContainer, beforePublish) => { await onContainer('id'); await beforePublish(); throw new Error('connection reset'); };
  await assert.rejects(postWeekly(data(), ['a', 'b'], false, s.storage, s.instagram, async () => {}), /connection reset/);
  assert.ok(s.records.has(`${range.week}/dormitory/lock.json`));
  assert.equal(await publishedWeekly(s.storage, range.week, 'dormitory'), undefined);
});
test('upload failure releases lock; post-publish verification failure preserves success', async () => {
  const s = services();
  const badUpload = { ...s.storage, uploadImage: async () => { throw new Error('upload'); } };
  await assert.rejects(postWeekly(data(), ['a', 'b'], false, badUpload, s.instagram, async () => {}), /upload/);
  assert.ok(!s.records.has(`${range.week}/dormitory/lock.json`));
  s.instagram.verifyFeed = async () => { throw new Error('verification'); };
  await assert.rejects(postWeekly(data(), ['a', 'b'], false, s.storage, s.instagram, async () => {}), /verification/);
  assert.equal((await publishedWeekly(s.storage, range.week, 'dormitory'))?.mediaId, 'media');
  assert.ok(!s.records.has(`${range.week}/dormitory/lock.json`));
});
test('success save failure retains media ID and lock for reconciliation', async () => {
  const s = services(); const saved: WeeklyRecord[] = [];
  const storage = { ...s.storage, writeWeeklyJson: async (path: string, record: unknown, upsert = true) => {
    if (path.endsWith('/success.json')) throw new Error('storage outage');
    await s.storage.writeWeeklyJson(path, record, upsert);
  } };
  await assert.rejects(postWeekly(data(), ['a', 'b'], false, storage, s.instagram, async record => { saved.push(record); }), /storage outage/);
  assert.equal(saved.at(-1)?.mediaId, 'media');
  assert.equal(saved.at(-1)?.status, 'published');
  assert.ok(s.records.has(`${range.week}/dormitory/lock.json`));
});
test('corrupted success records fail closed', async () => {
  const s = services(); s.records.set(`${range.week}/dormitory/success.json`, { status: 'failed', mediaId: 'oops' });
  await assert.rejects(publishedWeekly(s.storage, range.week, 'dormitory'), /올바르지/);
});

test('existing meal edits, additions within a meal and removals never replace', async () => {
  const s = services();
  const first = data();
  await postWeekly(first, ['a', 'b'], false, s.storage, s.instagram, async () => {});
  for (const items of [[' 비빔밥  '], ['비빔밥', '국'], ['볶음밥'], []]) {
    const edited = structuredClone(first);
    edited.pages[0]!.days[0]!.sections[0]!.items = items;
    assert.equal((await postWeekly(edited, ['a', 'b'], false, s.storage, s.instagram, async () => {})).skipped, true);
  }
  assert.equal(s.events.filter(event => event === 'publish').length, 1);
});

test('a cafeteria posts one image and a residence two, each under its own record', async () => {
  const s = services(); let next = 0;
  const uploads: number[] = [];
  s.instagram.publishFeed = async (urls, _caption, onContainer, beforePublish) => {
    uploads.push(urls.length); await onContainer('container'); await beforePublish(); return `media-${++next}`;
  };
  const counts = { badaro: 2, snack: 1, teacher: 1, dormitory: 2 };
  for (const kind of WEEKLY_KINDS) {
    const wrong = Array(3 - counts[kind]).fill('image.jpg');
    await assert.rejects(postWeekly(data(kind), wrong, false, s.storage, s.instagram, async () => {}), /이미지 수/);
    assert.equal(await publishedWeekly(s.storage, range.week, kind), undefined);
    await postWeekly(data(kind), Array(counts[kind]).fill('image.jpg'), false, s.storage, s.instagram, async () => {});
  }
  assert.deepEqual(uploads, [1, 1, 2, 2]);
  const records = await Promise.all(WEEKLY_KINDS.map(kind => publishedWeekly(s.storage, range.week, kind)));
  assert.deepEqual(records.map(record => [record!.kind, record!.mediaId, record!.menuSnapshot!.map(page => page.kind)]),
    WEEKLY_KINDS.map((kind, index) => [kind, `media-${index + 1}`, [kind]]));
});

test('replacement notification retries without reposting or duplicating issue comment', async () => {
  const s = services();
  const notice = { runId: 'revision-2', week: range.week, kind: 'snack' as const, oldMediaId: 'old', newMediaId: 'new' };
  s.records.set(`${range.week}/snack/success.json`, { ...oldRecord('snack', 'new'), pendingNotifications: [notice] });
  const original = globalThis.fetch;
  const comments: string[] = []; let failComment = true;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url.includes('/issues?')) return Response.json([{ number: 7, title: 'KMOU 주간 게시물 교체 알림' }]);
    if (url.includes('/issues/7/comments') && method === 'GET') return Response.json(comments.map(body => ({ body })));
    if (url.includes('/issues/7/comments') && method === 'POST') {
      if (failComment) { failComment = false; return Response.json({}, { status: 503 }); }
      comments.push(JSON.parse(String(init?.body)).body); return Response.json({ id: 1 });
    }
    throw new Error(`unexpected ${method} ${url}`);
  };
  try {
    await assert.rejects(notifyWeeklyReplacements(s.storage, range.week, ['snack'], 'token', 'owner/repo'));
    assert.equal((await publishedWeekly(s.storage, range.week, 'snack'))?.pendingNotifications?.length, 1);
    await notifyWeeklyReplacements(s.storage, range.week, ['snack'], 'token', 'owner/repo');
    assert.equal(comments.length, 1);
    assert.match(comments[0]!, /@sihyeon10222/);
    assert.equal((await publishedWeekly(s.storage, range.week, 'snack'))?.pendingNotifications?.length, 0);
    await notifyWeeklyReplacements(s.storage, range.week, ['snack'], 'token', 'owner/repo');
    assert.equal(comments.length, 1);
  } finally { globalThis.fetch = original; }
});

test('notification HTTP errors release the response body and preserve pending notices and the original status', async t => {
  const s = services();
  const notice = { runId: 'revision', week: range.week, kind: 'snack' as const, oldMediaId: 'old', newMediaId: 'new' };
  s.records.set(`${range.week}/snack/success.json`, { ...oldRecord('snack', 'new'), pendingNotifications: [notice] });
  let cancelled = 0;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    cancel() { cancelled++; throw new Error('cancel failed'); },
  }), { status: 503 }));
  await assert.rejects(notifyWeeklyReplacements(s.storage, range.week, ['snack'], 'token', 'owner/repo'), error => {
    assert.ok(error instanceof AggregateError);
    assert.match(error.errors[0].message, /HTTP 503/);
    return true;
  });
  assert.equal(cancelled, 1);
  assert.deepEqual((await publishedWeekly(s.storage, range.week, 'snack'))?.pendingNotifications, [notice]);
});

test('all menus removed do not post or queue deletion notices', async () => {
  const s = services();
  const original = data('badaro');
  await postWeekly(original, ['a', 'b'], false, s.storage, s.instagram, async () => {});
  const deps = runDeps([]);
  deps.published = async () => publishedWeekly(s.storage, range.week, 'badaro');
  deps.fetch = async () => ({ ...original, pages: original.pages.map(page => ({ ...page, days: page.days.map(day => ({ ...day, sections: day.sections.map(section => ({ ...section, items: [] })) })) })) });
  deps.render = async () => assert.fail('must not render');
  assert.equal((await runWeeklyAt(range, 'badaro', false, false, deps))[0]!.status, 'skipped');
  assert.deepEqual((await publishedWeekly(s.storage, range.week, 'badaro'))?.pendingNotifications, []);
});

function fullWeek(): WeeklyData {
  return { ...data('dormitory'), pages: [{ kind: 'dormitory', days: range.dates.map((date, i) => ({ date,
    sections: ['breakfast', 'lunch', 'dinner'].map(key => ({ key, label: key, items: i < 5 ? ['기존 메뉴'] : [] })) })) }] };
}
test('replacement preserves registered past dishes and highlights only effective changes', () => {
  const old = fullWeek();
  old.pages[0]!.days[1]!.sections[0]!.items = [];
  old.pages[0]!.days[4]!.sections[0]!.items = ['백미밥', '미역국', '계란말이', '배추김치'];
  const next = structuredClone(old);
  next.pages[0]!.days[0]!.sections[0]!.items = ['과거 수정'];
  next.pages[0]!.days[1]!.sections[0]!.items = ['늦게 등록된 화요일 조식'];
  next.pages[0]!.days[2]!.sections[0]!.items = ['오늘 수정'];
  next.pages[0]!.days[4]!.sections[0]!.items = ['배추김치', '백미밥', ' 미역국 ', '돼지불고기', '사과'];
  next.pages[0]!.days[6]!.sections[1]!.items = ['새로 등록된 식단'];
  const prepared = prepareWeekly(next, old.pages, '2026-09-23', true);
  assert.deepEqual(prepared.menuChanges, [
    { kind: 'dormitory', date: range.dates[1], section: 'breakfast', indexes: [0] },
    { kind: 'dormitory', date: range.dates[2], section: 'breakfast', indexes: [0] },
    { kind: 'dormitory', date: range.dates[4], section: 'breakfast', indexes: [3, 4] },
    { kind: 'dormitory', date: range.dates[6], section: 'lunch', indexes: [0] },
  ]);
  const hash = weeklyMenuHash(prepared);
  assert.equal(weeklyMenuHash({ ...prepared, menuChanges: [] }), hash);
  assert.equal(prepareWeekly(prepared, prepared.pages, '2026-09-23', true).menuChanges, undefined);
  assert.equal(prepareWeekly(next, undefined, '2026-09-23', false).menuChanges, undefined);
  assert.equal(prepareWeekly(next, undefined, '2026-09-23', true).menuChanges, undefined);
});
test('Wednesday replacement preserves Tuesday menus but fills its previously empty meals', async () => {
  const old = fullWeek();
  old.pages[0]!.days[1]!.sections[0]!.items = [];
  const next = structuredClone(old);
  next.pages[0]!.days.forEach(day => day.sections.forEach(section => { section.items = ['새 메뉴']; }));
  next.pages[0]!.days[1]!.sections[2]!.items = [];
  assert.equal(hasFutureAddition(next, old.pages, '2026-09-23'), true);
  const prepared = prepareWeekly(next, old.pages, '2026-09-23', true);
  assert.equal(prepared.updatedOn, '2026-09-23');
  const days = prepared.pages[0]!.days;
  assert.deepEqual(days[0], old.pages[0]!.days[0]);
  assert.deepEqual(days[1]!.sections.map(section => section.items), [['새 메뉴'], ['기존 메뉴'], ['기존 메뉴']]);
  assert.deepEqual(days.slice(2), next.pages[0]!.days.slice(2));
  assert.deepEqual(prepared.menuChanges?.filter(change => change.date < '2026-09-23'), [
    { kind: 'dormitory', date: range.dates[1], section: 'breakfast', indexes: [0] },
  ]);
  assert.match(prepared.caption, /9\/23 \(수\)에 학교 측의 식단 업데이트로 인해 재업로드된 식단표입니다\.\n\n학교 측/);
  assert.equal(hasFutureAddition(next, prepared.pages, '2026-09-23'), false);
});
test('all restaurants preserve past registered meals and closures while filling empty cells', () => {
  for (const kind of ['dormitory', 'badaro', 'snack', 'teacher'] as const) {
    for (const empty of [[], [' ', '\t']]) {
      const keys = kind === 'snack' ? ['western', 'ramen', 'snack', 'set-meal'] : ['breakfast', 'lunch', 'dinner'];
      const old: WeeklyData = { ...data(kind), pages: [{ kind, days: [{
        date: range.monday, sections: keys.map((key, index) => ({ key, label: key,
          items: index === 0 ? ['기존 메뉴', '반찬'] : index === 1 ? empty : ['휴무'] })),
      }] }] };
      const next = structuredClone(old);
      next.pages[0]!.days[0]!.sections.forEach(section => { section.items = ['최신 메뉴']; });
      next.pages[0]!.days[0]!.sections[0]!.items = [];
      const input = structuredClone(next);
      const baseline = structuredClone(old);
      const prepared = prepareWeekly(next, old.pages, '2026-09-23', true);
      const sections = prepared.pages[0]!.days[0]!.sections;
      assert.deepEqual(sections[0]!.items, ['기존 메뉴', '반찬']);
      assert.deepEqual(sections[1]!.items, ['최신 메뉴']);
      assert.ok(sections.slice(2).every(section => section.items[0] === '휴무'));
      assert.deepEqual(prepared.menuChanges, [{ kind, date: range.monday, section: keys[1], indexes: [0] }]);
      assert.deepEqual(next, input);
      assert.deepEqual(old, baseline);
      assert.equal(prepareWeekly(prepared, prepared.pages, '2026-09-23', true).menuChanges, undefined);
    }
  }
});
test('Tuesday corrections alone do not trigger an automatic Wednesday replacement', async () => {
  const old = fullWeek();
  const next = structuredClone(old);
  next.pages[0]!.days[1]!.sections[0]!.items = ['화요일 수정본'];
  const deps = runDeps([]);
  deps.published = async () => ({ ...oldRecord('dormitory'), menuSnapshot: old.pages });
  deps.fetch = async () => next;
  deps.render = async () => assert.fail('past corrections alone must not render');
  deps.post = async () => assert.fail('past corrections alone must not publish');
  assert.equal((await runWeeklyAt(range, 'dormitory', false, false, deps, '2026-09-23'))[0]!.status, 'skipped');
});
test('forced replacement also preserves registered past menus while updating today', async () => {
  const old = fullWeek();
  const next = structuredClone(old);
  next.pages[0]!.days[1]!.sections[0]!.items = ['화요일 수정본'];
  next.pages[0]!.days[2]!.sections[1]!.items = ['수요일 수정본'];
  const deps = runDeps([]);
  deps.published = async () => ({ ...oldRecord('dormitory'), menuSnapshot: old.pages });
  deps.fetch = async () => next;
  deps.render = async value => {
    assert.deepEqual(value.pages[0]!.days.slice(0, 2), old.pages[0]!.days.slice(0, 2));
    assert.deepEqual(value.pages[0]!.days.slice(2), next.pages[0]!.days.slice(2));
    assert.deepEqual(value.menuChanges, [
      { kind: 'dormitory', date: range.dates[2], section: 'lunch', indexes: [0] },
    ]);
    return { images: ['a', 'b'] };
  };
  assert.equal((await runWeeklyAt(range, 'dormitory', false, true, deps, '2026-09-23'))[0]!.status, 'published');
});
test('Friday additions through Friday are ignored, but through Sunday warrant a post', () => {
  const old = fullWeek();
  old.pages[0]!.days.slice(3).forEach(day => day.sections.forEach(section => { section.items = []; }));
  const next = fullWeek();
  assert.equal(hasFutureAddition(next, old.pages, '2026-09-25'), false);
  next.pages[0]!.days[6]!.sections[2]!.items = ['석식'];
  assert.equal(hasFutureAddition(next, old.pages, '2026-09-25'), true);
  assert.equal(hasFutureAddition(next, old.pages, '2026-09-27'), false);
});
test('individual future meal and corner additions qualify even when the date already has menus', () => {
  const old = fullWeek(); old.pages[0]!.days[4]!.sections[1]!.items = [];
  assert.equal(hasFutureAddition(fullWeek(), old.pages, '2026-09-23'), true);
  const previous = data(); previous.pages[0]!.days[0]!.sections = [
    { key: 'snack', label: '분식', items: ['메뉴'] }, { key: 'set-meal', label: '정식', items: [] }];
  const next = structuredClone(previous); next.pages[0]!.days[0]!.sections[1]!.items = ['정식'];
  assert.equal(hasFutureAddition(next, previous.pages, today), true);
});
test('initial publication goes out even when only elapsed menus are registered', async () => {
  const deps = runDeps([]);
  assert.equal((await runWeeklyAt(range, 'snack', false, false, deps, range.monday))[0]!.status, 'published');
});
test('lock recheck skips a future addition that another execution already published', async () => {
  const s = services(); const next = fullWeek(); next.pages[0]!.days[6]!.sections[0]!.items = ['신규'];
  const prepared = prepareWeekly(next, fullWeek().pages, today, true);
  s.records.set(`${range.week}/dormitory/success.json`, { ...oldRecord('dormitory'), menuSnapshot: prepared.pages });
  const result = await postWeeklyRaw(prepared, ['a', 'b'], false, s.storage, s.instagram, async () => {}, today);
  assert.equal(result.skipped, true); assert.ok(!s.events.includes('publish'));
});
test('lock recheck rejects images whose changed-menu highlights no longer match the saved baseline', async () => {
  const s = services();
  const previous = fullWeek();
  const latest = structuredClone(previous);
  latest.pages[0]!.days[6]!.sections[0]!.items = ['새 메뉴'];
  const prepared = prepareWeekly(latest, previous.pages, today, true);
  s.records.set(`${range.week}/dormitory/success.json`, { ...oldRecord('dormitory'), menuSnapshot: previous.pages });
  prepared.menuChanges = [];
  await assert.rejects(postWeeklyRaw(prepared, ['a', 'b'], false, s.storage, s.instagram, async () => {}, today), /게시 기준이 변경/);
  assert.ok(!s.events.includes('publish'));
});

test('automatic replacement saves the preserved past and late additions, then skips next run', async () => {
  const s = services(); const old = fullWeek();
  old.pages[0]!.days[1]!.sections[0]!.items = [];
  await postWeekly(old, ['a', 'b'], false, s.storage, s.instagram, async () => {});
  const latest = structuredClone(old);
  latest.pages[0]!.days.forEach(day => day.sections.forEach(section => { section.items = ['최신 식단']; }));
  let rendered: WeeklyData | undefined;
  const deps: WeeklyDependencies = {
    published: async (week, kind) => publishedWeekly(s.storage, week, kind),
    fetch: async () => latest,
    render: async value => { rendered = structuredClone(value); return { images: ['a', 'b'] }; },
    post: async (value, images, force) => postWeeklyRaw(value, images, force, s.storage, s.instagram, async () => {}, '2026-09-23'),
  };
  assert.equal((await runWeeklyAt(range, 'dormitory', false, false, deps, '2026-09-23'))[0]!.status, 'replaced');
  const saved = (await publishedWeekly(s.storage, range.week, 'dormitory'))!;
  assert.deepEqual(saved.menuSnapshot, rendered!.pages);
  assert.equal(saved.caption, rendered!.caption);
  assert.equal(saved.menuSnapshot![0]!.days[1]!.sections[0]!.items[0], '최신 식단');
  assert.equal(saved.menuSnapshot![0]!.days[1]!.sections[1]!.items[0], '기존 메뉴');
  assert.deepEqual(rendered!.menuChanges?.filter(change => change.date < '2026-09-23'), [
    { kind: 'dormitory', date: range.dates[1], section: 'breakfast', indexes: [0] },
  ]);
  assert.ok(rendered!.menuChanges?.some(change => change.date === range.dates[1] && change.section === 'breakfast'));
  assert.equal(saved.pendingNotifications!.length, 1);
  assert.equal((await runWeeklyAt(range, 'dormitory', false, false, deps, '2026-09-24'))[0]!.status, 'skipped');
});
test('force replacement renders the update notice even for a legacy record', async () => {
  const deps = runDeps([]);
  deps.published = async () => oldRecord('dormitory');
  deps.render = async value => {
    assert.equal(value.updatedOn, today);
    assert.match(value.caption, /재업로드된 식단표/);
    return { images: ['a', 'b'] };
  };
  assert.equal((await runWeeklyAt(range, 'dormitory', false, true, deps))[0]!.status, 'published');
});
test('replacement keeps past menus the school no longer returns, and drops its own old future menus', () => {
  const old = data();
  old.pages[0]!.days.push({ date: '2026-09-25', sections: [{ key: 'lunch', label: 'Lunch', items: ['이전 미래 메뉴'] }] });
  const next = structuredClone(old);
  next.pages[0]!.days = [{ date: '2026-09-25', sections: [{ key: 'lunch', label: 'Lunch', items: [] }] }];
  const prepared = prepareWeekly(next, old.pages, '2026-09-23', true);
  assert.deepEqual(prepared.pages[0]!.days[0], old.pages[0]!.days[0]);
  assert.deepEqual(prepared.pages[0]!.days[1]!.sections[0]!.items, []);
});
test('malformed stored snapshots fail before any automatic publication', async () => {
  const s = services();
  s.records.set(`${range.week}/dormitory/success.json`, { ...oldRecord('dormitory'), menuSnapshot: [{ kind: 'dormitory', days: 'bad' }] });
  await assert.rejects(publishedWeekly(s.storage, range.week, 'dormitory'), /올바르지/);
});

test('republish captions contain only the change notice, delay notice and cafeteria hashtags', () => {
  assert.equal(weeklyCaption('badaro', '2026-10-08'),
    "10/8 (목)에 학교 측의 식단 업데이트로 인해 재업로드된 식단표입니다.\n\n학교 측에서 아직 식단을 올리지 않은 날은 '학교 업데이트 전'으로 표시됩니다. 식단이 올라오면 식단표를 다시 올립니다.\n\n#해양대학교 #해양대승선생활관");
});

test('first and republish caption formats for every restaurant', () => {
  const delay = "학교 측에서 아직 식단을 올리지 않은 날은 '학교 업데이트 전'으로 표시됩니다. 식단이 올라오면 식단표를 다시 올립니다.";
  const cases = [
    { kind: 'dormitory', tags: '#해양대학교 #해양대기숙사' },
    { kind: 'badaro', tags: '#해양대학교 #해양대승선생활관' },
    { kind: 'snack', tags: '#해양대학교 #해양대학식' },
    { kind: 'teacher', tags: '#해양대학교 #해양대교직원식당' },
  ] as const;
  for (const scenario of cases) {
    const initial = weeklyCaption(scenario.kind);
    assert.equal(initial, `${delay}\n\n${scenario.tags}`);
    assert.doesNotMatch(initial, /20\d\d년|식단입니다\./);
    for (const [date, label] of [['2026-10-08', '10/8 (목)'], ['2026-10-11', '10/11 (일)'], ['2027-01-01', '1/1 (금)']] as const) {
      const repost = weeklyCaption(scenario.kind, date);
      assert.equal(repost, `${label}에 학교 측의 식단 업데이트로 인해 재업로드된 식단표입니다.\n\n${delay}\n\n${scenario.tags}`);
      assert.equal(repost.split('\n\n').length, 3);
      assert.doesNotMatch(repost, /\n{3}|\r|^\s|\s$/);
    }
  }
});

test('a typed cell stands in the weekly table, also over a past menu that was posted, and a day typed whole is not fetched', async () => {
  const asked: string[] = [], [monday, tuesday] = range.dates as [string, string];
  const fetchWeek = createWeeklyFetcher({
    dormitory: async date => { asked.push(String(date)); return { date: String(date), breakfast: ['빵'], lunch: ['국수'], dinner: ['죽'] }; },
    badaro: async () => null, coop: async () => emptyCoop,
  }, { [monday]: { dormitory: { breakfast: [], lunch: ['비빔밥'], dinner: [] } }, [tuesday]: { dormitory: { dinner: ['카레'] } } });
  const week = await fetchWeek('dormitory', range), days = week.pages[0]!.days;
  assert.ok(!asked.includes(monday) && asked.includes(tuesday));
  assert.deepEqual(days.slice(0, 2).map(day => [day.edited, day.sections.map(({ items }) => items.join())]), [[['breakfast', 'lunch', 'dinner'], ['', '비빔밥', '']], [['dinner'], ['빵', '국수', '카레']]]);
  const posted = menuSnapshot([{ kind: 'dormitory', days: days.map(({ edited: _edited, ...day }) => ({ ...day, sections: day.sections.map(section => ({ ...section, items: ['예전'] })) })) }]);
  const later = prepareWeekly(week, posted, range.dates[3]!, true).pages[0]!.days;
  assert.deepEqual(later.slice(0, 3).map(day => day.sections.map(({ items }) => items.join())), [['', '비빔밥', ''], ['예전', '예전', '카레'], ['예전', '예전', '예전']], 'only what was typed corrects a day that is over');
  assert.ok(!('edited' in menuSnapshot(week.pages)[0]!.days[0]!), 'the record keeps menus only');
});

test('the operator\'s words and hashtags stand in the caption', () => {
  const caption = { note: '방학 잘 보내세요!', tags: { dormitory: '', badaro: '', snack: '#학식', teacher: '' } };
  assert.match(weeklyCaption('snack', undefined, false, true, caption), /다시 올립니다\.\n\n방학 잘 보내세요!\n\n#학식$/);
  assert.match(weeklyCaption('teacher', undefined, false, true, { ...caption, note: '' }), /다시 올립니다\.$/);
  assert.match(weeklyCaption('snack'), /\n\n#해양대학교 #해양대학식$/, 'unchanged without settings');
});
