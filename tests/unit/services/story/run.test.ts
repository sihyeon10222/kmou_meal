import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runStories, type RunDependencies } from '../../../../src/services/story/run.js';
import { emptyCoop } from '../../../helpers/menus.js';
import { PublishedStoryError } from '../../../../src/services/story/post.js';
import { DEFAULT_SETTINGS } from '../../../../src/domain/settings.js';
import type { StoryRenderData } from '../../../../src/domain/story.js';

/** Staging that prepares nothing, so `publish` is the whole publishing step. */
const publishing = (publish: (data: StoryRenderData, image: string) => Promise<unknown>): RunDependencies['stage'] =>
  async (data, image) => () => publish(data, image);

test('renders and publishes the three Badaro meals on weekends too', async () => {
  const fail = async (): Promise<never> => assert.fail('다른 식당 조회 금지');
  const results = await runStories('today_badaro_full', '2026-09-20', false, {
    fetchDormitory: fail, fetchCoop: fail,
    fetchBadaro: async date => {
      assert.equal(date, '2026-09-20');
      return { date: String(date), breakfast: ['승선 아침'], lunch: ['승선 점심'], dinner: ['승선 저녁'] };
    },
    render: async data => {
      assert.equal(data.request.title, '승선생활관 식단');
      assert.deepEqual(data.sections.map(section => section.items), [['승선 아침'], ['승선 점심'], ['승선 저녁']]);
      return 'badaro.jpg';
    },
    stage: publishing(async (data, image) => { assert.equal(image, 'badaro.jpg'); assert.equal(data.request.mode, 'today_badaro_full'); }),
  });
  assert.equal(results[0]!.status, 'published');
});

test('a holiday the school left blank or spelled across cells renders as a closure, not as a missing update', async () => {
  const rendered: StoryRenderData[] = [];
  const results = await runStories('today_full_batch', '2026-10-09', true, {
    fetchBadaro: async date => ({ date: String(date), breakfast: ['떡국'], lunch: ['비빔밥'], dinner: ['카레'] }),
    fetchDormitory: async () => null,
    fetchCoop: async () => ({ ...emptyCoop, staffRestaurant: { breakfast: ['미'], lunch: ['운'], dinner: ['영'] } }),
    holidays: async () => ({ holidays: new Map([['2026-10-09', '한글날']]) }),
    render: async data => { rendered.push(data); return 'image.jpg'; },
    stage: publishing(async () => assert.fail('미리보기는 게시하지 않음')),
  });
  assert.deepEqual(rendered.map(data => [data.request.restaurant, data.closure]),
    [['dormitory', '한글날 휴무'], ['badaro', undefined], ['snack', '한글날 휴무'], ['teacher', '한글날 휴무']]);
  assert.ok(rendered.find(data => data.request.restaurant === 'teacher')!.sections.every(section => !section.items.length), 'spelled letters are not menus');
  assert.deepEqual(results.map(result => [result.closure, result.emptyMenu]),
    [['한글날 휴무', false], [undefined, false], ['한글날 휴무', false], ['한글날 휴무', false]]);
});

test('publishes in order, continues after a failure, fetches the coop once and renders ahead while publishing', async () => {
  const events: string[] = [];
  let coopCalls = 0;
  const deps: RunDependencies = {
    fetchBadaro: async date => ({ date: String(date), breakfast: ['조식'], lunch: [], dinner: [] }),
    fetchDormitory: async date => ({ date: String(date), breakfast: ['조식'], lunch: [], dinner: [] }),
    fetchCoop: async () => { coopCalls++; return {
      ...emptyCoop,
      snackCorner: { ...emptyCoop.snackCorner, snack: ['분식'] },
      staffRestaurant: { ...emptyCoop.staffRestaurant, lunch: ['중식'] },
    }; },
    render: async data => { events.push(`render:${data.request.mode}`); return 'image.jpg'; },
    stage: publishing(async data => {
      events.push(`start:${data.request.mode}`);
      await new Promise(resolve => setTimeout(resolve, 5));
      events.push(`end:${data.request.mode}`);
      if (data.request.restaurant === 'snack') throw new Error('snack 실패');
    }),
  };
  const results = await runStories('today_full_batch', '2026-09-18', false, deps);
  assert.deepEqual(results.map(r => r.status), ['published', 'published', 'failed', 'published']);
  assert.equal(coopCalls, 1);
  const modes = ['today_dormitory_full', 'today_badaro_full', 'today_snack', 'today_teacher_full'];
  const at = (event: string) => { const index = events.indexOf(event); assert.notEqual(index, -1, event); return index; };
  assert.equal(events.length, modes.length * 3);
  for (const [index, mode] of modes.entries()) {
    assert.ok(at(`render:${mode}`) < at(`start:${mode}`), `${mode} is rendered before it is published`);
    assert.ok(at(`start:${mode}`) < at(`end:${mode}`));
    if (!index) continue;
    const previous = modes[index - 1]!;
    assert.ok(at(`end:${previous}`) < at(`start:${mode}`), `${mode} publishes only after ${previous} finished`);
    assert.ok(at(`render:${previous}`) < at(`render:${mode}`), 'renders keep request order');
  }
  // Later Stories are rendered while the first one is still publishing.
  assert.ok(at('render:today_teacher_full') < at('end:today_dormitory_full'));
});

