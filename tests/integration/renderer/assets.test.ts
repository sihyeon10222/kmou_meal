import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { loadFontCss } from '../../../src/renderer/assets.js';
import { storyHtml } from '../../../src/renderer/story-renderer.js';
import { weeklyHtml } from '../../../src/renderer/weekly-renderer.js';
import { storyDesignData } from '../../fixtures/design/story-design.js';
import { designKinds, weeklyDesignData } from '../../fixtures/design/weekly-design.js';
import { needsFallbackFont } from '../../../src/templates/common/fallback-font.js';

test('solid backgrounds and bundled fonts render offline from another working directory, including in Actions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'kmou-offline-assets-'));
  const cwd = process.cwd();
  const browser = await chromium.launch({ headless: true });
  try {
    process.chdir(directory);
    const context = await browser.newContext({ offline: true });
    const page = await context.newPage();
    const externalRequests: string[] = [];
    page.on('request', request => {
      if (/^(https?|file):/u.test(request.url())) externalRequests.push(request.url());
    });
    for (const kind of designKinds) for (const format of ['weekly', 'story'] as const) {
      const html = format === 'story' ? await storyHtml(storyDesignData(kind)) : await weeklyHtml(weeklyDesignData(kind).pages[0]!);
      assert.ok(!html.includes('data:image/') && !html.includes('backgrounds/'), `${kind} ${format}: no background image dependency`);
      assert.ok(!html.includes('/Downloads/') && !html.includes('file://'));
      await page.setContent(html, { waitUntil: 'load' });
      const assets = await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.fonts].map(font => font.load()));
        const main = getComputedStyle(document.querySelector('main')!);
        return { backgroundImage: main.backgroundImage, backgroundColor: main.backgroundColor,
          fontsLoaded: [...document.fonts].every(font => font.status === 'loaded') };
      });
      assert.equal(assets.backgroundImage, 'none');
      assert.equal(assets.backgroundColor, 'rgb(243, 248, 255)');
      assert.equal(assets.fontsLoaded, true);
    }
    assert.deepEqual(externalRequests, []);
  } finally {
    process.chdir(cwd);
    await browser.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('only a page with a character the NPS fonts lack embeds the fallback font', async () => {
  for (const kind of designKinds) {
    const story = storyDesignData(kind), page = weeklyDesignData(kind).pages[0]!;
    assert.ok(!(await storyHtml(story)).includes('MealFallback;') && !(await weeklyHtml(page)).includes('MealFallback;'), kind);
    story.sections[0]!.items = ['Crème brûlée ①'];
    page.days[0]!.sections[0]!.items = ['Crème brûlée ①'];
    assert.ok((await storyHtml(story)).includes('MealFallback;') && (await weeklyHtml(page)).includes('MealFallback;'), kind);
  }
});

test('every character that skips the fallback font is drawn by the NPS fonts in all three weights', async () => {
  const { font, fallbackFont } = await loadFontCss();
  const covered = Array.from({ length: 0xFFFF }, (_, code) => code).filter(code => code > 0x20 && (code < 0xD800 || code > 0xDFFF))
    .map(code => String.fromCharCode(code)).filter(char => !needsFallbackFont(char));
  assert.ok(covered.length > 11_172, 'all Hangul syllables are covered');
  const browser = await chromium.launch({ headless: true });
  try {
    const draw = async (text: string, fonts: string) => {
      const page = await browser.newPage({ viewport: { width: 1600, height: 4200 } });
      const lines = ['500 12px Meal', '700 12px Meal', '800 12px MealTitle'].map(style => `<p style="font:${style},MealFallback,sans-serif;line-height:16px"></p>`).join('');
      await page.setContent(`<!doctype html><meta charset="utf-8"><style>${fonts} p { margin: 0; word-break: break-all; }</style>${lines}`);
      await page.evaluate(async value => {
        for (const line of document.querySelectorAll('p')) line.textContent = value;
        await Promise.all([...document.fonts].map(face => face.load()));
      }, text);
      const image = await page.screenshot({ type: 'png' });
      await page.close();
      return image;
    };
    const text = covered.join('');
    assert.ok((await draw(text, font)).equals(await draw(text, font + fallbackFont)), 'the fallback font changes nothing');
    assert.ok(!(await draw('①è', font)).equals(await draw('①è', font + fallbackFont)), 'the comparison notices a missing glyph');
  } finally { await browser.close(); }
});
