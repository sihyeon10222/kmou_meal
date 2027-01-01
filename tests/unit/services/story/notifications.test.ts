import assert from 'node:assert/strict';
import { test } from 'node:test';
import { artFailureLine, artFailureNotice, artFailures, budgetLine, notifyArtFailures, notifyPainting, paintingNotice, paintingNoticeNeeded } from '../../../../src/services/story/notifications.js';
import type { PainterSummary } from '../../../../src/services/story/food-painter.js';
import type { RunResult } from '../../../../src/services/story/run.js';

const drew: PainterSummary = {
  images: 2, usd: 0.07, budget: 2.9, drawn: [{ name: '낙지연포탕', usd: 0.035 }, { name: '반반|통닭', usd: 0.035 }],
  month: { month: '2026-12', usd: 0.9071, images: 15 },
};
const env = { GITHUB_TOKEN: 'token', GITHUB_REPOSITORY: 'owner/repo', GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '1' };

test('the notice names each drawn dish with its cost and the month left in the budget', () => {
  const notice = paintingNotice(drew, { preview: false, url: 'https://github.com/owner/repo/actions/runs/42' });
  assert.match(notice, /^@sihyeon10222 Gemini API로 음식 그림 2장을 새로 그렸습니다\./);
  assert.match(notice, /\| 낙지연포탕 \| \$0\.0350 \|/);
  assert.match(notice, /\| 반반&#124;통닭 \| \$0\.0350 \|/);
  assert.match(notice, /- 이번 실행: 2장 \$0\.0700/);
  assert.match(notice, /- 이번 달\(2026-12\): 15장 \$0\.9071 \/ 예산 \$2\.9000 \(잔액 \$1\.9929\)/);
  assert.match(notice, /actions\/runs\/42/);
  assert.match(paintingNotice(drew, { preview: true }), /\(미리보기 실행\)/);
});

test('a budget stop is reported even when nothing was drawn, and quiet runs send nothing', () => {
  const stopped: PainterSummary = { images: 0, usd: 0, budget: 2.9, drawn: [], stopped: 'monthly-budget', month: { month: '2026-12', usd: 2.88, images: 77 } };
  assert.ok(paintingNoticeNeeded(stopped));
  assert.match(paintingNotice(stopped, { preview: false }), /예산 한도 때문에 .*그리지 못했습니다[\s\S]*월 예산을 넘지 않도록 멈췄습니다/);
  assert.ok(!paintingNoticeNeeded({ images: 0, usd: 0, budget: 2.9, drawn: [] }));
  assert.ok(!paintingNoticeNeeded({ images: 0, usd: 0, budget: 2.9, drawn: [], stopped: 'per-run' }));
});

test('the notice is one comment on the cost issue, and a retried notice does not repeat it', async t => {
  const comments: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    if (init?.method === 'POST' && path.endsWith('/comments')) {
      comments.push((JSON.parse(String(init.body)) as { body: string }).body);
      return Response.json({});
    }
    if (path.endsWith('/comments')) return Response.json(comments.map(body => ({ body })));
    return Response.json([{ number: 7, title: 'KMOU Gemini 그림 비용 알림' }]);
  });
  await notifyPainting(drew, false, env);
  await notifyPainting(drew, false, env);
  assert.equal(comments.length, 1);
  assert.match(comments[0]!, /kmou-gemini-painting:42-1/);
  await notifyPainting({ images: 0, usd: 0, budget: 2.9, drawn: [] }, false, { ...env, GITHUB_RUN_ID: '43' });
  await notifyPainting(drew, false, { GITHUB_REPOSITORY: 'owner/repo' });
  assert.equal(comments.length, 1, 'no comment without spending or without a token');
});

