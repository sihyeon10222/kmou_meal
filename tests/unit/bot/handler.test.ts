import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createBot } from '../../../src/bot/handler.js';
import type { WorkflowRun } from '../../../src/clients/github/actions.js';
import type { Button, Screen } from '../../../src/clients/telegram/client.js';
import { KNOWN_PICTURE_MODELS, type ModelLifetime } from '../../../src/domain/picture-model.js';
import type { MenuSection } from '../../../src/domain/menu.js';
import { parseSettings } from '../../../src/domain/settings.js';
import type { ModelList } from '../../../src/bot/model.js';
import type { DrawnFood } from '../../../src/clients/supabase/drawn-foods.js';

const OWNER = 1001, SECRET = 'a-long-webhook-secret', WATCH = 'a-long-watch-secret';
/** Telegram and GitHub as the bot sees them, with everything it did in `calls`. */
function world(stored?: string, now = '2026-12-29T03:00:00Z', key = true) {
  const run = (workflow: string, createdAt: string, title = workflow): WorkflowRun =>
    ({ name: workflow, title, status: 'completed', conclusion: workflow === 'weekly.yml' ? 'failure' : 'success', createdAt, url: `https://github.com/owner/repo/actions/runs/${workflow}` });
  const state = { variable: stored, credit: undefined as string | undefined, later: {} as Record<string, number>, fail: undefined as string | undefined, budget: '2.9' as string | undefined, spent: { usd: 1.2458, images: 24 } as { usd: number; images: number } | undefined,
    runs: ['daily.yml', 'weekly.yml', 'preview.yml'].map(workflow => run(workflow, '2026-12-28T13:00:35Z')),
    list: { models: KNOWN_PICTURE_MODELS.slice(0, 5), lifetimes: new Map<string, ModelLifetime>([['gemini-3.1-flash-image', { shutdown: '2027-10-29' }], ['gemini-nano-banana-7', {}], ['gemini-4-neon', {}]]) } as ModelList | undefined,
    posts: {} as Record<string, { publishedAt?: string; replaced: number; locked: boolean } | undefined>, stories: {} as Record<string, string | undefined>,
    foods: [{ id: 'g-dcf82d5dfa', name: '순대전골', cost: 0.0375, created: '2026-12-22T13:05:00Z' }] as DrawnFood[] | undefined, cronFails: 0, menus: undefined as string | undefined,
    school: [{ key: 'breakfast', label: 'Breakfast', items: [] }, { key: 'lunch', label: 'Lunch', items: ['쌀밥', '미역국'] }, { key: 'dinner', label: 'Dinner', items: ['카레라이스'] }] as MenuSection[] | undefined,
    times: { 'daily.yml': '22:00', 'weekly.yml': '18:00' } as Record<string, string | undefined> };
  const calls: string[] = [], sent: Screen[] = [], edited: Screen[] = [], asked: { text: string; placeholder: string }[] = [], answers: (string | undefined)[] = [], alerts: string[] = [], dispatched: Record<string, string>[] = [], posted: [string, Record<string, string>][] = [], photos: { url: string; text: string; buttons: Button[][] }[] = [], moved: string[] = [];
  const reach = () => { if (state.fail) throw new Error(state.fail); };
  const bot = createBot({
    owner: OWNER, webhookSecret: SECRET, watchSecret: WATCH, repo: 'owner/repo', now: () => new Date(now), sleep: async () => undefined,
    spend: async month => {
      const spent = month === '2026-12' ? state.spent : month in state.later ? { usd: state.later[month]!, images: 1 } : undefined;
      if (!spent) throw new Error('HTTP 500');
      return spent;
    },
    models: async () => { if (!state.list) throw new Error('HTTP 503'); return state.list; },
    records: {
      weekly: async (week, restaurant) => {
        assert.match(week, /^(2026-W53|2027-W01)$/);
        if (week === '2027-W01' || !(restaurant in state.posts)) return { replaced: 0, locked: false };
        const post = state.posts[restaurant];
        if (!post) throw new Error('HTTP 500');
        return post;
      },
      story: async (date, restaurant) => {
        const key = `${date} ${restaurant}`;
        if (key in state.stories && !state.stories[key]) throw new Error('HTTP 500');
        return state.stories[key];
      },
    },
    pictures: { list: async () => { if (!state.foods) throw new Error('HTTP 500'); return state.foods; }, url: id => `https://example.com/${id}.webp` },
    ...(key ? { cron: { setDaily: async (workflow: string, time: string) => {
      moved.push(`${workflow} ${time}`);
      if (moved.length === state.cronFails) throw new Error('cron-job.org 요청 실패: HTTP 500.');
    }, daily: async (workflow: string) => { const time = state.times[workflow]; if (!time) throw new Error('예약이 꺼져 있습니다.'); return time; },
    restore: async (workflow: string, _title: string, time: string, inputs: Record<string, string>) => { moved.push(`restore ${workflow} ${time} ${JSON.stringify(inputs)}`); state.times[workflow] = time; } } } : {}),
    school: async () => { if (!state.school) throw new Error('HTTP 503'); return state.school; },
    readers: { list: async () => ['gpt-oss-120b', 'gemma-4-26b-a4b-it'], find: async name => name.includes('gemma') ? '@cf/google/gemma-4-26b-a4b-it' : undefined },
    findPicture: async name => name === '제육볶음' ? { name: '제육볶음', url: 'https://example.com/jeyuk-bokkeum.webp' } : undefined,
    telegram: {
      send: async (_, text, buttons = []) => { calls.push('send'); sent.push({ text, buttons }); },
      ask: async (_, text, placeholder) => { calls.push('ask'); asked.push({ text, placeholder }); },
      edit: async (_chat, _message, next) => { calls.push('edit'); edited.push(next); },
      sendPhoto: async (_, photo, text, buttons = []) => { calls.push('photo'); photos.push({ url: String(photo), text, buttons }); },
      answer: async (_, text, alert) => { calls.push('answer'); answers.push(text); if (alert) alerts.push(text!); },
    },
    github: {
      readVariable: async name => { reach(); return name === 'KMOU_SETTINGS' ? state.variable : name === 'KMOU_MENUS' ? state.menus : name === 'KMOU_GEMINI_CREDIT' ? state.credit : state.budget; },
      writeVariable: async (name, value) => {
        reach(); assert.ok(['KMOU_SETTINGS', 'KMOU_GEMINI_CREDIT', 'KMOU_MENUS'].includes(name), name); calls.push('write');
        if (name === 'KMOU_MENUS') state.menus = value; else if (name === 'KMOU_SETTINGS') state.variable = value; else state.credit = value;
      },
      dispatch: async (workflow, inputs) => {
        reach(); calls.push('dispatch');
        if (workflow === 'preview.yml') { dispatched.push(inputs); return; }
        posted.push([workflow, inputs]);
        state.runs = [{ ...run(workflow, now, `게시 (직접) ${inputs.date ?? inputs.week ?? ''} ${inputs.restaurant ?? ''}`), status: 'queued', conclusion: null, url: 'https://github.com/owner/repo/actions/runs/new' }, ...state.runs];
      },
      runs: async workflow => { reach(); return state.runs.filter(({ name }) => name === workflow); },
    },
  });
  const post = (update: unknown, secret = SECRET) => bot(new Request('https://bot.test/', { method: 'POST', body: JSON.stringify(update), headers: { 'X-Telegram-Bot-Api-Secret-Token': secret } }));
  const chat = { id: OWNER, type: 'private' };
  return {
    state, calls, sent, edited, asked, answers, alerts, dispatched, posted, photos, moved, bot, post, run,
    watch: (secret = WATCH, method = 'GET') => bot(new Request('https://bot.test/', { method, headers: { 'X-Kmou-Watch': secret } })),
    press: (data: string, from = OWNER, photo = false) => post({ callback_query: { id: 'c', from: { id: from }, data, message: { message_id: 5, chat: { ...chat, id: from }, ...(photo ? { photo: [{}] } : {}) } } }),
    say: (text: string, reply?: string) => post({ message: { message_id: 6, from: { id: OWNER }, chat, text, ...(reply ? { reply_to_message: { from: { id: 9, is_bot: true }, text: reply } } : {}) } }),
    settings: () => parseSettings(state.variable).settings,
  };
}
const datas = (screen: Screen) => screen.buttons.flat().flatMap((button: Button) => 'data' in button ? button.data : []);

test('only the owner in a private chat, with the webhook secret, is heard', async () => {
  const w = world();
  assert.equal((await w.post({ message: { message_id: 1, from: { id: OWNER }, chat: { id: OWNER, type: 'private' }, text: '/menu' } }, 'wrong')).status, 401);
  assert.equal((await w.post({}, `${SECRET}x`)).status, 401);
  assert.equal((await w.press('s:enabled:0', 2002)).status, 200);
  await w.post({ message: { message_id: 1, from: { id: OWNER }, chat: { id: -5, type: 'group' }, text: '/menu' } });
  await w.post({ callback_query: { id: 'c', from: { id: 2002 }, data: 's:enabled:0', message: { message_id: 5, chat: { id: OWNER, type: 'private' } } } });
  await w.post({ callback_query: { id: 'c', from: { id: OWNER }, data: 's:enabled:0' } });
  assert.deepEqual([w.calls, w.state.variable], [[], undefined], 'strangers get no answer at all');
  assert.equal((await createBot({ owner: OWNER, webhookSecret: '', repo: 'o/r', telegram: {} as never, github: {} as never })(new Request('https://bot.test/'))).status, 401, 'an unset secret lets nobody in');
});

