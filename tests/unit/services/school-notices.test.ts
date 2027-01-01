import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Notice, NoticeBoard } from '../../../src/clients/kmou/notices.js';
import { concernsMeals, watchSchoolNotices } from '../../../src/services/school-notices.js';

test('only a notice that may change what the images say is news', () => {
  const coop = (title: string) => concernsMeals({ title }, { name: '생협' }), dorm = (title: string) => concernsMeals({ title }, { name: '학생생활관' });
  for (const title of ['소비자생활협동조합 조식 운영 장소 변경 안내(2027. 1. 4.(월) ~ )', '소비자생활협동조합 매장 운영시간 단축 및 휴무 안내(2026. 12. 31.~2027. 1. 1.)', '소비자생활협동조합 매장 추석연휴 운영시간 변경 안내', '스낵코너 휴점 안내']) assert.ok(coop(title), title);
  for (const title of ['2026 천원의 아침밥 사업 만족도 설문조사 안내', '해양인문사회과학대학관카페 토요일 휴뮤 안내', '7월 5주차 교직원 식당 식단표입니다']) assert.ok(!coop(title), title);
  assert.ok(dorm('아라관 식당 운영시간 변경 안내'));
  for (const title of ['2026학년도 2학기 기말시험 야식사업 안내(선착순 마감)', '2026학년도 2학기 학생생활관 퇴사 안내', '학생생활관 매장 안내']) assert.ok(!dorm(title), title);
});

test('a new notice is told once with its link, an old or pinned one is not told again', async t => {
  const comments: string[] = [];
  let refuse = false;
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') { if (refuse) return new Response(null, { status: 403 }); comments.push((JSON.parse(String(init.body)) as { body: string }).body); return Response.json({}); }
    return Response.json(new URL(url).pathname.endsWith('/comments') ? comments.map(body => ({ body })) : [{ number: 9, title: 'KMOU 식당 공지 알림' }]);
  });
  const warnings = t.mock.method(console, 'warn', () => {});
  const env = { GITHUB_TOKEN: 'token', GITHUB_REPOSITORY: 'owner/repo' }, today = '2026-12-30';
  const notice = (id: string, title: string, date = '2026-12-30'): Notice => ({ id, title, date, url: `https://www.kmou.ac.kr/coop/${id}` });
  const watch = (coop: Notice[] | Error, day = today) => watchSchoolNotices(env, day, async (board: NoticeBoard) => { if (board.name !== '생협') return []; if (coop instanceof Error) throw coop; return coop; });
  const moved = notice('1', '조식 운영 장소 변경 안내');
  const told = await watch([moved, moved, notice('2', '매장 운영 시간 안내', '2026-12-10'), notice('3', '카페 휴무 안내')]);
  assert.deepEqual([told?.fresh, told?.opens, comments.length], [true, 'info', 1]);
  assert.match(told!.line, /^📢 생협 새 공지 \(12\/30\): 조식 운영 장소 변경 안내\nhttps:\/\/www\.kmou\.ac\.kr\/coop\/1\n\n식당 시간이나 장소가 바뀌면/);
  assert.match(comments[0]!, /^<!-- kmou-notice:1 -->\n@sihyeon10222\n- 📢/);
  assert.equal(await watch([moved], '2026-12-31'), undefined);

  assert.equal(await watch(new Error('생협 공지 실패: HTTP 503')), undefined, 'it answers again tomorrow');
  const changed = new Error('생협 공지 목록의 형식이 바뀌었습니다.');
  assert.match((await watch(changed))!.line, /형식이 바뀌었습니다\. 그동안은[\s\S]*selectNttList\.do\?mi=1230/);
  assert.equal(await watch(changed, '2026-12-31'), undefined, 'once a month');
  assert.ok(await watch(changed, '2027-01-01'));
  assert.equal(warnings.mock.callCount(), 4);
  refuse = true;
  assert.equal((await watch([notice('4', '학생식당 휴무 안내')]))?.fresh, true, 'what GitHub would not take goes to Telegram');
  assert.equal(await watchSchoolNotices({}, today, () => assert.fail('nothing is read')), undefined);
});
