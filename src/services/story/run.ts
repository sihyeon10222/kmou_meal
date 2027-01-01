import { safeError } from '../../utils/safe-error.js';
import { fetchDailyMenu } from '../../clients/kmou/residence.js';
import { fetchCoopDailyMenu } from '../../clients/kmou/coop.js';
import { resolveRun } from './modes.js';
import { BATCH_MODES, type RunMode, type StoryMode, type StoryOptions, type StoryRenderData, type StoryRequest } from '../../domain/story.js';
import { dormitoryStory, coopStory } from './data.js';
import { PublishedStoryError } from './post.js';
import type { StoryArtReport } from '../../renderer/art/decorate.js';
import type { HolidayLookup } from '../holidays.js';
import { dayClosure, hasFood } from '../../domain/closure.js';
import { restaurantInfo, titleOn, unservedNotices } from '../../domain/restaurant-info.js';
import { ALREADY_UP, heldBy, switchedOff, type Settings } from '../../domain/settings.js';
import { inTerm } from '../../domain/semester.js';
import { coversDay, editSections, type MenuEdits } from '../../domain/menu-edits.js';
import type { MenuNote } from '../../domain/menu.js';

export interface RunResult {
  mode: StoryMode;
  targetDate: string;
  status: 'published' | 'preview' | 'skipped' | 'failed';
  imagePath?: string;
  error?: string;
  warning?: string;
  mediaId?: string;
  emptyMenu?: boolean;
  /** The closure notice shown instead of the menu, such as `개천절 휴무`. */
  closure?: string;
  /** Set when holidays came from the offline computation instead of the holiday calendar. */
  holidayNote?: string;
  art?: StoryArtReport;
  /** The operator's own text stands in some of its cells. */
  edited?: true;
  /** What to look at although the menu could be read. */
  notes?: MenuNote[];
  stage?: 'fetch' | 'render' | 'publish' | 'health';
  /** Set when a real run skipped a restaurant without a menu on a vacation day: the semesters it was judged by. */
  vacation?: string;
  /** Set in a preview when a real run would leave the restaurant out for that reason. */
  unposted?: true;
  /** Set when a real run left the restaurant out: the switch that is off, or that its Story is up already. */
  held?: string;
}
export interface RunDependencies {
  fetchDormitory: typeof fetchDailyMenu;
  fetchBadaro: typeof fetchDailyMenu;
  fetchCoop: typeof fetchCoopDailyMenu;
  render: (data: StoryRenderData) => Promise<string>;
  /**
   * Prepares a rendered Story for publishing (upload, Instagram container) and returns the function
   * that publishes it. Preparation overlaps with other Stories; the returned functions are called
   * one at a time, in request order.
   */
  stage: (data: StoryRenderData, imagePath: string) => Promise<() => Promise<unknown>>;
  /** Whether an earlier run posted this Story already. Omitted, every Story counts as new. */
  published?: (date: string, mode: StoryMode) => Promise<boolean>;
  /** Called once before the first fetch when a run renders anything, to start slow setup early. */
  warmUp?: (publishing: boolean) => void;
  /** Never rejects. Omitted, no day is judged a holiday closure or a vacation day. */
  holidays?: (dates: readonly string[]) => Promise<HolidayLookup>;
  /**
   * Runs on a vacation day without a single Story: confirms the accounts still work and keeps the free
   * Supabase project active, so the next Story does not find a rejected token or a paused project.
   */
  healthCheck?: () => Promise<void>;
  /** What the operator changed. Omitted, everything is posted and images carry no restaurant information. */
  settings?: Settings;
  /** Menus the operator typed, which come before the school's. */
  edits?: MenuEdits;
}

export type Menu = Awaited<ReturnType<typeof fetchDailyMenu>> | Awaited<ReturnType<typeof fetchCoopDailyMenu>>;

/**
 * Starts every school request of the batch at once. Snack and staff Stories share one coop
 * response. A failed response is dropped when it is consumed, so the next Story retries it.
 */
function prefetchMenus(requests: StoryRequest[], deps: RunDependencies) {
  const pending = new Map<string, Promise<Menu>>();
  const key = (request: StoryRequest) => `${request.restaurant === 'snack' || request.restaurant === 'teacher' ? 'coop' : request.restaurant}:${request.targetDate}`;
  const start = (request: StoryRequest): Promise<Menu> => {
    const promise: Promise<Menu> = request.restaurant === 'dormitory' ? deps.fetchDormitory(request.targetDate)
      : request.restaurant === 'badaro' ? deps.fetchBadaro(request.targetDate)
      : deps.fetchCoop(request.targetDate);
    // Rejections are reported to the consuming Story, not as unhandled rejections.
    promise.catch(() => undefined);
    pending.set(key(request), promise);
    return promise;
  };
  const typed = (request: StoryRequest) => coversDay(deps.edits, request.restaurant, request.targetDate);
  for (const request of requests) if (!request.skip && !typed(request) && !pending.has(key(request))) start(request);
  return async (request: StoryRequest): Promise<Menu> => {
    if (typed(request)) return blankMenu(request);
    const promise = pending.get(key(request)) ?? start(request);
    try {
      return await promise;
    } catch (error) {
      if (pending.get(key(request)) === promise) pending.delete(key(request));
      throw error;
    }
  };
}

