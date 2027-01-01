import '../src/config/env.js';
import { spawnSync } from 'node:child_process';
import { geminiModelAnswers } from '../src/clients/google/food-image.js';
import { createPublishingServices } from '../src/clients/publishing.js';
import { DEFAULT_PICTURE_MODEL } from '../src/domain/picture-model.js';
import { DEFAULT_READERS } from '../src/domain/reader-model.js';
import { safeError } from '../src/utils/safe-error.js';

const SECRET_NAMES = [
  'IG_ACCESS_TOKEN', 'IG_USER_ID', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY',
  'SUPABASE_BUCKET', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'GEMINI_API_KEY',
  'TELEGRAM_BOT_TOKEN', 'TELEGRAM_OWNER_ID', 'TELEGRAM_WEBHOOK_SECRET',
] as const;

/** Why a key of `.env` must not replace the one on GitHub: it was refused, most likely because it was renewed only there. */
async function refused(name: typeof SECRET_NAMES[number], value: string): Promise<string | undefined> {
  if (name === 'GEMINI_API_KEY') { const status = await geminiModelAnswers(value, DEFAULT_PICTURE_MODEL); return status === 200 || status === 404 ? undefined : `HTTP ${status}`; }
  if (name !== 'CLOUDFLARE_API_TOKEN') return undefined;
  // An empty question costs nothing, and is turned down for its contents only after the token was accepted.
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID?.trim()}/ai/run/${DEFAULT_READERS.reader}`, { method: 'POST', body: '{}', headers: { Authorization: `Bearer ${value}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20_000) });
  return [401, 403].includes(response.status) ? `HTTP ${response.status}` : undefined;
}

// Tokens go to gh through stdin, never through command-line arguments or logs.
try {
  const repo = process.argv[2] ?? 'sihyeon10222/kmou_meal';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('저장소 형식: owner/repo');
  // Run the same account and bucket checks as a real publish before touching any secret,
  // so an expired local token can never replace the working one in GitHub Secrets.
  try {
    await createPublishingServices()();
  } catch (error) {
    throw new Error(`설정 확인에 실패해 GitHub Secrets를 변경하지 않았습니다. ${safeError(error)}`);
  }
  console.log('Instagram 계정과 Supabase 버킷 확인 완료');
  for (const name of SECRET_NAMES) {
    const value = process.env[name]?.trim();
    if (!value) continue;
    const problem = await refused(name, value);
    if (problem) { console.warn(`${name}: .env의 값이 거절되어(${problem}) 올리지 않았습니다. GitHub의 값은 그대로입니다.`); continue; }
    const result = spawnSync('gh', ['secret', 'set', name, '--repo', repo], { input: value, encoding: 'utf8' });
    if (result.error || result.status !== 0) throw new Error(`${name} 등록 실패. gh auth status로 로그인을 확인하세요.`);
    console.log(`${name}: GitHub Secret 등록 완료`);
  }
} catch (error) {
  console.error(safeError(error));
  process.exitCode = 1;
}
