import assert from 'node:assert/strict';
import { test } from 'node:test';
import { storySummary } from '../../../../src/services/story/summary.js';

test('the Actions summary distinguishes empty menus, failed stages and post-publish warnings', () => {
  const summary = storySummary([
    { mode: 'today_teacher_full', targetDate: '2026-10-05', status: 'published', emptyMenu: true },
    { mode: 'today_snack', targetDate: '2026-10-05', status: 'failed', stage: 'fetch', error: '<error>|\nHTTP 503' },
    { mode: 'today_badaro_full', targetDate: '2026-10-05', status: 'published', mediaId: 'm1', warning: '게시 성공 (m1), 확인 실패' },
  ]);
  assert.match(summary, /정상 조회: 학교 측 업데이트 전 안내/);
  assert.match(summary, /fetch: &lt;error&gt;&#124; HTTP 503/);
  assert.match(summary, /published \(경고\)/);
  assert.match(summary, /다시 실행하면 아직 올라가지 않은 Story만 올립니다/);
});

test('the Actions summary explains a restaurant without a vacation menu and a failed account check', () => {
  const note = '학기 2026-03-03~2026-06-22, 2026-09-01~2026-12-21 (학사일정)';
  const closed = { mode: 'today_badaro_full', targetDate: '2026-12-28', status: 'skipped', vacation: note } as const;
  const partly = storySummary([{ mode: 'today_dormitory_full', targetDate: '2026-12-28', status: 'published', mediaId: 'm1' }, closed]);
  assert.match(partly, /today_badaro_full \| skipped \| 방학: 올라온 식단이 없어 게시하지 않음/);
  assert.match(partly, /\*\*방학\*\*: 학기 2026-03-03~2026-06-22, 2026-09-01~2026-12-21 \(학사일정\)/);
  assert.doesNotMatch(partly, /점검했습니다/);
  assert.match(storySummary([closed]), /게시할 식당이 없어 Instagram 계정과 Supabase 저장소만 점검했습니다/);
  const broken = storySummary([{ ...closed, status: 'failed', stage: 'health', error: 'Supabase 버킷 조회 실패' }]);
  assert.match(broken, /health: Supabase 버킷 조회 실패/);
});

test('the Actions summary names the dishes the food library lacked', () => {
  const art = { status: 'applied' as const, selectionCalls: 1, imageCalls: 1, cacheHits: 0, selected: [
    { meal: 'lunch' as const, item: '제육볶음', description: '빨간 돼지고기 볶음', source: 'library:jeyuk-bokkeum' },
    { meal: 'dinner' as const, item: '낙지연포탕', description: 'Clear octopus soup', source: 'generated' },
  ] };
  const summary = storySummary([{ mode: 'today_dormitory_full', targetDate: '2026-12-10', status: 'published', mediaId: 'm1', art }]);
  assert.match(summary, /applied \(보관함 1, 새로 그림: 낙지연포탕\)/);
});

test('the Actions summary lists the meals shown without a picture', () => {
  const art = { status: 'applied' as const, selectionCalls: 0, imageCalls: 0, cacheHits: 0,
    selected: [{ meal: 'lunch' as const, item: '제육볶음', description: '빨간 돼지고기 볶음', source: 'library:jeyuk-bokkeum' }],
    missing: [{ meal: 'breakfast' as const, items: ['밥버거', '소시지'], reason: 'not-in-library' as const }] };
  const summary = storySummary([{ mode: 'today_badaro_full', targetDate: '2026-12-10', status: 'published', mediaId: 'm1', art }]);
  assert.match(summary, /applied \(보관함 1, 그림 없음 1\)/);
  assert.match(summary, /보관함에 그림이 없는 끼니\*\*\n- 2026-12-10 today_badaro_full 아침: 밥버거, 소시지 \(not-in-library\)/);
});

test('the Actions summary lists the cells taken for something other than food', () => {
  const art = { status: 'applied' as const, selectionCalls: 0, imageCalls: 0, cacheHits: 0, selected: [], notFood: [{ meal: 'dinner' as const, items: ['개척한마당'] }] };
  const summary = storySummary([{ mode: 'today_badaro_full', targetDate: '2026-12-10', status: 'published', mediaId: 'm1', art }]);
  assert.match(summary, /음식이 아니라고 보고 그림을 넣지 않은 이름\*\*\n- 2026-12-10 today_badaro_full 저녁: 개척한마당/);
  assert.doesNotMatch(summary, /그림 없음|보관함에 그림이 없는/, 'it is no gap in the library');
});
