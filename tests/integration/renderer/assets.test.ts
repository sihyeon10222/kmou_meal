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
import { blankSyllables, markBlankSyllables, pageFontCss } from '../../../src/templates/common/fallback-font.js';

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

test('blank syllables are marked in the text only, and a page without one stays as it is', () => {
  const plain = '<p title="브륄레">돈까스</p>';
  assert.equal(markBlankSyllables(plain), plain);
  const marked = markBlankSyllables('<p title="릘">브릘레&amp;츕</p>');
  assert.ok(marked.startsWith('<p title="릘">브<span class="blank">릘</span>레&amp;<span class="blank">츕</span></p><svg '));
  assert.equal(marked.split('id="round-corners"').length, 2, 'one filter for all of them');
});

test('a syllable the NPS fonts leave blank is drawn by the fallback font, as large and heavy as its neighbours', async () => {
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
      assert.match(html, /font-family: MealGap; unicode-range: U\+B998; size-adjust: 110%;/u);
      assert.match(html, /<span class="blank">릘<\/span>/u);
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      const session = await page.context().newCDPSession(page);
      await page.evaluate(() => Promise.all([...document.fonts].map(face => face.load())).then(() => undefined));
      await session.send('DOM.enable'); await session.send('CSS.enable');
      const { root } = await session.send('DOM.getDocument', { depth: 0 });
      const { nodeIds } = await session.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '.lunch .menu-end, .lunch .dish-part' });
      const { fonts } = await session.send('CSS.getPlatformFontsForNode', { nodeId: nodeIds[0]! });
      assert.deepEqual(fonts.map(face => face.familyName), ['Pretendard Variable'], kind);
      // How much is painted of a letter of the menu font and of the one standing in for it. Drawn large, because at
      // the size of a menu one pixel of hinting, different on each system, is already 2% of the height.
      const [own, blank] = await page.evaluate(() => ['륄', '릘'].map(letter => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 320 }), context = canvas.getContext('2d')!;
        context.font = '500 216px MealGap, Meal';
        context.fillText(letter, 40, 240);
        const { data } = context.getImageData(0, 0, 320, 320), rows: number[] = [];
        let ink = 0;
        for (let i = 3; i < data.length; i += 4) if (data[i]! > 127) { ink++; rows.push(Math.floor(i / 1280)); }
        return { ink, height: rows.at(-1)! - rows[0]! + 1 };
      }));
      assert.ok(Math.abs(blank!.height / own!.height - 1) < .02, `${kind}: as tall, ${blank!.height} and ${own!.height}px`);
      assert.ok(Math.abs(blank!.ink / own!.ink - 1) < .1, `${kind}: as heavy, ${blank!.ink} and ${own!.ink}px`);
      await page.close();
    }
  } finally { await browser.close(); }
});
