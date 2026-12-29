import '../config/env.js';
import { TelegramClient } from '../clients/telegram/client.js';
import { DEFAULT_SETTINGS, parseSettings } from '../domain/settings.js';
import { latestRun, reportRun } from '../services/telegram-report.js';
import { safeError } from '../utils/safe-error.js';

/**
 * The last step of a workflow: tells the operator on Telegram how it went, and does nothing without the bot's
 * secrets. `--preview` sends the images and fails when they cannot be sent, since they are all that run is for;
 * the result of a publishing run is already decided.
 */
const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_OWNER_ID: owner, JOB_STATUS: status, VERIFY_OUTCOME: verified, MANUAL: manual, GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run } = process.env;
if (token?.trim() && owner?.trim()) {
  try {
    let settings = DEFAULT_SETTINGS, defaults = false, reason: string | undefined;
    try { ({ settings } = parseSettings(process.env.KMOU_SETTINGS)); } catch (error) {
      defaults = true;
      reason = `저장된 설정을 읽지 못했습니다: ${safeError(error)} /menu에서 고칠 수 있습니다.`;
    }
    // The checks run before anything reads the settings.
    if (verified === 'failure') reason = 'main의 코드 검사가 실패했습니다. 코드를 고쳐 푸시할 때까지 게시가 멈춥니다.';
    const url = repo && run ? `${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo}/actions/runs/${run}` : undefined;
    const preview = process.argv.includes('--preview'), record = await latestRun();
    await reportRun(new TelegramClient(token.trim()), Number(owner), record, preview, { settings, defaults, manual: manual === 'true', jobFailed: status !== undefined && status !== 'success', ...(url ? { url } : {}), ...(reason ? { reason } : {}) });
  } catch (error) {
    console.warn(`텔레그램 알림을 보내지 못했습니다: ${safeError(error)}`);
    if (process.argv.includes('--preview')) process.exitCode = 1;
  }
} else console.log('텔레그램 설정이 없어 알림을 보내지 않습니다.');
