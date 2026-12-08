import assert from 'node:assert/strict';
import { test } from 'node:test';
import { storySummary } from '../../../../src/services/story/summary.js';

test('the Actions summary distinguishes empty menus, failed stages and post-publish warnings', () => {
  const summary = storySummary([
    { mode: 'today_teacher_full', targetDate: '2026-10-05', status: 'published', emptyMenu: true },
    { mode: 'today_snack', targetDate: '2026-10-05', status: 'failed', stage: 'fetch', error: '<error>|\nHTTP 503' },
    { mode: 'today_badaro_full', targetDate: '2026-10-05', status: 'published', mediaId: 'm1', warning: '게시 성공 (m1), 확인 실패' },
  ]);
  assert.match(summary, /정상 조회: 등록된 식단 없음 안내/);
  assert.match(summary, /fetch: &lt;error&gt;&#124; HTTP 503/);
  assert.match(summary, /published \(경고\)/);
  assert.match(summary, /실패한 식당만/);
});
