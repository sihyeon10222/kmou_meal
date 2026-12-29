import { publicJson, type PublicBucket } from './public-json.js';

export interface MonthTotal { usd: number; images: number }

/** What the generated pictures cost in one month (`YYYY-MM`); `food-store.ts` writes the file. */
export async function monthSpend(from: PublicBucket, month: string): Promise<MonthTotal> {
  const total = await publicJson(from, `_food/spend/${month}.json`) as Partial<MonthTotal> | undefined;
  // No file yet: nothing was drawn this month.
  if (!total) return { usd: 0, images: 0 };
  if (typeof total.usd !== 'number' || typeof total.images !== 'number') throw new Error('그림 비용 조회 실패: 알 수 없는 형식');
  return { usd: total.usd, images: total.images };
}
