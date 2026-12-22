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
import { createStoryArt, type StoryArtReport } from '../../renderer/art/decorate.js';
import { bundledFoodLibrary, extendFoodLibrary, type FoodLibrary } from '../../renderer/art/food-library.js';
import { createGeminiFoodImage, geminiConfig } from '../../clients/google/food-image.js';
import { createFoodPictureStore } from '../../clients/supabase/food-store.js';
import { storageConfig } from '../../config/publishing.js';
import { safeError } from '../../utils/safe-error.js';
import { createFoodPainter, type RunPainter } from './food-painter.js';
import { artFailures, notifyArtFailures, notifyEmptyMenus, notifyPainting } from './notifications.js';
import { emptyMenuStreaks } from './empty-watch.js';
import type { RunResult } from './run.js';
import { sharedAcademicCalendar, storySemester } from '../semester.js';
import { holidaysFor, type HolidayLookup } from '../holidays.js';
import { notifyDependencyUpdates } from '../dependency-updates.js';
import { pruneOldImages } from '../retention.js';
import { seoulDate } from '../../domain/dates.js';

export async function executeStories({ mode, baseDate, preview, art, ignoreSemester }: StoryOptions) {
  await mkdir('output', { recursive: true });
  // Previews and weekend skips never initialize the publishing services.
  const getServices = createPublishingServices();
  const artReports = new Map<StoryMode, StoryArtReport>();
  const artSetting = artMode(art ?? process.env.STORY_ART_MODE, 'library');
  const pictures = foodPictures(artSetting === 'generate');
  const renderer = createStoryRenderer({ art: createStoryArt({
    mode: artSetting, library: pictures.library, ...(pictures.painter ? { painter: pictures.painter } : {}),
  }), onArtReport: (data, report) => { artReports.set(data.request.mode, report); } });
  const fetchers = { fetchDormitory: fetchDailyMenu, fetchBadaro: fetchBadaroMenu, fetchCoop: fetchCoopDailyMenu };
  let holidayLookup: Promise<HolidayLookup> | undefined;
  const academicCalendar = sharedAcademicCalendar();
  const results = await runStories(mode, baseDate, preview, {
    ...fetchers,
    ...(ignoreSemester ? {} : { semester: date => storySemester(date, academicCalendar) }),
    holidays: dates => holidayLookup = holidaysFor(dates, undefined, academicCalendar),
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
  }).finally(() => renderer.close());
  for (const result of results) {
    const report = artReports.get(result.mode);
    if (report) result.art = report;
  }
  await writeFile(`output/${baseDate}-${mode}-${randomUUID()}.run.json`, JSON.stringify({ mode, baseDate, preview, results }, null, 2));
  console.log(JSON.stringify(results, null, 2));
  if (pictures.painter) console.log(JSON.stringify({ gemini: pictures.painter.summary() }));
  // Upkeep that rides on every real run, vacation days included. None of it rejects or changes the run's result.
  const upkeep = preview ? [] : (await Promise.all([
    watchEmptyMenus(results, holidayLookup, fetchers),
    watchArtFailures(results),
    prunePublishedImages(getServices),
    watchDependencyUpdates(),
  ])).filter(line => line !== undefined);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, storySummary(results, pictures.painter?.summary()) + upkeep.map(line => `\n${line}\n`).join(''));
  }
  if (pictures.painter) {
    // The Stories are already out, so a failed notice is only a warning.
    await notifyPainting(pictures.painter.summary(), preview).catch(error => {
      console.warn(`Gemini 그림 비용 알림을 보내지 못했습니다: ${safeError(error)}`);
    });
  }
  return results;
}

/** Reports a restaurant whose menu stays blank for days: those Stories publish fine, so nothing else would. */
async function watchEmptyMenus(results: readonly RunResult[], lookup: Promise<HolidayLookup> | undefined,
  fetchers: Parameters<typeof emptyMenuStreaks>[2]): Promise<string | undefined> {
  try {
    const streaks = await emptyMenuStreaks(results, await lookup, fetchers);
    if (!streaks.length) return undefined;
    const line = `⚠️ 빈 식단 ${streaks[0]!.dates.length}일 연속: ${streaks.map(streak => streak.title).join(', ')}. 학교 사이트의 응답 형식이 바뀌었는지 확인이 필요합니다.`;
    console.warn(line);
    await notifyEmptyMenus(streaks);
    return line;
  } catch (error) {
    console.warn(`빈 식단 알림을 보내지 못했습니다: ${safeError(error)}`);
    return undefined;
  }
}

/** Reports a picture AI that fails, such as a rejected key: those Stories publish without the picture and the run succeeds. */
async function watchArtFailures(results: readonly RunResult[]): Promise<string | undefined> {
  const failures = artFailures(results);
  if (!failures.length) return undefined;
  const line = `⚠️ 음식 그림 AI 실패: ${failures.map(failure => `${failure.story} (${failure.error})`).join(', ')}`;
  console.warn(line);
  await notifyArtFailures(failures, seoulDate()).catch(error => {
    console.warn(`음식 그림 오류 알림을 보내지 못했습니다: ${safeError(error)}`);
  });
  return line;
}

/** Reports Dependabot updates that stopped merging, which no failed run would ever show. */
async function watchDependencyUpdates(): Promise<string | undefined> {
  try {
    const problems = await notifyDependencyUpdates();
    if (!problems || (!problems.stuck.length && !problems.overdue)) return undefined;
    const line = `⚠️ 의존성 자동 업데이트가 멈춰 있습니다: ${[...problems.stuck.map(pull => `#${pull.number}`), ...(problems.overdue ? ['오랫동안 병합 없음'] : [])].join(', ')}`;
    console.warn(line);
    return line;
  } catch (error) {
    console.warn(`의존성 업데이트 상태를 확인하지 못했습니다: ${safeError(error)}`);
    return undefined;
  }
}

/** Runs on every real Daily run, vacation days included, so storage never grows past the free plan. */
async function prunePublishedImages(getServices: ReturnType<typeof createPublishingServices>): Promise<string> {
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
  return line;
}

const positive = (value: string | undefined, fallback: number) => {
  const number = Number(value);
  return value?.trim() && Number.isFinite(number) && number >= 0 ? number : fallback;
};

/**
 * The bundled library, plus the pictures earlier runs drew and kept in Supabase. With `generate`, a
 * Gemini API key and Supabase configured, a dish still missing is drawn once and kept for good.
 */
function foodPictures(generate: boolean): { library: () => Promise<FoodLibrary>; painter?: RunPainter } {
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
  return {
    library: load,
    painter: createFoodPainter(createGeminiFoodImage(gemini), store, {
      perRun: positive(process.env.GEMINI_IMAGES_PER_RUN, Number.POSITIVE_INFINITY),
      monthlyBudget: positive(process.env.GEMINI_MONTHLY_BUDGET_USD, 3),
    }),
  };
}
