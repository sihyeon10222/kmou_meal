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
import { bundledFoodLibrary } from '../../renderer/art/food-library.js';

export async function executeStories({ mode, baseDate, preview, art }: StoryOptions) {
  await mkdir('output', { recursive: true });
  // Previews and weekend skips never initialize the publishing services.
  const getServices = createPublishingServices();
  const artReports = new Map<StoryMode, StoryArtReport>();
  const renderer = createStoryRenderer({ art: createStoryArt({
    mode: artMode(art ?? process.env.STORY_ART_MODE, 'library'), library: bundledFoodLibrary,
  }), onArtReport: (data, report) => { artReports.set(data.request.mode, report); } });
  const results = await runStories(mode, baseDate, preview, {
    fetchDormitory: fetchDailyMenu,
    fetchBadaro: fetchBadaroMenu,
    fetchCoop: fetchCoopDailyMenu,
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
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, storySummary(results));
  }
  return results;
}
