const SECRET_NAMES = ['IG_ACCESS_TOKEN', 'SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'CLOUDFLARE_API_TOKEN'] as const;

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