test('the menu shows the state, and every button on every screen leads somewhere and fits Telegram\'s limit', async () => {
  const w = world();
  await w.say('/menu');
  assert.match(w.sent[0]!.text, /자동 게시: 켜짐/);
  // Each button is pressed on the settings it was shown with, in a world of its own, so one press cannot hide another's effect.
  const shown = (screen: Screen, stored?: string) => datas(screen).map(data => ({ data, stored }));
  // A calendar leads to years of days that all work alike: only those around today are followed.
  // The same goes for the day an announced change begins or ends on: one stands for them all.
  const far = (data: string) => { const from = /@(.+)$/.exec(data)?.[1]; if ((from && !['2027-01-05', '2026-12-30'].includes(from)) || /^f:[a-z]+:(?!2026-12-30)/.test(data) || /^(?:m:(?:when|end):|c:end:2)(?!2027-01-08)/.test(data)) return true;
    const date = /^(?:t:(?:cal:)?(?:story|weekly)|c:resume|m:until):(\d{4}-\d{2})(-\d{2})?/.exec(data); return !!date && (date[2] ? !/^(2026-12-(2[89]|3)|2027-01-0[1-5])/.test(date[1]! + date[2]) : !/^(2026-12|2027-01)$/.test(date[1]!)); };
  const seen = new Set<string>(), pressed = new Set<string>(), queue = [...shown(w.sent[0]!), { data: 'm:changes', stored: '{"notify":"all","display":{"place":false}}' }];
  while (queue.length) {
    const { data, stored } = queue.pop()!;
    // Once on the defaults and once on changed settings, where some screens offer more.
    const visit = `${data} ${stored === undefined || stored === '{}' ? '' : stored.includes('"dated"') ? 'dated' : 'changed'}`;
    assert.ok(new TextEncoder().encode(data).length <= 64, data);
    if (pressed.has(visit) || far(data)) continue;
    pressed.add(visit); seen.add(data);
    const fresh = world(stored);
    await fresh.press(data);
    assert.equal(fresh.sent.length, 0, `${data} did not end in an error`);
    assert.equal(fresh.calls.filter(call => call === 'answer').length, 1);
    assert.deepEqual(fresh.alerts.filter(alert => alert.includes('오래된')), [], `${data} is no dead end`);
    if (data.startsWith('e:')) assert.equal(fresh.asked.length, 1, data);
    else if (data.startsWith('d:show:')) queue.push(...shown({ text: '', buttons: fresh.photos[0]!.buttons }, stored));
    else queue.push(...shown(fresh.edited[0]!, fresh.state.variable));
  }
  for (const data of ['m:posting', 's:story:0', 's:rs-badaro:0', 's:rw-snack:0', 'c:weekday:mon', 'c:week:this', 's:ds-sat:0', 'm:posts', 'm:changes', 'm:defaults', 'c:resume:2027-01-05', 'e:resume', 's:vacation:0', 's:replace:0', 's:place:0', 's:hours:0', 's:won:0', 'm:won', 'c:wonvac:0', 's:dots:0', 's:done:0', 's:mascot:0', 'c:food:off', 'm:budget', 'c:limit:5000', 'e:budget', 'e:credit', 'c:notify:all', 'c:won:dormitory', 'c:vac-teacher:own', 'c:shut-dormitory-breakfast:no', 'c:shut-snack-set-meal:always', 'm:when', 'e:when', 'm:info@2027-01-05', 'c:won:snack@2027-01-05', 'e:snack:weekday:breakfast@2027-01-05', 'm:end@2027-01-05', 'c:end:none@2027-01-05', 'x:dated@2027-01-05', 'e:teacher:place', 'e:snack:weekday:lunch', 't:story:2026-12-30:all', 't:weekly:2027-01-04:teacher', 't:cal:story:2026-12', 't:story:2026-12-31', 't:story:2027-01-05:teacher', 't:cal:weekly:2027-01', 'e:test.story', 'e:test.weekly', 'm:until', 'm:until:2027-01', 'm:times', 'm:time:story', 'c:storytime:0700', 'c:storymenu:today', 'e:time.story', 'c:weeklytime:1700', 'e:time.weekly', 'm:drawn', 'd:show:g-dcf82d5dfa', 'd:ask:g-dcf82d5dfa', 'd:undo:g-dcf82d5dfa', 'm:runs', 'm:off', 'm:post', 'n:story:2026-12-29', 'n:ask:story:2026-12-30:all:again', 'n:story:2026-12-30:all', 'n:weekly:2027-01-04:teacher',
    'm:help', 'm:health', 'v:check', 'v:ci', 'm:cron', 'm:secrets', 'm:revert', 'm:meals', 'f:snack', 'f:dormitory:2026-12-30', 'f:dormitory:2026-12-30:only', 'e:menus.teacher', 'e:menu.snack.set-meal@2026-12-30', 'e:menus.dormitory@2026-12-30',
    'm:texts', 'e:caption.note', 'e:caption.tags.snack', 'm:dishes', 'e:dish.hide', 'e:dish.as', 'e:dish.find', 'm:readers', 'e:ai.judge', 's:restart:1', 's:t-updates:0', 'e:teacher:name']) {
    assert.ok(seen.has(data), `${data} is reachable from the menu`);
  }
});

test('a button sets its value: pressing it twice, or an old message\'s button, never flips it back', async () => {
  const w = world();
  await w.press('s:story:0');
  await w.press('s:story:0');
  assert.equal(w.settings().posting.story, false);
  assert.ok(datas(w.edited.at(-1)!).includes('s:story:1'), 'the screen now offers the other value');
  await w.press('s:rs-badaro:0');
  assert.deepEqual([w.settings().posting.story, w.settings().posting.restaurants.badaro], [false, 'weekly'], 'earlier changes stay, and so does the other feed');
  await w.press('s:rw-badaro:0'); await w.press('s:rw-badaro:0');
  assert.equal(w.settings().posting.restaurants.badaro, false);
  await w.press('s:rs-badaro:1');
  assert.equal(w.settings().posting.restaurants.badaro, 'story');
  await w.press('s:story:1'); await w.press('s:rw-badaro:1');
  assert.equal(w.state.variable, '{}');
});

test('what is not served is chosen per meal, or per corner of the snack bar: in the vacation or all year', async () => {
  const w = world(), last = () => w.edited.at(-1)!;
  await w.press('m:r:dormitory');
  assert.match(last().text, /쉬는 끼니: 아침\(방학\)/);
  await w.press('m:r:dormitory:closed');
  assert.deepEqual(last().buttons.slice(0, 2).map(row => row.map(button => button.text)), [['⚪️ 아침 운영', '🔘 방학만 쉼', '⚪️ 늘 쉼'], ['🔘 점심 운영', '⚪️ 방학만 쉼', '⚪️ 늘 쉼']]);
  await w.press('c:shut-dormitory-breakfast:no');
  assert.deepEqual(JSON.parse(w.state.variable!), { restaurants: { dormitory: { vacationClosed: { breakfast: false } } } });
  assert.match(last().text, /^기숙사 쉬는 끼니/, 'the same screen stays open for the next meal');
  await w.press('c:shut-dormitory-breakfast:always');
  assert.deepEqual([w.settings().restaurants.dormitory.closed.breakfast, w.settings().restaurants.dormitory.vacationClosed.breakfast], [true, false], 'one choice, not two switches');
  await w.press('c:shut-dormitory-breakfast:vacation');
  assert.equal(w.state.variable, '{}');
  await w.press('c:shut-snack-ramen:vacation'); await w.press('m:r:snack');
  assert.match(last().text, /쉬는 끼니: 라면코너\(방학\)/);
  for (const data of ['c:shut-snack-breakfast:always', 'c:shut-snack-ramen:never', 's:x-snack-ramen:1', 's:wonvac:0']) await w.press(data);
  assert.deepEqual(JSON.parse(w.state.variable!), { restaurants: { snack: { vacationClosed: { ramen: true } } } }, 'buttons of earlier versions only open the menu');
});

