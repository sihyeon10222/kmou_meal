import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { fetchDailyMenu, fetchBadaroMenu } from '../../clients/kmou/residence.js';
import { fetchCoopDailyMenu } from '../../clients/kmou/coop.js';
import { createStoryRenderer } from '../../renderer/story-renderer.js';
import { runStories } from './run.js';
import { createPublishingServices } from '../../clients/publishing.js';
import type { StoryOptions, StoryMode } from '../../domain/story.js';
import { stageStoryPost } from './post.js';
import { storySummary } from './summary.js';
import { artMode } from '../../domain/art.js';
import { createStoryArt, type StoryArtOptions, type StoryArtReport } from '../../renderer/art/decorate.js';
import { bundledFoodLibrary, extendFoodLibrary, type FoodLibrary } from '../../renderer/art/food-library.js';
import { createGeminiFoodImage, geminiConfig, type FoodImageClient } from '../../clients/google/food-image.js';
import { fetchModelGuide, type ModelGuide } from '../../clients/google/picture-models.js';
import { createFoodPictureStore } from '../../clients/supabase/food-store.js';
import { storageConfig } from '../../config/publishing.js';
import { safeError } from '../../utils/safe-error.js';
import { createFoodPainter, type PainterSummary, type RunPainter } from './food-painter.js';
import { artFailureLine, artFailures, budgetLine, notifyArtFailures, notifyEmptyMenus, notifyPainting } from './notifications.js';
import { emptyMenuStreaks } from './empty-watch.js';
import type { RunResult } from './run.js';
import { holidaysFor, type HolidayLookup } from '../holidays.js';
import { notifyDependencyUpdates } from '../dependency-updates.js';
import { pruneOldImages } from '../retention.js';
import { seoulDate } from '../../domain/dates.js';
import { picturePrice } from '../../domain/picture-model.js';
import type { Upkeep } from '../../domain/publishing.js';
import { BUDGET_VARIABLE, DEFAULT_SETTINGS, drawingBudget, serializeSettings, type Settings } from '../../domain/settings.js';
import { watchPause } from '../pause.js';
import { watchPictureModels } from '../picture-models.js';
import { watchSchoolNotices } from '../school-notices.js';
import { watchMenuNotes } from '../menu-notes.js';
import { watchBot } from '../bot-watch.js';
import type { MenuEdits } from '../../domain/menu-edits.js';

export async function executeStories({ mode, baseDate, preview, art, force = false, manual = false }: StoryOptions, settings: Settings = DEFAULT_SETTINGS, edits?: MenuEdits) {
  await mkdir('output', { recursive: true });
  // Previews and weekend skips never initialize the publishing services.
  const getServices = createPublishingServices();
  const artReports = new Map<StoryMode, StoryArtReport>();
  const artwork = storyArtwork(art ?? process.env.STORY_ART_MODE, settings, preview);
  let modelGuide: Promise<ModelGuide> | undefined;
  const readModelGuide = () => modelGuide ??= fetchModelGuide();
  const pictures = foodPictures(artwork.mode === 'generate', drawingBudget(settings, process.env[BUDGET_VARIABLE]), settings.art.model, readModelGuide);
  const renderer = createStoryRenderer({ art: createStoryArt({
    ...artwork, library: pictures.library, ...(pictures.painter ? { painter: pictures.painter } : {}),
  }), onArtReport: (data, report) => { artReports.set(data.request.mode, report); } });
  const fetchers = { fetchDormitory: fetchDailyMenu, fetchBadaro: fetchBadaroMenu, fetchCoop: fetchCoopDailyMenu };
  let holidayLookup: Promise<HolidayLookup> | undefined;
  const results = await runStories(mode, baseDate, preview, {
    ...fetchers,
    settings, ...(edits ? { edits } : {}),
    holidays: dates => holidayLookup = holidaysFor(dates),
    published: async (date, storyMode) => (await getServices()).storage.storyPublished(date, storyMode),
    healthCheck: async () => { await (await getServices()).storage.touch(); },
    // Start Chromium, and for a real run verify the Instagram account and Storage bucket, while menus
    // are fetched. Failures surface when the browser or the services are first used.
    warmUp: publishing => {
      renderer.warmUp();
      if (publishing) getServices().catch(() => undefined);
    },
    render: async data => {
      const image = await renderer.render(data);
      console.log(`Story 이미지: ${image}`);
      return image;
    },
    stage: async (data, image) => {
      const { storage, instagram } = await getServices();
      const { targetDate, mode: storyMode } = data.request;
      return stageStoryPost(targetDate, storyMode, image, storage, instagram, async record => {
        await writeFile(`output/${targetDate}-${storyMode}-${record.runId}.publish.json`, JSON.stringify(record, null, 2));
      });
    },
  }, { force, manual }).finally(() => renderer.close());
  for (const result of results) {
    const report = artReports.get(result.mode);
    if (report) result.art = report;
  }
  const gemini = pictures.painter?.summary();
  const recordPath = `output/${baseDate}-${mode}-${randomUUID()}.run.json`;
  const record = { mode, baseDate, preview, force, manual, settings: JSON.parse(serializeSettings(settings)) as unknown, results, ...(gemini ? { gemini } : {}) };
  await writeFile(recordPath, JSON.stringify(record, null, 2));
  console.log(JSON.stringify(results, null, 2));
  if (gemini) console.log(JSON.stringify({ gemini }));
  // Upkeep that rides on every real run, vacation days included. None of it rejects or changes the run's result.
  const upkeep = preview ? [] : (await Promise.all([
    watchPause(settings, seoulDate(), getServices),
    watchBot(seoulDate()),
    watchEmptyMenus(results, holidayLookup, fetchers),
    watchArtFailures(results),
    prunePublishedImages(getServices),
    watchDependencyUpdates(),
    watchPictureModels(settings, readModelGuide),
    watchSchoolNotices(),
    watchMenuNotes(results.flatMap(({ notes = [] }) => notes)),
  ])).filter(line => line !== undefined);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, storySummary(results, gemini, settings) + upkeep.map(({ line }) => `\n${line}\n`).join(''));
  }
  const spent = gemini && await watchPainting(gemini, preview);
  const news = [...upkeep, ...(spent ? [spent] : [])].filter(({ fresh, topic }) => fresh && !(topic && settings.muted[topic])), notices = news.map(({ line }) => line);
  const opens = [...new Set(news.flatMap(({ opens }) => opens ?? []))];
  // The Telegram report reads the record after this process ends. The first copy stands if a check above never returns.
  if (notices.length) {
    await writeFile(recordPath, JSON.stringify({ ...record, notices, ...(opens.length ? { opens } : {}) }, null, 2)).catch(error => {
      console.warn(`텔레그램으로 보낼 알림을 기록하지 못했습니다: ${safeError(error)}`);
    });
  }
  return results;
}

