import { GitHubIssues, OPERATOR } from '../clients/github/issues.js';
import type { MenuNote } from '../domain/menu.js';
import type { Upkeep } from '../domain/publishing.js';
import { safeError } from '../utils/safe-error.js';

const ISSUE_TITLE = 'KMOU 식단 확인 알림';
const ISSUE_BODY = '학교가 같은 날 식단을 두 번 올렸거나 학식에 새 코너를 만들어, 이미지의 식단을 한 번 확인해야 할 때 댓글로 알립니다. 다르면 텔레그램 봇의 식단 고치기에서 고칩니다. 알림을 받으려면 이 이슈를 구독하세요.';

/** Tells each matter once. Never rejects: the Stories are already out. */
export async function watchMenuNotes(found: readonly MenuNote[], env: NodeJS.ProcessEnv = process.env): Promise<Upkeep | undefined> {
  const notes = [...new Map(found.map(note => [note.key, note])).values()];
  if (!notes.length) return undefined;
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo } = env;
  let fresh = notes;
  if (token && repo) try {
    const issues = new GitHubIssues(repo, token), marker = ({ key }: MenuNote) => `<!-- kmou-menu-note:${key} -->`;
    const number = await issues.findOrCreate(ISSUE_TITLE, ISSUE_BODY, [OPERATOR]);
    fresh = [];
    for (const note of notes) if (!await issues.hasComment(number, marker(note))) fresh.push(note);
    if (fresh.length) await issues.comment(number, `${fresh.map(marker).join('')}\n@${OPERATOR}\n${fresh.map(({ text }) => `- ${text}`).join('\n')}`);
  } catch (error) { console.warn(`식단 확인 알림을 보내지 못했습니다: ${safeError(error, env)}`); }
  const told = fresh.length ? fresh : notes;
  return { line: `⚠️ ${told.map(({ text }) => text).join(' ')} 이미지가 맞는지 확인하고, 다르면 '식단 고치기'에서 고쳐 주세요.`, fresh: fresh.length > 0, opens: 'meals', topic: 'menus' };
}
