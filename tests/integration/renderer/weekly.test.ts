import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { chromium } from 'playwright';
import { load } from 'cheerio';
import { createWeeklyFetcher } from '../../../src/services/weekly/fetch.js';
import { createResidenceMenuFetcher } from '../../../src/clients/kmou/residence.js';
import { weeklyRange } from '../../../src/domain/dates.js';
import { createWeeklyRenderer, renderWeekly, weeklyHtml } from '../../../src/renderer/weekly-renderer.js';
import { coopMenu } from '../../helpers/menus.js';
import { publishableWeekly } from '../../../src/services/weekly/snapshot.js';
import { layoutWeekly } from '../../../src/templates/weekly/layout.js';
import { designKinds, weeklyDesignData } from '../../fixtures/design/weekly-design.js';
import { weeklyCompletionDesignCases } from '../../fixtures/design/weekly-completion.js';
import { weeklyCompletion } from '../../../src/domain/weekly-completion.js';

const range = weeklyRange('2026-09-20');
const fetcher = createWeeklyFetcher({
  coop: async () => coopMenu,
  badaro: async date => ({ date: String(date), breakfast: ['우유/시리얼'], lunch: ['삼겹살구이*상추쌈'], dinner: ['메밀소바+유부초밥'] }),
  dormitory: async date => ({ date: String(date), breakfast: ['우유/시리얼', '셀프토스트&버터/딸기잼', '야채샐러드&소스'], lunch: ['삼겹살구이*상추쌈', '밥/김치'], dinner: ['메밀소바+유부초밥', '콩나물국'] }),
});
for (const kind of ['combined', 'badaro', 'dormitory'] as const) {
  test(`weekly ${kind} renders every cell inside 3:4 pages`, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kmou-weekly-'));
    try {
      const data = await fetcher(kind, range);
      const result = await renderWeekly(data, dir);
      assert.equal(result.images.length, 2);
      if (kind === 'combined') {
        assert.match(result.images[0]!, /snack-weekly.jpg$/);
        assert.match(result.images[1]!, /teacher-weekly.jpg$/);
        assert.equal(result.master, undefined);
      }
      for (const path of result.images) {
        const meta = await sharp(path).metadata();
        assert.equal(meta.width, 1080); assert.equal(meta.height, 1440);
      }
      const headerBrowser = await chromium.launch({ headless: true });
      try {
        const page = await headerBrowser.newPage();
        for (const restaurant of data.pages) {
          await page.setContent(await readFile(join(dir, `${range.week}-${restaurant.kind}-weekly.html`), 'utf8'));
          const insets = await page.evaluate(async () => {
            await document.fonts.ready;
            const title = document.querySelector('h1')!;
            const style = getComputedStyle(title);
            const context = document.createElement('canvas').getContext('2d')!;
            context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            const metrics = context.measureText(title.textContent!);
            const range = document.createRange(); range.selectNodeContents(title);
            return { top: range.getBoundingClientRect().top + metrics.fontBoundingBoxAscent - metrics.actualBoundingBoxAscent,
              left: title.getBoundingClientRect().left - metrics.actualBoundingBoxLeft };
          });
          assert.ok(Math.abs(insets.top - insets.left) <= 1, `${restaurant.kind}: ${JSON.stringify(insets)}`);
        }
      } finally { await headerBrowser.close(); }
      if (result.master) {
        const meta = await sharp(result.master).metadata();
        assert.equal(meta.width, 2160); assert.equal(meta.height, 1440);
        // Both files must come from exact halves of the same master, not independent renders.
        for (const [index, path] of result.images.entries()) {
          const expected: Buffer = await sharp(result.master).extract({ left: index * 1080, top: 0, width: 1080, height: 1440 }).jpeg({ quality: 94, chromaSubsampling: '4:4:4' }).toBuffer();
          assert.deepEqual(await readFile(path), expected);
        }
        const browser = await chromium.launch({ headless: true });
        try {
          const page = await browser.newPage({ viewport: { width: 2160, height: 1440 } });
          await page.setContent(await readFile(join(dir, `${range.week}-${kind}-weekly.html`), 'utf8'));
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          const layout = await page.evaluate(() => {
            const days = [...document.querySelectorAll('.day')];
            const geometry = days.map(day => ({
              width: day.getBoundingClientRect().width,
              headings: [...day.querySelectorAll('.cell')].map(node => node.getAttribute('aria-label')),
              fonts: [...day.querySelectorAll('.menu')].map(node => getComputedStyle(node).fontSize),
              menus: day.querySelectorAll('.menu').length,
            }));
            const title = document.querySelector('h1')!.getBoundingClientRect();
            const range = document.querySelector('.range')!.getBoundingClientRect();
            const crossesCenter = [...days[3]!.querySelectorAll('.menu p')].some(node => {
              const text = document.createRange(); text.selectNodeContents(node);
              return [...text.getClientRects()].some(rect => rect.left < 1080 && rect.right > 1080);
            });
            return { geometry, crossesCenter, titleTop: title.top, titleRight: title.right, titleBottom: title.bottom, titleLeft: title.left, rangeTop: range.top, rangeLeft: range.left, rangeRight: range.right, rangeAlign: getComputedStyle(document.querySelector('.range')!).textAlign, rangeSize: getComputedStyle(document.querySelector('.range')!).fontSize, titleSize: getComputedStyle(document.querySelector('h1')!).fontSize };
          });
          assert.equal(layout.geometry.length, 7);
          for (const day of layout.geometry) {
            const first = layout.geometry[0]!;
            assert.ok(Math.abs(day.width - first.width) < 1, 'columns differ only by subpixel rounding');
            assert.deepEqual({ ...day, width: first.width }, first);
          }
          assert.equal(layout.crossesCenter, true, 'Thursday menu must not avoid the center crop');
          assert.equal(layout.rangeAlign, 'left');
          assert.equal(layout.titleSize, '72px');
          assert.equal(layout.rangeSize, '64px');
          assert.ok(layout.rangeRight <= 2160 - 32);
          assert.ok(layout.rangeTop > layout.titleTop, 'the smaller date shares the title baseline');
        } finally { await browser.close(); }
      }
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
}
test('empty weekday/holiday areas and HTML escaping survive rendering', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-weekly-empty-'));
  try {
    const data = await fetcher('combined', range);
    const page = data.pages[1]!;
    page.days.forEach(day => day.sections.forEach(section => { section.items = []; }));
    assert.equal(((await weeklyHtml(page)).match(/등록된 식단 없음/g) ?? []).length, 15);
    await renderWeekly(data, dir);
    page.days[0]!.sections[0]!.items = ['<script>alert("test")</script>'];
    assert.ok(!(await weeklyHtml(page)).includes('<script>'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('one available restaurant renders a single combined feed image', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-weekly-single-'));
  try {
    const data = await fetcher('combined', range);
    data.pages[1]!.days.forEach(day => day.sections.forEach(section => { section.items = []; }));
    const prepared = publishableWeekly(data)!;
    assert.deepEqual(prepared.pages.map(page => page.kind), ['snack']);
    assert.match(prepared.caption, /#해양대학식/);
    assert.doesNotMatch(prepared.caption, /교직원/);
    const rendered = await renderWeekly(prepared, dir);
    assert.equal(rendered.images.length, 1);
    assert.match(rendered.images[0]!, /snack-weekly.jpg$/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('keeps parenthesized date ranges and closing parentheses on one line', async () => {
  const data = await fetcher('badaro', range);
  data.pages[0]!.days[0]!.sections[0]!.items = ['추석연휴(9/24~27)'];
  const html = await weeklyHtml(data.pages[0]!);
  assert.match(html, /추석연휴<span class="no-break">\(9\/24~27\)<\/span>/);
  assert.doesNotMatch(html, /<wbr>\)/);
});
test('wraps long parenthesized dormitory ingredient lists at 30px and keeps short dates intact', async t => {
  const response: unknown = JSON.parse(await readFile(new URL('../../fixtures/kmou/dormitory-2026-11-04.json', import.meta.url), 'utf8'));
  t.mock.method(globalThis, 'fetch', async () => Response.json(response));
  const fixtureFetcher = createWeeklyFetcher({
    dormitory: createResidenceMenuFetcher('dorm'), badaro: async () => null, coop: async () => coopMenu,
  });
  const data = await fixtureFetcher('dormitory', weeklyRange('2026-11-04'));
  data.pages[0]!.days[2]!.sections[1]!.items[0] += '(11/4)';
  const dir = await mkdtemp(join(tmpdir(), 'kmou-weekly-bracket-'));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 2160, height: 1440 } });
    for (const repost of [false, true]) {
      if (repost) {
        data.updatedOn = '2026-11-01';
        data.menuChanges = [{ kind: 'dormitory', date: '2026-11-04', section: 'lunch', indexes: [1] }];
      }
      const rendered = await renderWeekly(data, dir);
      assert.equal(rendered.images.length, 2);
      await page.setContent(await readFile(join(dir, `${data.week}-dormitory-weekly.html`), 'utf8'));
      const notes = await page.locator('.no-break').evaluateAll(async nodes => {
        await document.fonts.ready;
        return nodes.map(node => {
          const range = document.createRange(); range.selectNodeContents(node);
          const rects = [...range.getClientRects()];
          const item = node.closest('p')!;
          const menu = item.closest('.menu')!.getBoundingClientRect();
          const textLeft = item.getBoundingClientRect().left + parseFloat(getComputedStyle(item).paddingInlineStart);
          return { text: node.textContent, font: getComputedStyle(node).fontSize,
            wraps: node.classList.contains('can-wrap'), lines: new Set(rects.map(rect => Math.round(rect.top))).size,
            inside: rects.every(rect => rect.left >= textLeft - 1 && rect.right <= menu.right + 1),
            changed: item.classList.contains('changed-menu') };
        });
      });
      const ingredients = notes.find(note => note.text === '(햄버거빵/치즈/패티/양상추/토마토)')!;
      assert.equal(ingredients.font, '30px');
      assert.equal(ingredients.wraps, true);
      assert.ok(ingredients.lines > 1);
      assert.equal(ingredients.inside, true, 'wrapped notes respect the change-dot gutter');
      assert.equal(ingredients.changed, repost);
      const date = notes.find(note => note.text === '(11/4)')!;
      assert.equal(date.wraps, false);
      assert.equal(date.lines, 1);
      assert.equal(date.inside, true);
    }
  } finally { await browser.close(); await rm(dir, { recursive: true, force: true }); }
});
test('overflow fails before returning publishable images', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-weekly-overflow-'));
  try {
    const data = await fetcher('combined', range);
    data.pages[1]!.days[0]!.sections[1]!.items = Array.from({ length: 90 }, () => '메뉴');
    await assert.rejects(renderWeekly(data, dir), /초과/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('compact ranges and update notices use the full panorama header', async () => {
  const data = await fetcher('dormitory', range);
  const html = await weeklyHtml(data.pages[0]!, '2026-09-23');
  assert.match(html, /9\/21 ~ 9\/27/);
  assert.equal(load(html)('.update-notice').text(), '9/23(수)에 식단표 완성됨');
  assert.equal(load(await weeklyHtml(data.pages[0]!))('.update-notice').length, 0);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 2160, height: 1440 } });
    await page.setContent(html);
    await page.addScriptTag({ content: 'globalThis.__name ??= value => value;' });
    await page.evaluate(layoutWeekly);
    const boxes = await page.evaluate(() => {
      const rect = (selector: string) => {
        const r = document.querySelector(selector)!.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      };
      return { noticeFont: getComputedStyle(document.querySelector('.update-notice')!).fontSize, noticeColor: getComputedStyle(document.querySelector('.update-notice')!).color, notice: rect('.update-notice'), calendar: rect('.calendar'), range: rect('.range'), title: rect('h1') };
    });
    assert.equal(boxes.noticeFont, '28px');
    assert.equal(boxes.noticeColor, 'rgb(34, 197, 94)');
    assert.ok(Math.abs(boxes.notice.right - (2160 - 64)) <= 1);
    assert.ok(boxes.notice.top > boxes.title.top);
    assert.equal(boxes.notice.left, boxes.title.left);
    assert.ok(boxes.notice.bottom < boxes.calendar.top);
    assert.doesNotMatch(html, /@kmou_meal|<footer/);
    assert.equal(boxes.calendar.left, 24);
    assert.equal(2160 - boxes.calendar.right, 24);
    assert.equal(1440 - boxes.calendar.bottom, 24);
    assert.ok(boxes.range.bottom < boxes.calendar.top);
    assert.ok(boxes.title.right < 1080);
  } finally { await browser.close(); }
});

test('weekly font grouping minimizes day-weighted shrinkage with deterministic ties', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 2160, height: 1440 } });
    const cases: { caps: (number | null)[]; sizes: (number | null)[] }[] = [
      { caps: [22, 24, 30, 30, 30, 30, 30], sizes: [22, 22, 30, 30, 30, 30, 30] },
      { caps: [30, 22, 30, 24, 30, 30, 30], sizes: [30, 22, 30, 22, 30, 30, 30] },
      { caps: [28, 29, 30, 30, 30, 30, 30], sizes: [28, 28, 28, 28, 28, 28, 28] },
      { caps: [27, 30, 30, 30, 30, 30, 30], sizes: [27, 30, 30, 30, 30, 30, 30] },
      { caps: [22, 22, 24, 30, 30, null, null], sizes: [22, 22, 22, 30, 30, null, null] },
      { caps: [18, 21, 24, null, null, null, null], sizes: [18, 21, 24, null, null, null, null] },
      { caps: [30, 30, 19, 27, 30, null, null], sizes: [30, 30, 19, 27, 30, null, null] },
      { caps: [30, 30, 18, 21, null, null, null], sizes: [30, 30, 18, 21, null, null, null] },
      { caps: [18, 21, 24, 27, null, null, null], sizes: [18, 21, 24, 24, null, null, null] },
      { caps: [18, 21, 24, 27, 30, null, null], sizes: [18, 21, 21, 27, 27, null, null] },
      { caps: [24, 24, 24, 24, 24, 24, 24], sizes: [24, 24, 24, 24, 24, 24, 24] },
      { caps: [null, 30, null, null, null, null, null], sizes: [null, 30, null, null, null, null, null] },
      { caps: [null, null, null, null, null, null, null], sizes: [null, null, null, null, null, null, null] },
    ];
    for (const { caps, sizes } of cases) {
      const data = weeklyDesignData('dormitory', 'normal');
      data.pages[0]!.days.forEach((day, index) => {
        day.sections[0]!.items = caps[index] === null ? [] : ['밥'];
      });
      await page.setContent(await weeklyHtml(data.pages[0]!));
      await page.addScriptTag({ content: 'globalThis.__name ??= value => value;' });
      // Exercise real DOM overflow with a 5em inline box, independently of
      // font metrics. Each 1px size step adds 5px, beyond the 1px fit tolerance.
      await page.evaluate(async limits => {
        await document.fonts.ready;
        [...document.querySelectorAll('.day')].forEach((day, index) => {
          const cap = limits[index];
          if (cap === null) return;
          const menu = day.querySelector<HTMLElement>('.menu')!;
          const part = menu.querySelector<HTMLElement>('.menu-part')!;
          part.style.display = 'inline-block';
          part.style.width = '5em';
          menu.style.width = `${cap! * 5}px`;
        });
      }, caps);
      await page.evaluate(layoutWeekly);
      const result = await page.locator('.day').evaluateAll(days => days.map(day => {
        const cell = day.querySelector<HTMLElement>('.cell')!;
        return { cap: cell.dataset.fontMode === 'empty' ? null : Number(cell.dataset.fontCap),
          size: cell.dataset.fontMode === 'empty' ? null : parseFloat(getComputedStyle(cell.querySelector('.menu')!).fontSize) };
      }));
      assert.deepEqual(result.map(cell => cell.cap), caps);
      assert.deepEqual(result.map(cell => cell.size), sizes);
    }
  } finally { await browser.close(); }
});