/**
 * The art a run uses. A workflow input or `--art` names a mode; `auto`, what scheduled runs pass, follows the
 * settings, except that a preview never draws: it would spend money on, and write to, what the next real run keeps.
 */
export function storyArtwork(requested: string | undefined, { art }: Settings, preview: boolean): Pick<StoryArtOptions, 'mode' | 'food' | 'sides' | 'mascots' | 'dishes' | 'readers'> {
  const names = { dishes: art.dishes, readers: { reader: art.reader, judge: art.judge } };
  if (requested !== 'auto') return { mode: artMode(requested, 'library'), ...names };
  if (art.food === 'off' && !art.mascot) return { mode: 'off' };
  return { mode: art.food === 'generate' && !preview ? 'generate' : 'library', food: art.food !== 'off', sides: art.sides, mascots: art.mascot, ...names };
}

/** Reports a restaurant whose menu stays blank for days: those Stories publish fine, so nothing else would. */
async function watchEmptyMenus(results: readonly RunResult[], lookup: Promise<HolidayLookup> | undefined,
  fetchers: Parameters<typeof emptyMenuStreaks>[2]): Promise<Upkeep | undefined> {
  try {
    const streaks = await emptyMenuStreaks(results, await lookup, fetchers);
    if (!streaks.length) return undefined;
    const line = `⚠️ 빈 식단 ${streaks[0]!.dates.length}일 연속: ${streaks.map(streak => streak.title).join(', ')}. 학교 식단 페이지에도 메뉴가 없으면 할 일이 없습니다. 페이지에는 메뉴가 보이면 읽는 방식이 어긋난 것이니, '식단 고치기'에서 직접 입력해 주세요.`;
    console.warn(line);
    const fresh = await notifyEmptyMenus(streaks).catch(error => {
      console.warn(`빈 식단 알림을 보내지 못했습니다: ${safeError(error)}`);
      return true;
    });
    return { line, fresh, opens: 'meals', topic: 'menus' };
  } catch (error) {
    console.warn(`빈 식단을 확인하지 못했습니다: ${safeError(error)}`);
    return undefined;
  }
}

/** Reports a picture AI that fails, such as a rejected key: those Stories publish without the picture and the run succeeds. */
async function watchArtFailures(results: readonly RunResult[]): Promise<Upkeep | undefined> {
  const failures = artFailures(results);
  if (!failures.length) return undefined;
  const line = artFailureLine(failures);
  console.warn(line);
  const fresh = await notifyArtFailures(failures, seoulDate()).catch(error => {
    console.warn(`음식 그림 오류 알림을 보내지 못했습니다: ${safeError(error)}`);
    return true;
  });
  const kinds = failures.map(({ kind }) => kind);
  const opens = kinds.includes('gemini-model') ? 'model' : kinds.includes('cloudflare-model') ? 'reader' : kinds.some(kind => kind !== 'other') ? 'secrets' : undefined;
  return { line, fresh, topic: 'art', ...(opens ? { opens } : {}) };
}

