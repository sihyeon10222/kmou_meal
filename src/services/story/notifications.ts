import { modelGone } from '../../clients/cloudflare/food-ai.js';
import { GitHubIssues, OPERATOR } from '../../clients/github/issues.js';
import { isoWeek, seoulDate, shortDate } from '../../domain/dates.js';
import type { EmptyStreak } from './empty-watch.js';
import type { PainterSummary } from './food-painter.js';
import { resolveStoryRequest } from './modes.js';
import type { RunResult } from './run.js';

const ISSUE_TITLE = 'KMOU Gemini 그림 비용 알림';
const ISSUE_BODY = 'Daily 실행이 Gemini API로 음식 그림을 새로 그리거나, 예산 한도 때문에 그리지 못하면 메뉴와 비용, 이번 달 잔액을 댓글로 남깁니다. 알림을 받으려면 이 이슈를 구독하세요.';

const usd = (value: number) => `$${value.toFixed(4)}`;
const cell = (value: string) => value.replaceAll('|', '&#124;').replace(/\r?\n/g, ' ');
/** Error text as inline code: a model name such as `@cf/openai/…` would otherwise mention a stranger. */
const code = (value: string) => `\`${value.replaceAll('`', "'").replaceAll('|', '\\|').replace(/\r?\n/g, ' ')}\``;

/** Paid drawings, and budget stops that leave meals without a picture; a run limit the operator set is not news. */
export const paintingNoticeNeeded = (painter: PainterSummary) => painter.images > 0 || budgetLine(painter) !== undefined;

export function paintingNotice(painter: PainterSummary, run: { preview: boolean; url?: string }): string {
  const month = painter.month;
  const where = run.preview ? ' (미리보기 실행)' : '';
  const lines = [painter.images
    ? `@${OPERATOR} Gemini API로 음식 그림 ${painter.images}장을 새로 그렸습니다${where}.`
    : `@${OPERATOR} ${painter.stopped === 'no-credit' ? '선불 잔고가 없어' : '예산 한도 때문에'} Gemini API로 음식 그림을 그리지 못했습니다${where}.`, ''];
  if (painter.drawn.length) {
    lines.push('| 메뉴 | 비용 |', '| --- | --- |', ...painter.drawn.map(dish => `| ${cell(dish.name)} | ${usd(dish.usd)} |`), '');
  }
  lines.push(`- 이번 실행: ${painter.images}장 ${usd(painter.usd)}`);
  if (month) {
    lines.push(`- 이번 달(${month.month}): ${month.images}장 ${usd(month.usd)} / 예산 ${usd(painter.budget)} (잔액 ${usd(Math.max(0, painter.budget - month.usd))})`);
  }
  if (painter.stopped === 'monthly-budget') lines.push('- **월 예산을 넘지 않도록 멈췄습니다.** 남은 새 메뉴는 그림 없이 나갑니다.');
  if (painter.stopped === 'spend-cap') lines.push('- **AI Studio 월 지출 상한에 도달했습니다.** 남은 새 메뉴는 그림 없이 나갑니다.');
  if (painter.stopped === 'no-credit') lines.push('- **Gemini 선불 잔고가 바닥났습니다.** AI Studio에서 충전할 때까지 새 메뉴는 그림 없이 나갑니다.');
  if (run.url) lines.push(`- 실행 기록: ${run.url}`);
  lines.push('', '토큰으로 계산한 금액이며 실제 청구는 AI Studio에서 확인합니다.');
  return lines.join('\n');
}

