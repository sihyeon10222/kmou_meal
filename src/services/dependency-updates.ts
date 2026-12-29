import { GitHubIssues, OPERATOR } from '../clients/github/issues.js';
import { dependabotPulls, type DependabotPull } from '../clients/github/pulls.js';
import { seoulDate } from '../domain/dates.js';
import { safeError } from '../utils/safe-error.js';

/** A Dependabot pull request merges itself within minutes, so one still open after a week is stuck. */
export const STUCK_PULL_DAYS = 7;
/** Updates arrive every quarter; two quarters without a merge means they stopped. */
export const NO_MERGE_DAYS = 200;

const ISSUE_TITLE = 'KMOU 의존성 업데이트 알림';
const ISSUE_BODY = 'Dependabot의 분기 업데이트가 자동 병합되지 못하고 멈추면 댓글로 알립니다. 멈춘 채로 두면 GitHub 실행 환경이 바뀔 때 게시가 깨질 수 있습니다. 알림을 받으려면 이 이슈를 구독하세요.';
const DAY_MS = 86_400_000;

export interface UpdateProblems { stuck: DependabotPull[]; lastMerged?: DependabotPull; overdue: boolean }
/** `told` when this call was the first of the month to mention one of the problems, or could not. */
export type UpdateReport = UpdateProblems & { told: boolean };

/**
 * Updates that stopped without any failure to report: a pull request that CI or a major version keeps
 * from merging (after 90 days GitHub pauses Dependabot altogether), or no merge for two quarters
 * (an invalid dependabot.yml, a paused Dependabot, auto-merge turned off).
 */
export function updateProblems({ open, lastMerged }: { open: DependabotPull[]; lastMerged?: DependabotPull }, now: Date): UpdateProblems {
  const older = (iso: string, days: number) => now.getTime() - Date.parse(iso) > days * DAY_MS;
  return {
    stuck: open.filter(pull => older(pull.createdAt, STUCK_PULL_DAYS)),
    ...(lastMerged ? { lastMerged } : {}),
    overdue: !!lastMerged && older(lastMerged.mergedAt!, NO_MERGE_DAYS),
  };
}

export function updateNotice(problems: UpdateProblems, repo: string): string {
  const lines = [`@${OPERATOR} 의존성 자동 업데이트가 멈춰 있습니다.`, ''];
  for (const pull of problems.stuck) {
    lines.push(`- [#${pull.number}](https://github.com/${repo}/pull/${pull.number}) ${pull.title.replaceAll('|', '&#124;')}: ${pull.createdAt.slice(0, 10)}에 열린 뒤 병합되지 않았습니다. CI가 실패했는지 확인하고, 고치기 어려우면 닫아 주세요. 90일 넘게 열려 있으면 GitHub가 Dependabot을 일시중지합니다.`);
  }
  if (problems.overdue) {
    lines.push(`- 마지막 병합이 ${problems.lastMerged!.mergedAt!.slice(0, 10)}입니다(${NO_MERGE_DAYS}일 초과). 저장소 Insights → Dependency graph → Dependabot에서 \`dependabot.yml\` 오류나 일시중지 여부를, Settings에서 자동 병합이 켜져 있는지 확인해 주세요.`);
  }
  lines.push('', '같은 내용은 한 달에 한 번만 알립니다.');
  return lines.join('\n');
}

/** Mentions the operator once a month per problem. Does nothing without a token, as in local runs. */
export async function notifyDependencyUpdates(env: NodeJS.ProcessEnv = process.env, now = new Date()): Promise<UpdateReport | undefined> {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo } = env;
  if (!token || !repo) return undefined;
  const problems = updateProblems(await dependabotPulls(repo, token), now);
  if (!problems.stuck.length && !problems.overdue) return { ...problems, told: false };
  const told = await tellOperator(problems, repo, token, now).catch((error: unknown) => {
    console.warn(`의존성 업데이트 알림을 보내지 못했습니다: ${safeError(error, env)}`);
    return true;
  });
  return { ...problems, told };
}

async function tellOperator(problems: UpdateProblems, repo: string, token: string, now: Date): Promise<boolean> {
  const issues = new GitHubIssues(repo, token);
  const number = await issues.findOrCreate(ISSUE_TITLE, ISSUE_BODY, [OPERATOR]);
  const month = seoulDate(now).slice(0, 7);
  const marker = (key: string) => `<!-- kmou-dependency-updates:${key}:${month} -->`;
  const fresh: UpdateProblems = { stuck: [], ...(problems.lastMerged ? { lastMerged: problems.lastMerged } : {}), overdue: false };
  for (const pull of problems.stuck) if (!await issues.hasComment(number, marker(`pull-${pull.number}`))) fresh.stuck.push(pull);
  if (problems.overdue && !await issues.hasComment(number, marker('overdue'))) fresh.overdue = true;
  const told = fresh.stuck.length > 0 || fresh.overdue;
  if (told) {
    const markers = [...fresh.stuck.map(pull => marker(`pull-${pull.number}`)), ...(fresh.overdue ? [marker('overdue')] : [])];
    await issues.comment(number, `${markers.join('')}\n${updateNotice(fresh, repo)}`);
  }
  return told;
}
