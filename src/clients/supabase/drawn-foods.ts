import { publicJson, type PublicBucket } from './public-json.js';

export interface DrawnFood { id: string; name: string; cost: number; created: string }

/** The pictures Gemini drew that the runs still take from the bucket, newest first; `food-store.ts` keeps the list. */
export async function drawnFoods(from: PublicBucket): Promise<DrawnFood[]> {
  const list = await publicJson(from, '_food/library.json');
  if (list === undefined) return [];
  if (!Array.isArray(list)) throw new Error('그린 그림 조회 실패: 알 수 없는 형식');
  return (list as DrawnFood[]).map(({ id, name, cost, created }) => ({ id, name, cost, created })).sort((a, b) => b.created.localeCompare(a.created));
}

/** Where Telegram fetches a picture from. A new query each time, so a redrawn one is not shown as it was. */
export const drawnFoodUrl = ({ supabaseUrl, bucket }: PublicBucket, id: string) =>
  `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/public/${encodeURIComponent(bucket)}/_food/${encodeURIComponent(id)}.webp?at=${crypto.randomUUID()}`;
