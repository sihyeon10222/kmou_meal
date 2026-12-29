import '../src/config/env.js';
import { spawnSync } from 'node:child_process';
import { createPublishingServices } from '../src/clients/publishing.js';
import { safeError } from '../src/utils/safe-error.js';

const SECRET_NAMES = [
  'IG_ACCESS_TOKEN', 'IG_USER_ID', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY',
  'SUPABASE_BUCKET', 'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'GEMINI_API_KEY',
  'TELEGRAM_BOT_TOKEN', 'TELEGRAM_OWNER_ID', 'TELEGRAM_WEBHOOK_SECRET',
] as const;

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
    const result = spawnSync('gh', ['secret', 'set', name, '--repo', repo], { input: value, encoding: 'utf8' });
    if (result.error || result.status !== 0) throw new Error(`${name} 등록 실패. gh auth status로 로그인을 확인하세요.`);
    console.log(`${name}: GitHub Secret 등록 완료`);
  }
} catch (error) {
  console.error(safeError(error));
  process.exitCode = 1;
}