/** Why new dishes go without a picture for the rest of the month; undefined while there is money left, or was never meant to be any. */
export function budgetLine({ stopped, budget }: PainterSummary): string | undefined {
  if (stopped === 'monthly-budget' && budget > 0) return '⚠️ 이번 달 그림 예산을 다 써서 새 메뉴가 그림 없이 나갑니다. /menu의 그림에서 예산을 바꿀 수 있습니다.';
  if (stopped === 'spend-cap') return '⚠️ AI Studio의 월 지출 상한에 도달해 새 메뉴가 그림 없이 나갑니다. 상한은 AI Studio에서 바꿉니다.';
  if (stopped === 'no-credit') return '⚠️ Gemini 선불 잔고가 바닥나 새 메뉴가 그림 없이 나갑니다. AI Studio 결제 화면에서 자동 충전과 카드를 확인하고 충전해 주세요: https://aistudio.google.com/billing';
  return undefined;
}

/**
 * Leaves the run's Gemini spending as a comment that mentions the operator; a retried run comments once. Every run
 * after the money ran out stops again, so a run that drew nothing says so once a month for each limit it hit. Resolves
 * to whether the operator had not heard of that limit yet. A preview leaves the news to the next real run.
 */
export async function notifyPainting(painter: PainterSummary, preview: boolean, env: NodeJS.ProcessEnv = process.env, today = seoulDate()): Promise<boolean> {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: runId } = env;
  if (!token || !repo || !paintingNoticeNeeded(painter)) return false;
  const issues = new GitHubIssues(repo, token);
  const number = await issues.findOrCreate(ISSUE_TITLE, ISSUE_BODY, [OPERATOR]);
  const url = runId ? `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo}/actions/runs/${runId}` : undefined;
  const marker = `<!-- kmou-gemini-painting:${runId ?? 'local'}-${env.GITHUB_RUN_ATTEMPT ?? '1'} -->`;
  const limit = preview || !budgetLine(painter) ? undefined
    : `<!-- kmou-gemini-budget:${today.slice(0, 7)}:${painter.stopped === 'monthly-budget' ? painter.budget : painter.stopped} -->`;
  const told = limit !== undefined && await issues.hasComment(number, limit);
  if (painter.images || !limit ? runId && await issues.hasComment(number, marker) : told) return false;
  await issues.comment(number, `${marker}${limit ?? ''}\n${paintingNotice(painter, { preview, ...(url ? { url } : {}) })}`);
  return limit !== undefined && !told;
}

const EMPTY_ISSUE_TITLE = 'KMOU 빈 식단 알림';
const EMPTY_ISSUE_BODY = '학기 중 평일인데 한 식당의 식단이, 또는 방학 평일인데 게시하는 식당의 식단이 모두 며칠 연속 비어 있으면 댓글로 알립니다. 학교가 식단을 올리지 않았거나, 학교 사이트의 응답 형식이 바뀌어 식단을 읽지 못하는 상태일 수 있습니다. 알림을 받으려면 이 이슈를 구독하세요.';

export function emptyMenuNotice(streaks: readonly EmptyStreak[], url?: string): string {
  const days = streaks[0]!.dates.length;
  const all = streaks.find(streak => streak.restaurant === 'all');
  const vacation = all !== undefined;
  const everyone = all?.title.replace(/ 모두$/, '');
  return [
    vacation ? `@${OPERATOR} 방학 평일인데 ${everyone}의 식단이 모두 ${days}일 연속 비어 있습니다. 그동안 Story를 올리지 않았습니다.`
      : `@${OPERATOR} 학기 중 평일인데 식단이 ${days}일 연속 비어 있습니다. Story는 '학교 업데이트 전' 안내로 나가고 있습니다.`, '',
    '| 식당 | 비어 있는 날 |', '| --- | --- |',
    ...streaks.map(streak => `| ${cell(streak.title)} | ${streak.dates.map(shortDate).join(', ')} |`), '',
    `- 학교 식단 페이지에도 메뉴가 없으면 ${vacation ? `${everyone}이 모두 쉬는` : '학교가 올리지 않은'} 것이라 할 일이 없습니다.`,
    '- 학교 식단 페이지에는 메뉴가 보이면 읽는 방식이 어긋난 것입니다. 텔레그램 봇의 식단 고치기에서 직접 입력하면 그 식단으로 올라갑니다. 근본 원인은 조회 코드(`src/clients/kmou`)에 있습니다.',
    '- 같은 식당은 한 주에 한 번만 알립니다.',
    ...(url ? [`- 실행 기록: ${url}`] : []),
  ].join('\n');
}

