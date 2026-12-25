import { seoulDate } from '../../domain/dates.js';
import { safeError } from '../../utils/safe-error.js';
import { WEEKLY_KINDS, type WeeklyKind, type WeeklyRange, type WeeklyData, type WeeklyImages } from '../../domain/weekly.js';
import { prepareWeekly, hasFutureAddition, withClosures } from './snapshot.js';
import type { HolidayLookup } from '../holidays.js';
import type { WeeklyRecord } from '../../domain/publishing.js';
import type { SemesterVerdict } from '../semester.js';

export interface WeeklyResult {
  kind: WeeklyKind; week: string; status: 'published' | 'replaced' | 'skipped' | 'preview' | 'failed';
  images?: string[]; mediaId?: string; replacedMediaId?: string; replacedDeleted?: boolean; error?: string;
  /** Set when a real run rested because the week is outside the semesters, or its semester is over. */
  vacation?: string;
  /** Set when holidays came from the offline computation instead of the holiday calendar. */
  holidayNote?: string;
}
export interface WeeklyDependencies {
  fetch: (kind: WeeklyKind, range: WeeklyRange) => Promise<WeeklyData>;
  render: (data: WeeklyData) => Promise<WeeklyImages>;
  published: (week: string, kind: WeeklyKind) => Promise<WeeklyRecord | undefined>;
  post: (data: WeeklyData, images: string[], force: boolean) => Promise<{ mediaId: string; skipped: boolean; replacedMediaId?: string; replacedDeleted?: boolean }>;
  /** Real runs only, and `force` does not bypass it. Omitted, any week is posted. */
  semester?: (range: WeeklyRange, today: string) => Promise<SemesterVerdict>;
  /** Never rejects. Omitted, no day is judged a holiday closure. */
  holidays?: (dates: readonly string[]) => Promise<HolidayLookup>;
}
/**
 * Processes each feed independently so a failed kind can be retried after the others publish.
 * Every kind is looked up, fetched and rendered at once, so a slow school response for one kind
 * overlaps with the others. Posts are still made one at a time, in the listed order.
 */
export async function runWeekly(range: WeeklyRange, kind: WeeklyKind | 'all', preview: boolean, force: boolean, deps: WeeklyDependencies, today = seoulDate()): Promise<WeeklyResult[]> {
  const kinds = kind === 'all' ? WEEKLY_KINDS : [kind];
  if (!preview && deps.semester) {
    const verdict = await deps.semester(range, today);
    if (!verdict.inTerm) {
      console.log(`${range.week}: 방학이라 주간 게시물을 올리지 않습니다. ${verdict.note}`);
      return kinds.map(current => ({ kind: current, week: range.week, status: 'skipped', vacation: verdict.note }));
    }
  }
  const holidays = deps.holidays?.(range.dates);
  /** Never rejects. `data` is set only for a rendered feed that still has to be posted. */
  const prepare = async (current: WeeklyKind): Promise<{ result: WeeklyResult; data?: WeeklyData }> => {
    const result: WeeklyResult = { kind: current, week: range.week, status: 'failed' };
    try {
      // postWeekly re-reads the record under its lock before posting.
      const existing = preview ? undefined : await deps.published(range.week, current);
      if (existing && !force && !existing.menuSnapshot) {
        result.status = 'skipped'; result.mediaId = existing.mediaId!;
        return { result };
      }
      const fetched = await deps.fetch(current, range);
      // The first post goes out even before the school enters any menu; its blank days say so,
      // and the post is replaced once a future meal is added.
      if (existing && !preview && !force && !hasFutureAddition(fetched, existing.menuSnapshot ?? [], today)) {
        result.status = 'skipped'; result.mediaId = existing.mediaId!;
        return { result };
      }
      const prepared = prepareWeekly(fetched, existing?.menuSnapshot, today, !!existing);
      const lookup = await holidays;
      if (lookup?.note) result.holidayNote = lookup.note;
      const data = lookup ? withClosures(prepared, lookup.holidays, lookup.terms) : prepared;
      result.images = (await deps.render(data)).images;
      if (!preview) return { result, data };
      result.status = 'preview';
    } catch (error) { result.error = safeError(error); }
    return { result };
  };
  const results: WeeklyResult[] = [];
  for (const pending of kinds.map(prepare)) {
    const { result, data } = await pending;
    if (data) {
      try {
        const posted = await deps.post(data, result.images!, force);
        result.mediaId = posted.mediaId;
        if (posted.replacedMediaId) result.replacedMediaId = posted.replacedMediaId;
        if (posted.replacedDeleted) result.replacedDeleted = true;
        result.status = posted.skipped ? 'skipped' : posted.replacedMediaId ? 'replaced' : 'published';
      } catch (error) { result.error = safeError(error); }
    }
    results.push(result);
  }
  return results;
}
