import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeklyRange } from '../../../../src/domain/dates.js';
import { weeklyCaption } from '../../../../src/services/weekly/caption.js';
import { createWeeklyFetcher } from '../../../../src/services/weekly/fetch.js';
import type { WeeklyData, WeeklyKind } from '../../../../src/domain/weekly.js';
import { runWeekly, type WeeklyDependencies } from '../../../../src/services/weekly/run.js';
import { postWeekly as postWeeklyRaw, publishedWeekly } from '../../../../src/services/weekly/post.js';
import type { WeeklyRecord } from '../../../../src/domain/publishing.js';
import { coopMenu, emptyCoop } from '../../../helpers/menus.js';
import { publishableWeekly, weeklyMenuHash, prepareWeekly, hasFutureAddition, menuSnapshot } from '../../../../src/services/weekly/snapshot.js';
import { weeklySemester } from '../../../../src/services/semester.js';
import { notifyWeeklyReplacements } from '../../../../src/services/weekly/notifications.js';
import { fastMenuRetries } from '../../../helpers/menu-retries.js';

const today = '2026-09-20';
const range = weeklyRange('2026-09-20');
function data(kind: WeeklyKind = 'combined'): WeeklyData {
  const page = (pageKind: WeeklyData['pages'][number]['kind']) => ({ kind: pageKind, days: [
    { date: range.monday, sections: [{ key: 'lunch', label: 'Lunch', items: ['비빔밥'] }] },
  ] });
  return { kind, week: range.week, monday: range.monday,
    pages: kind === 'combined' ? [page('snack'), page('teacher')] : [page(kind)], caption: 'caption' };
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
  assert.equal(weeklyRange('2026-12-31').week, '2026-W53');
  assert.equal(weeklyRange('2026-12-27').week, '2026-W53');
  assert.equal(weeklyRange('2027-01-03').week, '2027-W01');
  assert.equal(weeklyRange('2026-01-01', '2026-W01').monday, '2025-12-29');
  for (const week of ['2025-W53', '2026-W00', '2026-W54', '2026-W1']) assert.throws(() => weeklyRange('2026-01-01', week));
  assert.throws(() => weeklyRange('2026-02-30'));
});
test('captions omit the weekly date introduction and retain kind hashtags', () => {
  const notice = "학교 측에서 아직 식단을 올리지 않은 날은 '학교 업데이트 전'으로 표시됩니다. 식단이 올라오면 식단표를 다시 올립니다.";
  assert.equal(weeklyCaption('dormitory', range.dates), `${notice}\n\n#해양대학교 #해양대기숙사`);
  assert.equal(weeklyCaption('combined', range.dates.slice(0, 5)), `${notice}\n\n#해양대학교 #해양대학식 #해양대교직원식당`);
  assert.equal(weeklyCaption('badaro', weeklyRange('2026-12-27').dates), `${notice}\n\n#해양대학교 #해양대승선생활관`);
});
test('weekly fetch preserves all cells, uses 5/7 days and shares coop responses', async () => {
  const calls: string[] = [];
  const fetcher = createWeeklyFetcher({
    dormitory: async date => { calls.push(`d:${date}`); return null; },
    badaro: async date => { calls.push(`b:${date}`); return { date: String(date), breakfast: ['승선 조식'], lunch: ['승선 중식'], dinner: ['승선 석식'] }; },
    coop: async date => { calls.push(`c:${date}`); return date === range.monday ? emptyCoop : coopMenu; },
  });
  const combined = await fetcher('combined', range);
  const [snack, teacher] = combined.pages;
  const dorm = (await fetcher('dormitory', range)).pages[0]!;
  const badaro = (await fetcher('badaro', range)).pages[0]!;
  assert.equal(calls.filter(call => call.startsWith('c:')).length, 5);
  assert.equal(calls.filter(call => call.startsWith('d:')).length, 7);
  assert.equal(calls.filter(call => call.startsWith('b:')).length, 7);
  assert.deepEqual(combined.pages.map(page => page.kind), ['snack', 'teacher']);
  assert.equal(teacher!.days.length, 5); assert.equal(dorm.days.length, 7);
  assert.deepEqual(teacher!.days[0]!.sections.map(section => section.label), ['Breakfast', 'Lunch', 'Dinner']);
  assert.deepEqual(snack!.days[0]!.sections.map(section => section.key), ['western', 'ramen', 'snack', 'set-meal']);
  assert.deepEqual(snack!.days[0]!.sections.map(section => section.label), ['양식코너', '라면코너', '분식코너', '정식']);
  assert.deepEqual(snack!.days[1]!.sections.map(section => section.items), [coopMenu.snackCorner.western, coopMenu.snackCorner.ramen, coopMenu.snackCorner.snack, coopMenu.snackCorner.setMeal]);
  assert.deepEqual(badaro.days[0]!.sections[0]!.items, ['승선 조식']);
  assert.ok(dorm.days.every(day => day.sections.length === 3 && day.sections.every(section => !section.items.length)));
});
test('old two-corner snapshots use the latest four-corner menus for every date', async () => {
  const fetcher = createWeeklyFetcher({ dormitory: async () => null, badaro: async () => null, coop: async () => coopMenu });
  const data = await fetcher('combined', range);
  const previous = structuredClone(data.pages);
  previous[0]!.days.forEach(day => { day.sections = day.sections.slice(2); });
  const prepared = prepareWeekly(data, previous, range.monday, true);
  assert.deepEqual(prepared.pages, data.pages);
  assert.deepEqual(prepared.pages[0]!.days[0]!.sections.map(section => section.key), ['western', 'ramen', 'snack', 'set-meal']);
  assert.deepEqual(prepared.menuChanges?.filter(change => change.date === range.monday).map(change => change.section), ['western', 'ramen']);
});
test('API errors propagate instead of becoming empty menu data', async () => {
  const fetcher = createWeeklyFetcher({ badaro: async () => { throw new Error('badaro network'); }, dormitory: async () => { throw new Error('network'); }, coop: async () => { throw new Error('parser'); } });
  await assert.rejects(fetcher('combined', range), /parser/);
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

test('a failed snack bar fetch is not cached, so the same run can fetch again', async () => {
  let calls = 0;
  const fetcher = createWeeklyFetcher({
    badaro: async () => null, dormitory: async () => null,
    coop: async () => { if (++calls === 1) throw new Error('network'); return coopMenu; },
  });
  await assert.rejects(fetcher('combined', range), /network/);
  assert.equal((await fetcher('combined', range)).pages[0]!.days.length, 5);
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
  assert.deepEqual(results.map(result => result.status), ['failed', 'failed', 'failed']);
  assert.ok(results.every(result => /2026-09-21.*UND_ERR_CONNECT_TIMEOUT.*총 5회/.test(result.error!)));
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
  deps.published = async (_, kind) => kind === 'combined' ? oldRecord(kind) : undefined;
  const results = await runWeeklyAt(range, 'all', false, false, deps);
  assert.deepEqual(results.map(result => result.kind), ['badaro', 'combined', 'dormitory']);
  assert.deepEqual(results.map(result => result.status), ['published', 'skipped', 'published']);
  assert.deepEqual(events.filter(value => value.startsWith('post:')), ['post:badaro', 'post:dormitory']);
  events.length = 0;
  await runWeeklyAt(range, 'combined', false, true, deps);
  assert.deepEqual(events, ['fetch:combined', 'render:combined', 'post:combined']);
});
test('a vacation week posts nothing, even with force; preview and semester weeks are unaffected', async () => {
  const events: string[] = []; const deps = runDeps(events);
  deps.published = deps.post = async () => { throw new Error('must not call'); };
  deps.semester = async target => { events.push(`semester:${target.week}`); return { inTerm: false, note: '학기 2026-09-01~2026-12-21' }; };
  const results = await runWeeklyAt(range, 'all', false, true, deps);
  assert.deepEqual(events, [`semester:${range.week}`]);
  assert.ok(results.every(result => result.status === 'skipped' && result.vacation === '학기 2026-09-01~2026-12-21'));
  events.length = 0;
  assert.equal((await runWeeklyAt(range, 'all', true, false, deps)).length, 3);
  assert.ok(!events.some(event => event.startsWith('semester:')), 'preview never asks');

  const open = runDeps(events);
  open.published = async () => undefined;
  open.semester = async () => ({ inTerm: true, note: '' });
  const posted = await runWeeklyAt(range, 'combined', false, false, open);
  assert.equal(posted[0]!.status, 'published');
});
test('a menu added after the vacation began does not replace the last semester week', async () => {
  // 2026-12-24: the dormitory stayed open during the vacation and added menus to the week of 12/21.
  const lastWeek = weeklyRange('2026-12-21');
  const page = (menus: Record<string, string[]>) => [{ kind: 'dormitory' as const, days: lastWeek.dates.map(date => (
    { date, sections: [{ key: 'lunch' as const, label: 'Lunch', items: menus[date] ?? [] }] })) }];
  const weekly = (menus: Record<string, string[]>): WeeklyData => (
    { kind: 'dormitory', week: lastWeek.week, monday: lastWeek.monday, pages: page(menus), caption: 'caption' });
  const calendar = async () => ({ year: 2026, events: [
    { month: 3, day: 3, title: '제1학기 개강' }, { month: 6, day: 23, title: '여름방학 시작' },
    { month: 9, day: 1, title: '제2학기 개강' }, { month: 12, day: 22, title: '겨울방학 시작' },
  ] });
  const events: string[] = []; const deps = runDeps(events);
  deps.semester = (target, day) => weeklySemester(target, day, calendar);
  deps.fetch = async () => { events.push('fetch'); return weekly({ '2026-12-21': ['잔치국수'], '2026-12-25': ['볶음밥'] }); };
  deps.published = async () => ({ ...oldRecord('dormitory'), week: lastWeek.week, menuSnapshot: page({ '2026-12-21': ['잔치국수'] }) });
  for (const force of [false, true]) {
    const [result] = await runWeeklyAt(lastWeek, 'dormitory', false, force, deps, '2026-12-24');
    assert.equal(result!.status, 'skipped');
    assert.match(result!.vacation!, /2026-09-01~2026-12-21/);
  }
  assert.deepEqual(events, [], 'no fetch, render or post');
  // The Sunday before, the same week is still posted.
  deps.published = async () => undefined;
  assert.equal((await runWeeklyAt(lastWeek, 'dormitory', false, false, deps, '2026-12-20'))[0]!.status, 'published');
});
test('preview never initializes posting or dedup storage, even with force', async () => {
  const events: string[] = []; const deps = runDeps(events);
  deps.published = deps.post = async () => { throw new Error('must not call'); };
  const results = await runWeeklyAt(range, 'all', true, true, deps);
  assert.equal(results.length, 3);
});
test('failed feed does not stop later feeds; rerun skips published kinds', async () => {
  const events: string[] = []; const deps = runDeps(events);
  const published = new Map<WeeklyKind, WeeklyRecord>();
  let badaroReady = false;
  deps.published = async (_, kind) => published.get(kind);
  deps.post = async value => {
    events.push(`post:${value.kind}`);
    if (value.kind === 'badaro' && !badaroReady) throw new Error('failed');
    published.set(value.kind, { ...oldRecord(value.kind, 'id'), menuHash: weeklyMenuHash(value), menuSnapshot: structuredClone(value.pages) });
    return { mediaId: 'id', skipped: false };
  };
  const first = await runWeeklyAt(range, 'all', false, false, deps);
  assert.deepEqual(first.map(result => result.status), ['failed', 'published', 'published']);
  events.length = 0;
  badaroReady = true;
  const second = await runWeeklyAt(range, 'all', false, false, deps);
  assert.deepEqual(second.map(result => result.status), ['published', 'skipped', 'skipped']);
  // Every kind is fetched up front; only the failed kind is rendered and posted again.
  assert.deepEqual(events.slice(0, 3).sort(), ['fetch:badaro', 'fetch:combined', 'fetch:dormitory']);
  assert.deepEqual(events.slice(3), ['render:badaro', 'post:badaro']);
});
test('every kind is fetched and rendered while the first posts; posts stay in order, one at a time', async () => {
  const events: string[] = []; const deps = runDeps(events);
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  // The first kind's school response is the slowest, yet the others do not wait for it.
  deps.fetch = async kind => { events.push(`fetch:${kind}`); await pause(kind === 'badaro' ? 20 : 1); return data(kind); };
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
  assert.deepEqual(results.map(result => [result.kind, result.status]), [['badaro', 'published'], ['combined', 'published'], ['dormitory', 'published']]);
  assert.deepEqual(events.filter(event => event.startsWith('post:')), ['post:badaro', 'post:combined', 'post:dormitory']);
  for (const kind of ['combined', 'dormitory']) {
    assert.ok(events.indexOf(`render:${kind}`) < events.indexOf('render:badaro'), `${kind} does not wait for the slow badaro response`);
    assert.ok(events.indexOf(`render:${kind}`) < events.indexOf('posted:badaro'), `${kind} is rendered before the first post finishes`);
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

test('blank days outside the semesters render as the vacation closure, blank semester days as not updated yet', async () => {
  const events: string[] = []; const deps = runDeps(events);
  let rendered: WeeklyData | undefined;
  deps.fetch = async kind => ({ ...data(kind), pages: [{ kind: 'badaro', days: range.dates.slice(0, 3).map(date => ({
    date, sections: [{ key: 'breakfast', label: 'Breakfast', items: date === range.dates[2] ? [] : date === range.monday ? ['밥'] : [] }],
  })) }] });
  // The semester starts on the week's third day.
  deps.holidays = async () => ({ holidays: new Map(), terms: [{ start: range.dates[2]!, end: '2099-12-31' }] });
  deps.render = async value => { rendered = value; return { images: ['image.jpg'] }; };
  await runWeeklyAt(range, 'badaro', true, false, deps);
  assert.deepEqual(rendered!.pages[0]!.days.map(day => day.closure), [undefined, '방학 휴무', undefined],
    'a vacation day with a menu shows it, a blank one is closed, a blank semester day waits for the school');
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
test('the combined post keeps a cafeteria the school has not entered and the other posts still run', async () => {
  const events: string[] = []; const deps = runDeps(events);
  deps.fetch = async kind => kind === 'combined'
    ? { ...data(kind), pages: [
      { kind: 'snack', days: [{ date: '2026-10-02', sections: [{ key: 'snack', label: '분식코너', items: [] }] }] },
      { kind: 'teacher', days: [{ date: '2026-10-02', sections: [{ key: 'lunch', label: '중식', items: ['백반'] }] }] },
    ] } : data(kind);
  const result = await runWeeklyAt(range, 'all', false, false, deps);
  assert.deepEqual(result.map(item => item.status), ['published', 'published', 'published']);
  assert.deepEqual(events.filter(event => event.startsWith('post:')), ['post:badaro', 'post:combined', 'post:dormitory']);
  const prepared = publishableWeekly(await deps.fetch('combined', range));
  assert.deepEqual(prepared.pages.map(page => page.kind), ['snack', 'teacher']);
  assert.match(prepared.caption, /#해양대학식 #해양대교직원식당/);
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
  assert.ok(s.events.indexOf('publish') < s.events.indexOf(`save:${range.week}/combined/success.json`));
  const again = await postWeekly(data(), ['a', 'b'], false, s.storage, s.instagram, async () => {});
  assert.equal(again.skipped, true);
  assert.equal(s.events.filter(event => event === 'publish').length, 1);
  await postWeekly(data(), ['a', 'b'], true, s.storage, s.instagram, async () => {});
  assert.equal(s.events.filter(event => event === 'publish').length, 2);
});
test('concurrent lock prevents duplicate publishing', async () => {
  const s = services(); s.records.set(`${range.week}/combined/lock.json`, { runId: 'another' });
  await assert.rejects(postWeekly(data(), ['a', 'b'], true, s.storage, s.instagram, async () => {}), /lock conflict/);
  assert.ok(!s.events.includes('publish'));
});
test('ambiguous publish failure retains lock and never writes success', async () => {
  const s = services();
  s.instagram.publishFeed = async (_urls, _caption, onContainer, beforePublish) => { await onContainer('id'); await beforePublish(); throw new Error('connection reset'); };
  await assert.rejects(postWeekly(data(), ['a', 'b'], false, s.storage, s.instagram, async () => {}), /connection reset/);
  assert.ok(s.records.has(`${range.week}/combined/lock.json`));
  assert.equal(await publishedWeekly(s.storage, range.week, 'combined'), undefined);
});
test('upload failure releases lock; post-publish verification failure preserves success', async () => {
  const s = services();
  const badUpload = { ...s.storage, uploadImage: async () => { throw new Error('upload'); } };
  await assert.rejects(postWeekly(data(), ['a', 'b'], false, badUpload, s.instagram, async () => {}), /upload/);
  assert.ok(!s.records.has(`${range.week}/combined/lock.json`));
  s.instagram.verifyFeed = async () => { throw new Error('verification'); };
  await assert.rejects(postWeekly(data(), ['a', 'b'], false, s.storage, s.instagram, async () => {}), /verification/);
  assert.equal((await publishedWeekly(s.storage, range.week, 'combined'))?.mediaId, 'media');
  assert.ok(!s.records.has(`${range.week}/combined/lock.json`));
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
  assert.ok(s.records.has(`${range.week}/combined/lock.json`));
});
test('corrupted success records fail closed', async () => {
  const s = services(); s.records.set(`${range.week}/combined/success.json`, { status: 'failed', mediaId: 'oops' });
  await assert.rejects(publishedWeekly(s.storage, range.week, 'combined'), /올바르지/);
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

test('single restaurant feed is replaced by two-page carousel when other restaurant appears', async () => {
  const s = services(); let next = 0;
  s.instagram.publishFeed = async (urls, _caption, onContainer, beforePublish) => {
    assert.equal(urls.length, ++next);
    await onContainer('container'); await beforePublish(); return `media-${next}`;
  };
  const one = publishableWeekly({ ...data('combined'), pages: [data('combined').pages[0]!] });
  assert.equal(one.pages.length, 1);
  await postWeekly(one, ['a'], false, s.storage, s.instagram, async () => {});
  const two = publishableWeekly(data('combined'));
  const result = await postWeekly(two, ['a', 'b'], false, s.storage, s.instagram, async () => {});
  assert.equal(result.replacedMediaId, 'media-1');
  assert.equal(result.mediaId, 'media-2');
});

test('replacement notification retries without reposting or duplicating issue comment', async () => {
  const s = services();
  const notice = { runId: 'revision-2', week: range.week, kind: 'combined' as const, oldMediaId: 'old', newMediaId: 'new' };
  s.records.set(`${range.week}/combined/success.json`, { ...oldRecord('combined', 'new'), pendingNotifications: [notice] });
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
    await assert.rejects(notifyWeeklyReplacements(s.storage, range.week, ['combined'], 'token', 'owner/repo'));
    assert.equal((await publishedWeekly(s.storage, range.week, 'combined'))?.pendingNotifications?.length, 1);
    await notifyWeeklyReplacements(s.storage, range.week, ['combined'], 'token', 'owner/repo');
    assert.equal(comments.length, 1);
    assert.match(comments[0]!, /@sihyeon10222/);
    assert.equal((await publishedWeekly(s.storage, range.week, 'combined'))?.pendingNotifications?.length, 0);
    await notifyWeeklyReplacements(s.storage, range.week, ['combined'], 'token', 'owner/repo');
    assert.equal(comments.length, 1);
  } finally { globalThis.fetch = original; }
});

test('notification HTTP errors release the response body and preserve pending notices and the original status', async t => {
  const s = services();
  const notice = { runId: 'revision', week: range.week, kind: 'combined' as const, oldMediaId: 'old', newMediaId: 'new' };
  s.records.set(`${range.week}/combined/success.json`, { ...oldRecord('combined', 'new'), pendingNotifications: [notice] });
  let cancelled = 0;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    cancel() { cancelled++; throw new Error('cancel failed'); },
  }), { status: 503 }));
  await assert.rejects(notifyWeeklyReplacements(s.storage, range.week, ['combined'], 'token', 'owner/repo'), error => {
    assert.ok(error instanceof AggregateError);
    assert.match(error.errors[0].message, /HTTP 503/);
    return true;
  });
  assert.equal(cancelled, 1);
  assert.deepEqual((await publishedWeekly(s.storage, range.week, 'combined'))?.pendingNotifications, [notice]);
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
      const old: WeeklyData = { ...data(kind === 'snack' || kind === 'teacher' ? 'combined' : kind), pages: [{ kind, days: [{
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
  assert.equal((await runWeeklyAt(range, 'combined', false, false, deps, range.monday))[0]!.status, 'published');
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
  deps.published = async () => oldRecord('combined');
  deps.render = async value => {
    assert.equal(value.updatedOn, today);
    assert.match(value.caption, /재업로드된 식단표/);
    return { images: ['a', 'b'] };
  };
  assert.equal((await runWeeklyAt(range, 'combined', false, true, deps))[0]!.status, 'published');
});
test('previously omitted restaurant includes latest past and future menus', () => {
  const next = data();
  next.pages[1]!.days.push({ date: '2026-09-25', sections: [{ key: 'lunch', label: 'Lunch', items: ['새 식단'] }] });
  const old = [next.pages[0]!];
  const prepared = prepareWeekly(next, old, '2026-09-23', true);
  assert.deepEqual(prepared.pages[1]!.days[0]!.sections[0]!.items, ['비빔밥']);
  assert.deepEqual(prepared.pages[1]!.days[1]!.sections[0]!.items, ['새 식단']);
});
test('replacement preserves past menus even when a restaurant is absent in the latest data', () => {
  const old = data();
  old.pages[1]!.days.push({ date: '2026-09-25', sections: [{ key: 'lunch', label: 'Lunch', items: ['이전 미래 메뉴'] }] });
  const next = structuredClone(old);
  next.pages = [next.pages[0]!];
  const prepared = prepareWeekly(next, old.pages, '2026-09-23', true);
  assert.deepEqual(prepared.pages[1]!.days[0], old.pages[1]!.days[0]);
  assert.deepEqual(prepared.pages[1]!.days[1]!.sections[0]!.items, []);
});
test('malformed stored snapshots fail before any automatic publication', async () => {
  const s = services();
  s.records.set(`${range.week}/combined/success.json`, { ...oldRecord('combined'), menuSnapshot: [{ kind: 'snack', days: 'bad' }] });
  await assert.rejects(publishedWeekly(s.storage, range.week, 'combined'), /올바르지/);
});

test('republish captions contain only the change notice, delay notice and cafeteria hashtags', () => {
  assert.equal(weeklyCaption('badaro', weeklyRange('2026-10-08').dates, undefined, '2026-10-08'),
    "10/8 (목)에 학교 측의 식단 업데이트로 인해 재업로드된 식단표입니다.\n\n학교 측에서 아직 식단을 올리지 않은 날은 '학교 업데이트 전'으로 표시됩니다. 식단이 올라오면 식단표를 다시 올립니다.\n\n#해양대학교 #해양대승선생활관");
});

test('first and republish caption formats for every cafeteria and the combined post', () => {
  const dates = weeklyRange('2026-10-08').dates;
  const delay = "학교 측에서 아직 식단을 올리지 않은 날은 '학교 업데이트 전'으로 표시됩니다. 식단이 올라오면 식단표를 다시 올립니다.";
  const cases = [
    { kind: 'dormitory', page: undefined, tags: '#해양대학교 #해양대기숙사' },
    { kind: 'badaro', page: undefined, tags: '#해양대학교 #해양대승선생활관' },
    { kind: 'combined', page: undefined, tags: '#해양대학교 #해양대학식 #해양대교직원식당' },
    { kind: 'combined', page: 'snack', tags: '#해양대학교 #해양대학식' },
    { kind: 'combined', page: 'teacher', tags: '#해양대학교 #해양대교직원식당' },
  ] as const;
  for (const scenario of cases) {
    const selectedDates = scenario.kind === 'combined' ? dates.slice(0, 5) : dates;
    const initial = weeklyCaption(scenario.kind, selectedDates, scenario.page);
    assert.equal(initial, `${delay}\n\n${scenario.tags}`);
    assert.doesNotMatch(initial, /20\d\d년|식단입니다\./);
    for (const [date, label] of [['2026-10-08', '10/8 (목)'], ['2026-10-11', '10/11 (일)'], ['2027-01-01', '1/1 (금)']] as const) {
      const repost = weeklyCaption(scenario.kind, selectedDates, scenario.page, date);
      assert.equal(repost, `${label}에 학교 측의 식단 업데이트로 인해 재업로드된 식단표입니다.\n\n${delay}\n\n${scenario.tags}`);
      assert.equal(repost.split('\n\n').length, 3);
      assert.doesNotMatch(repost, /\n{3}|\r|^\s|\s$/);
    }
  }
});