/** Mentions the operator once a week per restaurant whose menu stays blank, since no failure reports it. Resolves to whether it did. */
export async function notifyEmptyMenus(streaks: readonly EmptyStreak[], env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: runId } = env;
  if (!token || !repo || !streaks.length) return false;
  const issues = new GitHubIssues(repo, token);
  const number = await issues.findOrCreate(EMPTY_ISSUE_TITLE, EMPTY_ISSUE_BODY, [OPERATOR]);
  const marker = (streak: EmptyStreak) => `<!-- kmou-empty-menu:${streak.restaurant}:${isoWeek(streak.dates.at(-1)!)} -->`;
  const fresh: EmptyStreak[] = [];
  for (const streak of streaks) if (!await issues.hasComment(number, marker(streak))) fresh.push(streak);
  if (!fresh.length) return false;
  const url = runId ? `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo}/actions/runs/${runId}` : undefined;
  await issues.comment(number, `${fresh.map(marker).join('')}\n${emptyMenuNotice(fresh, url)}`);
  return true;
}

const ART_ISSUE_TITLE = 'KMOU 음식 그림 오류 알림';
const ART_ISSUE_BODY = 'Daily 실행에서 메뉴를 고르거나 음식 그림을 그리는 AI가 실패하면 댓글로 알립니다. Story는 그 그림 없이 게시되고 실행도 성공으로 끝나므로, 이 알림이 없으면 알 수 없습니다. 알림을 받으려면 이 이슈를 구독하세요.';

/** What the operator has to do about a failure: replace a rejected key, pick another model, fill in the settings, or only watch. */
type ArtFailureKind = 'cloudflare-auth' | 'cloudflare-model' | 'gemini-auth' | 'gemini-model' | 'config' | 'other';
export interface ArtFailure { kind: ArtFailureKind; story: string; error: string }

const ART_REMEDY: Record<ArtFailureKind, string> = {
  'cloudflare-auth': '**Cloudflare 토큰이 거절됐습니다.** Workers AI 권한이 있는 토큰을 새로 만들어 Secret `CLOUDFLARE_API_TOKEN`에 등록하세요. Cloudflare 계정을 바꿨다면 `CLOUDFLARE_ACCOUNT_ID`도 바꿉니다. 고칠 때까지 보관함에 없는 메뉴는 그림 없이 나갑니다.',
  'cloudflare-model': '**메뉴 이름을 읽는 AI 모델을 더는 쓸 수 없습니다.** Cloudflare가 그 모델을 없앴거나 유료로 바꿨습니다. 텔레그램 봇에서 그림 → 메뉴 읽는 AI로 다른 모델을 고르세요. 그때까지 보관함에 없는 메뉴는 그림 없이 나갑니다.',
  'gemini-auth': '**Gemini API 키가 거절됐습니다.** AI Studio에서 키를 새로 만들어 Secret `GEMINI_API_KEY`에 등록하세요. 고칠 때까지 보관함에 없는 메뉴는 그림 없이 나갑니다.',
  'gemini-model': '**지금 그림 모델이 요청을 받지 않습니다.** 종료됐거나, 이름이 틀렸거나, 이 방식으로 그림을 그리지 못하는 모델일 수 있습니다. 텔레그램 봇에서 그림 → 그림 모델 바꾸기로 다른 모델을 고르세요. 그때까지 보관함에 없는 메뉴는 그림 없이 나갑니다.',
  config: '**Cloudflare 설정이 비어 있거나 형식이 잘못됐습니다.** Secret `CLOUDFLARE_ACCOUNT_ID`와 `CLOUDFLARE_API_TOKEN`을 확인하세요. 고칠 때까지 보관함에 없는 메뉴는 그림 없이 나갑니다.',
  other: '일시적인 오류면 다음 실행에서 다시 시도하므로 할 일이 없습니다. 다음 주에도 이 알림이 오면 실행 기록의 오류를 확인하세요.',
};