test('a spent budget is news once a month for each limit, not after every later run', async t => {
  const comments: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { comments.push((JSON.parse(String(init.body)) as { body: string }).body); return Response.json({}); }
    return Response.json(String(url).includes('/comments') ? comments.map(body => ({ body })) : [{ number: 7, title: 'KMOU Gemini 그림 비용 알림' }]);
  });
  const stopped: PainterSummary = { images: 0, usd: 0, budget: 2.9, drawn: [], stopped: 'monthly-budget' };
  const run = (painter: PainterSummary, id: string, today: string, preview = false) => notifyPainting(painter, preview, { ...env, GITHUB_RUN_ID: id }, today);
  assert.equal(await run({ ...stopped, budget: 0 }, '0', '2026-12-09'), false, 'a budget of nothing was the operator\'s choice');
  assert.equal(comments.length, 0);
  assert.equal(await run(drew, '1', '2026-12-10'), false, 'drawing alone does not use the budget up');
  assert.equal(await run({ ...drew, stopped: 'monthly-budget' }, '2', '2026-12-20'), true);
  assert.equal(await run(stopped, '3', '2026-12-21'), false);
  assert.equal(comments.length, 2);
  assert.equal(await run({ ...drew, stopped: 'monthly-budget' }, '5', '2026-12-23'), false, 'what was paid for is still written down');
  assert.equal(comments.length, 3);
  assert.equal(await run({ ...stopped, stopped: 'spend-cap' }, '6', '2026-12-24'), true, 'another limit needs another remedy');
  assert.equal(await run({ ...stopped, budget: 5 }, '7', '2026-12-28'), true, 'raised, and spent again');
  assert.equal(await run({ ...stopped, budget: 5 }, '8', '2026-12-29'), false);
  assert.equal(await run(stopped, '9', '2027-01-29', true), false);
  assert.equal(await run(stopped, '10', '2027-01-30'), true, 'a preview reaches no one on Telegram, so it does not use the news up');
  assert.match(budgetLine({ ...stopped, stopped: 'no-credit' })!, /선불 잔고가 바닥나.*aistudio\.google\.com\/billing/);
  assert.match(budgetLine(stopped)!, /예산을 다 써서.*\/menu/);
  assert.equal(budgetLine({ ...stopped, stopped: 'per-run' }), undefined);
});

const story = (art: Partial<NonNullable<RunResult['art']>>, mode: RunResult['mode'] = 'today_teacher_full'): RunResult => ({
  mode, targetDate: '2026-12-21', status: 'published', art: { status: 'applied', selectionCalls: 1, imageCalls: 0, cacheHits: 0, ...art },
});
const rejected = story({
  imageError: 'Cloudflare AI 음식 설명 요청 실패 (HTTP 401; model @cf/openai/gpt-oss-120b; code 10000)',
  cloudflareError: { operation: '음식 설명', model: '@cf/openai/gpt-oss-120b', status: 401, codes: [10000], responseBody: '{}' },
});

test('an AI failure is sorted by what the operator has to do; limits, missing pictures and rested days are not failures', () => {
  const kinds = (...results: RunResult[]) => artFailures(results).map(failure => failure.kind);
  assert.deepEqual(artFailures([rejected]).map(({ kind, story: name }) => [kind, name]), [['cloudflare-auth', '12/21 교직원 식당 식단']]);
  for (const change of [{ status: 410, codes: [5028] }, { status: 400, codes: [5007] }, { status: 403, codes: [5035] }]) {
    const gone = { ...rejected, art: { ...rejected.art!, cloudflareError: { ...rejected.art!.cloudflareError!, ...change } } };
    assert.equal(artFailures([gone])[0]!.kind, 'cloudflare-model', 'another key would not help');
  }
  assert.deepEqual(kinds(
    story({ imageError: 'Gemini 그림 요청 실패 (HTTP 403): denied' }),
    story({ imageError: 'Gemini 그림 요청 실패 (HTTP 400, gemini-nano-banana-3): API key not valid. Please pass a valid API key.' }),
    story({ imageError: 'Gemini 그림 요청 실패 (HTTP 404, gemini-nano-banana-3): models/gemini-nano-banana-3 is not found for API version v1beta' }),
    story({ missing: [{ meal: 'lunch', items: ['순대전골'], reason: 'missing-cloudflare-config' }] }),
    story({ imageError: 'CLOUDFLARE_ACCOUNT_ID 형식이 잘못되었습니다.' }),
    story({ imageError: 'Gemini 그림 요청 실패 (HTTP 503): overloaded' }),
    story({ status: 'failed', reason: '음식 그림의 배경 분리 또는 가장자리 검증에 실패했습니다.' }),
  ), ['gemini-auth', 'gemini-auth', 'gemini-model', 'config', 'config', 'other', 'other']);
  assert.deepEqual(kinds(
    story({}), story({ status: 'skipped', reason: 'no-menu' }),
    story({ missing: [{ meal: 'lunch', items: ['순대전골'], reason: 'image-budget' }, { meal: 'dinner', items: ['탕'], reason: 'not-in-library' }] }),
    { mode: 'today_snack', targetDate: '2026-12-23', status: 'skipped', vacation: '학기' },
  ), []);
});

