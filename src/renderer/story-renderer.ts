import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { buildStoryHtml, type StoryTemplateAssets } from '../templates/story/html.js';
import { layoutStory } from '../templates/story/layout.js';
import { measureStoryArt } from '../templates/story/measure-art.js';
import type { StoryRenderData, Restaurant } from '../domain/story.js';
import { safeError } from '../utils/safe-error.js';
import { readTemplate, loadFontCss } from './assets.js';
import { createRenderBrowser, prepareForEvaluate } from './browser.js';
import { JPEG_QUALITY } from './jpeg.js';
import type { StoryArtDecorator, StoryArtReport, StoryArtResult } from './art/decorate.js';

const STORY_SIZE = { width: 1080, height: 1920 };

export interface StoryRenderer {
  /** Starts Chromium and reads the templates and fonts before the first Story is ready to render. */
  warmUp(): void;
  render(data: StoryRenderData, outputDir?: string): Promise<string>;
  close(): Promise<void>;
}

/** Badaro shares the dormitory card design. */
function restaurantStylesheet(restaurant: Restaurant): string {
  return `story/styles/${restaurant === 'badaro' ? 'dormitory' : restaurant}.css`;
}

async function loadStoryTemplateAssets(): Promise<StoryTemplateAssets> {
  const [template, css, fonts, design] = await Promise.all([
    readTemplate('story/template.html'), readTemplate('story/styles/base.css'), loadFontCss(), readTemplate('common/design.css'),
  ]);
  return { template, css: `${design}\n${css}`, ...fonts };
}

/** Builds the Story HTML without rendering it. */
export async function storyHtml(data: StoryRenderData): Promise<string> {
  const [assets, layout] = await Promise.all([loadStoryTemplateAssets(), readTemplate(restaurantStylesheet(data.request.restaurant))]);
  return buildStoryHtml(data, assets, layout);
}

/** Reuses one browser and template snapshot for sequential Stories in a batch. */
export function createStoryRenderer(options: {
  art?: StoryArtDecorator;
  onArtReport?: (data: StoryRenderData, report: StoryArtReport) => void;
} = {}): StoryRenderer {
  const browser = createRenderBrowser('Story');
  let assets: Promise<StoryTemplateAssets> | undefined;
  const layouts = new Map<Restaurant, Promise<string>>();
  let closed = false;

  return {
    warmUp() {
      if (closed) return;
      browser.warmUp();
      // A failed read is reported by the render that needs it.
      (assets ??= loadStoryTemplateAssets()).catch(() => undefined);
    },
    async render(data, outputDir = 'output') {
      if (closed) throw new Error('Story 렌더러가 이미 종료되었습니다.');
      assets ??= loadStoryTemplateAssets();
      const restaurant = data.request.restaurant;
      const layout = layouts.get(restaurant) ?? readTemplate(restaurantStylesheet(restaurant));
      layouts.set(restaurant, layout);
      const [common, restaurantCss] = await Promise.all([assets, layout]);
      const html = buildStoryHtml(data, common, restaurantCss);
      await mkdir(outputDir, { recursive: true });
      const stem = resolve(outputDir, `${data.request.targetDate}-${data.request.mode}`);
      // Keep the exact input even when layout validation rejects the image.
      await writeFile(`${stem}.menu.json`, JSON.stringify(data, null, 2));

      const page = await browser.newPage({ viewport: STORY_SIZE, deviceScaleFactor: 1 });
      try {
        await page.setContent(html, { waitUntil: 'load' });
        // Fits menu text and throws when it cannot fit at the minimum readable size.
        await prepareForEvaluate(page);
        const omitted = await page.evaluate(layoutStory);
        if (omitted.length) console.warn(`Story ${data.request.mode}: 자리가 없어 뺀 식당 정보: ${omitted.join(', ')}`);
        // The laid-out HTML is a diagnostic copy; write it while the image is captured.
        const snapshot = page.content().then(content => writeFile(`${stem}.html`, content));
        snapshot.catch(() => undefined);
        // Optional decoration is isolated from the validated, publishable base Story.
        let decorated: Buffer | undefined;
        if (options.art) {
          const [base, layout] = await Promise.all([page.screenshot({ type: 'png' }), page.evaluate(measureStoryArt)]);
          let result: StoryArtResult;
          try {
            result = await options.art.decorate(data, layout, base);
          } catch (error) {
            result = { report: { status: 'failed', reason: safeError(error), selectionCalls: 0, imageCalls: 0, cacheHits: 0 } };
          }
          options.onArtReport?.(data, result.report);
          decorated = result.image;
          const message = `Story AI ${data.request.mode}: ${result.report.status}${result.report.reason ? ` (${result.report.reason})` : ''}`;
          if (result.report.status === 'failed') console.warn(message);
          else console.info(message);
          try {
            await Promise.all([
              writeFile(`${stem}.art.json`, JSON.stringify(result.report, null, 2)),
              // Encode the undecorated copy from the capture instead of asking Chromium again.
              decorated ? sharp(base).jpeg({ quality: JPEG_QUALITY }).toFile(`${stem}.base.jpg`) : undefined,
            ]);
          } catch (error) {
            console.warn(`Story AI 진단 파일 저장 실패: ${safeError(error)}`);
          }
        }
        if (decorated) await writeFile(`${stem}.jpg`, decorated);
        else await page.screenshot({ path: `${stem}.jpg`, type: 'jpeg', quality: JPEG_QUALITY });
        await snapshot;
        return `${stem}.jpg`;
      } catch (error) {
        // Diagnostic files are never returned as publishable images.
        await Promise.allSettled([
          page.content().then(content => writeFile(`${stem}.failed.html`, content)),
          page.screenshot({ path: `${stem}.failed.png`, type: 'png' }),
        ]);
        throw error;
      } finally {
        await page.close();
      }
    },
    async close() {
      closed = true;
      await browser.close();
    },
  };
}