test('plus add-ons can move to their own line without splitting the main dish', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-weekly-plus-'));
  const browser = await chromium.launch({ headless: true });
  try {
    const data = weeklyDesignData('snack', 'empty');
    data.pages[0]!.days[0]!.sections[0]!.items = ['메밀소바+유부초밥'];
    await renderWeekly(data, dir);
    const page = await browser.newPage();
    await page.setContent(await readFile(join(dir, `${data.week}-snack-weekly.html`), 'utf8'));
    const parts = await page.locator('.menu-part').evaluateAll(async nodes => {
      await document.fonts.ready;
      return nodes.map(node => ({ text: node.textContent, top: node.getBoundingClientRect().top,
        font: getComputedStyle(node).fontSize, wraps: node.classList.contains('can-wrap') }));
    });
    assert.deepEqual(parts.map(part => part.text), ['메밀소바', '+유부초밥']);
    assert.ok(parts[1]!.top > parts[0]!.top);
    assert.equal(parts[0]!.wraps, false);
    assert.equal(parts[0]!.font, parts[1]!.font);
    assert.ok(parseFloat(parts[0]!.font) <= 30, 'short rows respect the menu font cap');
  } finally { await browser.close(); await rm(dir, { recursive: true, force: true }); }
});

test('replacement uses completion-colored dots while preserving original meal text and black dates', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-highlight-'));
  const browser = await chromium.launch({ headless: true });
  const renderer = createWeeklyRenderer();
  try {
    const page = await browser.newPage();
    for (const kind of designKinds) for (const complete of [true, false]) {
      const data = weeklyDesignData(kind, 'repost');
      if (!complete) data.pages[0]!.days[0]!.sections[0]!.items = [];
      await renderer.render(data, dir);
      await page.setContent(await readFile(join(dir, `${data.week}-${kind}-weekly.html`), 'utf8'));
      const styles = await page.evaluate(() => {
        const menuStyle = (node: Element) => {
          const style = getComputedStyle(node);
          const cell = getComputedStyle(node.closest('.cell')!);
          const dot = getComputedStyle(node, '::before');
          return { color: style.color, expectedColor: cell.color, fontStyle: style.fontStyle,
            background: style.backgroundColor, font: style.fontFamily, fontSize: parseFloat(style.fontSize), inset: parseFloat(style.paddingInlineStart),
            dot: { content: dot.content, color: dot.backgroundColor, width: dot.width, height: dot.height, radius: dot.borderRadius } };
        };
        return {
          notice: getComputedStyle(document.querySelector('.update-notice')!).color,
          noticeStyle: getComputedStyle(document.querySelector('.update-notice')!).fontStyle,
          range: getComputedStyle(document.querySelector('.range')!).color,
          rangeStyle: getComputedStyle(document.querySelector('.range')!).fontStyle,
          changed: [...document.querySelectorAll('.changed-menu')].map(menuStyle),
          dinnerChanged: [...document.querySelectorAll('.dinner .changed-menu')].map(menuStyle),
          normal: [...document.querySelectorAll('.menu p:not(.changed-menu):not(.empty)')].map(menuStyle),
        };
      });
      assert.equal(styles.notice, complete ? 'rgb(34, 197, 94)' : 'rgb(255, 95, 95)');
      assert.equal(styles.noticeStyle, 'normal');
      assert.equal(styles.range, 'rgb(0, 0, 0)');
      assert.equal(styles.rangeStyle, 'normal');
      assert.ok(styles.changed.length > 1);
      styles.changed.forEach(item => {
        assert.equal(item.fontStyle, 'normal');
        assert.equal(item.color, item.expectedColor);
        assert.notEqual(item.color, styles.notice);
        assert.equal(item.background, 'rgba(0, 0, 0, 0)');
        assert.match(item.font, /Meal/);
        assert.equal(item.dot.content, '""');
        assert.equal(item.dot.color, styles.notice);
        assert.ok(parseFloat(item.dot.width) > 0);
        assert.equal(item.dot.width, item.dot.height);
        assert.equal(item.dot.radius, '50%');
        assert.ok(Math.abs(parseFloat(item.dot.width) - item.fontSize * (complete ? .3 : .22)) <= .05);
        assert.ok(Math.abs(item.inset - item.fontSize * .5) <= .05, 'larger green dots retain the existing text gutter');
      });
      if (kind !== 'snack') {
        assert.ok(styles.dinnerChanged.length > 0);
        assert.ok(styles.dinnerChanged.every(item => item.color === 'rgb(255, 255, 255)'));
      }
      assert.ok(styles.normal.length > 0);
      assert.ok(styles.normal.every(item => item.fontStyle === 'normal' && item.color === item.expectedColor && item.dot.content === 'none'));
      const initial = await weeklyHtml(data.pages[0]!, undefined, data.menuChanges);
      assert.ok(!initial.includes('class="changed-menu"'));
      data.pages[0]!.days[0]!.sections[0]!.items = [];
      await page.setContent(await weeklyHtml(data.pages[0]!, data.updatedOn, data.menuChanges));
      assert.deepEqual(await page.locator('.empty').evaluate(node => ({ font: getComputedStyle(node).fontStyle,
        dot: getComputedStyle(node, '::before').content })), { font: 'normal', dot: 'none' });
    }
  } finally { await Promise.all([renderer.close(), browser.close()]); await rm(dir, { recursive: true, force: true }); }
});