test('the failure notice names the Story, the error and the secret to replace', () => {
  const notice = artFailureNotice(artFailures([rejected]), 'https://github.com/owner/repo/actions/runs/42');
  assert.match(notice, /^@sihyeon10222 /);
  assert.match(notice, /\| 12\/21 교직원 식당 식단 \| .*HTTP 401; model @cf\/openai\/gpt-oss-120b; code 10000\)` \|/);
  assert.deepEqual(notice.replace(/`[^`]*`/g, '').match(/@\S+/g), ['@sihyeon10222'], 'only the operator is mentioned');
  const odd = artFailureNotice([{ kind: 'other', story: '12/21 학식', error: 'a|b `@someone`\nnext' }]);
  assert.ok(odd.includes("| 12/21 학식 | `a\\|b '@someone' next` |"));
  assert.match(notice, /`CLOUDFLARE_API_TOKEN`/);
  assert.doesNotMatch(notice, /GEMINI_API_KEY/);
  assert.match(artFailureLine(artFailures([rejected])), /^⚠️ 음식 그림 AI 실패: 12\/21 교직원 식당 식단 \(.*HTTP 401.*CLOUDFLARE_API_TOKEN/);
  assert.match(notice, /actions\/runs\/42/);
});

test('a failure that lasts is reported once a week, while a new kind of failure is reported at once', async t => {
  const comments: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    if (init?.method === 'POST' && path.endsWith('/comments')) {
      comments.push((JSON.parse(String(init.body)) as { body: string }).body);
      return Response.json({});
    }
    if (path.endsWith('/comments')) return Response.json(comments.map(body => ({ body })));
    return Response.json([{ number: 9, title: 'KMOU 음식 그림 오류 알림' }]);
  });
  const failures = artFailures([rejected]);
  assert.equal(await notifyArtFailures(failures, '2027-03-02', env), true);
  assert.equal(await notifyArtFailures(failures, '2027-03-03', { ...env, GITHUB_RUN_ID: '43' }), false);
  assert.equal(comments.length, 1);
  await notifyArtFailures([...failures, ...artFailures([story({ imageError: 'Gemini 그림 요청 실패 (HTTP 403): denied' })])], '2027-03-04', env);
  assert.equal(comments.length, 2);
  assert.match(comments[1]!, /GEMINI_API_KEY/);
  assert.doesNotMatch(comments[1]!, /CLOUDFLARE_API_TOKEN/, 'the failure already reported this week is left out');
  await notifyArtFailures(failures, '2027-03-09', env);
  assert.equal(comments.length, 3, 'the next week reminds again');
  await notifyArtFailures([], '2027-03-16', env);
  await notifyArtFailures(failures, '2027-03-16', { GITHUB_REPOSITORY: 'owner/repo' });
  assert.equal(comments.length, 3);
});