/** Reports Dependabot updates that stopped merging, which no failed run would ever show. */
async function watchDependencyUpdates(): Promise<Upkeep | undefined> {
  try {
    const problems = await notifyDependencyUpdates();
    if (!problems || (!problems.stuck.length && !problems.overdue)) return undefined;
    const pulls = problems.stuck.map(pull => `https://github.com/${process.env.GITHUB_REPOSITORY}/pull/${pull.number}`);
    const line = `⚠️ 코드의 자동 업데이트가 멈춰 있습니다${problems.overdue ? '(오랫동안 병합 없음)' : ''}. 그대로 두어도 게시는 계속됩니다.${pulls.length ? ` 검사에 걸린 업데이트는 아래 주소에서 'Close pull request'를 눌러 닫아도 됩니다. 90일 넘게 열어 두면 다음 업데이트도 오지 않습니다.\n${pulls.join('\n')}` : ''}`;
    console.warn(line);
    return { line, fresh: problems.told, topic: 'updates' };
  } catch (error) {
    console.warn(`의존성 업데이트 상태를 확인하지 못했습니다: ${safeError(error)}`);
    return undefined;
  }
}

/** Runs on every real Daily run, vacation days included, so storage never grows past the free plan. */
async function prunePublishedImages(getServices: ReturnType<typeof createPublishingServices>): Promise<Upkeep> {
  let result: Awaited<ReturnType<typeof pruneOldImages>>;
  try {
    result = await pruneOldImages((await getServices()).storage, seoulDate());
  } catch (error) {
    result = { folders: 0, files: 0, error: safeError(error) };
  }
  const line = result.error
    ? `⚠️ 오래된 게시 이미지 정리 실패(다음 실행에서 다시 시도): ${result.error}`
    : `오래된 게시 이미지 정리: 폴더 ${result.folders}개, 파일 ${result.files}개 삭제`;
  (result.error ? console.warn : console.log)(line);
  return { line, fresh: false };
}

/** Reports what the run's pictures cost. The Stories are already out, so a failed notice is only a warning. */
async function watchPainting(painter: PainterSummary, preview: boolean): Promise<Upkeep | undefined> {
  const line = budgetLine(painter);
  const fresh = await notifyPainting(painter, preview).catch(error => {
    console.warn(`Gemini 그림 비용 알림을 보내지 못했습니다: ${safeError(error)}`);
    return true;
  });
  return line ? { line, fresh, topic: 'art' } : undefined;
}

const positive = (value: string | undefined, fallback: number) => {
  const number = Number(value);
  return value?.trim() && Number.isFinite(number) && number >= 0 ? number : fallback;
};

/**
 * The bundled library, plus the pictures earlier runs drew and kept in Supabase. With `generate`, a
 * Gemini API key and Supabase configured, a dish still missing is drawn once and kept for good.
 */
function foodPictures(generate: boolean, monthlyBudget: number, model: string, readGuide: () => Promise<ModelGuide>): { library: () => Promise<FoodLibrary>; painter?: RunPainter } {
  const storage = storageConfig();
  const store = storage && createFoodPictureStore(storage);
  let library: Promise<FoodLibrary> | undefined;
  const load = () => library ??= bundledFoodLibrary().then(async base => {
    if (!store) return base;
    try { return extendFoodLibrary(base, await store.list(), id => store.read(id)); }
    catch (error) {
      // Stories go out with the bundled pictures when the drawn ones cannot be read.
      console.warn(`저장된 음식 그림을 읽지 못해 기본 보관함만 씁니다: ${safeError(error)}`);
      return base;
    }
  });
  const gemini = generate ? geminiConfig() : undefined;
  if (!store || !gemini) return { library: load };
  const { client, pictureUsd } = pictureClient(gemini.apiKey, model, readGuide);
  return {
    library: load,
    painter: createFoodPainter(client, store, { perRun: positive(process.env.GEMINI_IMAGES_PER_RUN, Number.POSITIVE_INFINITY), monthlyBudget, pictureUsd }),
  };
}

/** Draws with the operator's model at Google's prices, read only when something is drawn. A page that cannot be read leaves the prices the code knows. */
export function pictureClient(apiKey: string, model: string, readGuide: () => Promise<ModelGuide>): { client: FoodImageClient; pictureUsd: () => Promise<number> } {
  const listed = () => readGuide().then(guide => guide.models, () => undefined);
  return {
    client: createGeminiFoodImage({ apiKey, model: {
      id: model,
      async rates(answered) {
        const models = await listed();
        return picturePrice(models?.some(({ id }) => id === answered) ? answered! : model, models).rates;
      },
    } }),
    pictureUsd: async () => picturePrice(model, await listed()).usd,
  };
}