test('larger green dots preserve menu font groups, wrapping and row heights', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    for (const kind of designKinds) for (const scenario of ['repost', 'repost-long'] as const) {
      const data = weeklyDesignData(kind, scenario);
      const html = await weeklyHtml(data.pages[0]!, data.updatedOn, data.menuChanges, data.updatedKinds);
      const measure = async (diameter: number) => {
        await page.setContent(html);
        await page.addStyleTag({ content: `.sheet[data-complete="true"] .changed-menu::before { width: ${diameter}em; height: ${diameter}em; }` });
        await page.addScriptTag({ content: 'globalThis.__name ??= value => value;' });
        await page.evaluate(layoutWeekly);
        return page.locator('.cell').evaluateAll(cells => cells.map(cell => ({
          font: getComputedStyle(cell.querySelector('.menu')!).fontSize,
          cap: (cell as HTMLElement).dataset.fontCap,
          mode: (cell as HTMLElement).dataset.fontMode,
          height: cell.getBoundingClientRect().height,
          wrapped: cell.querySelectorAll('.can-wrap').length,
        })));
      };
      assert.deepEqual(await measure(.3), await measure(.22), `${kind}: ${scenario}`);
    }
  } finally { await browser.close(); }
});

test('combined images share accurate per-restaurant completion notices, including mixed states', async () => {
  const cases = weeklyCompletionDesignCases();
  const expected = [
    ['combined-snack-full-teacher-full-snack', '학식 식단표 완성됨', ['true']],
    ['combined-snack-partial-teacher-full-snack', '학식 식단표 업데이트됨', ['false']],
    ['combined-snack-full-teacher-full-teacher', '교직원식당 식단표 완성됨', ['true']],
    ['combined-snack-full-teacher-partial-teacher', '교직원식당 식단표 업데이트됨', ['false']],
    ['combined-snack-full-teacher-full-snack-teacher', '학식&교직원식당 식단표 완성됨', ['true']],
    ['combined-snack-partial-teacher-partial-snack-teacher', '학식&교직원식당 식단표 업데이트됨', ['false']],
    ['combined-snack-full-teacher-partial-snack-teacher', '학식 식단표 완성됨 · 교직원식당 식단표 업데이트됨', ['true', 'false']],
    ['combined-snack-partial-teacher-full-snack-teacher', '학식 식단표 업데이트됨 · 교직원식당 식단표 완성됨', ['false', 'true']],
  ] as const;
  for (const [id, notice, states] of expected) {
    const data = cases.find(scenario => scenario.id === id)!.data;
    const completion = weeklyCompletion(data.pages, data.monday);
    const texts: string[] = [];
    for (const page of data.pages) {
      const $ = load(await weeklyHtml(page, data.updatedOn, data.menuChanges, data.updatedKinds, completion));
      texts.push($('.update-notice').text());
      assert.equal($('.completion-check').length, completion[page.kind] ? 1 : 0);
      assert.deepEqual($('.notice-status').map((_, element) => $(element).attr('data-complete')).get(), [...states]);
      assert.equal($('.update-notice').attr('data-complete'), String(states.every(state => state === 'true')));
    }
    assert.deepEqual(texts, Array(2).fill(`10/29(목)에 ${notice}`));
  }
  for (const id of ['combined-snack-full-teacher-partial-force', 'combined-snack-full-teacher-partial-legacy']) {
    const data = cases.find(scenario => scenario.id === id)!.data;
    const completion = weeklyCompletion(data.pages, data.monday);
    for (const page of data.pages) {
      const $ = load(await weeklyHtml(page, data.updatedOn, data.menuChanges, data.updatedKinds, completion));
      assert.equal($('.update-notice').text(), `10/29(목)에 식단표 ${completion[page.kind] ? '완성됨' : '업데이트됨'}`);
      assert.equal($('.changed-menu').length, 0);
    }
  }
});