/** Pictures an AI or setting failure cost the run's Stories; a spending limit has its own notice. */
export function artFailures(results: readonly RunResult[]): ArtFailure[] {
  return results.flatMap(({ mode, targetDate, art }) => {
    if (!art) return [];
    const unset = art.missing?.some(dish => dish.reason === 'missing-cloudflare-config');
    const error = art.imageError ?? (art.status === 'failed' ? art.reason ?? '알 수 없는 오류' : unset ? 'Cloudflare 설정 없음' : undefined);
    if (error === undefined) return [];
    const kind: ArtFailureKind = art.cloudflareError && modelGone(art.cloudflareError) ? 'cloudflare-model' : [401, 403].includes(art.cloudflareError?.status ?? 0) ? 'cloudflare-auth'
      // Google answers an invalid key with HTTP 400, so its message decides.
      : /^Gemini .*(HTTP 40[13]\b|API key)/i.test(error) ? 'gemini-auth'
      : /^Gemini .*HTTP 40[04]\b/.test(error) ? 'gemini-model'
      : unset || error.startsWith('CLOUDFLARE_') ? 'config' : 'other';
    return [{ kind, story: `${shortDate(targetDate)} ${resolveStoryRequest(mode, targetDate).title}`, error }];
  });
}

export function artFailureNotice(failures: readonly ArtFailure[], url?: string): string {
  return [
    `@${OPERATOR} 음식 그림을 만드는 AI가 실패해 일부 메뉴가 그림 없이 나갔습니다. Story 게시에는 영향이 없습니다.`, '',
    '| Story | 오류 |', '| --- | --- |',
    ...failures.map(failure => `| ${cell(failure.story)} | ${code(failure.error.slice(0, 300))} |`), '',
    ...[...new Set(failures.map(failure => failure.kind))].map(kind => `- ${ART_REMEDY[kind]}`),
    '- 같은 종류의 오류는 한 주에 한 번만 알립니다.',
    ...(url ? [`- 실행 기록: ${url}`] : []),
  ].join('\n');
}

/** The failures in one line for the run's summary and Telegram, with what to do about them. */
export const artFailureLine = (failures: readonly ArtFailure[]) =>
  `⚠️ 음식 그림 AI 실패: ${failures.map(({ story, error }) => `${story} (${error.slice(0, 300)})`).join(', ')}. ${[...new Set(failures.map(({ kind }) => ART_REMEDY[kind]))].join(' ')}`;

/** Mentions the operator once a week per kind of failure, since the run itself stays green. Resolves to whether it did. */
export async function notifyArtFailures(failures: readonly ArtFailure[], today: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: runId } = env;
  if (!token || !repo || !failures.length) return false;
  const issues = new GitHubIssues(repo, token);
  const number = await issues.findOrCreate(ART_ISSUE_TITLE, ART_ISSUE_BODY, [OPERATOR]);
  const marker = (kind: ArtFailureKind) => `<!-- kmou-art-failure:${kind}:${isoWeek(today)} -->`;
  const fresh: ArtFailureKind[] = [];
  for (const kind of new Set(failures.map(failure => failure.kind))) if (!await issues.hasComment(number, marker(kind))) fresh.push(kind);
  if (!fresh.length) return false;
  const url = runId ? `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo}/actions/runs/${runId}` : undefined;
  await issues.comment(number, `${fresh.map(marker).join('')}\n${artFailureNotice(failures.filter(failure => fresh.includes(failure.kind)), url)}`);
  return true;
}
