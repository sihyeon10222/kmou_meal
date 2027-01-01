import { seoulDate, weeklyRange } from '../../domain/dates.js';
import { safeError } from '../../utils/safe-error.js';
import { WEEKLY_KINDS, type WeeklyKind, type WeeklyRange, type WeeklyData, type WeeklyImages } from '../../domain/weekly.js';
import { prepareWeekly, hasFutureAddition, servesInWeek, withClosures, withInfo } from './snapshot.js';
import { weekInTerm } from '../../domain/semester.js';
import type { HolidayLookup } from '../holidays.js';
import type { WeeklyRecord } from '../../domain/publishing.js';
import { lastMenuDay, looksAgain, postDay, weeksOn } from '../../domain/schedule.js';
import { DEFAULT_SETTINGS, heldBy, REST_DAY, switchedOff, type Settings } from '../../domain/settings.js';
import { weeklyCaption } from './caption.js';

export interface WeeklyResult {
  kind: WeeklyKind; week: string; status: 'published' | 'replaced' | 'skipped' | 'preview' | 'failed';
  images?: string[]; mediaId?: string; replacedMediaId?: string; replacedDeleted?: boolean; error?: string;
  /** Set when a real run skipped a vacation week without a menu to add: the semesters it was judged by. */
  vacation?: string;
  /** Set in a preview when a real run would leave the restaurant out for that reason. */
  unposted?: true;
  /** What the post would say, for a preview. */
  caption?: string;
  /** Set when a real run left the restaurant out because the operator switched it off: which switch. */
  held?: string;
  /** Set when holidays came from the offline computation instead of the holiday calendar. */
  holidayNote?: string;
}
export interface WeeklyDependencies {
  fetch: (kind: WeeklyKind, range: WeeklyRange) => Promise<WeeklyData>;
  render: (data: WeeklyData) => Promise<WeeklyImages>;
  published: (week: string, kind: WeeklyKind) => Promise<WeeklyRecord | undefined>;
  post: (data: WeeklyData, images: string[], force: boolean) => Promise<{ mediaId: string; skipped: boolean; replacedMediaId?: string; replacedDeleted?: boolean }>;
  /** Never rejects. Omitted, no day is judged a holiday closure and no week a vacation week. */
  holidays?: (dates: readonly string[]) => Promise<HolidayLookup>;
  /** What the operator changed. Omitted, everything is posted and images carry no restaurant information. */
  settings?: Settings;
}
/** What the image shows. Posting still compares and records the full data, so this only ever goes to the renderer. */
function shown(data: WeeklyData, { display }: Settings): WeeklyData {
  const { menuChanges, ...rest } = data;
  return { ...rest, ...(menuChanges && display.changedDots ? { menuChanges } : {}), ...(display.completion ? {} : { completion: false as const }) };
}

/**
 * Processes each feed independently so a failed kind can be retried after the others publish.
 * Every kind is looked up, fetched and rendered at once, so a slow school response for one kind
 * overlaps with the others. Posts are still made one at a time, in the listed order. `manual` marks a run the operator
 * asked for in the bot: only a restaurant's own switch holds it, and a week that is nearly over is posted too.
 */