test('stages every Story while the first one publishes, and still publishes one at a time', async () => {
  const events: string[] = [];
  let publishingNow = 0;
  const results = await runStories('today_full_batch', '2026-09-18', false, {
    fetchBadaro: async () => null, fetchDormitory: async () => null, fetchCoop: async () => emptyCoop,
    render: async () => 'image.jpg',
    stage: async data => {
      const { restaurant } = data.request;
      events.push(`stage:${restaurant}`);
      await new Promise(resolve => setTimeout(resolve, 5));
      events.push(`staged:${restaurant}`);
      return async () => {
        assert.equal(++publishingNow, 1, 'only one Story is published at a time');
        events.push(`publish:${restaurant}`);
        // Long enough for every later Story to finish staging.
        await new Promise(resolve => setTimeout(resolve, 40));
        events.push(`published:${restaurant}`);
        publishingNow--;
      };
    },
  });
  assert.ok(results.every(result => result.status === 'published'));
  const restaurants = ['dormitory', 'badaro', 'snack', 'teacher'];
  assert.deepEqual(events.filter(event => event.startsWith('publish:')), restaurants.map(name => `publish:${name}`));
  for (const name of restaurants) {
    assert.ok(events.indexOf(`staged:${name}`) < events.indexOf(`publish:${name}`), `${name} is staged before it is published`);
    assert.ok(events.indexOf(`staged:${name}`) < events.indexOf('published:dormitory'), `${name} is staged while the first Story publishes`);
  }
});

test('a staging failure fails only its own Story, at the publish stage', async () => {
  const published: string[] = [];
  const results = await runStories('today_full_batch', '2026-09-18', false, {
    fetchBadaro: async () => null, fetchDormitory: async () => null, fetchCoop: async () => emptyCoop,
    render: async () => 'image.jpg',
    stage: async data => {
      if (data.request.restaurant === 'badaro') throw new Error('업로드 실패');
      return async () => { published.push(data.request.restaurant); };
    },
  });
  assert.deepEqual(results.map(result => result.status), ['published', 'failed', 'published', 'published']);
  assert.equal(results[1]!.stage, 'publish');
  assert.match(results[1]!.error ?? '', /업로드 실패/);
  assert.deepEqual(published, ['dormitory', 'snack', 'teacher']);
});

test('preview renders empty weekday menus without publishing', async () => {
  const sections: number[] = [];
  const results = await runStories('today_full_batch', '2026-12-25', true, {
    fetchBadaro: async () => null, fetchDormitory: async () => null, fetchCoop: async () => emptyCoop,
    render: async data => { sections.push(data.sections.length); assert.ok(data.sections.every(s => !s.items.length)); return 'image.jpg'; },
    stage: async () => assert.fail('미리보기 게시 금지'),
  });
  assert.deepEqual(sections, [3, 3, 4, 3]);
  assert.ok(results.every(r => r.status === 'preview'));
});

/** 2026-12-22 on is the vacation; 12/25 and 1/1 are holidays. */
const vacation = { holidays: new Map([['2026-12-25', '성탄절'], ['2027-01-01', '신정']]), terms: [{ start: '2026-09-01', end: '2026-12-21' }], semester: '학기 2026-09-01~2026-12-21' };
const dormitoryLunch = async (date: unknown) => ({ date: String(date), breakfast: [], lunch: ['제육볶음'], dinner: ['카레라이스'] });

