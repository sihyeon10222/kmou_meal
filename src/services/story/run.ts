import { safeError } from '../../utils/safe-error.js';
import { fetchDailyMenu } from '../../clients/kmou/residence.js';
import { fetchCoopDailyMenu } from '../../clients/kmou/coop.js';
import { resolveRun } from './modes.js';
import type { RunMode, StoryMode, StoryRenderData, StoryRequest } from '../../domain/story.js';
import { dormitoryStory, coopStory } from './data.js';
import { PublishedStoryError } from './post.js';
import type { StoryArtReport } from '../../renderer/art/decorate.js';
import type { SemesterVerdict } from '../semester.js';
import type { HolidayLookup } from '../holidays.js';
import { dayClosure } from '../../domain/closure.js';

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
  stage?: 'fetch' | 'render' | 'publish' | 'health';
  /** Set when a real run rested because the target date is outside the semesters. */
  vacation?: string;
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
  /** Called once before the first fetch when a run renders anything, to start slow setup early. */
  warmUp?: (publishing: boolean) => void;
  /** Real runs only. Omitted, the run publishes on any date. */
  semester?: (date: string) => Promise<SemesterVerdict>;
  /** Never rejects. Omitted, no day is judged a holiday closure. */
  holidays?: (dates: readonly string[]) => Promise<HolidayLookup>;
  /**
   * Replaces publishing on a vacation day: confirms the accounts still work and keeps the free
   * Supabase project active, so the first run of the next semester does not find it paused.
   */
  healthCheck?: () => Promise<void>;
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
  for (const request of requests) if (!request.skip && !pending.has(key(request))) start(request);
  return async (request: StoryRequest): Promise<Menu> => {
    const promise = pending.get(key(request)) ?? start(request);
    try {
      return await promise;
    } catch (error) {
      if (pending.get(key(request)) === promise) pending.delete(key(request));
      throw error;
    }
  };
}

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
 */
export async function runStories(mode: RunMode, baseDate: string, preview: boolean, deps: RunDependencies): Promise<RunResult[]> {
  const requests = resolveRun(mode, baseDate);
  const results = requests.map((request): RunResult => ({ mode: request.mode, targetDate: request.targetDate, status: 'skipped' }));
  if (!preview && deps.semester) {
    // Every Story of a run targets the same date.
    const verdict = await deps.semester(requests[0]!.targetDate);
    if (!verdict.inTerm) return restForVacation(results, verdict, deps.healthCheck);
  }
  if (requests.some(request => !request.skip)) deps.warmUp?.(!preview);
  const menu = prefetchMenus(requests, deps);
  const holidays = deps.holidays?.(requests.filter(request => !request.skip).map(request => request.targetDate));

  /** Resolves to the rendered Story, or undefined when it was skipped or failed. Never rejects. */
  const prepare = async (index: number): Promise<PreparedStory | undefined> => {
    const request = requests[index]!;
    const result = results[index]!;
    if (request.skip) {
      console.log(`${request.targetDate} ${request.mode}: 주말 학식 skip`);
      return undefined;
    }
    try {
      result.stage = 'fetch';
      const fetched = await menu(request);
      const data = storyData(request, fetched);
      const lookup = await holidays;
      if (lookup?.note) result.holidayNote = lookup.note;
      // Judged on the whole day, so a lunch-only Story of a closed day says the same as the full one.
      const closure = lookup && dayClosure(request.targetDate, storyData({ ...request, scope: 'full' }, fetched).sections, lookup.holidays, lookup.terms);
      if (closure) {
        data.closure = result.closure = closure;
        data.sections = data.sections.map(section => ({ ...section, items: [] }));
        console.info(`${request.targetDate} ${request.restaurant}: 정상 조회, 쉬는 날이라 '${closure}' 안내를 생성합니다.`);
      }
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
  return results;
}

async function restForVacation(results: RunResult[], verdict: SemesterVerdict, healthCheck?: () => Promise<void>): Promise<RunResult[]> {
  console.log(`${results[0]!.targetDate}: 방학이라 게시하지 않습니다. ${verdict.note}`);
  for (const result of results) result.vacation = verdict.note;
  try {
    await healthCheck?.();
  } catch (error) {
    for (const result of results) {
      result.status = 'failed';
      result.stage = 'health';
      result.error = safeError(error);
    }
    console.error(`방학 중 계정 점검 실패: ${results[0]!.error}`);
  }
  return results;
}