test('change dots leave room for long names and plus add-ons inside menu columns', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-change-dots-'));
  const browser = await chromium.launch({ headless: true });
  const renderer = createWeeklyRenderer();
  try {
    const page = await browser.newPage();
    for (const kind of designKinds) {
      const data = weeklyDesignData(kind, 'repost-long');
      await renderer.render(data, dir);
      await page.setContent(await readFile(join(dir, `${data.week}-${kind}-weekly.html`), 'utf8'));
      const layout = await page.evaluate(async () => {
        await document.fonts.ready;
        const violations: string[] = [];
        for (const item of document.querySelectorAll('.changed-menu')) {
          const style = getComputedStyle(item);
          const dot = getComputedStyle(item, '::before');
          const box = item.closest('.menu')!.getBoundingClientRect();
          const itemBox = item.getBoundingClientRect();
          const dotLeft = itemBox.left + parseFloat(dot.left);
          const dotRight = dotLeft + parseFloat(dot.width);
          const dotMiddle = itemBox.top + parseFloat(dot.top);
          const dotTop = dotMiddle - parseFloat(dot.height) / 2;
          const dotBottom = dotMiddle + parseFloat(dot.height) / 2;
          const textLeft = itemBox.left + parseFloat(style.paddingInlineStart);
          const minimumGap = document.querySelector<HTMLElement>('.sheet')!.dataset.complete === 'true' ? .2 : .28;
          if (dotLeft < box.left - 1 || dotRight > textLeft - parseFloat(style.fontSize) * minimumGap + 1
            || dotTop < itemBox.top || dotBottom > itemBox.top + parseFloat(style.lineHeight)) violations.push(item.textContent!);
          const range = document.createRange();
          range.selectNodeContents(item);
          if ([...range.getClientRects()].some(rect => rect.left < textLeft - 1 || rect.right > box.right + 1)) violations.push(item.textContent!);
        }
        return { violations, wraps: document.querySelectorAll('.changed-menu .can-wrap').length,
          addOns: [...document.querySelectorAll('.changed-menu .menu-part')].filter(node => node.textContent!.startsWith('+')).length };
      });
      assert.deepEqual(layout.violations, [], kind);
      assert.ok(layout.wraps > 0, 'minimum-size fallback accounts for the dot gutter');
      assert.ok(layout.addOns > 0, 'plus add-ons retain the same text inset');
    }
  } finally { await Promise.all([renderer.close(), browser.close()]); await rm(dir, { recursive: true, force: true }); }
});

test('embeds the rounded font in the HTML and keeps pill blur and shadow', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    for (const kind of designKinds) {
      const data = weeklyDesignData(kind, 'normal');
      const html = await weeklyHtml(data.pages[0]!);
      assert.ok(!html.includes('data:image/'));
      assert.ok(html.includes('font-family: MealFallback'));
      assert.ok(!html.includes('radial-gradient'));
      assert.equal((html.match(/class="meal-surface /g) ?? []).length, data.pages[0]!.days[0]!.sections.length);
      await page.setContent(html);
      const labels = await page.locator('.meal-label').evaluateAll(nodes => nodes.map(node => {
        const style = getComputedStyle(node);
        return { background: style.backgroundColor, blur: style.backdropFilter, shadow: style.boxShadow };
      }));
      labels.forEach(label => {
        assert.equal(label.background, 'rgba(255, 255, 255, 0.22)');
        assert.match(label.blur, /blur\(3px\)/);
        assert.notEqual(label.shadow, 'none');
      });
    }
  } finally { await browser.close(); }
});
