const SECRET_NAMES = [
  'IG_ACCESS_TOKEN', 'SUPABASE_SECRET_KEY', 'CLOUDFLARE_API_TOKEN', 'GEMINI_API_KEY', 'GITHUB_TOKEN',
  'TELEGRAM_BOT_TOKEN', 'TELEGRAM_WEBHOOK_SECRET', 'KMOU_GITHUB_TOKEN', 'KMOU_WATCH_SECRET', 'CRON_JOB_ORG_API_KEY',
] as const;

/** Final boundary that masks keys and tokens, including those inside third-party library errors. */
export function safeError(error: unknown, env: NodeJS.ProcessEnv = process.env): string {
  let message = error instanceof Error ? error.message : '알 수 없는 오류';
  const secrets = SECRET_NAMES.flatMap(name => {
    const value = env[name]?.trim();
    return value ? [value, encodeURIComponent(value)] : [];
  }).sort((a, b) => b.length - a.length);
  for (const value of secrets) {
    message = message.replaceAll(value, '[REDACTED]');
  }
  return message;
}
