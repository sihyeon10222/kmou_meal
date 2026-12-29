import { GitHubIssues, OPERATOR } from '../clients/github/issues.js';
import { TelegramClient } from '../clients/telegram/client.js';
import { isoWeek } from '../domain/dates.js';
import type { Upkeep } from '../domain/publishing.js';
import { safeError } from '../utils/safe-error.js';

const ISSUE_TITLE = 'KMOU 텔레그램 봇 알림';
const ISSUE_BODY = '설정을 바꾸는 텔레그램 봇이 응답하지 않거나 봇의 GitHub 토큰이 거절되면 댓글로 알립니다. 봇이 고장 나도 게시는 저장된 설정대로 계속됩니다. 알림을 받으려면 이 이슈를 구독하세요.';
export const BOT_FUNCTION = 'kmou-bot';
export const botUrl = (supabaseUrl: string) => `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/${BOT_FUNCTION}`;

/** Asks Telegram whether it can reach the bot, and the bot whether its GitHub token still works. */
async function checkBot(token: string, secret: string, url: string): Promise<string | undefined> {
  const webhook = await new TelegramClient(token).call<{ url: string; last_error_date?: number; last_error_message?: string }>('getWebhookInfo', {});
  if (webhook.url !== url) return webhook.url ? '웹훅 주소가 다른 곳을 가리킵니다.' : '웹훅이 등록돼 있지 않습니다.';
  if (webhook.last_error_date && Date.now() / 1000 - webhook.last_error_date < 86_400) return `텔레그램이 봇에 전달하지 못했습니다: ${webhook.last_error_message ?? '원인 미상'}`;
  const response = await fetch(url, { headers: { 'X-Telegram-Bot-Api-Secret-Token': secret }, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) return `봇이 HTTP ${response.status}로 응답했습니다.`;
  const body = await response.json() as { ok: boolean; error?: string };
  return body.ok ? undefined : body.error ?? '봇이 GitHub에 접근하지 못합니다.';
}

/**
 * Runs once in every real Daily run. Nobody notices a broken bot until they need it, and the check itself keeps its
 * GitHub token from being removed: GitHub drops tokens nobody used for a year. Never rejects.
 */
export async function watchBot(today: string, env: NodeJS.ProcessEnv = process.env): Promise<Upkeep | undefined> {
  const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_WEBHOOK_SECRET: secret, SUPABASE_URL: supabase, GITHUB_TOKEN: github, GITHUB_REPOSITORY: repo } = env;
  if (!token?.trim() || !secret?.trim() || !supabase?.trim()) return undefined;
  const problem = await checkBot(token.trim(), secret.trim(), botUrl(supabase.trim())).catch((error: unknown) => safeError(error, env));
  if (!problem) return undefined;
  const line = `⚠️ 텔레그램 봇 점검 실패: ${problem}`;
  console.warn(line);
  if (!github || !repo) return { line, fresh: false };
  try {
    const issues = new GitHubIssues(repo, github), marker = `<!-- kmou-bot:${isoWeek(today)} -->`;
    const number = await issues.findOrCreate(ISSUE_TITLE, ISSUE_BODY, [OPERATOR]);
    if (await issues.hasComment(number, marker)) return { line, fresh: false };
    await issues.comment(number, `${marker}\n@${OPERATOR} 텔레그램 봇이 동작하지 않습니다: ${problem}\n\n- 게시는 저장된 설정대로 계속됩니다. 급한 변경은 저장소의 Actions 변수 \`KMOU_SETTINGS\`에서 할 수 있습니다.\n- 고치는 방법: [텔레그램 봇](https://github.com/${repo}/blob/main/docs/operations/telegram.md#문제가-생기면)\n- 한 주에 한 번만 알립니다.`);
  } catch (error) { console.warn(`텔레그램 봇 알림을 보내지 못했습니다: ${safeError(error)}`); }
  return { line, fresh: true };
}
