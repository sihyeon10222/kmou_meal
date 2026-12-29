import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { buildWeeklyHtml, type WeeklyTemplateAssets } from '../templates/weekly/html.js';
import { layoutWeekly } from '../templates/weekly/layout.js';
import { isPanorama, type WeeklyData, type WeeklyPage, type WeeklyImages } from '../domain/weekly.js';
import { isWeeklyPageComplete } from '../domain/weekly-completion.js';
import { createRenderBrowser, prepareForEvaluate } from './browser.js';
import { readTemplate, loadFontCss } from './assets.js';
import { JPEG_OPTIONS } from './jpeg.js';

async function loadWeeklyAssets(): Promise<WeeklyTemplateAssets> {
  const [css, fonts, design] = await Promise.all([
    readTemplate('weekly/styles.css'), loadFontCss(), readTemplate('common/design.css'),
  ]);
  return { css, design, ...fonts };
}

/** Builds one weekly page's HTML without rendering it. */
export async function weeklyHtml(data: WeeklyPage, updatedOn?: string, menuChanges?: WeeklyData['menuChanges'], complete?: boolean, showStatus?: boolean): Promise<string> {
  return buildWeeklyHtml(data, await loadWeeklyAssets(), updatedOn, menuChanges, complete, showStatus);
}

/** Share Chromium across feed kinds while keeping page state and failures isolated. */
export function createWeeklyRenderer() {
  const browser = createRenderBrowser('Weekly');
  let assets: Promise<WeeklyTemplateAssets> | undefined;
  let closed = false;
  return {
    async render(data: WeeklyData, outputDir = 'output'): Promise<WeeklyImages> {
      if (closed) throw new Error('Weekly 렌더러가 이미 종료되었습니다.');
      const images: string[] = [];
      let master: string | undefined;
      for (const page of data.pages) {
        const rendered = await renderWeeklyPage(browser, await (assets ??= loadWeeklyAssets()), page, data.week, outputDir, data.completion !== false && isWeeklyPageComplete(page, data.monday), data.completion !== false, data.updatedOn, data.menuChanges);
        images.push(...rendered.images);
        master = rendered.master ?? master;
      }
      return { images, ...(master ? { master } : {}) };
    },
    async close() { closed = true; await browser.close(); },
  };
}

async function renderWeeklyPage(browser: ReturnType<typeof createRenderBrowser>, assets: WeeklyTemplateAssets, data: WeeklyPage, week: string, outputDir: string, complete: boolean, showStatus: boolean, updatedOn?: string, menuChanges?: WeeklyData['menuChanges']): Promise<WeeklyImages> {
  await mkdir(outputDir, { recursive: true });
  const stem = resolve(outputDir, `${week}-${data.kind}-weekly`);
  const panorama = isPanorama(data.kind);
  const page = await browser.newPage({ viewport: { width: panorama ? 2160 : 1080, height: 1440 }, deviceScaleFactor: 1 });
  try {
    await page.setContent(buildWeeklyHtml(data, assets, updatedOn, menuChanges, complete, showStatus), { waitUntil: 'load' });
    await prepareForEvaluate(page);
    const omitted = await page.evaluate(layoutWeekly);
    if (omitted.length) console.warn(`주간 ${data.kind}: 자리가 없어 뺀 식당 정보: ${omitted.join(', ')}`);
    // Diagnostic copies are written while the image is captured and encoded.
    const diagnostics = Promise.all([
      page.content().then(content => writeFile(`${stem}.html`, content)),
      writeFile(`${stem}.menu.json`, JSON.stringify(data, null, 2)),
    ]);
    diagnostics.catch(() => undefined);
    // Render the complete design before cropping. The center may cut through
    // Thursday's text intentionally; no layout element adapts to the crop line.
    const bytes = await page.screenshot({ type: 'png' });
    const decoded = sharp(bytes);
    if (!panorama) {
      const image = `${stem}.jpg`;
      await Promise.all([decoded.jpeg(JPEG_OPTIONS).toFile(image), diagnostics]);
      return { images: [image] };
    }
    const master = `${stem}-master.png`;
    const images = [1, 2].map(number => `${stem}-${number}.jpg`);
    await Promise.all([
      writeFile(master, bytes),
      ...images.map((image, index) => decoded.clone().extract({ left: index * 1080, top: 0, width: 1080, height: 1440 }).jpeg(JPEG_OPTIONS).toFile(image)),
      diagnostics,
    ]);
    return { images, master };
  } finally { await page.close(); }
}
