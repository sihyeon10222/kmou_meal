/**
 * What new pictures cost, in the won the operator pays. Runs count in the USD Google prices tokens in; the bot shows
 * won, and works out the prepaid credit, which no Google API tells: a balance read in AI Studio minus what was drawn since.
 */

/**
 * Won that leave the credit for each computed USD, the 10% tax included, as AI Studio's balance showed on 2026-12-29.
 * When the exchange rate moves, only what was drawn after the last reading is off.
 */
const WON_PER_USD = 1_495;
/** AI Studio's automatic reload, in won, at most once a month. `add` 0 stands for none. */
export interface AutoReload { below: number; add: number }
/** As it was set on 2026-12-29; the operator tells the bot when it changes. */
export const AUTO_RELOAD: AutoReload = { below: 1_000, add: 8_000 };

export const toWon = (usd: number): number => Math.round(usd * WON_PER_USD);
export const toUsd = (won: number): number => Math.round(won / WON_PER_USD * 1e6) / 1e6;
export const wonText = (won: number): string => `${won.toLocaleString('ko-KR')}원`;
/** How many new pictures an amount pays for, at the USD one costs. */
export const picturesFor = (won: number, pictureUsd: number): number => Math.floor(won / toWon(pictureUsd));

/** `5,000원`, `₩5000` or `5000` as a number; undefined for anything else. */
export function parseWon(text: string): number | undefined {
  const digits = text.replace(/[\s,₩원]/gu, '');
  return /^\d{1,7}$/.test(digits) ? Number(digits) : undefined;
}

/** The Actions variable that holds the last reading. Not a setting, so restoring the defaults leaves it alone. */
export const CREDIT_VARIABLE = 'KMOU_GEMINI_CREDIT';
/** The balance AI Studio showed on a day, and what that month's pictures had cost by then. */
export interface CreditReading { won: number; on: string; usd: number; reload?: AutoReload }

/** Undefined when there is no reading yet, or one that cannot be used: the bot then asks for a new one. */
export function parseCredit(text: string | undefined): CreditReading | undefined {
  let value: Partial<CreditReading> | null;
  try { value = JSON.parse(text ?? 'null') as Partial<CreditReading> | null; } catch { return undefined; }
  const { won, on, usd, reload } = value ?? {};
  const amount = (part: unknown): part is number => typeof part === 'number' && Number.isFinite(part) && part >= 0;
  return amount(won) && amount(usd) && typeof on === 'string' && /^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(on) 
    ? { won, on, usd, ...(reload && amount(reload.below) && amount(reload.add) ? { reload: { below: reload.below, add: reload.add } } : {}) } : undefined;
}

/** `1000, 8000` as the line below which AI Studio reloads and what it adds; `없음` for no reload. Undefined for anything else. */
export function parseReload(text: string): AutoReload | undefined {
  if (/^\s*(없음|끔)\s*$/u.test(text)) return { below: 0, add: 0 };
  const parts = text.replace(/(\d),(?=\d{3}(?!\d))/gu, '$1').split(/[\s,/~]+/u).filter(Boolean).map(parseWon);
  const [below, add] = parts;
  return parts.length === 2 && below !== undefined && add ? { below, add } : undefined;
}

/** The months (`YYYY-MM`) whose pictures were paid from the credit since the reading, its own first. */
export function monthsSince({ on }: CreditReading, today: string): string[] {
  const months: string[] = [];
  for (let [year, month] = on.split('-').map(Number) as [number, number]; ;) {
    const key = `${year}-${String(month).padStart(2, '0')}`;
    if (key > today.slice(0, 7) && months.length) return months;
    months.push(key);
    if (++month > 12) { month = 1; year++; }
  }
}

/** What is left of the credit. `spent` is the USD each of `monthsSince` cost. */
export function creditLeft(reading: CreditReading, spent: readonly number[]): number {
  let left = reading.won;
  const { below, add } = reading.reload ?? AUTO_RELOAD;
  spent.forEach((usd, index) => {
    const before = left;
    left -= toWon(index ? usd : Math.max(0, usd - reading.usd));
    // Only on the way down: a reading below the line means that the reload did not happen.
    if (add && before >= below && left < below) left += add;
  });
  return Math.max(0, left);
}