test('a vacation day publishes the restaurants with a menu and skips the closed ones', async () => {
  const posted: string[] = [];
  const deps: RunDependencies = {
    fetchDormitory: dormitoryLunch, fetchBadaro: async () => null,
    fetchCoop: async () => ({ ...emptyCoop, snackCorner: { ...emptyCoop.snackCorner, western: ['돈까스'] }, staffRestaurant: { breakfast: ['방학'], lunch: ['방학'], dinner: ['방학'] } }),
    holidays: async () => vacation,
    render: async data => { assert.equal(data.closure, undefined); return 'image.jpg'; },
    stage: publishing(async data => { posted.push(data.request.restaurant); }),
    healthCheck: async () => assert.fail('게시한 날은 점검하지 않음'),
  };
  const results = await runStories('today_full_batch', '2026-12-28', false, deps);
  assert.deepEqual(posted, ['dormitory', 'snack']);
  assert.deepEqual(results.map(result => [result.status, result.vacation]),
    [['published', undefined], ['skipped', vacation.semester], ['published', undefined], ['skipped', vacation.semester]]);
  assert.ok(results.every(result => !result.stage));

  // A holiday is posted when the restaurant stays open, and is no reason to announce a closure otherwise.
  posted.length = 0;
  deps.fetchCoop = async () => ({ ...emptyCoop, snackCorner: { western: ['미'], ramen: ['운'], snack: ['영'], setMeal: [] } });
  await runStories('today_full_batch', '2027-01-01', false, deps);
  assert.deepEqual(posted, ['dormitory']);

  // The breakfast it does not serve during the vacation is not posted on its own either.
  posted.length = 0;
  delete deps.healthCheck;
  assert.equal((await runStories('today_dormitory_breakfast', '2026-12-28', false, deps))[0]!.status, 'skipped');
  assert.equal((await runStories('today_dormitory_lunch', '2026-12-28', false, deps))[0]!.status, 'published');
});

test('a vacation day without any menu checks the accounts instead, and a failed fetch is still a failure', async () => {
  const fail = async (): Promise<never> => assert.fail('렌더·게시 금지');
  let checks = 0;
  const deps: RunDependencies = { fetchBadaro: async () => null, fetchDormitory: async () => null, fetchCoop: async () => emptyCoop,
    holidays: async () => vacation, render: fail, stage: fail, healthCheck: async () => { checks++; } };
  const results = await runStories('today_full_batch', '2026-12-28', false, deps);
  assert.equal(checks, 1);
  assert.ok(results.every(result => result.status === 'skipped' && result.vacation === vacation.semester));

  deps.healthCheck = async () => { throw new Error('Supabase 버킷 조회 실패'); };
  const broken = await runStories('today_full_batch', '2026-12-28', false, deps);
  assert.ok(broken.every(result => result.status === 'failed' && result.stage === 'health' && /Supabase/.test(result.error!)));

  // A closed restaurant is never told from an unreachable school by silence.
  deps.fetchBadaro = async () => { throw new Error('HTTP 503'); };
  const unreachable = await runStories('today_full_batch', '2026-12-28', false, deps);
  assert.deepEqual(unreachable.map(result => result.status), ['skipped', 'failed', 'skipped', 'skipped']);
  assert.equal(unreachable[1]!.stage, 'fetch');
});

test('a blank semester day still publishes its notice, and a preview renders a blank vacation day', async () => {
  const deps: RunDependencies = {
    fetchBadaro: async () => null, fetchDormitory: async () => null, fetchCoop: async () => emptyCoop,
    holidays: async () => vacation, render: async () => 'image.jpg', stage: publishing(async () => undefined),
    healthCheck: async () => assert.fail('학기 중·미리보기 점검 금지'),
  };
  const [semester] = await runStories('today_badaro_full', '2026-12-21', false, deps);
  assert.deepEqual([semester!.status, semester!.emptyMenu], ['published', true]);
  const preview = async (date: string, menu: RunDependencies['fetchBadaro'] = deps.fetchBadaro) => { const [result] = await runStories('today_badaro_full', date, true, { ...deps, fetchBadaro: menu }); return [result!.status, result!.unposted, result!.vacation]; };
  assert.deepEqual(await preview('2026-12-28'), ['preview', true, undefined], 'and says that a real run would not post it');
  assert.deepEqual(await preview('2026-12-28', dormitoryLunch), ['preview', undefined, undefined]);
  assert.deepEqual(await preview('2026-12-21'), ['preview', undefined, undefined]);
});

