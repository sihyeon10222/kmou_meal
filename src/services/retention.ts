import { addDays, validateDate, weeklyRange } from '../domain/dates.js';
import type { StoryStorage } from '../clients/supabase/storage.js';
import { safeError } from '../utils/safe-error.js';

/**
 * Instagram copies an image when it is published, so the uploaded JPEGs are never read again.
 * Without pruning they fill the free Supabase plan's 1GB in about two years.
 */
export const IMAGE_RETENTION_DAYS = 30;

type Storage = Pick<StoryStorage, 'listFolders' | 'removeTree'>;

/**
 * The image folders older than the retention period: Story folders named by date (YYYY-MM-DD) and
 * weekly folders named by ISO week. Records (`_posts`, `_weekly`), drawn food pictures (`_food`)
 * and anything else are kept.
 */
export function expiredImageFolders(top: readonly string[], weeks: readonly string[], today: string, days = IMAGE_RETENTION_DAYS): string[] {
  const cutoff = addDays(validateDate(today), -days);
  const stories = top.filter(name => /^\d{4}-\d{2}-\d{2}$/.test(name) && isDate(name) && name < cutoff);
  const weekly = weeks.filter(week => {
    try { return addDays(weeklyRange(today, week).monday, 6) < cutoff; } catch { return false; }
  }).map(week => `weekly/${week}`);
  return [...stories, ...weekly];
}

function isDate(value: string): boolean {
  try { validateDate(value); return true; } catch { return false; }
}

/** Best effort: a failure is reported and retried by the next run, and never fails publishing. */
export async function pruneOldImages(storage: Storage, today: string, days = IMAGE_RETENTION_DAYS): Promise<{ folders: number; files: number; error?: string }> {
  let folders = 0;
  let files = 0;
  try {
    const top = await storage.listFolders('');
    const weeks = top.includes('weekly') ? await storage.listFolders('weekly') : [];
    for (const folder of expiredImageFolders(top, weeks, today, days)) {
      files += await storage.removeTree(folder);
      folders++;
    }
    return { folders, files };
  } catch (error) {
    return { folders, files, error: safeError(error) };
  }
}
