import { attribute, elementsBelow, parseHtml, textOf } from '../../utils/html.js';
import { fetchMenuText } from './transport.js';

export const SITE = 'https://www.kmou.ac.kr';
/** The notice boards of whoever runs the four restaurants. The cooperative's is about its shops alone, the others about a whole residence. */
export const NOTICE_BOARDS = [
  { name: '생협', path: '/coop/na/ntt/selectNttList.do?mi=1230&bbsId=11435' },
  { name: '학생생활관', path: '/dorm/na/ntt/selectNttList.do?mi=2519&bbsId=11017' },
  { name: '승선생활관', path: '/badaro/na/ntt/selectNttList.do?mi=4366&bbsId=10003004' },
] as const;
export type NoticeBoard = typeof NOTICE_BOARDS[number];
export interface Notice { id: string; title: string; date: string; url: string }

/** The notices on the first page of a board. A page without any is not one this can read, since every board has some. */
export function parseNotices(html: string, board: NoticeBoard): Notice[] {
  const notices = elementsBelow(parseHtml(html), 'tr').flatMap(row => {
    const link = elementsBelow(row, 'a').find(a => /selectNttInfo\.do/.test(attribute(a, 'href') ?? ''));
    const id = /[?&]nttSn=(\d+)/.exec((link && attribute(link, 'href')) ?? '')?.[1];
    const date = elementsBelow(row, 'td').map(cell => /^\s*(\d{4})\.(\d{2})\.(\d{2})\.?\s*$/.exec(textOf(cell))).find(match => match);
    const title = link && textOf(link).replace(/\s+/gu, ' ').trim(), page = new URL(board.path, SITE);
    if (!id || !date || !title) return [];
    return [{ id, title, date: `${date[1]}-${date[2]}-${date[3]}`, url: `${SITE}${page.pathname.replace('selectNttList', 'selectNttInfo')}?nttSn=${id}&mi=${page.searchParams.get('mi')}` }];
  });
  if (!notices.length) throw new Error(`${board.name} 공지 목록의 형식이 바뀌었습니다.`);
  return notices;
}

/** The boards answer 404 with their page. Two attempts at most: nothing that is posted waits for them. */
export const fetchNotices = async (board: NoticeBoard): Promise<Notice[]> =>
  parseNotices(await fetchMenuText(`${SITE}${board.path}`, { headers: { Accept: 'text/html' } }, `${board.name} 공지`, { attempts: 2, acceptStatus: [404] }), board);
