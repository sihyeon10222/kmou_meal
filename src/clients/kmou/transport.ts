import { Agent } from 'undici';
import { isRetryableStatus, retryAfterMs } from '../../utils/http.js';

const CONNECT_TIMEOUT_MS = 30_000;
// The school server often leaves a first request unanswered and then answers a retry within seconds,
// so early attempts are cut short. Later attempts keep the full limit for a slow but working server.
const REQUEST_TIMEOUTS_MS = [10_000, 20_000, 45_000, 45_000, 45_000];
const MAX_ATTEMPTS = REQUEST_TIMEOUTS_MS.length;
const RETRY_DELAY_MS = 2_000;
const MAX_RETRY_DELAY_MS = 60_000;

function transportReason(cause: unknown): string {
  if (typeof cause !== 'object' || cause === null) return '네트워크/본문 수신 오류';
  if ('name' in cause && cause.name === 'TimeoutError') return 'TimeoutError';
  const nested = 'cause' in cause ? cause.cause : undefined;
  const code = 'code' in cause ? cause.code : typeof nested === 'object' && nested !== null && 'code' in nested
    ? nested.code : undefined;
  // Never log the original error message or URL.
  return typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code)
    ? code : '네트워크/본문 수신 오류';
}

export interface MenuFetchOptions {
  /** Backoff before the first retry, doubled on each later attempt. */
  retryDelayMs?: number;
  /** At most five; fewer for an optional page that must not hold up the run. */
  attempts?: number;
  /** Error statuses whose body is still the page, as some school CMS pages answer 404. */
  acceptStatus?: readonly number[];
}

/** Side-effect-free menu fetch. Parsing happens after it returns, so malformed pages are never retried. */
export async function fetchMenuText(
  url: string,
  init: Omit<RequestInit, 'signal'>,
  source: string,
  { retryDelayMs = RETRY_DELAY_MS, attempts = MAX_ATTEMPTS, acceptStatus = [] }: MenuFetchOptions = {},
): Promise<string> {
  // AbortSignal alone does not override Undici's shorter connection timeout.
  // Scope this transport to menu reads; never alter Instagram's publish transport.
  // Fresh connections also avoid reusing sockets closed by the school/proxy.
  const dispatcher = new Agent({ connect: { timeout: CONNECT_TIMEOUT_MS }, connections: 1, pipelining: 0 });
  try {
    const limits = { retryDelayMs, attempts: Math.min(Math.max(1, Math.floor(attempts)), MAX_ATTEMPTS), acceptStatus };
    return await requestMenuText(url, init, source, dispatcher, limits);
  } finally {
    await dispatcher.destroy();
  }
}

interface Limits { retryDelayMs: number; attempts: number; acceptStatus: readonly number[] }

async function requestMenuText(
  url: string, init: Omit<RequestInit, 'signal'>, source: string, dispatcher: Agent,
  { retryDelayMs, attempts, acceptStatus }: Limits,
): Promise<string> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let response: Response;
    let reason: string;
    try {
      const options = { ...init, dispatcher, signal: AbortSignal.timeout(REQUEST_TIMEOUTS_MS[attempt - 1]!) };
      response = await fetch(url, options);
      // The timeout covers the body too, and a connection dropped mid-body is retried.
      if (response.ok || acceptStatus.includes(response.status)) {
        const text = await response.text();
        if (attempt > 1) console.info(`${source} 복구 성공: ${attempt}/${attempts}회 시도.`);
        return text;
      }
    } catch (cause) {
      reason = transportReason(cause);
      if (attempt === attempts) {
        throw new Error(`${source} 실패: ${reason} (총 ${attempts}회 시도).`, { cause });
      }
      await retryAfterDelay(source, reason, attempt, attempts, retryDelayMs);
      continue;
    }

    // A network error while discarding the error body must not hide the real HTTP status.
    await response.body?.cancel().catch(() => undefined);
    reason = `HTTP ${response.status}`;
    if (!isRetryableStatus(response.status) || attempt === attempts) {
      throw new Error(`${source} 실패: ${reason} (${attempt}회 시도).`);
    }
    await retryAfterDelay(source, reason, attempt, attempts, retryDelayMs, response.headers.get('retry-after'));
  }
  throw new Error(`${source} 실패: 재시도 횟수를 초과했습니다.`);
}

async function retryAfterDelay(
  source: string, reason: string, attempt: number, attempts: number, retryDelayMs: number, retryAfter: string | null = null,
): Promise<void> {
  const serverDelay = retryAfterMs(retryAfter);
  const backoff = retryDelayMs * 2 ** (attempt - 1) + Math.floor(Math.random() * 500);
  // Do not hammer the server earlier than Retry-After, or leave a job waiting indefinitely.
  if (serverDelay > MAX_RETRY_DELAY_MS) {
    throw new Error(`${source} 실패: ${reason}. 서버의 Retry-After가 60초를 초과하여 이번 조회를 중단합니다.`);
  }
  const delay = Math.max(backoff, serverDelay);
  console.warn(`${source} ${attempt}/${attempts} 실패: ${reason}. ${(delay / 1_000).toFixed(1)}초 후 재시도합니다.`);
  await new Promise(resolve => setTimeout(resolve, delay));
}
