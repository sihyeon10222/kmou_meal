import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notifyDependencyUpdates, updateNotice, updateProblems } from '../../../src/services/dependency-updates.js';

const now = new Date('2027-08-10T13:00:00Z');
const pull = (number: number, createdAt: string, mergedAt?: string) => ({ number, title: `bump the dependencies group #${number}`, createdAt, ...(mergedAt ? { mergedAt } : {}) });

test('a pull request open for over a week is stuck, and two quarters without a merge is overdue', () => {
  const fresh = updateProblems({ open: [pull(11, '2027-08-05T00:00:00Z')], lastMerged: pull(10, '2027-07-01T00:00:00Z', '2027-07-01T00:05:00Z') }, now);
  assert.deepEqual([fresh.stuck, fresh.overdue], [[], false]);
  const stopped = updateProblems({ open: [pull(11, '2027-07-01T00:00:00Z')], lastMerged: pull(9, '2027-01-01T00:00:00Z', '2027-01-01T00:05:00Z') }, now);
  assert.deepEqual([stopped.stuck.map(item => item.number), stopped.overdue], [[11], true]);
  assert.equal(updateProblems({ open: [] }, now).overdue, false, 'no merge on record is not judged');
  const notice = updateNotice(stopped, 'owner/repo');
  assert.match(notice, /^@sihyeon10222 의존성 자동 업데이트가 멈춰 있습니다\./);
  assert.match(notice, /\[#11\]\(https:\/\/github\.com\/owner\/repo\/pull\/11\).*2027-07-01에 열린 뒤/);
  assert.match(notice, /마지막 병합이 2027-01-01입니다/);
});

test('the operator is mentioned once a month per problem, and never when updates are flowing', async t => {
  const comments: string[] = [];
  let refuse = false;
  let open = [{ number: 11, title: 'bump', created_at: '2027-07-01T00:00:00Z', merged_at: null, user: { login: 'dependabot[bot]' } },
    { number: 12, title: 'mine', created_at: '2027-06-01T00:00:00Z', merged_at: null, user: { login: 'someone' } }];
  const closed = [{ number: 10, title: 'bump', created_at: '2027-04-01T00:00:00Z', merged_at: '2027-04-01T00:05:00Z', user: { login: 'dependabot[bot]' } },
    { number: 8, title: 'closed unmerged', created_at: '2027-05-01T00:00:00Z', merged_at: null, user: { login: 'dependabot[bot]' } }];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/pulls')) return Response.json(url.searchParams.get('state') === 'open' ? open : closed);
    if (init?.method === 'POST') { if (refuse) return new Response(null, { status: 403 }); comments.push((JSON.parse(String(init.body)) as { body: string }).body); return Response.json({}); }
    if (url.pathname.endsWith('/comments')) return Response.json(comments.map(body => ({ body })));
    return Response.json([{ number: 5, title: 'KMOU 의존성 업데이트 알림' }]);
  });
  const env = { GITHUB_TOKEN: 'token', GITHUB_REPOSITORY: 'owner/repo' };
  const first = await notifyDependencyUpdates(env, now);
  assert.deepEqual([first?.stuck.map(item => item.number), first?.overdue, first?.told], [[11], false, true]);
  assert.equal((await notifyDependencyUpdates(env, new Date('2027-08-20T13:00:00Z')))?.told, false);
  assert.equal(comments.length, 1, 'the same month is not reported twice');
  assert.match(comments[0]!, /kmou-dependency-updates:pull-11:2027-08/);
  await notifyDependencyUpdates(env, new Date('2027-11-10T13:00:00Z'));
  assert.equal(comments.length, 2);
  assert.match(comments[1]!, /pull-11:2027-11.*overdue:2027-11/);
  open = [];
  closed.unshift({ number: 13, title: 'bump', created_at: '2027-11-11T00:00:00Z', merged_at: '2027-11-11T00:05:00Z', user: { login: 'dependabot[bot]' } });
  const healthy = await notifyDependencyUpdates(env, new Date('2027-11-12T13:00:00Z'));
  assert.deepEqual([healthy?.stuck, healthy?.overdue, healthy?.told], [[], false, false]);
  assert.equal(await notifyDependencyUpdates({ GITHUB_REPOSITORY: 'owner/repo' }, now), undefined, 'no token: nothing is checked');
  assert.equal(comments.length, 2);
  open = [{ number: 14, title: 'bump', created_at: '2027-11-12T00:00:00Z', merged_at: null, user: { login: 'dependabot[bot]' } }];
  refuse = true;
  t.mock.method(console, 'warn', () => {});
  const untold = await notifyDependencyUpdates(env, new Date('2027-12-10T13:00:00Z'));
  assert.deepEqual([untold?.stuck.length, untold?.told], [1, true], 'what GitHub would not take goes to Telegram');
});
