import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { prepareForEvaluate } from '../../../src/renderer/browser.js';
import { createStoryRenderer } from '../../../src/renderer/story-renderer.js';
import { coopStory, dormitoryStory } from '../../../src/services/story/data.js';
import { STORY_MODES } from '../../../src/domain/story.js';
import { resolveStoryRequest } from '../../../src/services/story/modes.js';
import { storyDesignData, storyDesignScenarios } from '../../fixtures/design/story-design.js';
import { designKinds } from '../../fixtures/design/weekly-design.js';
import { emptyCoop } from '../../helpers/menus.js';

// The heaviest Story check lives in its own file so the runner renders it in a parallel process.
test('verifies text margins, safe area and content balance of the shared card for every cafeteria and mode', { concurrency: 4 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'kmou-uniform-spacing-'));
  const renderer = createStoryRenderer();
  const browser = await chromium.launch({ headless: true });
  try {
    const cases = designKinds.flatMap(kind => storyDesignScenarios.map(scenario => ({ name: `${kind}: ${scenario}`, data: storyDesignData(kind, scenario) })));
    cases.push(...STORY_MODES.map(mode => {
      const request = resolveStoryRequest(mode, '2026-12-30');
      return { name: `empty ${mode}`, data: ['dormitory', 'badaro'].includes(request.restaurant) ? dormitoryStory(request, null) : coopStory(request, emptyCoop) };
    }));
    // Cases render concurrently, each into its own directory and page.
    await Promise.all(cases.map(({ name, data }, index) => t.test(name, async () => {
      const file = await renderer.render(data, join(directory, String(index)));
      const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
      await page.setContent(await readFile(file.replace('.jpg', '.html'), 'utf8'));
      await prepareForEvaluate(page);
      const layout = await page.evaluate(async () => {
        await document.fonts.ready;
        const canvas = document.createElement('canvas').getContext('2d')!;
        const ink = (element: Element) => {
          const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          const range = document.createRange();
          let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity;
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const style = getComputedStyle(node.parentElement!);
            canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            let offset = 0;
            for (const char of node.textContent ?? '') {
              if (char.trim()) {
                range.setStart(node, offset); range.setEnd(node, offset + char.length);
                const metrics = canvas.measureText(char);
                const baseline = range.getBoundingClientRect().top + metrics.fontBoundingBoxAscent;
                top = Math.min(top, baseline - metrics.actualBoundingBoxAscent);
                bottom = Math.max(bottom, baseline + metrics.actualBoundingBoxDescent);
                const rect = range.getBoundingClientRect();
                left = Math.min(left, rect.left - metrics.actualBoundingBoxLeft);
                right = Math.max(right, rect.left + metrics.actualBoundingBoxRight);
              }
              offset += char.length;
            }
          }
          return { top, bottom, left, right };
        };
        const rect = (element: Element) => {
          const r = element.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height };
        };
        const header = document.querySelector('header')!;
        const headerInk = [...header.children].map(ink);
        const meals = [...document.querySelectorAll('.meal')].map(meal => {
          const menu = meal.querySelector('.menu')!;
          const label = meal.querySelector('h2')!;
          const style = getComputedStyle(menu);
          return { box: rect(meal), content: ink(menu), label: rect(label), labelInk: ink(label),
            menu: rect(menu), font: style.fontSize, gap: style.gap, line: style.lineHeight,
            textColor: style.color, spacing: style.letterSpacing,
            emptyFonts: [...menu.querySelectorAll('.empty')].map(node => parseFloat(getComputedStyle(node).fontSize)),
            labelFont: getComputedStyle(label).fontSize,
            labelBlur: getComputedStyle(label).backdropFilter, labelShadow: getComputedStyle(label).boxShadow,
            labelColor: getComputedStyle(label).backgroundColor,
            color: getComputedStyle(meal).backgroundColor, blur: getComputedStyle(meal).backdropFilter, shadow: getComputedStyle(meal).boxShadow, radius: getComputedStyle(meal).borderRadius,
            fits: menu.scrollWidth <= menu.clientWidth + 1,
            text: [...menu.querySelectorAll('.dish')].map(dish => dish.textContent),
            noWrappedNames: [...menu.querySelectorAll('.dish-part, .empty')].every(part => {
              const range = document.createRange(); range.selectNodeContents(part);
              return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size === 1;
            }) };
        });
        return { root: rect(document.querySelector('.sections')!), header: rect(header), meals,
          titleInk: ink(header.querySelector('h1')!), dateInk: ink(header.querySelector('.date')!),
          headerTop: Math.min(...headerInk.map(bounds => bounds.top)), headerBottom: Math.max(...headerInk.map(bounds => bounds.bottom)),
          oldDecorations: document.querySelectorAll('.night, .symbol, footer').length };
      });
      const close = (actual: number, expected: number, label: string) => assert.ok(Math.abs(actual - expected) <= 1, `${data.request.mode} ${label}: ${actual} vs ${expected}`);
      const columns = data.request.restaurant === 'snack' ? 2 : 1;
      const rows = layout.meals.filter((_, index) => index % columns === 0);
      close(layout.root.left, 32, 'outer left'); close(1080 - layout.root.right, 32, 'outer right');
      close(1920 - layout.root.bottom, 32, 'outer bottom');
      close(layout.header.top, 164, 'header container safe top');
      close(layout.titleInk.left, 64, 'visible title left');
      close(layout.dateInk.left - layout.titleInk.right, layout.titleInk.left, 'visible name/date gap matches left margin');
      assert.ok(layout.headerTop >= 187);
      close(layout.meals[0]!.labelInk.top - layout.headerBottom, 32, 'header/label ink gap');
      assert.equal(layout.oldDecorations, 0);
      for (const [index, meal] of layout.meals.entries()) {
        const row = rows[Math.floor(index / columns)]!;
        close(meal.box.top, row.box.top, 'row top'); close(meal.box.height, row.box.height, 'row height');
        close(meal.content.top - meal.box.top, meal.box.bottom - meal.content.bottom, 'visible menu vertically centered');
        assert.ok(meal.content.top - meal.box.top >= 31);
        close(meal.menu.left - meal.box.left, 32, 'menu left padding');
        close(meal.box.right - meal.menu.right, 32, 'menu right padding');
        close((meal.label.top + meal.label.bottom) / 2, meal.box.top, 'label on card boundary');
        assert.equal(meal.labelFont, '36px');
        close(meal.label.height, 48, 'larger story pill height');
        assert.ok(meal.box.bottom - meal.content.bottom >= 31);
        assert.ok(meal.content.bottom <= 1920 - 64 + 1);
        assert.ok(meal.content.top - meal.label.bottom >= 39 && meal.fits && meal.noWrappedNames);
        assert.equal(meal.radius, '48px');
        assert.equal(meal.blur, 'none'); assert.notEqual(meal.shadow, 'none'); assert.match(meal.shadow, /inset/);
        assert.match(meal.labelBlur, /blur\(3px\)/); assert.notEqual(meal.labelShadow, 'none');
        assert.equal(meal.labelColor, 'rgba(255, 255, 255, 0.22)');
        assert.ok(parseFloat(meal.font) <= (data.sections.every(section => !section.items.length) ? 36 : 48));
        meal.emptyFonts.forEach(size => assert.ok(size <= 36));
        close(parseFloat(meal.line), parseFloat(meal.font) * 1.25, 'menu line height');
        assert.equal(meal.spacing, 'normal');
        assert.equal(meal.font, layout.meals[0]!.font); assert.equal(meal.gap, layout.meals[0]!.gap); assert.equal(meal.line, layout.meals[0]!.line);
        const section = data.sections[index]!;
        assert.deepEqual(meal.text, section.items.length ? section.items : ['등록된 식단 없음']);
        assert.equal(meal.color, section.key === 'breakfast' ? 'rgb(255, 255, 255)' : section.key === 'dinner' ? 'rgb(34, 89, 177)' : 'rgb(218, 233, 255)');
        assert.equal(meal.textColor, section.key === 'dinner' ? 'rgb(255, 255, 255)' : 'rgb(24, 61, 68)');
      }
      rows.slice(1).forEach((row, index) => close(row.box.top - rows[index]!.box.bottom, 32, 'card gap'));
      if (columns === 2) close(layout.meals[1]!.box.left - layout.meals[0]!.box.right, 32, 'column gap matches row gap');
      if (columns === 2 || data.sections.every(section => !section.items.length)) rows.forEach(row => close(row.box.height, rows[0]!.box.height, 'cafeteria and empty rows have equal heights'));
      else {
        const contentHeights = rows.map((_, index) => Math.max(...layout.meals.slice(index * columns, (index + 1) * columns).map(meal => meal.content.bottom - meal.content.top)));
        const ratios = rows.map((row, index) => (row.box.height - 128) / contentHeights[index]!);
        ratios.forEach(ratio => assert.ok(Math.abs(ratio - ratios[0]!) < .01));
      }
      await page.close();
    })));
  } finally { await renderer.close(); await browser.close(); await rm(directory, { recursive: true, force: true }); }
});