export async function runWeekly(range: WeeklyRange, kind: WeeklyKind | 'all', preview: boolean, force: boolean, deps: WeeklyDependencies, today = seoulDate(), manual = false): Promise<WeeklyResult[]> {
  const kinds = kind === 'all' ? WEEKLY_KINDS : [kind];
  const { settings } = deps;
  const scheduled = kind === 'all' && !manual;
  const heldKind = (current: WeeklyKind) => preview || !settings ? undefined
    : manual ? kind === 'all' ? switchedOff(settings, 'weekly', current) : undefined : heldBy(settings, 'weekly', current, scheduled);
  const holidays = kinds.every(heldKind) ? undefined : deps.holidays?.(range.dates);
  /** Never rejects. `data` is set only for a rendered feed that still has to be posted. */
  const prepare = async (current: WeeklyKind): Promise<{ result: WeeklyResult; data?: WeeklyData }> => {
    const result: WeeklyResult = { kind: current, week: range.week, status: 'failed' };
    /** Ends the restaurant without a record, lock or image, as if this run had never looked at it. */
    const hold = (held: string) => {
      console.info(`${range.week} ${current}: ${held}, 게시하지 않습니다.`);
      return { result: { ...result, status: 'skipped' as const, held } };
    };
    const held = heldKind(current);
    if (held) return hold(held);
    try {
      const lookup = await holidays;
      const vacation = !!lookup?.terms?.length && !weekInTerm(range.dates, lookup.terms);
      if (!preview && scheduled && vacation && settings?.posting.vacation === false) return hold('방학 게시 꺼짐');
      // postWeekly re-reads the record under its lock before posting.
      const existing = preview ? undefined : await deps.published(range.week, current);
      if (existing && !force && !existing.menuSnapshot) {
        result.status = 'skipped'; result.mediaId = existing.mediaId!;
        return { result };
      }
      if (existing && scheduled && !force && settings?.posting.replaceWeekly === false) {
        return { result: { ...hold('주간 재게시 꺼짐').result, mediaId: existing.mediaId! } };
      }
      // The first post of a table whose days are all over, as on a Friday evening for the campus restaurants, helps
      // nobody, unless the operator chose that very day for this week.
      const over = today >= lastMenuDay(current, range.monday), chosen = manual || (over && !!settings && postDay(settings, range.monday) === today);
      if (!preview && scheduled && !force && !existing && !vacation && over && !chosen) {
        console.info(`${range.week} ${current}: 한 주가 이미 끝나 새로 올리지 않습니다.`);
        result.status = 'skipped';
        return { result };
      }
      const fetched = await deps.fetch(current, range);
      const menus = vacation ? { ...fetched, vacation: true as const } : fetched;
      // In a semester the first post goes out even before the school enters any menu; its blank days say so,
      // and the post is replaced once a future meal is added. In a vacation week a blank menu usually means a
      // closed restaurant, so the first post waits for a future meal too and even `force` never posts a blank week.
      if (!preview && ((vacation && !servesInWeek(menus, lookup.holidays)) || ((existing || (vacation && !chosen)) && !force
        && !hasFutureAddition(menus, existing?.menuSnapshot ?? [], today, vacation ? lookup.holidays : undefined)))) {
        result.status = 'skipped';
        if (existing) result.mediaId = existing.mediaId!;
        else console.info(`${range.week} ${current}: 방학이고 새로 올릴 식단이 없어 게시하지 않습니다.`);
        if (vacation) result.vacation = lookup.semester ?? '학기 밖';
        return { result };
      }
      if (preview && vacation && !servesInWeek(menus, lookup.holidays)) result.unposted = true;
      const prepared = prepareWeekly(menus, existing?.menuSnapshot, today, !!existing);
      if (lookup?.note) result.holidayNote = lookup.note;
      const closed = lookup ? withClosures(prepared, lookup.holidays, lookup.terms, settings) : prepared;
      const data = settings ? withInfo(closed, settings, lookup ?? { holidays: new Map() }) : closed;
      // The caption must not promise a replacement that no scheduled run would make, as after the week's last one.
      if (settings) {
        const final = !looksAgain(settings, current, range.monday, today) || !settings.posting.replaceWeekly || !!heldBy(settings, 'weekly', current, true) || (vacation && !settings.posting.vacation);
        data.caption = weeklyCaption(current, data.updatedOn, data.vacation, !final, settings.caption);
      }
      result.images = (await deps.render(settings ? shown(data, settings) : data)).images;
      if (!preview) return { result, data };
      result.status = 'preview';
      result.caption = data.caption;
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

/**
 * A run for the week it was given or, without one, for the weeks the operator's posting day makes due: none, one, or
 * this week and then the next. A preview or a named restaurant always gets a week, so it never ends without an image or a post.
 */
export async function runWeeks(range: WeeklyRange | undefined, kind: WeeklyKind | 'all', preview: boolean, force: boolean, deps: WeeklyDependencies, today = seoulDate(), manual = false): Promise<WeeklyResult[]> {
  const settings = deps.settings ?? DEFAULT_SETTINGS;
  const ranges = range ? [range] : kind !== 'all' || preview || manual ? [weeklyRange(today)] : weeksOn(settings, today).map(monday => weeklyRange(monday));
  if (!ranges.length) {
    console.info(`${today}: ${REST_DAY}, 주간 피드를 게시하지 않습니다.`);
    return WEEKLY_KINDS.map(current => ({ kind: current, week: weeklyRange(today).week, status: 'skipped', held: heldBy(settings, 'weekly', current, true) ?? REST_DAY }));
  }
  const results: WeeklyResult[] = [];
  for (const current of ranges) results.push(...await runWeekly(current, kind, preview, force, deps, today, manual));
  return results;
}
