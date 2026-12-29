/** Web-standard code only: the Telegram bot runs it inside a Supabase Edge Function. */
const REQUEST_TIMEOUT_MS = 5_000;

export interface PublicBucket { supabaseUrl: string; bucket: string; request?: typeof fetch }

/**
 * A JSON file of the bucket, read over its public address, so the bot holds no storage key. Undefined when there is
 * no such file; any other trouble throws, since "could not read" must not pass for "nothing there".
 */
export async function publicJson({ supabaseUrl, bucket, request = (...args) => fetch(...args) }: PublicBucket, path: string): Promise<unknown> {
  // A new query each time passes the CDN by.
  const url = `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/public/${encodeURIComponent(bucket)}/${path}?at=${crypto.randomUUID()}`;
  const response = await request(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  const body: unknown = await response.json().catch(() => undefined);
  if (response.ok && typeof body === 'object' && body !== null) return body;
  // The status is 400 for a missing file and for a wrong bucket alike.
  if (!response.ok && (body as { code?: string } | undefined)?.code === 'NoSuchKey') return undefined;
  throw new Error(`저장소 조회 실패: HTTP ${response.status}`);
}
