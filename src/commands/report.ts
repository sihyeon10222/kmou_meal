import '../config/env.js';
import { TelegramClient, type Button } from '../clients/telegram/client.js';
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
    let settings = DEFAULT_SETTINGS, defaults = false, reason: string | undefined, help: Button[][] = [];
    try { ({ settings } = parseSettings(process.env.KMOU_SETTINGS)); } catch (error) {
      defaults = true;
      reason = `저장된 설정을 읽지 못했습니다: ${safeError(error)} /menu에서 고칠 수 있습니다.`;
    }
    // The checks run before anything reads the settings.
    if (verified === 'failure') {
      reason = '올리기 전에 하는 코드 검사가 실패해 아무것도 올리지 않았습니다. 우연히 실패했을 수 있으니 먼저 아래에서 검사를 다시 돌려 보세요. 통과하면 지금 올리기로 올리면 됩니다. 또 실패하면 최근의 자동 업데이트를 되돌려야 합니다.';
      help = [[{ text: '🔁 코드 검사 다시 돌리기', data: 'v:ci' }], [{ text: '업데이트 되돌리는 방법', data: 'm:revert' }]];
    }
    const url = repo && run ? `${process.env.GITHUB_SERVER_URL ?? 'https://github.com'}/${repo}/actions/runs/${run}` : undefined;
    const preview = process.argv.includes('--preview'), record = await latestRun();
    await reportRun(new TelegramClient(token.trim()), Number(owner), record, preview, { settings, defaults, manual: manual === 'true', jobFailed: status !== undefined && status !== 'success', ...(url ? { url } : {}), ...(reason ? { reason } : {}), ...(help.length ? { help } : {}) });
  } catch (error) {
    console.warn(`텔레그램 알림을 보내지 못했습니다: ${safeError(error)}`);
    if (process.argv.includes('--preview')) process.exitCode = 1;
  }
} else console.log('텔레그램 설정이 없어 알림을 보내지 않습니다.');