/** What the operator's own menu is put into when the school's is not needed. */
const blankMenu = ({ restaurant, targetDate: date }: StoryRequest): Menu => restaurant === 'dormitory' || restaurant === 'badaro' ? null
  : { date, snackCorner: { western: [], ramen: [], snack: [], setMeal: [] }, staffRestaurant: { breakfast: [], lunch: [], dinner: [] } };

export function storyData(request: StoryRequest, menu: Menu): StoryRenderData {
  return request.restaurant === 'dormitory' || request.restaurant === 'badaro'
    ? dormitoryStory(request, menu as Awaited<ReturnType<typeof fetchDailyMenu>>)
    : coopStory(request, menu as Awaited<ReturnType<typeof fetchCoopDailyMenu>>);
}

function fail(result: RunResult, error: unknown): void {
  if (error instanceof PublishedStoryError) {
    result.status = 'published';
    result.mediaId = error.mediaId;
    result.warning = safeError(error);
    delete result.stage;
    console.warn(`${result.mode}: ${result.warning}`);
    return;
  }
  result.status = 'failed';
  result.error = safeError(error);
  console.error(`${result.mode} (${result.stage}): ${result.error}`);
}

/** A rendered Story. `staged` resolves to the function that publishes it, and never rejects. */
interface PreparedStory {
  staged?: Promise<{ publish: () => Promise<unknown> } | { error: unknown }>;
}

/**
 * Stories are published strictly one after another in request order. Fetching, rendering and the
 * preparation for publishing (upload, Instagram container) do not wait for earlier Stories to be
 * published: Stories are rendered one at a time in request order, and each is staged as soon as it
 * is rendered. A failed Story never blocks the next; the caller records the results and exits with
 * a failure status.
 *
 * A Story that is up already is left alone unless `force` says otherwise, so the evening's run does not repeat what the
 * operator posted by hand, and a run repeated after a failure only makes up for what is missing.
 */
