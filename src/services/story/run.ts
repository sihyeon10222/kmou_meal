import { safeError } from '../../utils/safe-error.js';
import { fetchDailyMenu } from '../../clients/kmou/residence.js';
import { fetchCoopDailyMenu } from '../../clients/kmou/coop.js';
import { resolveRun } from './modes.js';
import type { RunMode, StoryMode, StoryRenderData, StoryRequest } from '../../domain/story.js';
import { dormitoryStory, coopStory } from './data.js';
import { PublishedStoryError } from './post.js';
import type { StoryArtReport } from '../../renderer/art/decorate.js';

export interface RunResult {
  mode: StoryMode;
  targetDate: string;
  status: 'published' | 'preview' | 'skipped' | 'failed';
  imagePath?: string;
  error?: string;
  warning?: string;
  mediaId?: string;
  emptyMenu?: boolean;
  art?: StoryArtReport;
  stage?: 'fetch' | 'render' | 'publish';
}
export interface RunDependencies {
  fetchDormitory: typeof fetchDailyMenu;
  fetchBadaro: typeof fetchDailyMenu;
  fetchCoop: typeof fetchCoopDailyMenu;
  render: (data: StoryRenderData) => Promise<string>;
  publish: (data: StoryRenderData, imagePath: string) => Promise<unknown>;
  /** Called once before the first fetch when a run will publish, to start slow setup early. */
  warmUp?: () => void;
}

type Menu = Awaited<ReturnType<typeof fetchDailyMenu>> | Awaited<ReturnType<typeof fetchCoopDailyMenu>>;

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

function storyData(request: StoryRequest, menu: Menu): StoryRenderData {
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

/**
 * Stories are published strictly one after another in request order. While one Story is
 * being published, the next one is fetched and rendered. A failed Story never blocks the next;
 * the caller records the results and exits with a failure status.
 */
export async function runStories(mode: RunMode, baseDate: string, preview: boolean, deps: RunDependencies): Promise<RunResult[]> {
  const requests = resolveRun(mode, baseDate);
  const results = requests.map((request): RunResult => ({ mode: request.mode, targetDate: request.targetDate, status: 'skipped' }));
  if (!preview && requests.some(request => !request.skip)) deps.warmUp?.();
  const menu = prefetchMenus(requests, deps);

  /** Resolves to the rendered Story, or undefined when it was skipped or failed. Never rejects. */
  const prepare = async (index: number): Promise<{ data: StoryRenderData; imagePath: string } | undefined> => {
    const request = requests[index]!;
    const result = results[index]!;
    if (request.skip) {
      console.log(`${request.targetDate} ${request.mode}: 주말 학식 skip`);
      return undefined;
    }
    try {
      result.stage = 'fetch';
      const data = storyData(request, await menu(request));
      result.emptyMenu = data.sections.every(section => section.items.length === 0);
      if (result.emptyMenu) {
        console.info(`${request.targetDate} ${request.restaurant}: 정상 조회, 등록된 식단 없음 안내를 생성합니다.`);
      }
      result.stage = 'render';
      result.imagePath = await deps.render(data);
      return { data, imagePath: result.imagePath };
    } catch (error) {
      fail(result, error);
      return undefined;
    }
  };

  let next: Promise<Awaited<ReturnType<typeof prepare>>> | undefined = requests.length ? prepare(0) : undefined;
  for (let index = 0; index < requests.length; index++) {
    const story = await next;
    next = index + 1 < requests.length ? prepare(index + 1) : undefined;
    if (!story) continue;
    const result = results[index]!;
    try {
      if (!preview) {
        result.stage = 'publish';
        const posted = await deps.publish(story.data, story.imagePath);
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
