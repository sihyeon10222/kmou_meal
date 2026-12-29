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
import { blankSyllables, pageFontCss } from '../../../src/templates/common/fallback-font.js';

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

test('the characters that skip the fallback font are exactly the ones the NPS fonts draw, in all three weights', async () => {
  const { font, fallbackFont } = await loadFontCss();
  const syllables = Array.from({ length: 11_172 }, (_, index) => String.fromCharCode(0xAC00 + index));
  // Spaces and the invisible Hangul filler are blank by design.
  const others = Array.from({ length: 0x318E }, (_, code) => String.fromCharCode(code + 1))
    .filter(char => char > ' ' && char !== '\u3164' && pageFontCss(char, { font: '', fallbackFont: '+' }) === '');
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${font}</style>`);
    const undrawn = await page.evaluate(async characters => {
      await Promise.all([...document.fonts].map(face => face.load()));
      const context = Object.assign(document.createElement('canvas'), { width: 24, height: 24 }).getContext('2d', { willReadFrequently: true })!;
      return ['500 16px Meal', '700 16px Meal', '800 16px MealTitle'].map(style => {
        context.font = style;
        return characters.filter(char => {
          context.clearRect(0, 0, 24, 24);
          context.fillText(char, 3, 18);
          return !context.getImageData(0, 0, 24, 24).data.some(value => value > 0);
        }).join('');
      });
    }, [...others, ...syllables]);
    const blanks = blankSyllables(syllables.join('')).join('');
    assert.deepEqual(undrawn, [blanks, blanks, blanks]);
  } finally { await browser.close(); }

  assert.equal(pageFontCss('돈까스', { font, fallbackFont }), font);
  assert.deepEqual(blankSyllables('꿀호떡브릘레, 크림브륄레'), ['릘']);
});

test('a syllable the NPS fonts leave blank is drawn by the fallback font', async () => {
  const htmlWith = async (kind: 'story' | 'weekly', dish: string) => {
    const story = storyDesignData('dormitory'), page = weeklyDesignData('dormitory').pages[0]!;
    story.sections[1]!.items = [dish];
    page.days[0]!.sections[1]!.items = [dish];
    return kind === 'story' ? storyHtml(story) : weeklyHtml(page);
  };
  const browser = await chromium.launch({ headless: true });
  try {
    for (const kind of ['story', 'weekly'] as const) {
      const html = await htmlWith(kind, '릘');
      assert.match(html, /font-family: MealGap; unicode-range: U\+B998;/u);
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      const session = await page.context().newCDPSession(page);
      await page.evaluate(() => Promise.all([...document.fonts].map(face => face.load())).then(() => undefined));
      await session.send('DOM.enable'); await session.send('CSS.enable');
      const { root } = await session.send('DOM.getDocument', { depth: 0 });
      const { nodeIds } = await session.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '.lunch .menu-end, .lunch .dish-part' });
      const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId: nodeIds[0]! });
      assert.deepEqual(fonts.map(face => face.familyName), ['Pretendard Variable'], kind);
      await page.close();
    }
  } finally { await browser.close(); }
});