export async function runStories(mode: RunMode, baseDate: string, preview: boolean, deps: RunDependencies,
  { force = false, manual = false }: Pick<StoryOptions, 'force' | 'manual'> = {}): Promise<RunResult[]> {
  const requests = resolveRun(mode, baseDate);
  const results = requests.map((request): RunResult => ({ mode: request.mode, targetDate: request.targetDate, status: 'skipped' }));
  const batch = (BATCH_MODES as readonly string[]).includes(mode), scheduled = batch && !manual;
  for (const [index, request] of requests.entries()) {
    if (preview || request.skip || !deps.settings) continue;
    const held = manual ? batch ? switchedOff(deps.settings, 'story', request.restaurant) : undefined
      : heldBy(deps.settings, 'story', request.restaurant, scheduled, request.targetDate);
    if (held) results[index]!.held = held;
  }
  // Decided before anything is fetched, drawn or recorded: a switched-off run leaves no trace to clean up.
  const active = requests.filter((request, index) => !request.skip && !results[index]!.held);
  if (active.length) deps.warmUp?.(!preview);
  const menu = prefetchMenus(active, deps);
  const holidays = active.length ? deps.holidays?.(active.map(request => request.targetDate)) : undefined;

  /** Resolves to the rendered Story, or undefined when it was skipped or failed. Never rejects. */
  const prepare = async (index: number): Promise<PreparedStory | undefined> => {
    const request = requests[index]!;
    const result = results[index]!;
    if (request.skip) {
      console.log(`${request.targetDate} ${request.mode}: 주말 학식 skip`);
      return undefined;
    }
    if (result.held) {
      console.log(`${request.targetDate} ${request.restaurant}: ${result.held}, 게시하지 않습니다.`);
      return undefined;
    }
    try {
      const lookup = await holidays;
      const vacationDay = !!lookup?.terms?.length && !inTerm(request.targetDate, lookup.terms);
      if (!preview && scheduled && vacationDay && deps.settings?.posting.vacation === false) {
        result.held = '방학 게시 꺼짐';
        console.log(`${request.targetDate} ${request.restaurant}: ${result.held}, 게시하지 않습니다.`);
        return undefined;
      }
      result.stage = 'fetch';
      if (!preview && !force && await deps.published?.(request.targetDate, request.mode)) {
        result.held = ALREADY_UP;
        delete result.stage;
        console.log(`${request.targetDate} ${request.restaurant}: 이미 올라가 있어 건너뜁니다.`);
        return undefined;
      }
      const fetched = await menu(request);
      const read = (of: StoryRequest) => {
        const data = storyData(of, fetched), { sections, edited } = editSections(data.sections, deps.edits, request.restaurant, request.targetDate);
        if (edited.length) result.edited = true;
        return { ...data, sections };
      };
      const data = read(request);
      const notes = fetched && 'notes' in fetched ? fetched.notes?.filter(({ key }) => !key.startsWith('twice:') || key.endsWith(`:${request.restaurant}`)) : undefined;
      if (notes?.length) result.notes = notes;
      if (lookup?.note) result.holidayNote = lookup.note;
      // Judged on the whole day, so a lunch-only Story of a closed day says the same as the full one.
      const closure = lookup && dayClosure(request.targetDate, read({ ...request, scope: 'full' }).sections, lookup.holidays);
      // During a vacation a restaurant without a menu is usually closed, sometimes for weeks: it is not posted.
      const resting = vacationDay && (!!closure || !hasFood(data.sections));
      if (resting && preview) result.unposted = true;
      if (!preview && resting) {
        console.info(`${request.targetDate} ${request.restaurant}: 방학이고 올라온 식단이 없어 게시하지 않습니다.`);
        result.vacation = lookup.semester ?? '학기 밖';
        delete result.stage;
        return undefined;
      }
      if (closure) {
        data.closure = result.closure = closure;
        data.sections = data.sections.map(section => ({ ...section, items: [] }));
        console.info(`${request.targetDate} ${request.restaurant}: 정상 조회, 쉬는 날이라 '${closure}' 안내를 생성합니다.`);
      }
      const unserved = !closure && deps.settings && unservedNotices(request.restaurant, request.targetDate, data.sections, deps.settings, lookup ?? { holidays: new Map() });
      if (unserved) data.unserved = unserved;
      const info = deps.settings && restaurantInfo(request.restaurant,
        [{ date: request.targetDate, sections: data.sections, ...(closure ? { closure } : {}) }], deps.settings, lookup ?? { holidays: new Map() });
      if (info) data.info = info;
      const title = deps.settings && titleOn(deps.settings, request.restaurant, request.targetDate);
      if (title) data.title = title;
      result.emptyMenu = !closure && data.sections.every(section => section.items.length === 0);
      if (result.emptyMenu) {
        console.info(`${request.targetDate} ${request.restaurant}: 정상 조회, 학교가 아직 식단을 올리지 않아 업데이트 전 안내를 생성합니다.`);
      }
      result.stage = 'render';
      result.imagePath = await deps.render(data);
      if (preview) return {};
      result.stage = 'publish';
      // Staging continues while the next Story is rendered; its failure is reported at publish time.
      return { staged: deps.stage(data, result.imagePath).then(publish => ({ publish }), (error: unknown) => ({ error })) };
    } catch (error) {
      fail(result, error);
      return undefined;
    }
  };

  // The preparation lane runs ahead of the publishing loop below, one Story at a time.
  const prepared: Promise<PreparedStory | undefined>[] = [];
  for (const index of requests.keys()) {
    prepared.push((prepared.at(-1) ?? Promise.resolve()).then(() => prepare(index)));
  }
  for (const [index, pending] of prepared.entries()) {
    const story = await pending;
    if (!story) continue;
    const result = results[index]!;
    try {
      if (story.staged) {
        const staged = await story.staged;
        if ('error' in staged) throw staged.error;
        const posted = await staged.publish();
        if (typeof posted === 'object' && posted !== null && 'mediaId' in posted && typeof posted.mediaId === 'string') {
          result.mediaId = posted.mediaId;
        }
      }
      result.status = preview ? 'preview' : 'published';
      delete result.stage;
    } catch (error) {
      fail(result, error);
    }
  }
  if (results.some(result => result.vacation) && results.every(result => result.status === 'skipped')) await checkAccounts(results, deps.healthCheck);
  return results;
}

/** Publishing would have shown a broken account; a day that publishes nothing has to ask. */
async function checkAccounts(results: RunResult[], healthCheck?: () => Promise<void>): Promise<void> {
  try {
    await healthCheck?.();
  } catch (error) {
    for (const result of results.filter(item => item.vacation)) {
      result.status = 'failed';
      result.stage = 'health';
      result.error = safeError(error);
    }
    console.error(`방학 중 계정 점검 실패: ${safeError(error)}`);
  }
}