test('skips weekend snack bar Stories before fetching, rendering or publishing', async () => {
  const fail = async (): Promise<never> => { assert.fail('주말 학식 호출 금지'); };
  const results = await runStories('today_snack', '2026-09-19', false, { fetchBadaro: async () => null, fetchDormitory: fail, fetchCoop: fail, render: fail, stage: fail });
  assert.equal(results[0]?.status, 'skipped');
  const batch = await runStories('today_full_batch', '2026-09-19', true, {
    fetchBadaro: async () => null, fetchDormitory: async () => null, fetchCoop: fail, render: async () => 'dorm.jpg', stage: fail,
  });
  assert.deepEqual(batch.map(r => r.status), ['preview', 'preview', 'skipped', 'skipped']);
});

test('never publishes a failed snack bar fetch as a no-menu Story', async () => {
  const results = await runStories('today_full_batch', '2026-09-18', true, {
    fetchBadaro: async () => null, fetchDormitory: async () => null, fetchCoop: async () => { throw new Error('HTTP 500'); },
    render: async data => { assert.ok(['dormitory', 'badaro'].includes(data.request.restaurant)); return 'image.jpg'; },
    stage: async () => assert.fail('preview'),
  });
  assert.deepEqual(results.map(r => r.status), ['preview', 'preview', 'failed', 'failed']);
});

test('publishes a notice image for an empty menu at all four cafeterias', async () => {
  const rendered: string[] = [];
  const posted: string[] = [];
  const results = await runStories('today_full_batch', '2026-10-05', false, {
    fetchBadaro: async () => null, fetchDormitory: async () => null, fetchCoop: async () => emptyCoop,
    render: async data => {
      assert.ok(data.sections.every(s => s.items.length === 0));
      rendered.push(data.request.restaurant);
      return 'image.jpg';
    },
    stage: publishing(async data => { posted.push(data.request.restaurant); return { mediaId: data.request.restaurant }; }),
  });
  assert.deepEqual(posted, ['dormitory', 'badaro', 'snack', 'teacher']);
  assert.deepEqual(rendered, posted);
  assert.ok(results.every(r => r.status === 'published' && r.emptyMenu && !r.stage));
  assert.deepEqual(results.map(r => r.mediaId), posted);
});

test('never turns a fetch error into an empty-menu notice when publishing', async () => {
  const fail = async (): Promise<never> => { throw new Error('응답 구조 오류'); };
  const results = await runStories('today_teacher_full', '2026-10-05', false, {
    fetchBadaro: fail, fetchDormitory: fail, fetchCoop: fail,
    render: async () => assert.fail('조회 실패 이미지 생성 금지'),
    stage: async () => assert.fail('조회 실패 게시 금지'),
  });
  assert.equal(results[0]?.status, 'failed');
  assert.equal(results[0]?.stage, 'fetch');
});

test('drops a failed coop fetch so the following staff Story can recover', async () => {
  let calls = 0;
  const results = await runStories('today_full_batch', '2026-10-05', false, {
    fetchBadaro: async () => null, fetchDormitory: async () => null,
    fetchCoop: async () => { if (++calls === 1) throw new Error('네트워크 장애'); return emptyCoop; },
    render: async () => 'image.jpg', stage: publishing(async () => {}),
  });
  assert.equal(calls, 2);
  assert.deepEqual(results.map(r => r.status), ['published', 'published', 'failed', 'published']);
});

test('a verification error after publishing stays a published warning with the media ID', async () => {
  const results = await runStories('today_teacher_full', '2026-10-05', false, {
    fetchBadaro: async () => null, fetchDormitory: async () => null, fetchCoop: async () => emptyCoop,
    render: async () => 'image.jpg',
    stage: publishing(async () => { throw new PublishedStoryError('m1', new Error('verify error')); }),
  });
  assert.equal(results[0]?.status, 'published');
  assert.equal(results[0]?.mediaId, 'm1');
  assert.match(results[0]?.warning ?? '', /재게시하지 말고/);
  assert.equal(results[0]?.error, undefined);
});

