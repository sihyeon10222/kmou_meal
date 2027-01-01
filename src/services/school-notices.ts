import { GitHubIssues, OPERATOR } from '../clients/github/issues.js';
import { fetchNotices, NOTICE_BOARDS, SITE, type Notice, type NoticeBoard } from '../clients/kmou/notices.js';
import { addDays, shortDate, seoulDate } from '../domain/dates.js';
import type { Upkeep } from '../domain/publishing.js';
import { safeError } from '../utils/safe-error.js';

const ISSUE_TITLE = 'KMOU 식당 공지 알림';
const ISSUE_BODY = '학교 게시판(생협, 학생생활관, 승선생활관)에 식당 운영에 관한 새 공지가 올라오면 댓글로 알립니다. 이미지의 위치·시간·쉬는 끼니는 저절로 바뀌지 않습니다. 텔레그램 봇의 식당 정보에서 바꿉니다. 알림을 받으려면 이 이슈를 구독하세요.';
/** A notice older than this is no news: the first run after a change here would tell of a whole page of them. */
const NEW_DAYS = 14;
/** What the restaurants' notices are called. `매장` stands for all shops of the cooperative, the restaurants among them. */
const ABOUT_MEALS = /(식당|식단|급식|배식|식사|조식|중식|석식|스낵|아침밥)/u, SHOPS = /매장/u;
const NO_CHANGE = /(설문|야식|식단표|모집|채용|입찰)/u;

/** Whether a notice may change where, when or what is served. Its text is mostly a picture, so only the title can tell. */
export const concernsMeals = ({ title }: Pick<Notice, 'title'>, board: Pick<NoticeBoard, 'name'>): boolean =>
  (ABOUT_MEALS.test(title) || (board.name === '생협' && SHOPS.test(title))) && !NO_CHANGE.test(title);

/**
 * Runs once in every real Daily run. The hours and places on the images are the operator's, and the school announces
 * their changes only on these boards. Never rejects; a board that is down answers again tomorrow.
 */
export async function watchSchoolNotices(env: NodeJS.ProcessEnv = process.env, today = seoulDate(), read: typeof fetchNotices = fetchNotices): Promise<Upkeep | undefined> {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo } = env;
  if (!token || !repo) return undefined;
  const news = (await Promise.all(NOTICE_BOARDS.map(async board => {
    try {
      const notices = await read(board), unique = [...new Map(notices.map(notice => [notice.id, notice])).values()];
      return unique.filter(notice => notice.date >= addDays(today, -NEW_DAYS) && concernsMeals(notice, board))
        .map(({ id, title, date, url }) => ({ key: id, line: `📢 ${board.name} 새 공지 (${shortDate(date)}): ${title}\n${url}` }));
    } catch (error) {
      console.warn(`공지를 확인하지 못했습니다: ${safeError(error, env)}`);
      // One that is only down answers again tomorrow; one that looks different would keep every later notice a secret.
      return /형식이 바뀌었습니다/.test(safeError(error, env)) ? [{ key: `${board.name}:${today.slice(0, 7)}`, line: `⚠️ ${safeError(error, env)} 그동안은 식당 공지를 알리지 못하니, 학기 초와 방학 전에 공지를 직접 확인해 주세요: ${SITE}${board.path} 이 알림은 봇의 알림 화면에서 끌 수 있습니다.` }] : [];
    }
  }))).flat();
  if (!news.length) return undefined;
  let fresh = news;
  try {
    const issues = new GitHubIssues(repo, token), marker = ({ key }: { key: string }) => `<!-- kmou-notice:${key} -->`;
    const number = await issues.findOrCreate(ISSUE_TITLE, ISSUE_BODY, [OPERATOR]);
    fresh = [];
    for (const item of news) if (!await issues.hasComment(number, marker(item))) fresh.push(item);
    if (fresh.length) await issues.comment(number, `${fresh.map(marker).join('')}\n@${OPERATOR}\n${fresh.map(({ line }) => `- ${line.replace('\n', ' ')}`).join('\n')}`);
  } catch (error) { console.warn(`식당 공지 알림을 보내지 못했습니다: ${safeError(error, env)}`); }
  if (!fresh.length) return undefined;
  return { line: [...fresh.map(({ line }) => line), "식당 시간이나 장소가 바뀌면 '식당 정보'에서 날짜를 정해 미리 바꿔 두세요."].join('\n\n'), fresh: true, opens: 'info', topic: 'notices' };
}
