import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { ModelPageError, parseLifetimes, parsePrices, type ModelGuide } from '../../../src/clients/google/picture-models.js';
import type { ModelLifetime, PictureModel } from '../../../src/domain/picture-model.js';
import { DEFAULT_SETTINGS, type Settings } from '../../../src/domain/settings.js';
import { modelNews, watchPictureModels } from '../../../src/services/picture-models.js';

const page = (name: string) => readFile(new URL(`../../fixtures/google/${name}.md`, import.meta.url), 'utf8');
const current = 'gemini-nano-banana-3', today = '2027-06-01';
const next: PictureModel = { id: 'gemini-nano-banana-4', rates: { input: 2, text: 10, image: 40 }, picture: 0.0448 };
const now: ModelGuide = { models: parsePrices(await page('pricing')), lifetimes: parseLifetimes(await page('deprecations')) };
const guide = (models: readonly PictureModel[], lifetimes: Record<string, ModelLifetime> = {}): ModelGuide => ({ models: [...now.models, ...models], lifetimes: new Map([...now.lifetimes!, ...Object.entries(lifetimes)]) });

test('the models of today are no news; a new one is, with both prices', () => {
  assert.deepEqual(modelNews(current, now, '2026-12-30'), []);
  const [news, ...rest] = modelNews(current, guide([next]), today);
  assert.deepEqual([news!.key, rest], ['new:gemini-nano-banana-4', []]);
  assert.match(news!.line, /`gemini-nano-banana-4` \(한 장 약 75원\)\. 지금 모델은 `gemini-nano-banana-3` \(한 장 약 56원\)/);
  assert.deepEqual(modelNews(next.id, guide([next]), today), [], 'the one in use is not offered');
  const worded = modelNews(current, guide([], { 'gemini-nano-banana-4': {}, 'gemini-5-neon': {} }), today);
  assert.deepEqual(worded.map(({ key }) => key), ['new:gemini-nano-banana-4'], 'a price in new words does not hide it');
  assert.match(worded[0]!.line, /Google 가격표에서 확인하세요/);
});

test('the end of the model in use is told when it is announced and again shortly before', () => {
  const ending = (day: string) => modelNews(current, guide([], { [current]: { shutdown: '2027-12-08', replacement: 'gemini-3.1-flash-lite-image' } }), day);
  assert.deepEqual(['2027-06-01', '2027-11-23', '2027-11-24', '2027-12-20'].map(day => ending(day).map(({ key }) => key.split(':')[0])), [['end'], ['end'], ['soon'], ['soon']]);
  assert.match(ending(today)[0]!.line, /2027년 12월 8일에 종료될 예정입니다.*후속 모델은 `gemini-3.1-flash-lite-image` \(한 장 약 51원\)/);
  assert.match(ending('2027-12-20')[0]!.line, /종료됐습니다/);
  assert.deepEqual(modelNews('gemini-3.1-flash-image', now, today).map(({ key }) => key), ['replaced:gemini-3.1-flash-image:gemini-nano-banana-3']);
  assert.deepEqual(modelNews('gemini-typo', now, today).map(({ key }) => key), ['gone:gemini-typo']);
});

test('each piece of news is told once, and a page that changed once a month', async t => {
  const comments: string[] = [];
  let refuse = false;
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url);
    if (init?.method === 'POST') { if (refuse) return new Response(null, { status: 403 }); comments.push((JSON.parse(String(init.body)) as { body: string }).body); return Response.json({}); }
    return Response.json(pathname.endsWith('/comments') ? comments.map(body => ({ body })) : [{ number: 9, title: 'KMOU 그림 모델 알림' }]);
  });
  t.mock.method(console, 'warn', () => {});
  const env = { GITHUB_TOKEN: 'token', GITHUB_REPOSITORY: 'owner/repo', GEMINI_API_KEY: 'key' };
  const watch = (read: () => Promise<ModelGuide>, day = today, settings: Settings = DEFAULT_SETTINGS) => watchPictureModels(settings, read, env, day);
  assert.equal(await watch(async () => now), undefined);
  const told = await watch(async () => guide([next]));
  assert.deepEqual([told?.fresh, told?.opens, comments.length], [true, 'model', 1]);
  assert.match(comments[0]!, /^<!-- kmou-picture-model:new:gemini-nano-banana-4 -->\n@sihyeon10222\n- 🆕/);
  assert.equal(await watch(async () => guide([next]), '2027-06-02'), undefined);

  const down = async () => { throw new ModelPageError('HTTP 503', false); }, changed = async () => { throw new ModelPageError('형식이 바뀌었습니다', true); };
  assert.equal(await watch(down), undefined, 'it answers again tomorrow');
  assert.match((await watch(changed))!.line, /형식이 바뀌었습니다\. .*직접 확인/);
  assert.equal(await watch(changed, '2027-06-30'), undefined);
  assert.ok(await watch(changed, '2027-07-01'));
  assert.match((await watch(async () => ({ models: [...now.models, { ...next, id: 'gemini-nano-banana-5' }], lifetimesError: new ModelPageError('없음', true) }), '2027-08-01'))!.line, /nano-banana-5[\s\S]*종료 일정을 확인하지 못하고/, 'half of the news is still news');

  refuse = true;
  assert.equal((await watch(async () => guide([{ ...next, id: 'gemini-nano-banana-6' }])))?.fresh, true, 'what GitHub would not take goes to Telegram');
  assert.equal(await watch(() => assert.fail('nothing is read'), today, { ...DEFAULT_SETTINGS, art: { ...DEFAULT_SETTINGS.art, food: 'library' } }), undefined);
  assert.equal(await watchPictureModels(DEFAULT_SETTINGS, () => assert.fail('nothing is read'), { ...env, GEMINI_API_KEY: '' }), undefined);
});