test('all school menus are requested before the first render, and warm-up starts publishing setup only when publishing', async () => {
  const events: string[] = [];
  const warmUps: boolean[] = [];
  const deps: RunDependencies = {
    fetchDormitory: async date => { events.push('fetch:dormitory'); return { date: String(date), breakfast: ['조식'], lunch: [], dinner: [] }; },
    fetchBadaro: async date => { events.push('fetch:badaro'); return { date: String(date), breakfast: ['조식'], lunch: [], dinner: [] }; },
    fetchCoop: async () => { events.push('fetch:coop'); return emptyCoop; },
    render: async data => { events.push(`render:${data.request.restaurant}`); return 'image.jpg'; },
    stage: publishing(async () => {}),
    warmUp: publishing => { warmUps.push(publishing); },
  };
  await runStories('today_full_batch', '2026-09-18', false, deps);
  assert.deepEqual(events.slice(0, 3).sort(), ['fetch:badaro', 'fetch:coop', 'fetch:dormitory']);
  assert.equal(events.filter(event => event === 'fetch:coop').length, 1);
  assert.deepEqual(warmUps, [true]);

  await runStories('today_full_batch', '2026-09-18', true, deps);
  await runStories('today_snack', '2026-09-19', false, deps);
  assert.deepEqual(warmUps, [true, false], 'a preview warms up rendering only; a weekend-only run warms up nothing');
});

test('what the operator typed comes before the school\'s menu, and a day typed whole does not need the school at all', async () => {
  const rendered: StoryRenderData[] = [];
  const down = async (): Promise<never> => { throw new Error('학교 응답 없음'); };
  const deps = (edits: RunDependencies['edits'], fetchDormitory: RunDependencies['fetchDormitory']): RunDependencies => ({
    fetchDormitory, fetchBadaro: down, fetchCoop: down, ...(edits ? { edits } : {}), settings: DEFAULT_SETTINGS,
    render: async data => { rendered.push(data); return 'image.jpg'; }, stage: publishing(async () => undefined),
  });
  const school = async (date?: Date | string) => ({ date: String(date), breakfast: ['빵'], lunch: ['국수'], dinner: [] });
  const [fixed] = await runStories('today_dormitory_full', '2026-09-21', false, deps({ '2026-09-21': { dormitory: { lunch: ['비빔밥'] } } }, school));
  assert.deepEqual([fixed!.status, fixed!.edited, rendered[0]!.sections.map(({ items }) => items)], ['published', true, [['빵'], ['비빔밥'], []]]);
  const [partly] = await runStories('today_dormitory_full', '2026-09-21', false, deps({ '2026-09-21': { dormitory: { lunch: ['비빔밥'] } } }, down));
  assert.deepEqual([partly!.status, partly!.stage], ['failed', 'fetch'], 'the other cells are still the school\'s');
  const [whole] = await runStories('today_dormitory_full', '2026-09-21', false, deps({ '2026-09-21': { dormitory: { breakfast: [], lunch: ['비빔밥'], dinner: ['카레'] } } }, down));
  assert.equal(whole!.status, 'published');
  const [other] = await runStories('today_dormitory_full', '2026-09-22', false, deps({ '2026-09-21': { dormitory: { lunch: ['비빔밥'] } } }, school));
  assert.equal(other!.edited, undefined);
});

test('one unreadable table fails its own restaurant, and a doubled day is noted for the restaurant it is about', async () => {
  const results = await runStories('today_full_batch', '2026-09-21', true, {
    fetchBadaro: async () => null, fetchDormitory: async () => null,
    fetchCoop: async date => ({ ...emptyCoop, date: date!, snackCorner: { ...emptyCoop.snackCorner, western: ['돈까스'] }, unread: { staffRestaurant: '구조 오류' }, notes: [{ key: 'twice:2026-09-21:snack', text: '두 번' }, { key: 'twice:2026-09-21:teacher', text: '두 번' }] }),
    render: async () => 'image.jpg', stage: publishing(async () => undefined), settings: DEFAULT_SETTINGS,
  });
  assert.deepEqual(results.map(({ mode, status, notes }) => [mode, status, notes?.map(({ key }) => key)]), [
    ['today_dormitory_full', 'preview', undefined], ['today_badaro_full', 'preview', undefined], ['today_snack', 'preview', ['twice:2026-09-21:snack']], ['today_teacher_full', 'failed', undefined]]);
});
