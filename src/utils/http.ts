/** Timeouts, rate limits and server errors are worth retrying; other statuses are final. */
export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/** Converts a Retry-After header (seconds or an HTTP date) to milliseconds; 0 when absent or invalid. */
export function retryAfterMs(header: string | null): number {
  if (header === null) return 0;
  const delay = /^\d+$/.test(header.trim()) ? Number(header) * 1_000 : Math.max(0, Date.parse(header) - Date.now());
  return Number.isNaN(delay) ? 0 : delay;
}