test('a change the school announced for a day is set ahead, seen, ended and taken back', async () => {
  const w = world(), last = () => w.edited.at(-1)!;
  await w.press('m:info@2027-01-04');
  assert.match(last().text, /1\/4\(월\)부터 바뀌는 식당 정보\n\n아직 바꾼 것이 없습니다/);
  assert.ok(datas(last()).every(data => data === 'm:info' || data.endsWith('@2027-01-04')), 'every edit from here is about that day');
  await w.press('c:won:snack@2027-01-04');
  assert.match(w.alerts[0]!, /교직원식당 아침도 함께 '늘 쉼'으로/);
  assert.deepEqual(JSON.parse(w.state.variable!), { dated: [{ from: '2027-01-04', thousandWon: { restaurant: 'snack' }, restaurants: { teacher: { closed: { breakfast: true } }, snack: { hours: { weekday: { breakfast: '08:00~10:00' } } } } }] });
  assert.equal(w.settings().thousandWon.restaurant, 'teacher', 'nothing changes before that day');
  await w.press('e:snack:weekday:breakfast@2027-01-04');
  assert.match(w.asked[0]!.text, /1\/4\(월\) 식단부터 적용[\s\S]*학식 평일 천원의 아침밥 시간[\s\S]*#snack\.weekday\.breakfast@2027-01-04$/);
  await w.say('08:00~09:30', w.asked[0]!.text);
  assert.match(w.sent[0]!.text, /^저장했습니다: 08:00~09:30\n\n📅 1\/4\(월\) 식단부터 적용/);
  await w.press('c:end:2027-02-26@2027-01-04'); await w.press('m:info');
  assert.match(last().text, /예약한 변경\n- 1\/4\(월\)~2\/26\(금\)\n   천원의 아침밥 식당: 교직원식당 → 학식\n   교직원식당 아침: 운영 → 늘 쉼\n   학식 평일 천원의 아침밥 시간: 표시 안 함 → 08:00~09:30/);
  await w.press('m:home');
  assert.match(last().text, /예약한 변경: 1\/4\(월\)~2\/26\(금\) 식당 정보/);
  // An edit for now stays apart from the one to come.
  await w.press('e:teacher:place'); await w.say('어울림관 2층', w.asked.at(-1)!.text);
  assert.deepEqual([w.settings().restaurants.teacher.place, w.settings().dated.length], ['어울림관 2층', 1]);
  const before = w.state.variable;
  for (const data of ['m:info@2026-12-29', 'c:won:snack@2026-12-28', 'm:info@2027-13-01', 'c:end:2027-01-03@2027-01-04', 'c:end:none@2027-01-05', 's:story:0@2027-01-04', 'x:defaults:1@2027-01-04', 'm:info@2027-01-04@2027-01-05']) await w.press(data);
  assert.equal(w.state.variable, before, 'a day that has come, an end before the start, or a button of another kind');
  await w.press('x:dated@2027-01-04');
  assert.deepEqual(w.settings().dated, []);
});

test('the breakfast moves as a whole only between the two restaurants of one kitchen', async () => {
  const w = world(), { teacher } = parseSettings('').settings.restaurants;
  await w.press('c:won:snack');
  assert.deepEqual([w.settings().restaurants.teacher.closed.breakfast, w.settings().restaurants.snack.hours.weekday.breakfast], [true, teacher.hours.weekday.breakfast]);
  await w.press('c:won:teacher');
  assert.equal(w.settings().restaurants.teacher.closed.breakfast, false);
  await w.press('c:won:dormitory');
  assert.deepEqual([w.settings().thousandWon.restaurant, w.settings().restaurants.teacher.closed.breakfast, w.alerts.length], ['dormitory', false, 2]);
  await w.press('e:when'); await w.say('어제', w.asked[0]!.text);
  assert.match(w.asked[1]!.text, /내일부터 1년 안에서[\s\S]*#when$/);
  await w.say('1/4', w.asked[0]!.text);
  assert.match(w.sent[0]!.text, /1\/4\(월\)부터 바뀌는 식당 정보/);
});

test('posting stops at once and resumes only after a confirmation', async () => {
  const w = world();
  await w.press('s:enabled:0');
  assert.deepEqual(w.settings().posting, { ...parseSettings('').settings.posting, enabled: false, pausedOn: '2026-12-29' });
  assert.match(w.edited[0]!.text, /자동 게시: 꺼짐 \(오늘부터\)/);
  assert.ok(!datas(w.edited[0]!).includes('s:enabled:1'));
  await w.press('m:resume');
  assert.equal(w.settings().posting.enabled, false);
  assert.match(w.edited[1]!.text, /자동 게시를 켤까요/);
  await w.press('s:enabled:1');
  assert.equal(w.state.variable, '{}');
  const later = world('{"posting":{"enabled":false,"pausedOn":"2026-12-20"}}');
  await later.press('s:enabled:0');
  assert.equal(later.settings().posting.pausedOn, '2026-12-20', 'a second press does not restart the count');
  assert.match(later.edited[0]!.text, /9일째/);
});

test('one posting day is picked, and which week it posts follows from it', async () => {
  const w = world();
  await w.press('m:weekday');
  const buttons = () => w.edited.at(-1)!.buttons.map(row => row.map(button => button.text));
  assert.deepEqual(buttons().slice(0, 3), [['⚪️ 월', '⚪️ 화', '⚪️ 수', '⚪️ 목'], ['⚪️ 금', '⚪️ 토', '🔘 일'], ['⚪️ 이번 주 식단', '🔘 다음 주 식단 (자동)']]);
  assert.match(w.edited.at(-1)!.text, /다음 주간 게시: 1\/3\(일\) 오후 6시, 1\/4~1\/10 식단\n다음 식단 확인: 12\/29\(화\) 오후 6시, 12\/28~1\/3 식단/);
  await w.press('c:weekday:mon'); await w.press('c:weekday:mon');
  assert.equal(w.state.variable, '{"posting":{"weeklyDay":"mon"}}');
  assert.match(w.edited.at(-1)!.text, /다음 주간 게시: 1\/4\(월\) 오후 6시, 1\/4~1\/10 식단\n다음 식단 확인: 12\/29\(화\)/, 'the week that is up already is still looked after');
  assert.deepEqual(buttons()[2], ['🔘 이번 주 식단 (자동)', '⚪️ 다음 주 식단'], 'the week moved with the day');
  await w.press('m:posting');
  assert.match(w.edited.at(-1)!.text, /주간 게시 요일: 월요일 \(이번 주 식단\)/);
  for (const data of ['c:weekday:noday', 's:dw-mon:0', 's:d-next-sat:1']) await w.press(data);
  assert.equal(w.state.variable, '{"posting":{"weeklyDay":"mon"}}', 'buttons of earlier versions only open the menu');
  await w.press('c:weekday:sun');
  assert.equal(w.state.variable, '{}');
});

test('the week can be chosen against the day, until another day brings its own', async () => {
  const w = world();
  await w.press('c:weekday:mon'); await w.press('c:week:next');
  assert.equal(w.state.variable, '{"posting":{"weeklyDay":"mon","weeklyWeek":"next"}}');
  assert.match(w.edited.at(-1)!.text, /^주간 게시: 월요일 오후 6시에 다음 주 식단[\s\S]*빈칸이 많을 수 있습니다[\s\S]*다음 주간 게시: 1\/4\(월\) 오후 6시, 1\/11~1\/17 식단/);
  assert.deepEqual(w.edited.at(-1)!.buttons[2]!.map(button => button.text), ['⚪️ 이번 주 식단 (자동)', '🔘 다음 주 식단']);
  await w.press('c:weekday:mon');
  assert.equal(w.settings().posting.weeklyWeek, 'next', 'the same day again changes nothing');
  await w.press('m:changes');
  assert.match(w.edited.at(-1)!.text, /- 주간 게시 요일: 월요일 \(기본값: 일요일\)\n- 주간 게시 식단: 다음 주 \(기본값: 자동\)\n/);
  await w.press('c:week:this');
  assert.equal(w.state.variable, '{"posting":{"weeklyDay":"mon"}}', 'the week the day means by itself is the automatic one');
  await w.press('c:week:next'); await w.press('c:weekday:sat');
  assert.equal(w.state.variable, '{"posting":{"weeklyDay":"sat"}}');
  await w.press('c:week:this');
  assert.match(w.edited.at(-1)!.text, /토요일에는 이번 주 식단이 얼마 남지 않습니다/);
  await w.press('c:week:last');
  assert.equal(w.settings().posting.weeklyWeek, 'this');
});

test('Story days are picked one by one, and the last one cannot be taken away', async () => {
  const w = world();
  await w.press('s:ds-wed:0');
  assert.match(w.edited.at(-1)!.text, /다음 Story: 12\/30\(수\) 밤 10시, 12\/31\(목\) 식단/, 'Tuesday evening rests, because its Stories show Wednesday');
  await w.press('m:posting');
  assert.match(w.edited.at(-1)!.text, /Story로 올리는 식단 요일: 월, 화, 목, 금, 토, 일\n/);
  for (const day of ['mon', 'tue', 'thu', 'fri', 'sat']) await w.press(`s:ds-${day}:0`);
  const before = w.state.variable, writes = w.calls.filter(call => call === 'write').length;
  await w.press('s:ds-sun:0');
  assert.deepEqual([w.state.variable, w.calls.filter(call => call === 'write').length], [before, writes]);
  assert.match(w.alerts[0]!, /하나는 남겨야 합니다/);
});

test('a pause can end by itself, on a day picked or typed', async () => {
  const w = world();
  await w.press('s:enabled:0');
  assert.ok(datas(w.edited.at(-1)!).includes('c:resume:2027-01-05'), 'the end is asked for right after switching off');
  await w.press('c:resume:2027-01-05');
  assert.deepEqual([w.settings().posting.enabled, w.settings().posting.resumeOn], [false, '2027-01-05']);
  assert.match(w.edited.at(-1)!.text, /1\/5\(화\)부터 저절로/);
  await w.press('s:enabled:0');
  assert.equal(w.settings().posting.resumeOn, '2027-01-05', 'a second press keeps the end');
  await w.press('c:resume:2026-12-29');
  assert.equal(w.settings().posting.resumeOn, '2027-01-05', 'an old message\'s day would switch posting on at once');
  await w.press('e:resume');
  await w.say('어제', w.asked.at(-1)!.text);
  assert.match(w.asked.at(-1)!.text, /1\/5처럼[\s\S]*#resume$/);
  await w.say('1월 20일', w.asked.at(-1)!.text);
  assert.equal(w.settings().posting.resumeOn, '2027-01-20');
  assert.ok(datas(w.sent.at(-1)!).includes('c:resume:2027-01-20'), 'a typed day is offered beside the usual ones');
  const question = w.asked.at(-1)!.text;
  await w.press('s:enabled:1');
  assert.equal(w.state.variable, '{}');
  await w.press('c:resume:2027-01-05'); await w.say('1/7', question); await w.press('e:resume');
  assert.equal(w.state.variable, '{}', 'there is no pause to end');

  const over = world('{"posting":{"enabled":false,"pausedOn":"2026-12-20","resumeOn":"2026-12-29","story":false}}');
  await over.say('/menu');
  assert.match(over.sent[0]!.text, /자동 게시: 켜짐/);
  await over.press('s:story:1');
  assert.equal(over.state.variable, '{}', 'the next save drops the pause that is over');
});

test('changed settings are listed in words and can all go back, but never by an old message', async () => {
  const w = world();
  await w.press('m:changes');
  assert.match(w.edited.at(-1)!.text, /바꾼 설정이 없습니다/);
  for (const data of ['c:weekday:mon', 's:rs-snack:0', 'c:shut-dormitory-breakfast:no', 'c:food:library', 'c:limit:5000', 'c:won:dormitory', 'c:notify:all', 'c:vac-teacher:own', 's:enabled:0', 'c:resume:2027-01-05']) await w.press(data);
  await w.press('e:badaro:place'); await w.say('없음', w.asked.at(-1)!.text);
  await w.press('m:changes');
  assert.deepEqual(w.edited.at(-1)!.text.split('\n').slice(2, -2), ['- 학식 Story: 끔 (기본값: 켬)', '- 주간 게시 요일: 월요일 (기본값: 일요일)', '- 음식 그림: 보관함만 (기본값: 새로 그리기)', '- 그림 월 예산: 5,000원 (기본값: 저장소 변수의 값)', '- 알림: 모두 (기본값: 문제만)', '- 천원의 아침밥 식당: 기숙사 (기본값: 교직원식당)',
    '- 교직원식당 방학 시간: 아침 08:00~10:00, 점심 11:30~13:30, 저녁 17:00~18:30 (기본값: 평소와 같음)', '- 기숙사 아침: 운영 (기본값: 방학만 쉼)', '- 승선생활관 위치: 표시 안 함 (기본값: 승선생활관 1층)']);
  await w.press('m:defaults');
  const [reset] = datas(w.edited.at(-1)!);
  assert.match(reset!, /^x:defaults:[0-9a-z]+$/);
  await w.press('s:place:0');
  const before = w.state.variable;
  await w.press(reset!);
  assert.equal(w.state.variable, before, 'settings changed after the question are not thrown away');
  assert.match(w.alerts.at(-1)!, /그 사이 설정이 바뀌었습니다/);
  await w.press('m:defaults'); await w.press(datas(w.edited.at(-1)!)[0]!);
  assert.deepEqual(JSON.parse(w.state.variable!), { posting: { enabled: false, pausedOn: '2026-12-29', resumeOn: '2027-01-05' } }, 'a reset never starts posting');
});

test('what went up is read from its records, and an unreadable one is not called missing', async () => {
  const w = world('{"posting":{"restaurants":{"badaro":"weekly"}}}');
  w.state.posts = { teacher: { publishedAt: '2026-12-29T09:01:33Z', replaced: 0, locked: false }, snack: { publishedAt: '2026-12-30T09:02:10Z', replaced: 1, locked: false }, dormitory: undefined };
  w.state.stories = { '2026-12-29 teacher': '2026-12-28T13:01:20Z', '2026-12-29 snack': undefined };
  await w.press('m:posts');
  const { text, buttons } = w.edited[0]!;
  assert.match(text, /^게시 현황\n\n오늘 12\/29\(화\) Story\n교직원식당: 12\/28\(월\) 22:01 올림\n학식: 확인하지 못했습니다\n기숙사: 안 올림\n승선생활관: 안 올림 \(주간 피드만 올리는 식당\)\n\n내일 12\/30\(수\) Story\n교직원식당: 아직 안 올림\n/);
  assert.match(text, /이번 주 12\/28~1\/3 주간 식단표\n교직원식당: 12\/29\(화\) 18:01 올림\n학식: 12\/30\(수\) 18:02 다시 올림 \(1번 교체\)\n승선생활관: 아직 안 올림\n기숙사: 확인하지 못했습니다\n\n다음 주 1\/4~1\/10 주간 식단표\n교직원식당: 아직 안 올림\n/);
  assert.deepEqual(buttons[0]!.map(button => button.text), ['📤 지금 올리기', '새로 고침']);
  // Friday: tomorrow only the residences serve.
  const friday = world(undefined, '2027-01-01T03:00:00Z');
  await friday.press('m:posts');
  assert.match(friday.edited[0]!.text, /내일 1\/2\(토\) Story\n기숙사: 아직 안 올림\n승선생활관: 아직 안 올림\n\n이번 주/);
});

test('a post that may be up already is set free only after a warning, and not while a run is posting', async () => {
  const w = world(), last = () => w.edited.at(-1)!;
  w.state.posts = { teacher: { replaced: 0, locked: true } };
  await w.press('m:posts');
  assert.match(last().text, /교직원식당: 아직 안 올림 ⚠️\n[\s\S]*두 번 올라가지 않도록 멈춰 있습니다/);
  assert.equal(datas(last())[0], 'l:2026-12-28:teacher');
  await w.press('l:2026-12-28:teacher');
  assert.match(last().text, /멈춤을 풀까요[\s\S]*먼저 Instagram 프로필에서[\s\S]*두 개가 됩니다/);
  assert.equal(w.posted.length, 0);
  const go = datas(last())[0]!;
  await w.press(go);
  assert.deepEqual(w.posted, [['weekly.yml', { restaurant: 'teacher', week: '2026-W53', preview: 'false', force: 'false', manual: 'true', unlock: 'true' }]]);
  await w.press(go);
  assert.equal(w.posted.length, 1, 'a second tap finds the run');
  await w.press('m:posts');
  assert.match(last().text, /지금 올리는 중인 식당입니다/);
  assert.ok(!datas(last()).some(data => data.startsWith('l:')), 'the run holds that lock itself');
  const late = world(undefined, '2026-12-29T03:10:00Z');
  for (const data of [go, 'l:2026-12-21:teacher', 'l:2026-12-28:cafe', 'l:2026-12-28:teacher:', 'l:']) await late.press(data);
  assert.deepEqual([late.posted.length, late.alerts.length], [0, 5]);
});

test('hours and places are typed as a reply to the question', async () => {
  const w = world();
  await w.press('e:teacher:weekday:dinner');
  assert.match(w.asked[0]!.text, /교직원식당 평일 저녁 시간[\s\S]*지금: 17:00~18:30[\s\S]*#teacher\.weekday\.dinner$/);
  await w.say('17:30 - 19:00', w.asked[0]!.text);
  assert.equal(w.settings().restaurants.teacher.hours.weekday.dinner, '17:30~19:00');
  await w.say('저녁 7시', w.asked[0]!.text);
  assert.equal(w.settings().restaurants.teacher.hours.weekday.dinner, '17:30~19:00', 'a wrong answer changes nothing');
  assert.match(w.asked.at(-1)!.text, /11:30~13:30처럼/);
  await w.press('e:badaro:place');
  await w.say('승선생활관 2층', w.asked.at(-1)!.text);
  assert.equal(w.settings().restaurants.badaro.place, '승선생활관 2층');
  await w.say('없음', w.asked.at(-1)!.text);
  assert.equal(w.settings().restaurants.badaro.place, '');
  // Vacation hours of their own start as a copy of the usual ones.
  await w.press('e:teacher:vacation:lunch');
  await w.say('12:00~13:00', w.asked.at(-1)!.text);
  assert.deepEqual(w.settings().restaurants.teacher.hours.vacation, { breakfast: '08:00~10:00', lunch: '12:00~13:00', dinner: '17:30~19:00' });
  const before = w.state.variable;
  await w.post({ message: { message_id: 7, from: { id: OWNER }, chat: { id: OWNER, type: 'private' }, sticker: {}, reply_to_message: { from: { id: 9, is_bot: true }, text: w.asked[0]!.text } } });
  assert.match(w.asked.at(-1)!.text, /#teacher\.weekday\.dinner$/, 'a sticker is no answer: the bot asks again');
  await w.say('11:00~12:00', '사람이 쓴 글 #teacher.weekday.lunch.extra');
  await w.say('11:00~12:00');
  assert.equal(w.state.variable, before, 'a message that answers nothing only opens the menu');
});

test('a post by hand goes out only after its confirmation, and once', async () => {
  const w = world(undefined, '2026-12-29T03:00:00Z'), screen = () => w.edited.at(-1)!, find = (text: string) => { const button = screen().buttons.flat().find(item => item.text.includes(text))!; return 'data' in button ? button.data : button.url; };
  await w.press('m:post');
  assert.deepEqual(screen().buttons.slice(0, 4).map(([button]) => button!.text), ['오늘 12/29(화) Story', '내일 12/30(수) Story', '이번 주 12/28~1/3 주간 식단표', '다음 주 1/4~1/10 주간 식단표']);
  await w.press(find('내일')); await w.press(find('기숙사'));
  assert.match(screen().text, /^어떻게 올릴까요\?\n\n12\/30\(수\) Story\n기숙사\n/);
  const how = screen();
  await w.press(find('다시 올리기'));
  assert.match(screen().text, /정말 올릴까요\?[\s\S]*두 개가 됩니다/);
  const again = find('네, 지금');
  await w.press(datas(how)[0]!);
  assert.match(screen().text, /^⚠️ 정말 올릴까요\?\n\n12\/30\(수\) Story\n기숙사\n\nStory는 24시간 뒤에 사라집니다\. 지금 올리면 12\/30\(수\) 낮 12시쯤 사라져[^\n]*밤 10시 예약 실행은[^\n]*\n\n누르면 바로 Instagram에 올라가고/);
  assert.deepEqual(screen().buttons.flat().map(button => button.text), ['📤 네, 지금 올립니다', '취소']);
  assert.equal(w.posted.length, 0, 'nothing before the last button');
  const go = find('네, 지금');
  await w.press(go);
  assert.deepEqual(w.posted, [['daily.yml', { restaurant: 'dormitory', date: '2026-12-30', preview: 'false', force: 'false', manual: 'true' }]]);
  assert.match(screen().text, /올리기를 시작했습니다: 12\/30\(수\) Story\n기숙사/);
  assert.equal(find('진행 상황'), 'https://github.com/owner/repo/actions/runs/new');
  await w.press(go); await w.press(again);
  assert.equal(w.posted.length, 1, 'a second tap finds the run and starts none');
  assert.match(screen().text, /다른 게시 실행이 돌고 있습니다/);
  w.state.runs = [];
  await w.press('n:weekly:2027-01-04:all'); await w.press(find('다시 올리기'));
  assert.equal(w.posted.length, 1);
  await w.press(find('네, 지금'));
  assert.deepEqual(w.posted[1], ['weekly.yml', { restaurant: 'all', week: '2027-W01', preview: 'false', force: 'true', manual: 'true' }]);
  assert.equal(w.state.variable, undefined, 'no setting changes');
});

test('only the last confirmation can post, and the buttons that decide over posts share the first row', async () => {
  const w = world();
  await w.press('m:home');
  assert.deepEqual(w.edited[0]!.buttons[0]!.map(button => button.text), ['⏸ 자동 게시 끄기', '📤 지금 올리기']);
  await w.press('m:off');
  assert.equal(w.state.variable, undefined, 'switching off is asked first as well');
  assert.deepEqual(datas(w.edited[1]!), ['s:enabled:0', 'm:home']);
  // Every screen on the way, for either feed: none of their buttons starts a run but the confirmation's.
  for (const data of ['m:post', 'n:story:2026-12-30', 'n:story:2026-12-30:all', 'n:weekly:2026-12-28', 'n:weekly:2026-12-28:snack']) {
    const step = world();
    await step.press(data);
    assert.ok(!datas(step.edited[0]!).some(button => button.startsWith('n:go:')), data);
  }
  const paused = world('{"posting":{"enabled":false}}');
  await paused.press('m:home');
  assert.deepEqual(paused.edited[0]!.buttons.slice(0, 2).map(row => row.map(button => button.text)), [['▶️ 자동 게시 켜기', '📤 지금 올리기'], ['다시 켤 날']]);
});

test('an old button, a wrong day or a restaurant that does not serve never posts', async () => {
  const early = world(undefined, '2026-12-29T03:00:00Z');
  await early.press('n:ask:story:2026-12-30:teacher:new');
  const go = datas(early.edited[0]!).find(data => data.startsWith('n:go:'))!;
  const late = world(undefined, '2026-12-29T03:10:00Z');
  await late.press(go);
  assert.match(late.alerts[0]!, /오래된 버튼/);
  for (const data of ['n:story:2026-12-28:all', 'n:story:2026-12-31', 'n:weekly:2026-12-29:all', 'n:weekly:2027-01-11:all', 'n:story:2026-12-30:cafe', 'n:go:story:2026-12-30:all:new:zzzzzzz', 'n:go:story:2026-12-28:all:new:0', 'n:go:story:2026-12-30:all:new', 'n:go:story:2026-12-30:all', 'n:ask:story:2026-12-28:all:new', 'n:']) await late.press(data);
  assert.equal(late.posted.length, 0);
  // Friday, January 1: tomorrow's Stories are the residences' only.
  const friday = world(undefined, '2027-01-01T03:00:00Z');
  await friday.press('n:story:2027-01-02');
  assert.deepEqual(friday.edited[0]!.buttons.flat().map(button => button.text), ['모두', '기숙사', '승선생활관', '← 지금 올리기']);
});

test('only a Story that would be gone before its day is over comes with that warning', async () => {
  const text = async (data: string, now: string) => { const w = world(undefined, now); await w.press(data); return w.edited[0]!.text; };
  assert.match(await text('n:story:2026-12-30:all', '2026-12-29T09:59:00Z'), /12\/30\(수\) 오후 6시쯤 사라져/);
  assert.doesNotMatch(await text('n:story:2026-12-30:all', '2026-12-29T10:00:00Z'), /사라집니다/, 'posted in the evening it lasts until the next one');
  assert.doesNotMatch(await text('n:story:2026-12-29:all', '2026-12-29T03:00:00Z'), /사라집니다/);
  assert.doesNotMatch(await text('n:weekly:2026-12-28:all', '2026-12-29T03:00:00Z'), /사라집니다/);
});

test('a post by hand works while the automatic ones are off, and leaves out only what is switched off itself', async () => {
  const w = world('{"posting":{"enabled":false,"restaurants":{"snack":false,"badaro":"weekly"}}}');
  await w.press('n:story:2026-12-30:all');
  assert.match(w.edited[0]!.text, /12\/30\(수\) Story\n교직원식당, 기숙사\n[\s\S]*자동 게시는 꺼져 있지만/);
  await w.press('n:story:2026-12-30:snack');
  assert.match(w.edited[1]!.text, /Story\n학식\n/, 'a named one can still go out');
  const none = world('{"posting":{"restaurants":{"snack":false,"badaro":false,"teacher":false,"dormitory":false}}}');
  await none.press('n:story:2026-12-30:all');
  await none.press('n:ask:story:2026-12-30:all:new');
  for (const shown of none.edited) assert.deepEqual(datas(shown), ['m:post']);
});

test('test images are asked for with fixed dates, and never from a publishing workflow', async () => {
  // 01:00 on Tuesday the 29th in Korea, still the 28th in UTC.
  const w = world(undefined, '2026-12-28T16:00:00Z');
  await w.press('m:test');
  assert.deepEqual(w.edited[0]!.buttons.map(([button]) => button!.text), ['오늘 12/29(화) Story', '내일 12/30(수) Story', '이번 주 12/28~1/3 주간 식단표', '다음 주 1/4~1/10 주간 식단표', '📅 다른 날짜 Story', '📅 다른 주 식단표', '← 처음으로']);
  for (const data of ['t:story:2026-12-30:all', 't:story:2025-10-15:teacher', 't:weekly:2026-12-28:snack', 't:weekly:2027-01-04:all']) await w.press(data);
  assert.deepEqual(w.dispatched, [
    { kind: 'story', restaurant: 'all', date: '2026-12-30' }, { kind: 'story', restaurant: 'teacher', date: '2025-10-15' },
    { kind: 'weekly', restaurant: 'snack', week: '2026-W53' }, { kind: 'weekly', restaurant: 'all', week: '2027-W01' },
  ]);
  assert.match(w.edited[2]!.text, /요청했습니다: 2025년 10\/15\(수\) Story\n교직원식당\n/);
  // Offsets of earlier versions, a day that is none, a week that begins on a Tuesday, a closed weekend, a day out of range.
  const wrong = ['t:story:1:all', 't:weekly:0', 't:story:2026-02-30:all', 't:weekly:2026-12-29:all', 't:story:2027-01-02:teacher', 't:story:2015-01-05:all', 't:story:2026-12-30:cafe', 't:daily.yml:0:all'];
  for (const data of wrong) await w.press(data);
  assert.equal(w.alerts.length, wrong.length);
  for (const data of ['x:publish', 's:unknown:1', 'c:food:pro', 'c:budget:5', 'c:limit:999', 'c:limit:', 'c:storytime:2400', 'c:storytime:0300', 'c:storymenu:week', 'e:snack:weekday:dinner', 'garbage', '']) await w.press(data);
  assert.deepEqual([w.dispatched.length, w.posted.length, w.moved.length], [4, 0, 0]);
  assert.equal(w.state.variable, undefined, 'unknown buttons open the menu and change nothing');
});

test('any day is picked from a calendar', async () => {
  const w = world(), rows = () => w.edited.at(-1)!.buttons.map(row => row.map(button => button.text));
  await w.press('t:cal:story:2026-12');
  assert.deepEqual(rows().slice(0, 7), [['◀', '2026년 12월', '▶'], ['월', '화', '수', '목', '금', '토', '일'], [' ', '1', '2', '3', '4', '5', '6'], ['7', '8', '9', '10', '11', '12', '13'], ['14', '15', '16', '17', '18', '19', '20'], ['21', '22', '23', '24', '25', '26', '27'], ['28', '오늘', '30', '31', ' ', ' ', ' ']]);
  const cells = w.edited[0]!.buttons;
  assert.deepEqual([datas({ text: '', buttons: [cells[0]!] }), datas({ text: '', buttons: [cells[6]!] })[3]], [['t:cal:story:2026-11', 't:cal:story:2026-12', 't:cal:story:2027-01'], 't:story:2026-12-31']);
  await w.press('t:cal:story:2028-05');
  assert.deepEqual(rows()[0], ['◀', '2027년 12월', ' '], 'the calendar ends a year ahead');
  await w.press('t:story:2027-01-02');
  assert.deepEqual([w.edited.at(-1)!.text.split('\n')[0], ...rows()], ['1/2(토) Story 테스트', ['두 식당 모두'], ['기숙사', '승선생활관'], ['← 테스트 이미지']], 'the campus restaurants rest on weekends');
  await w.press('t:cal:weekly:2027-01');
  assert.deepEqual(rows().slice(1, 6), [['12/28~1/3 (이번 주)'], ['1/4~1/10'], ['1/11~1/17'], ['1/18~1/24'], ['1/25~1/31']]);
  assert.equal(datas(w.edited.at(-1)!)[3], 't:weekly:2026-12-28');
});

test('a day for a test image can be typed, and a wrong one is asked for again', async () => {
  const w = world('{"posting":{"enabled":"maybe"}}');
  await w.press('e:test.story');
  assert.match(w.asked[0]!.text, /#test\.story$/);
  for (const text of ['언젠가', '2/30', '2015-01-05']) await w.say(text, w.asked[0]!.text);
  assert.ok(w.asked.length === 4 && /고를 수 없는 날짜[\s\S]*#test\.story$/.test(w.asked[3]!.text));
  await w.say('10/15', w.asked[0]!.text);
  assert.ok(datas(w.sent[0]!).includes('t:story:2026-10-15:teacher'), 'the closest one, though the settings cannot be read');
  await w.press('e:test.weekly');
  await w.say('1/10', w.asked.at(-1)!.text);
  assert.ok(datas(w.sent[1]!).includes('t:weekly:2027-01-04:all'), 'a Sunday belongs to the week it ends');
});

test('the runs are moved at cron-job.org and in the settings together', async () => {
  const w = world(), last = () => w.edited.at(-1)!;
  await w.press('m:times');
  assert.match(last().text, /Story: 매일 밤 10시에 다음 날 식단\n주간 피드: 매일 오후 6시에 확인/);
  await w.press('c:storytime:2100');
  assert.deepEqual([w.moved, w.settings().posting.storyTime], [['daily.yml 21:00'], '21:00']);
  assert.match(last().text, /^Story: 매일 밤 9시[\s\S]*다음 Story: 12\/29\(화\) 밤 9시, 12\/30\(수\) 식단/);
  await w.press('c:storytime:0700');
  assert.match(last().text, /다음 Story: 12\/30\(수\) 오전 7시, 12\/30\(수\) 식단/, 'a morning run is about the day itself');
  assert.deepEqual(w.alerts, [], 'tonight\'s menu goes out in the morning instead');
  await w.press('c:storymenu:tomorrow');
  assert.match(w.alerts[0]!, /^12\/30\(수\) Story는 .*저절로 올라가지 않습니다/, 'now nobody posts that one');
  assert.equal(w.settings().posting.storyMenu, 'tomorrow');
  assert.match(last().text, /12\/30\(수\) 오전 7시, 12\/31\(목\) 식단/);
  await w.press('e:time.weekly');
  await w.say('새벽 3시', w.asked[0]!.text);
  assert.match(w.asked[1]!.text, /고를 수 없는 시각[\s\S]*#time\.weekly$/);
  await w.say('오후 5시 30분', w.asked[0]!.text);
  assert.match(w.sent.at(-1)!.text, /^저장했습니다: 오후 5시 30분\n\n주간 피드: 매일 오후 5시 30분/);
  assert.deepEqual(w.moved, ['daily.yml 21:00', 'daily.yml 07:00', 'weekly.yml 17:30'], 'only what changed is moved');
  await w.press('m:home');
  assert.match(last().text, /다음 식단 확인: 12\/29\(화\) 오후 5시 30분/);
  await w.press('m:defaults'); await w.press(datas(last())[0]!);
  assert.deepEqual(w.moved.slice(3), ['weekly.yml 18:00', 'daily.yml 22:00'], 'the defaults bring the runs back as well');
});

test('a time that could not be saved everywhere is saved nowhere', async () => {
  const refused = world();
  refused.state.cronFails = 1;
  await refused.press('c:storytime:2100');
  assert.match(refused.sent[0]!.text, /cron-job\.org 요청 실패/);
  assert.deepEqual([refused.state.variable, refused.moved], [undefined, ['daily.yml 21:00', 'daily.yml 22:00']], 'it may have been moved before the error');
  const keyless = world(undefined, undefined, false);
  await keyless.press('m:times'); await keyless.press('m:time:story'); await keyless.press('e:time.story');
  assert.ok(keyless.edited.every(screen => !datas(screen).some(data => data.startsWith('c:'))), 'without a key there is nothing to press');
  await keyless.press('c:storytime:2100');
  assert.match(keyless.sent[0]!.text, /API 키가 없어/);
  assert.equal(keyless.state.variable, undefined);
  const broken = world('{"posting":{"storyTime":"later"}}');
  await broken.press('x:reset');
  assert.deepEqual([broken.moved, broken.settings().posting.enabled], [['weekly.yml 18:00', 'daily.yml 22:00'], false], 'the reset makes both agree again');
});

test('one changed setting goes back alone, and never by an old message', async () => {
  const w = world('{"posting":{"weeklyDay":"mon","weeklyWeek":"next"},"restaurants":{"teacher":{"hours":{"weekday":{"lunch":"12:00~13:00"}}}},"notify":"all"}');
  await w.press('m:changes');
  const [day, , notify, hours] = datas(w.edited[0]!);
  await w.press(hours!);
  assert.equal(w.settings().restaurants.teacher.hours.weekday.lunch, '11:30~13:30');
  assert.match(w.answers.at(-1)!, /기본값으로 되돌렸습니다: 교직원식당 평일 점심 시간/);
  await w.press(notify!);
  assert.equal(w.settings().notify, 'all', 'the list has changed since');
  assert.match(w.alerts[0]!, /그 사이 설정이 바뀌었습니다/);
  await w.press('m:changes'); await w.press(datas(w.edited.at(-1)!)[0]!);
  assert.equal(w.state.variable, '{"notify":"all"}', 'the week belongs to the day');
  assert.notEqual(day, undefined);
});

test('a drawn picture is shown, and drawn again only after its price was confirmed', async () => {
  const w = world();
  await w.press('m:drawn');
  assert.deepEqual(w.edited[0]!.buttons[0], [{ text: '순대전골 (12/22(화), 56원)', data: 'd:show:g-dcf82d5dfa' }]);
  await w.press('d:show:g-dcf82d5dfa');
  assert.equal(w.photos[0]!.url, 'https://example.com/g-dcf82d5dfa.webp');
  await w.press('d:ask:g-dcf82d5dfa', OWNER, true);
  assert.match(w.sent[0]!.text, /순대전골 그림을 다시 그릴까요[\s\S]*gemini-nano-banana-3 모델로 새로 그립니다\. 한 장 약 56원/, 'a picture has no text to edit, so the question is a message of its own');
  assert.equal(w.posted.length, 0);
  const go = datas(w.sent[0]!)[0]!;
  await w.press(go);
  assert.deepEqual(w.posted, [['redraw.yml', { action: 'redraw', id: 'g-dcf82d5dfa' }]]);
  await w.press(go); await w.press('d:undo:g-dcf82d5dfa');
  assert.equal(w.posted.length, 1, 'a second tap does not pay twice');
  w.state.runs = [];
  await w.press('d:undo:g-dcf82d5dfa');
  assert.deepEqual(w.posted[1], ['redraw.yml', { action: 'undo', id: 'g-dcf82d5dfa' }]);
  const late = world(undefined, '2026-12-29T03:10:00Z');
  for (const data of [go, 'd:go:g-dcf82d5dfa', 'd:show:g-0000000000', 'd:go:../x:1']) await late.press(data);
  assert.deepEqual([late.posted.length, late.alerts.length], [0, 4]);
  late.state.foods = undefined;
  await late.press('m:drawn');
  assert.match(late.edited.at(-1)!.text, /목록을 읽지 못했습니다/);
});

test('the commands behind Telegram\'s menu button open their screens', async () => {
  const w = world();
  for (const text of ['/test', '/post', '/status', '/runs', '/start', '안녕']) await w.say(text);
  assert.deepEqual(w.sent.map(({ text }) => text.split('\n')[0]), ['테스트 이미지', '지금 올리기', '게시 현황', '최근 실행', 'KMOU 식단 관리', 'KMOU 식단 관리']);
});

test('settings that cannot be read are never overwritten by a button, only by a reset, which starts paused', async () => {
  const w = world('{"posting":{"enabled":"maybe"}}');
  await w.press('s:story:0'); await w.say('/menu');
  assert.equal(w.state.variable, '{"posting":{"enabled":"maybe"}}');
  assert.match(w.sent[0]!.text, /저장된 설정을 읽지 못했습니다/);
  assert.deepEqual(datas(w.sent[1]!), ['x:reset']);
  await w.press('x:reset');
  assert.deepEqual(JSON.parse(w.state.variable!), { posting: { enabled: false, pausedOn: '2026-12-29', timesSetAt: '2026-12-29T03:00:00.000Z' } });
  const healthy = world('{"display":{"place":false}}');
  await healthy.press('x:reset');
  assert.equal(healthy.state.variable, '{"display":{"place":false}}', 'an old reset button does nothing to settings that work');
});

test('a GitHub failure is told and still answers Telegram, which would otherwise repeat the press', async () => {
  const w = world();
  w.state.fail = '설정 저장 실패: GitHub HTTP 401. 토큰이 만료됐거나 취소됐습니다.';
  assert.equal((await w.press('s:story:0')).status, 200);
  assert.match(w.sent[0]!.text, /HTTP 401/);
  assert.equal(w.calls.filter(call => call === 'answer').length, 1);
  const health = () => w.bot(new Request('https://bot.test/', { headers: { 'X-Telegram-Bot-Api-Secret-Token': SECRET } })).then(response => response.json());
  assert.deepEqual(await health(), { ok: false, error: w.state.fail });
  w.state.fail = undefined;
  assert.deepEqual(await health(), { ok: true });
});

test('recent runs say what they were about and link to GitHub', async () => {
  const w = world();
  w.state.runs = [w.run('preview.yml', '2026-12-29T02:00:00Z', 'KMOU Preview 2026-12-31 teacher'), w.run('weekly.yml', '2026-12-29T01:00:00Z', 'KMOU Weekly Feed (직접) 2027-W01 all'), w.run('daily.yml', '2026-12-28T13:00:35Z', 'Daily KMOU Stories'),
    w.run('daily.yml', '2026-12-28T12:00:00Z', 'Daily KMOU Stories (미리보기)'), w.run('redraw.yml', '2026-12-28T11:00:00Z', 'KMOU Food Picture redraw')];
  await w.press('m:runs');
  assert.deepEqual(w.edited[0]!.text.split('\n').slice(2, 7), ['1. 12/29(화) 11:00 ✅ 성공 테스트: 12/31(목) Story, 교직원식당', '2. 12/29(화) 10:00 ❌ 실패 주간 식단표 직접: 1/4~1/10 주간 식단표, 모두',
    '3. 12/28(월) 22:00 ✅ 성공 Story', '4. 12/28(월) 21:00 ✅ 성공 Story 미리보기', '5. 12/28(월) 20:00 ✅ 성공 그림']);
  assert.deepEqual(w.edited[0]!.buttons[0]!.map(button => [button.text, 'url' in button && button.url.split('/').at(-1)]), [['1', 'preview.yml'], ['2', 'weekly.yml'], ['3', 'daily.yml'], ['4', 'daily.yml'], ['5', 'redraw.yml']]);
});

test('the workflows name their runs the way the bot reads them', async () => {
  const name = async (file: string) => /^run-name: (.*)$/m.exec(await readFile(new URL(`../../../.github/workflows/${file}`, import.meta.url), 'utf8'))![1]!;
  for (const file of ['daily.yml', 'weekly.yml']) assert.match(await name(file), /inputs\.preview.*\(미리보기\).*inputs\.manual.*\(직접\)/);
  assert.match(await name('daily.yml'), /format\(' \{0\} \{1\}', inputs\.date, inputs\.restaurant\)[^)]*$/);
  assert.match(await name('weekly.yml'), /format\(' \{0\} \{1\}', inputs\.week, inputs\.restaurant\)[^)]*$/);
  assert.equal(await name('preview.yml'), 'KMOU Preview ${{ inputs.date || inputs.week }} ${{ inputs.restaurant }}');
});

test('one choice sets how many side dishes a Story shows', async () => {
  const w = world();
  await w.press('m:art');
  const chosen = () => w.edited.at(-1)!.buttons.flat().filter(button => button.text.startsWith('🔘') && 'data' in button && button.data.startsWith('c:sides:')).map(({ text }) => text);
  assert.deepEqual(chosen(), ['🔘 2개까지']);
  await w.press('c:sides:0');
  assert.equal(w.settings().art.sides, 0);
  assert.deepEqual(chosen(), ['🔘 사이드 없음']);
  assert.deepEqual(JSON.parse(w.state.variable!), { art: { sides: 0 } }, 'stored as the number a run reads');
  await w.press('m:home');
  assert.match(w.edited.at(-1)!.text, /음식 그림: 새로 그리기, 사이드 꺼짐, 해양이 켜짐/);
  await w.press('c:sides:3');
  assert.equal(w.settings().art.sides, 0, 'an unknown count changes nothing');
});

test('the picture screen shows what the month cost, also right after a button changed it', async () => {
  const w = world();
  await w.press('m:art');
  assert.match(w.edited[0]!.text, /월 예산: 4,336원\n이번 달 쓴 돈: 1,862원 \(24장, 부가세 포함\), 남은 예산 2,474원/);
  await w.press('c:limit:1500');
  assert.match(w.edited[1]!.text, /^월 예산\n\n한 달 동안[\s\S]*누른다고 결제되거나 충전되지 않습니다[\s\S]*지금 월 예산: 1,500원 \(약 26장\)\n이번 달 쓴 돈: 1,862원 \(24장, 부가세 포함\), 남은 예산 0원/);
  assert.deepEqual(w.edited[1]!.buttons.flat().filter(({ text }) => text.startsWith('🔘')).map(({ text }) => text), ['🔘 1,500원 (약 26장)']);
  w.state.spent = undefined;
  await w.press('s:mascot:0');
  assert.match(w.edited[2]!.text, /이번 달 쓴 돈: 확인하지 못했습니다/, 'the switches still work');
  assert.equal(w.settings().art.mascot, false);
  const unset = world();
  unset.state.budget = undefined;
  await unset.press('m:art');
  assert.match(unset.edited[0]!.text, /월 예산: 4,485원/, 'the budget a run falls back to');
  await unset.press('m:display');
  assert.doesNotMatch(unset.edited[1]!.text, /예산/);
});

test('any monthly budget in range can be typed, and it is what the next run may spend', async () => {
  const w = world();
  await w.press('e:budget');
  assert.match(w.asked[0]!.text, /최대 금액[\s\S]*100원부터 29,900원까지[\s\S]*#budget$/);
  for (const wrong of ['99', '30000', '많이', '-500', '3.5']) await w.say(wrong, w.asked[0]!.text);
  assert.deepEqual([w.asked.length, w.state.variable], [6, undefined], 'asked again, nothing saved');
  await w.say('₩4,000원', w.asked.at(-1)!.text);
  assert.match(w.sent.at(-1)!.text, /^저장했습니다: 4,000원\n\n월 예산\n[\s\S]*지금 월 예산: 4,000원 \(약 71장\)/);
  assert.ok(Math.abs(w.settings().art.monthlyBudget! - 2.6756) < 1e-4, 'stored in the USD the runs count in');
});

test('the credit is the balance told last minus what was drawn since, and never a guess', async () => {
  const w = world();
  await w.press('m:art');
  assert.match(w.edited[0]!.text, /API 잔고: 아직 모릅니다\n[\s\S]*'잔고 맞추기'로 한 번/);
  await w.press('e:credit');
  assert.match(w.asked[0]!.text, /크레딧 잔액[\s\S]*aistudio\.google\.com\/billing[\s\S]*#credit$/);
  await w.say('6,000', w.asked[0]!.text);
  assert.deepEqual(JSON.parse(w.state.credit!), { won: 6000, on: '2026-12-29', usd: 1.2458 });
  assert.equal(w.state.variable, undefined, 'a balance is no setting, so the defaults never wipe it');
  assert.match(w.sent.at(-1)!.text, /^저장했습니다: 6,000원[\s\S]*API 잔고: 약 6,000원 \(약 107장\)/, 'what was drawn before it is not taken off twice');
  w.state.spent = { usd: 1.4458, images: 29 };
  await w.press('m:art');
  assert.match(w.edited.at(-1)!.text, /API 잔고: 약 5,701원[\s\S]*12\/29\(화\)에 확인한 6,000원/);

  const later = world(undefined, '2027-02-10T03:00:00Z');
  Object.assign(later.state, { credit: w.state.credit, spent: { usd: 1.4458, images: 29 }, later: { '2027-01': 1, '2027-02': 1 } });
  await later.press('m:art');
  assert.match(later.edited[0]!.text, /API 잔고: 약 2,711원/);
  later.state.later = { '2027-02': 1 };
  await later.press('m:art');
  assert.match(later.edited[1]!.text, /API 잔고: 확인하지 못했습니다\n월 예산: 4,336원/, 'one unreadable month and the sum would be wrong');

  w.state.spent = undefined;
  await w.say('5000', w.asked[0]!.text);
  assert.match(w.sent.at(-1)!.text, /잔고를 저장하지 않았습니다/);
  assert.equal(JSON.parse(w.state.credit!).won, 6000);
});

test('the picture model is picked or typed, and saved only after its price was shown', async () => {
  const w = world();
  await w.press('m:art');
  assert.match(w.edited[0]!.text, /그림 모델: gemini-nano-banana-3 \(한 장 약 56원\)/);
  await w.press('m:model');
  assert.match(w.edited[1]!.text, /지금: gemini-nano-banana-3 \(한 장 약 56원\)[\s\S]*- gemini-3\.1-flash-image: 한 장 약 102원, 2027년 10월 29일 종료[\s\S]*- gemini-3-pro-image: 한 장 약 209원/);
  assert.ok(w.edited[1]!.buttons.flat().some(({ text }) => text === '🔘 gemini-nano-banana-3'));
  for (const screen of w.edited) for (const data of datas(screen)) assert.ok(Buffer.byteLength(data) <= 64, data);
  await w.press('c:model:gemini-3-pro-image');
  assert.match(w.edited[2]!.text, /^그림 모델을 바꿀까요\?[\s\S]*바꿀 모델: gemini-3-pro-image \(한 장 약 209원\)[\s\S]*월 예산 4,336원으로 한 달에 약 20장/);
  assert.deepEqual([datas(w.edited[2]!), w.state.variable], [['x:model:gemini-3-pro-image', 'm:model'], undefined], 'nothing is saved yet');

  await w.press('e:model');
  assert.match(w.asked[0]!.text, /#model$/);
  await w.say('나노바나나', w.asked[0]!.text);
  await w.say('gemini-nano-banana-9', w.asked[0]!.text);
  await w.say('gemini-nano-banana-3', w.asked[0]!.text);
  assert.deepEqual(w.asked.slice(1).map(({ text }) => text.split('\n')[0]), ['모델명은 영문, 숫자, 하이픈(-), 점(.)으로 적어 주세요.', 'Google의 그림 모델 목록에 없는 이름입니다: gemini-nano-banana-9', '지금 쓰는 모델입니다: gemini-nano-banana-3']);
  await w.say('gemini-4-neon', w.asked[0]!.text);
  assert.match(w.asked.at(-1)!.text, /없는 이름입니다: gemini-4-neon/, 'it writes, it does not draw');
  await w.say('gemini-nano-banana-7', w.asked[0]!.text);
  assert.match(w.sent.at(-1)!.text, /gemini-nano-banana-7 \(가격 모름\)\n\n이 모델의 가격을 읽지 못했습니다\. .*한 장 약 209원/, 'a price in new words does not lock the operator out');
  await w.say('Nano Banana 2.1', w.asked[0]!.text);
  assert.deepEqual([datas(w.sent.at(-1)!)[0], w.state.variable], ['x:model:gemini-nano-banana-2.1', undefined]);
  await w.press('x:model:gemini-nano-banana-2.1');
  assert.equal(w.settings().art.model, 'gemini-nano-banana-2.1');
  assert.match(w.edited.at(-1)!.text, /^그림\n[\s\S]*그림 모델: gemini-nano-banana-2\.1/);
  await w.press('m:changes');
  assert.match(w.edited.at(-1)!.text, /- 그림 모델: gemini-nano-banana-2\.1/);
  await w.press('x:model:gemini-nano-banana-9');
  await w.press('x:model:../files');
  assert.deepEqual([w.settings().art.model, w.alerts.length], ['gemini-nano-banana-2.1', 2], 'an old button saves nothing Google no longer lists');
});

test('a model can still be typed while Google\'s price list cannot be read, with a warning', async () => {
  const w = world();
  w.state.list = undefined;
  await w.press('m:model');
  assert.match(w.edited[0]!.text, /지금: gemini-nano-banana-3 \(한 장 약 56원\)[\s\S]*가격표를 읽지 못했습니다/);
  await w.press('e:model');
  await w.say('gemini-nano-banana-4', w.asked[0]!.text);
  assert.match(w.sent[0]!.text, /바꿀 모델: gemini-nano-banana-4 \(가격 모름\)[\s\S]*이름이 틀리면[\s\S]*가장 비싼 모델 값\(한 장 약 209원\)/);
  await w.press('x:model:gemini-nano-banana-4');
  assert.equal(w.settings().art.model, 'gemini-nano-banana-4');
});

test('a scheduled run that never began is told at night, and nothing else is', async () => {
  // 22:30 on Tuesday the 29th in Korea.
  const night = (stored?: string, now = '2026-12-29T13:30:00Z') => world(stored, now);
  const json = async (response: Response) => { assert.equal(response.status, 200); return response.json(); };
  const w = night();
  w.state.runs = [w.run('weekly.yml', '2026-12-29T09:00:34Z'), w.run('daily.yml', '2026-12-29T13:00:35Z')];
  assert.deepEqual(await json(await w.watch()), { ok: true, missing: [] }, 'the failed weekly run reports itself');
  assert.equal(w.sent.length, 0);

  w.state.runs = [w.run('weekly.yml', '2026-12-29T09:00:34Z'), w.run('daily.yml', '2026-12-29T05:06:58Z'), w.run('daily.yml', '2026-12-29T13:10:00Z', 'Daily KMOU Stories (미리보기)')];
  assert.deepEqual(await json(await w.watch()), { ok: false, missing: ['daily.yml'] }, 'neither an afternoon run nor a preview is tonight\'s');
  assert.match(w.sent[0]!.text, /- 밤 10시 Story: 실행 기록이 없습니다\n[\s\S]*cron-job\.org[\s\S]*아래 버튼으로 지금 올릴 수 있습니다/);
  assert.doesNotMatch(w.sent[0]!.text, /주간/);
  const repair = [{ text: '🔧 예약 다시 맞추기', data: 'm:cron' }], restart = [{ text: '다음부터 저절로 시작하게 하기', data: 's:restart:1' }];
  assert.deepEqual(w.sent[0]!.buttons, [[{ text: '📤 12/30(수) Story 올리기', data: 'n:story:2026-12-30:all' }], repair, restart]);
  w.state.runs = [w.run('weekly.yml', '2026-12-29T09:00:34Z'), w.run('daily.yml', '2026-12-29T12:40:00Z', 'Daily KMOU Stories (직접)')];
  assert.deepEqual(await json(await w.watch()), { ok: false, missing: ['daily.yml'] }, 'a post by hand does not hide that the clock stopped');
  w.sent.pop();

  w.state.runs = [];
  await w.watch();
  assert.equal(w.sent[1]!.buttons.length, 4, 'both feeds, the repair and the restart');
  // Saturday, January 2nd: the feed still looks for a Sunday menu.
  const saturday = night(undefined, '2027-01-02T13:30:00Z');
  assert.deepEqual(await json(await saturday.watch()), { ok: false, missing: ['weekly.yml', 'daily.yml'] });
  assert.deepEqual(saturday.sent[0]!.buttons.flat().map(button => button.text), ['📤 12/28~1/3 주간 식단표 올리기', '📤 1/3(일) Story 올리기', repair[0]!.text, restart[0]!.text]);

  const muted = night('{"notify":"off"}');
  muted.state.runs = [];
  assert.equal((await json(await muted.watch()) as { ok: boolean }).ok, false);
  assert.equal(muted.sent.length, 0);
  const paused = night('{"posting":{"enabled":false,"pausedOn":"2026-12-20"}}');
  paused.state.runs = [];
  await paused.watch();
  assert.match(paused.sent[0]!.text, /꺼 둔 상태라 빠진 게시물은 없습니다/);
  assert.deepEqual(paused.sent[0]!.buttons, [repair], 'a run would post nothing, but the clock is broken all the same');
  const resting = night('{"posting":{"weeklyDay":"wed"}}');
  resting.state.runs = [w.run('daily.yml', '2026-12-29T13:00:35Z')];
  assert.deepEqual(await json(await resting.watch()), { ok: false, missing: ['weekly.yml'] }, 'the clock stopped, whatever the settings say');
  assert.match(resting.sent[0]!.text, /설정에서 쉬는 날이라 빠진 게시물은 없습니다/);
  assert.deepEqual(resting.sent[0]!.buttons, [repair]);
  // Tuesday, then Sunday: the Daily run tells of a refused token as well.
  for (const [now, messages] of [['2026-12-29T13:30:00Z', 0], ['2027-01-03T13:30:00Z', 1]] as const) {
    const unreachable = night(undefined, now);
    unreachable.state.fail = 'GitHub HTTP 401';
    assert.deepEqual(await json(await unreachable.watch()), { ok: false, missing: [] });
    assert.equal(unreachable.sent.length, messages);
  }
});

test('the nightly check follows the times the operator chose', async () => {
  const night = (posting: object, runs: [string, string][]) => { const w = world(JSON.stringify({ posting }), '2026-12-29T13:30:00Z'); w.state.runs = runs.map(([file, at]) => w.run(file, at)); return w; };
  const check = async (w: ReturnType<typeof world>) => (await (await w.watch()).json() as { missing: string[] }).missing;
  const weekly: [string, string] = ['weekly.yml', '2026-12-29T09:00:34Z'];
  // Moved to 23:00, the run to look for is yesterday's.
  assert.deepEqual(await check(night({ storyTime: '23:00' }, [weekly, ['daily.yml', '2026-12-28T14:00:20Z']])), []);
  const missed = night({ storyTime: '23:00' }, [weekly, ['daily.yml', '2026-12-28T12:00:00Z']]);
  assert.deepEqual(await check(missed), ['daily.yml']);
  assert.match(missed.sent[0]!.text, /- 어제 밤 11시 Story: 실행 기록이 없습니다/);
  assert.deepEqual(datas(missed.sent[0]!), ['n:story:2026-12-29:all', 'm:cron', 's:restart:1']);
  assert.deepEqual(await check(night({ storyTime: '07:00' }, [weekly, ['daily.yml', '2026-12-28T22:00:30Z']])), []);
  // At noon today the Stories were moved to 07:00: nobody had scheduled this morning's run.
  assert.deepEqual(await check(night({ storyTime: '07:00', timesSetAt: '2026-12-29T03:00:00.000Z' }, [weekly])), []);
  assert.deepEqual(await check(night({ storyTime: '20:00', timesSetAt: '2026-12-29T03:00:00.000Z' }, [weekly])), ['daily.yml']);
});

test('a run GitHub never got to is told apart from one that was never asked for', async () => {
  const night = async (change: Partial<WorkflowRun>) => {
    const w = world(undefined, '2026-12-29T13:30:00Z');
    w.state.runs = [w.run('weekly.yml', '2026-12-29T09:00:34Z'), { ...w.run('daily.yml', '2026-12-29T13:00:35Z'), ...change }];
    await w.watch();
    return w.sent[0];
  };
  assert.equal(await night({ status: 'in_progress', conclusion: null }), undefined);
  assert.equal(await night({ conclusion: 'failure' }), undefined, 'a failed run reports itself');
  const queued = await night({ status: 'queued', conclusion: null });
  assert.match(queued!.text, /밤 10시 Story: 아직 대기 중입니다/);
  for (const conclusion of ['cancelled', 'startup_failure']) {
    const { text, buttons } = (await night({ conclusion }))!;
    assert.match(text, /밤 10시 Story: 취소됐습니다[\s\S]*먼저 확인하세요/);
    assert.deepEqual(buttons, [[{ text: '밤 10시 Story 기록 보기', url: 'https://github.com/owner/repo/actions/runs/daily.yml' }]], 'running it again could post twice');
  }
});

test('the secret of the nightly check opens nothing else, and no other secret opens the check', async () => {
  const w = world();
  assert.equal((await w.watch(SECRET)).status, 401);
  assert.equal((await w.watch('')).status, 401);
  assert.equal((await w.watch(WATCH, 'POST')).status, 401);
  assert.equal((await w.post({ message: { message_id: 1, from: { id: OWNER }, chat: { id: OWNER, type: 'private' }, text: '/menu' } }, WATCH)).status, 401);
  const unset = createBot({ owner: OWNER, webhookSecret: SECRET, repo: 'o/r', telegram: {} as never, github: {} as never });
  assert.equal((await unset(new Request('https://bot.test/', { headers: { 'X-Kmou-Watch': '' } }))).status, 401);
  assert.deepEqual(w.calls, []);
});

test('the bot bundles into one file without Node.js modules', async () => {
  const { outputFiles, metafile } = await build({
    entryPoints: [fileURLToPath(new URL('../../../src/bot/main.ts', import.meta.url))], bundle: true, write: false, metafile: true, format: 'esm', platform: 'neutral', logLevel: 'silent', minifyWhitespace: true, legalComments: 'none',
  });
  assert.deepEqual([...new Set(Object.keys(metafile.inputs).filter(path => !path.startsWith('src/')).map(path => /^node_modules\/([^/]+)/.exec(path)?.[1]))].sort(), ['parse5'], 'apart from this repository\'s own code only what reads the school\'s page');
  assert.doesNotMatch(outputFiles[0]!.text, /\bprocess\.|\brequire\(|from "node:/);
});

test('a menu typed for a cell is kept apart from the settings, shown beside the school\'s and given back with one button', async () => {
  const w = world();
  await w.press('f:dormitory:2026-12-30');
  assert.match(w.edited[0]!.text, /^기숙사 12\/30\(수\) 식단\n\n아침\n\(비어 있음\)\n\n점심\n쌀밥\n미역국\n/);
  await w.press('e:menu.dormitory.lunch@2026-12-30');
  assert.match(w.asked[0]!.text, /점심의 메뉴를[\s\S]*지금:\n쌀밥\n미역국\n\n#menu\.dormitory\.lunch@2026-12-30$/, 'what is there now can be copied');
  await w.say('잡곡밥\n 소고기  미역국 \n', w.asked[0]!.text);
  assert.deepEqual(JSON.parse(w.state.menus!), { '2026-12-30': { dormitory: { lunch: ['잡곡밥', '소고기 미역국'] } } });
  assert.equal(w.state.variable, undefined, 'the settings are not touched');
  assert.match(w.sent[0]!.text, /저장했습니다: 점심 2줄[\s\S]*✏️ 점심\n잡곡밥/);
  await w.press('m:meals');
  assert.match(w.edited.at(-1)!.text, /- 12\/30\(수\) 기숙사: 점심/);
  await w.press('f:dormitory:2026-12-30:only');
  assert.deepEqual(JSON.parse(w.state.menus!)['2026-12-30'].dormitory, { breakfast: [], lunch: ['잡곡밥', '소고기 미역국'], dinner: [] }, 'the school\'s site is no longer needed that day');
  w.state.school = undefined;
  await w.press('f:dormitory:2026-12-30');
  assert.doesNotMatch(w.edited.at(-1)!.text, /읽지 못했습니다/);
  await w.press('f:dormitory:2026-12-30:undo:lunch');
  assert.match(w.edited.at(-1)!.text, /점심\n\(읽지 못함\)[\s\S]*학교 사이트를 지금 읽지 못했습니다/);
  await w.press('f:dormitory:2026-12-30:clear');
  assert.equal(w.state.menus, '{}');
  for (const data of ['f:dormitory:2026-12-20', 'f:snack:2026-12-27', 'f:cafe', 'e:menu.dormitory.western@2026-12-30']) { await w.press(data); assert.match(w.alerts.at(-1)!, /오래된/, data); }
  await w.say('밥', '#menu.dormitory.lunch@2026-12-20');
  assert.match(w.sent.at(-1)!.text, /이미 지난 날/);
  assert.equal(w.state.menus, '{}');
});

test('several days are typed in one message, and one that cannot be read changes nothing', async () => {
  const w = world();
  await w.press('e:menus.snack');
  await w.say('12/30 양식\n돈까스\n치즈돈까스\n12월 31일 정식:\n없음', w.asked[0]!.text);
  assert.deepEqual(JSON.parse(w.state.menus!), { '2026-12-30': { snack: { western: ['돈까스', '치즈돈까스'] } }, '2026-12-31': { snack: { 'set-meal': [] } } });
  const before = w.state.menus;
  for (const [text, why] of [['돈까스', /첫 줄에/], ['2/10 정식\n밥', /이번 주와 다음 주/], ['1/2 정식\n밥', /학식 식단이 없습니다/], ['', /읽은 식단이 없습니다/]] as const) {
    await w.say(text, w.asked[0]!.text);
    assert.match(w.asked.at(-1)!.text, why, text);
    assert.match(w.asked.at(-1)!.text, /아무것도 저장하지 않았습니다/);
  }
  assert.equal(w.state.menus, before);
  await w.press('e:menus.teacher@2026-12-30');
  await w.say('점심\n비빔밥', w.asked.at(-1)!.text);
  assert.deepEqual(JSON.parse(w.state.menus!)['2026-12-30'].teacher, { lunch: ['비빔밥'] });
});

test('the picture of one dish is decided by its name and taken back alone', async () => {
  const w = world();
  await w.press('e:dish.hide');
  await w.say('적도제\n커피차', w.asked[0]!.text);
  assert.deepEqual(w.settings().art.dishes, { 적도제: 'hide', 커피차: 'hide' });
  await w.say('적 도 제', '#dish.food');
  assert.deepEqual(w.settings().art.dishes, { 커피차: 'hide', '적 도 제': 'food' }, 'the same dish spaced differently is one rule');
  await w.say('콩불고기 = 제육볶음', '#dish.as');
  assert.equal(w.settings().art.dishes['콩불고기'], 'as:제육볶음');
  assert.deepEqual(w.photos.at(-1), { url: 'https://example.com/jeyuk-bokkeum.webp', text: '앞으로 콩불고기에는 이 그림이 나옵니다.', buttons: [] });
  await w.say('콩불고기 = 없는음식', '#dish.as');
  assert.match(w.asked.at(-1)!.text, /'없는음식' 그림이 없습니다/);
  await w.press('m:dishes');
  const undo = datas(w.edited.at(-1)!).find(data => data.startsWith('g:undo:0:'))!;
  await w.press(undo);
  assert.deepEqual(Object.keys(w.settings().art.dishes), ['적 도 제', '콩불고기']);
  await w.press(undo);
  assert.match(w.alerts.at(-1)!, /오래된/, 'the numbers have moved since');
  await w.press('m:changes');
  assert.match(w.edited.at(-1)!.text, /메뉴별 그림: 2개 정함 \(기본값: 자동\)/);
});

test('the text below the weekly posts, the title of an image and the models that read menus are changed by an answer', async () => {
  const w = world();
  await w.say('방학 잘 보내세요!\n\n다음 학기에 만나요', '#caption.note');
  await w.say('해양대학교 학식 맛집', '#caption.tags.snack');
  assert.deepEqual([w.settings().caption.note, w.settings().caption.tags.snack], ['방학 잘 보내세요!\n\n다음 학기에 만나요', '#해양대학교 #학식 #맛집']);
  await w.say('', '#caption.note');
  assert.equal(w.settings().caption.note, '방학 잘 보내세요!\n\n다음 학기에 만나요', 'a sticker clears nothing');
  await w.say('학생식당', '#snack.name');
  assert.equal(w.settings().restaurants.snack.name, '학생식당');
  await w.say('아주 긴 식당 이름', '#snack.name');
  assert.match(w.asked.at(-1)!.text, /6자까지/);
  await w.say('gemma-4-26b-a4b-it', '#ai.reader');
  assert.equal(w.settings().art.reader, '@cf/google/gemma-4-26b-a4b-it');
  await w.say('gpt-9', '#ai.judge');
  assert.match(w.asked.at(-1)!.text, /Cloudflare에 없는 모델입니다: gpt-9/);
  await w.press('c:ai:default');
  assert.equal(w.settings().art.reader, parseSettings(undefined).settings.art.reader);
});

test('the operator can check everything, run the code check again and have the schedule put back', async () => {
  const w = world('{"posting":{"storyTime":"21:00"}}');
  await w.press('m:health');
  assert.match(w.edited[0]!.text, /✅ 주간 피드 예약: 매일 오후 6시\n⚠️ Story 예약: 밤 10시인데 설정은 밤 9시입니다/);
  await w.press('v:check'); await w.press('v:ci');
  assert.deepEqual(w.posted, [['check.yml', {}], ['ci.yml', {}]]);
  await w.press('m:cron');
  const go = datas(w.edited.at(-1)!).find(data => data.startsWith('v:cron:'))!;
  await w.press(go);
  assert.deepEqual(w.moved, ['restore weekly.yml 18:00 {"restaurant":"all","preview":"false","force":"false"}', 'restore daily.yml 21:00 {"preview":"false"}']);
  assert.match(w.edited.at(-1)!.text, /✅ Story 예약: 매일 밤 9시/);
  await w.press('v:cron:1');
  assert.equal(w.moved.length, 2, 'an old confirmation repairs nothing');
  const keyless = world(undefined, undefined, false);
  await keyless.press('m:health');
  assert.ok(!datas(keyless.edited[0]!).includes('m:cron'));
});

test('a run that never began is started late once the operator allows it, and only that day\'s', async () => {
  const night = (settings: object, now = '2026-12-29T13:30:00Z') => { const w = world(JSON.stringify({ restartMissed: true, ...settings }), now); w.state.runs = [w.run('weekly.yml', '2026-12-29T09:00:34Z')]; return w; };
  const w = night({});
  await w.watch();
  assert.deepEqual(w.posted, [['daily.yml', { preview: 'false' }]], 'as the clock would have: the settings still decide what is posted');
  assert.equal(w.sent.length, 1);
  assert.match(w.sent[0]!.text, /^⚠️ 예약된 실행이 시작되지 않아 봇이 대신 시작했습니다: 밤 10시 Story/);
  const paused = night({ posting: { enabled: false } });
  await paused.watch();
  assert.deepEqual(paused.posted, []);
  const yesterday = night({ posting: { storyTime: '23:00' } });
  await yesterday.watch();
  assert.deepEqual(yesterday.posted, [], 'tonight\'s own run is still to come');
  const off = world(undefined, '2026-12-29T13:30:00Z'); off.state.runs = [];
  await off.watch();
  assert.deepEqual(off.posted, [], 'nothing starts by itself unless it was allowed');
});

test('the automatic reload can be told to the bot and stays when the balance is corrected', async () => {
  const w = world();
  w.state.credit = JSON.stringify({ won: 6_000, on: '2026-12-29', usd: 1.2458 });
  await w.say('1,000원 10,000원', '#reload');
  assert.deepEqual(JSON.parse(w.state.credit!).reload, { below: 1_000, add: 10_000 });
  await w.say('5000', '#credit');
  assert.deepEqual(JSON.parse(w.state.credit!), { won: 5_000, on: '2026-12-29', usd: 1.2458, reload: { below: 1_000, add: 10_000 } });
  await w.say('없음', '#reload');
  assert.match(w.sent.at(-1)!.text, /자동 충전은 없는 것으로 셉니다/);
  await w.say('많이', '#reload');
  assert.match(w.asked.at(-1)!.text, /금액을 읽지 못했습니다/);
});
