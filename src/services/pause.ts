import { GitHubIssues, OPERATOR } from '../clients/github/issues.js';
import { isoWeek, shortDate, weekdayName } from '../domain/dates.js';
import type { Upkeep } from '../domain/publishing.js';
import { serializeSettings, type Settings } from '../domain/settings.js';
import { safeError } from '../utils/safe-error.js';

const ISSUE_TITLE = 'KMOU 게시 멈춤 알림';
const ISSUE_BODY = '자동 게시를 꺼 둔 동안 매주 한 번 댓글로 알립니다. 꺼 둔 실행은 아무것도 올리지 않고 성공으로 끝나므로, 이 알림이 없으면 꺼 둔 것을 잊을 수 있습니다. 알림을 받으려면 이 이슈를 구독하세요.';

/** What a run's summary says about settings that differ from the defaults. */
export function settingsLine(settings: Settings): string[] {
  const changed = serializeSettings(settings);
  return changed === '{}' ? [] : ['', `**바꾼 설정**: \`${changed.replaceAll('`', "'").replaceAll('|', '\\|')}\``];
}

export function pauseNotice(pausedOn: string, today: string, problem?: string, resumeOn = ''): string {
  const days = pausedOn && pausedOn <= today ? Math.round((Date.parse(today) - Date.parse(pausedOn)) / 86_400_000) : undefined;
  return [
    `자동 게시를 ${days === undefined ? '' : `${days}일째 `}꺼 두었습니다. 그동안 Story와 주간 피드가 올라가지 않습니다.`,
    ...(problem ? [`다시 켜기 전에 고쳐야 합니다: ${problem}`] : []),
    ...(resumeOn ? [`${shortDate(resumeOn)}(${weekdayName(resumeOn)})부터 저절로 다시 올립니다.`] : []),
    '텔레그램 봇의 /menu나 GitHub의 Settings → Secrets and variables → Actions → Variables → `KMOU_SETTINGS`에서 켤 수 있습니다.',
  ].join('\n');
}

/**
 * Reminds the operator once a week that posting is switched off, and checks the accounts a paused run never uses,
 * so a token that broke meanwhile is known before posting resumes. Never rejects.
 */
export async function watchPause({ posting }: Settings, today: string, checkAccounts: () => Promise<unknown>,
  env: NodeJS.ProcessEnv = process.env): Promise<Upkeep | undefined> {
  if (posting.enabled) return undefined;
  const problem = await checkAccounts().then(() => undefined, safeError);
  const notice = pauseNotice(posting.pausedOn, today, problem, posting.resumeOn);
  const line = `⏸️ ${notice.replaceAll('\n', ' ')}`;
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo } = env;
  // Neither the week it was switched off nor a pause that ends by itself needs a reminder, unless something broke.
  const due = !!problem || !posting.resumeOn && (!posting.pausedOn || isoWeek(posting.pausedOn) !== isoWeek(today));
  if (!token || !repo || !due) return { line, fresh: false };
  try {
    const issues = new GitHubIssues(repo, token);
    const number = await issues.findOrCreate(ISSUE_TITLE, ISSUE_BODY, [OPERATOR]);
    const marker = `<!-- kmou-paused:${isoWeek(today)}${problem ? ':problem' : ''} -->`;
    if (await issues.hasComment(number, marker)) return { line, fresh: false };
    await issues.comment(number, `${marker}\n@${OPERATOR} ${notice}`);
  } catch (error) {
    console.warn(`게시 멈춤 알림을 보내지 못했습니다: ${safeError(error)}`);
  }
  return { line, fresh: true };
}
