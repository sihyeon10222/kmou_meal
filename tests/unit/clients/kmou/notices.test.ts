import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NOTICE_BOARDS, parseNotices } from '../../../../src/clients/kmou/notices.js';

const [coop] = NOTICE_BOARDS;
/** A row as the school's boards write it; a pinned notice has an image where the number stands. */
const row = (id: string, title: string, date: string) => `<tr><td class="BD_tm_none">255</td><td class="ta_l"><a href="/coop/na/ntt/selectNttInfo.do?nttSn=${id}&mi=1230&currPage=1">
  ${title}</a></td><td>소비자생활협동조합</td> <td>${date}</td><td>3</td></tr>`;

test('a board lists its notices with a link that lasts', () => {
  const html = `<table><thead><tr><th>번호</th><th>제목</th></tr></thead><tbody>${row('10383136', '조식 운영 장소 변경 안내(2027. 1. 4.(월) ~ )', '2026.12.30')}${row('10382790', '매장  운영 시간 안내', ' 2026.12.17 ')}</tbody></table>`;
  assert.deepEqual(parseNotices(html, coop), [
    { id: '10383136', title: '조식 운영 장소 변경 안내(2027. 1. 4.(월) ~ )', date: '2026-12-30', url: 'https://www.kmou.ac.kr/coop/na/ntt/selectNttInfo.do?nttSn=10383136&mi=1230' },
    { id: '10382790', title: '매장 운영 시간 안내', date: '2026-12-17', url: 'https://www.kmou.ac.kr/coop/na/ntt/selectNttInfo.do?nttSn=10382790&mi=1230' },
  ]);
});

test('a page without a single notice is a changed page, not a quiet board', () => {
  for (const html of ['', '<table><tr><td>점검 중입니다</td></tr></table>', row('10383136', '안내', '12월 30일')]) assert.throws(() => parseNotices(html, coop), /생협 공지 목록의 형식이 바뀌었습니다/);
});
