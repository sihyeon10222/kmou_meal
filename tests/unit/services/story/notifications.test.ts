import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notifyPainting, paintingNotice, paintingNoticeNeeded } from '../../../../src/services/story/notifications.js';
import type { PainterSummary } from '../../../../src/services/story/food-painter.js';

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
