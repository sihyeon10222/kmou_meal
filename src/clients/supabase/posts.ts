import { publicJson, type PublicBucket } from './public-json.js';

/** `publishedAt` is missing while the week is not posted. `replaced` counts the posts this one took the place of. */
export interface WeeklyPost { publishedAt?: string; replaced: number; locked: boolean }

/** What the records of the weekly feed (`services/weekly/post.ts` writes them) say about one restaurant's week. */
export async function weeklyPost(from: PublicBucket, week: string, restaurant: string): Promise<WeeklyPost> {
  const [success, lock] = await Promise.all(['success', 'lock'].map(name => publicJson(from, `_weekly/${week}/${restaurant}/${name}.json`)));
  const record = success as { publishedAt?: unknown; supersededMediaIds?: unknown } | undefined;
  if (record && typeof record.publishedAt !== 'string') throw new Error('주간 게시 기록 조회 실패: 알 수 없는 형식');
  return {
    ...(record ? { publishedAt: record.publishedAt as string } : {}),
    replaced: Array.isArray(record?.supersededMediaIds) ? record.supersededMediaIds.length : 0, locked: lock !== undefined,
  };
}

/** When a day's Story went up last, by the marker `StoryStorage.writeRecord` leaves beside the run's own record. Undefined while it has not. */
export async function storyPost(from: PublicBucket, date: string, restaurant: string): Promise<string | undefined> {
  const mode = restaurant === 'snack' ? 'today_snack' : `today_${restaurant}_full`;
  const record = await publicJson(from, `_posts/${date}/${mode}/published.json`) as { publishedAt?: unknown } | undefined;
  if (record && typeof record.publishedAt !== 'string') throw new Error('Story 게시 기록 조회 실패: 알 수 없는 형식');
  return record?.publishedAt as string | undefined;
}
