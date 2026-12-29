import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SETTINGS } from '../../../src/domain/settings.js';
import { pauseNotice, watchPause } from '../../../src/services/pause.js';

const paused = structuredClone(DEFAULT_SETTINGS);
paused.posting.enabled = false;
paused.posting.pausedOn = '2027-01-04';
const env = { GITHUB_TOKEN: 'token', GITHUB_REPOSITORY: 'owner/repo' };
function issues(t: import('node:test').TestContext) {
  const comments: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (String(url).includes('/comments')) {
      if (init?.method === 'POST') { comments.push(JSON.parse(String(init.body)).body); return Response.json({}); }
      return Response.json(comments.map(body => ({ body })));
    }
    return Response.json([{ number: 7, title: 'KMOU 게시 멈춤 알림' }]);
  });
  return comments;
}

test('a pause is reported once a week from the week after it began, and never while posting is on', async t => {
  const comments = issues(t), fine = async () => undefined;
  assert.equal(await watchPause(DEFAULT_SETTINGS, '2027-01-12', async () => assert.fail('켜져 있으면 점검하지 않음'), env), undefined);
  const first = await watchPause(paused, '2027-01-05', fine, env);
  assert.match(first!.line, /1일째/);
  assert.deepEqual([comments.length, first!.fresh], [0, false], 'the operator has only just switched it off');
  assert.equal((await watchPause(paused, '2027-01-12', fine, env))!.fresh, true);
  assert.equal((await watchPause(paused, '2027-01-13', fine, env))!.fresh, false, 'Telegram hears of it as often as GitHub');
  assert.equal(comments.length, 1);
  assert.match(comments[0]!, /@sihyeon10222 자동 게시를 8일째 꺼 두었습니다/);
  await watchPause(paused, '2027-01-18', fine, env);
  assert.equal(comments.length, 2);
});

test('a pause with an end needs no reminder, only word of a broken account', async t => {
  const comments = issues(t), ending = structuredClone(paused);
  ending.posting.resumeOn = '2027-01-25';
  const planned = await watchPause(ending, '2027-01-12', async () => undefined, env);
  assert.deepEqual([comments.length, planned!.fresh], [0, false]);
  assert.match(planned!.line, /1\/25\(월\)부터 저절로 다시 올립니다/);
  assert.equal((await watchPause(ending, '2027-01-13', async () => { throw new Error('Instagram 토큰 만료'); }, env))!.fresh, true);
  assert.match(comments[0]!, /다시 켜기 전에 고쳐야 합니다/);
});

test('an account that breaks during the pause is told at once, and a failing notice never fails the run', async t => {
  const comments = issues(t), broken = async () => { throw new Error('Instagram 토큰 만료'); };
  await watchPause(paused, '2027-01-05', broken, env);
  assert.match(comments[0]!, /다시 켜기 전에 고쳐야 합니다: Instagram 토큰 만료/);
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  t.mock.method(console, 'warn', () => {});
  const untold = await watchPause(paused, '2027-01-12', broken, env);
  assert.match(untold!.line, /⏸️/);
  assert.equal(untold!.fresh, true, 'what GitHub could not be told goes to Telegram');
  assert.match(pauseNotice('', '2027-01-12'), /자동 게시를 꺼 두었습니다/, 'switched off by hand on GitHub, without a date');
});
