import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import { load } from '../../helpers/html.js';
import { createWeeklyFetcher } from '../../../src/services/weekly/fetch.js';
import { createResidenceMenuFetcher } from '../../../src/clients/kmou/residence.js';
import { addDays, shortDate, weeklyRange } from '../../../src/domain/dates.js';
import { createWeeklyRenderer, weeklyHtml } from '../../../src/renderer/weekly-renderer.js';
import { prepareForEvaluate } from '../../../src/renderer/browser.js';
import { coopMenu } from '../../helpers/menus.js';
import { layoutWeekly } from '../../../src/templates/weekly/layout.js';
import { designKinds, weeklyDesignData } from '../../fixtures/design/weekly-design.js';
import { weeklyCompletionDesignCases } from '../../fixtures/design/weekly-completion.js';
import { isWeeklyPageComplete } from '../../../src/domain/weekly-completion.js';
import { isPanorama, WEEKLY_KINDS } from '../../../src/domain/weekly.js';
import { sharedBrowser } from '../../helpers/browser.js';

// One Chromium and one renderer serve the whole file; each test opens its own pages.
const openBrowser = sharedBrowser();
const renderer = createWeeklyRenderer();
after(() => renderer.close());

const range = weeklyRange('2026-09-20');
const fetcher = createWeeklyFetcher({
  coop: async () => coopMenu,
  badaro: async date => ({ date: String(date), breakfast: ['우유/시리얼'], lunch: ['삼겹살구이*상추쌈'], dinner: ['메밀소바+유부초밥'] }),
  dormitory: async date => ({ date: String(date), breakfast: ['우유/시리얼', '셀프토스트&버터/딸기잼', '야채샐러드&소스'], lunch: ['삼겹살구이*상추쌈', '밥/김치'], dinner: ['메밀소바+유부초밥', '콩나물국'] }),
});
for (const kind of WEEKLY_KINDS) {
  test(`weekly ${kind} renders every cell inside 3:4 pages`, async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kmou-weekly-'));
    try {
      const data = await fetcher(kind, range);
      const result = await renderer.render(data, dir);
      assert.deepEqual(data.pages.map(page => page.kind), [kind], 'a post holds one restaurant');
      assert.deepEqual(result.images.map(path => basename(path)), (isPanorama(kind) ? ['-1', '-2'] : ['']).map(half => `${range.week}-${kind}-weekly${half}.jpg`));
      assert.equal(Boolean(result.master), isPanorama(kind));
      for (const path of result.images) {
        const meta = await sharp(path).metadata();
        assert.equal(meta.width, 1080); assert.equal(meta.height, 1440);
      }
      const headerBrowser = await openBrowser();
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
          assert.ok(Math.abs(insets.top - 40) <= 1 && Math.abs(insets.left - 40) <= 1, `${restaurant.kind}: ${JSON.stringify(insets)}`);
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
        const browser = await openBrowser();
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
            return { geometry, crossesCenter, titleTop: title.top, titleRight: title.right, titleBottom: title.bottom, titleLeft: title.left, rangeTop: range.top, rangeBottom: range.bottom, rangeLeft: range.left, rangeRight: range.right, rangeAlign: getComputedStyle(document.querySelector('.range')!).textAlign, rangeSize: getComputedStyle(document.querySelector('.range')!).fontSize, rangeWeight: getComputedStyle(document.querySelector('.range')!).fontWeight, titleSize: getComputedStyle(document.querySelector('h1')!).fontSize };
          });
          assert.equal(layout.geometry.length, 7);
          for (const day of layout.geometry) {
            const first = layout.geometry[0]!;
            assert.ok(Math.abs(day.width - first.width) < 1, 'columns differ only by subpixel rounding');
            assert.deepEqual({ ...day, width: first.width }, first);
          }
          assert.equal(layout.crossesCenter, true, 'Thursday menu must not avoid the center crop');
          assert.equal(layout.rangeAlign, 'left');
          assert.equal(layout.titleSize, '76px');
          assert.equal(layout.rangeSize, '64px');
          assert.equal(layout.rangeWeight, '700');
          assert.ok(layout.rangeRight <= 2160 - 32);
          assert.ok(layout.rangeTop > layout.titleTop && layout.rangeBottom < layout.titleBottom, 'the smaller date sits inside the title line');
        } finally { await browser.close(); }
      }
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
}
test('empty weekday/holiday areas and HTML escaping survive rendering', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-weekly-empty-'));
  try {
    const data = await fetcher('teacher', range);
    const page = data.pages[0]!;
    page.days.forEach(day => day.sections.forEach(section => { section.items = []; }));
    assert.equal(((await weeklyHtml(page)).match(/학교 업데이트 전/g) ?? []).length, 15);
    page.days[1]!.sections[0]!.items = ['백반'];
    const partial = await weeklyHtml(page);
    assert.equal((partial.match(/등록된 식단 없음/g) ?? []).length, 2);
    assert.equal((partial.match(/학교 업데이트 전/g) ?? []).length, 12);
    page.days[1]!.sections[0]!.items = [];
    const vacation = await weeklyHtml({ ...page, days: page.days.map(day => ({ ...day, vacation: true as const })) });
    assert.equal((vacation.match(/등록된 식단 없음/g) ?? []).length, 15, 'a vacation day never promises an update');
    assert.ok(!vacation.includes('학교 업데이트 전') && !vacation.includes('aria-label="식단표 완성"'));
    await renderer.render(data, dir);
    page.days[0]!.sections[0]!.items = ['<script>alert("test")</script>'];
    assert.ok(!(await weeklyHtml(page)).includes('<script>'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('closure notices fill their day on one line, even the longest holiday names', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-weekly-closure-'));
  try {
    for (const kind of designKinds) {
      const data = weeklyDesignData(kind, 'empty');
      const labels = ['대체공휴일 휴무', '추석 연휴 휴무', '석가탄신일 휴무', '개교기념일 휴무', '미운영'];
      data.pages[0]!.days.forEach((day, index) => { day.closure = labels[index % labels.length]!; });
      const html = await weeklyHtml(data.pages[0]!);
      assert.equal((html.match(/학교 업데이트 전/g) ?? []).length, 0, kind);
      assert.equal((html.match(/대체공휴일 휴무/g) ?? []).length, data.pages[0]!.days[0]!.sections.length * Math.ceil(data.pages[0]!.days.length / labels.length));
      assert.equal(isWeeklyPageComplete(data.pages[0]!, data.monday), true, 'closed days count as registered');
      await renderer.render(data, dir);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a restaurant the school has not entered still renders its feed image', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-weekly-single-'));
  try {
    for (const kind of ['snack', 'teacher'] as const) {
      const data = await fetcher(kind, range);
      data.pages[0]!.days.forEach(day => day.sections.forEach(section => { section.items = []; }));
      const rendered = await renderer.render(data, dir);
      assert.deepEqual(rendered.images.map(path => basename(path)), [`${range.week}-${kind}-weekly.jpg`]);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('keeps parenthesized date ranges and closing parentheses on one line', async () => {
  const data = await fetcher('badaro', range);
  data.pages[0]!.days[0]!.sections[0]!.items = ['추석특식(9/24~27)'];
  const html = await weeklyHtml(data.pages[0]!);
  assert.match(html, /추석특식<span class="no-break">\(9\/24~27<span class="menu-end">\)<\/span><\/span>/);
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
  const browser = await openBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 2160, height: 1440 } });
    for (const repost of [false, true]) {
      if (repost) {
        data.updatedOn = '2026-11-01';
        data.menuChanges = [{ kind: 'dormitory', date: '2026-11-04', section: 'lunch', indexes: [1] }];
      }
      const rendered = await renderer.render(data, dir);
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
      assert.equal(ingredients.inside, true, 'wrapped notes stay inside the menu column');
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
    const data = await fetcher('teacher', range);
    data.pages[0]!.days[0]!.sections[1]!.items = Array.from({ length: 90 }, () => '메뉴');
    await assert.rejects(renderer.render(data, dir), /초과/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the panorama header keeps its dates and the day of completion on the first image', async () => {
  const data = await fetcher('dormitory', range);
  const html = await weeklyHtml(data.pages[0]!, '2026-09-23');
  assert.match(html, /9\/21 ~ 9\/27/);
  assert.equal(load(html)('.status').text(), 'Updated 9/23');
  assert.equal(load(await weeklyHtml(data.pages[0]!))('.status').text(), 'Complete', 'complete from the first post: no day');
  const browser = await openBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 2160, height: 1440 } });
    await page.setContent(html);
    await prepareForEvaluate(page);
    await page.evaluate(layoutWeekly);
    const boxes = await page.evaluate(() => {
      const rect = (selector: string) => {
        const r = document.querySelector(selector)!.getBoundingClientRect();
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      };
      return { statusColors: [getComputedStyle(document.querySelector('.status')!).color, getComputedStyle(document.querySelector('.status')!).backgroundColor], statusSize: getComputedStyle(document.querySelector('.status')!).fontSize, status: rect('.status'), calendar: rect('.calendar'), range: rect('.range'), title: rect('h1') };
    });
    assert.deepEqual(boxes.statusColors, ['rgb(17, 112, 58)', 'rgb(216, 245, 227)']);
    assert.equal(boxes.statusSize, '28px');
    assert.ok(boxes.status.left >= 40 && boxes.status.right <= 1080 / 2 && boxes.status.top > boxes.range.top && boxes.status.bottom < boxes.calendar.top);
    assert.doesNotMatch(html, /@kmou_meal|<footer/);
    assert.equal(boxes.calendar.left, 24);
    assert.equal(2160 - boxes.calendar.right, 24);
    assert.equal(1440 - boxes.calendar.bottom, 0);
    assert.ok(boxes.range.bottom < boxes.calendar.top);
    assert.ok(boxes.title.right < 1080);
  } finally { await browser.close(); }
});

// Instagram draws `1/2` over an open post with several images and an album icon over its tile in the profile grid:
// together this box of the first image, measured on an iPhone on 2026-12-29.
test('no week of a two-image post puts its header under what Instagram draws over the top right', async () => {
  const covered = { left: 900, top: 36, bottom: 188 };
  const page = await (await openBrowser()).newPage({ viewport: { width: 2160, height: 1440 } });
  try {
    for (const kind of ['badaro', 'dormitory'] as const) {
      const data = weeklyDesignData(kind, 'repost');
      const info = { place: '열두글자까지넣는식당위치', sections: {} };
      await page.setContent(await weeklyHtml({ ...data.pages[0]!, info }, '2026-10-28', data.menuChanges, true));
      await prepareForEvaluate(page);
      await page.evaluate(layoutWeekly);
      const weeks = Array.from({ length: 52 * 6 }, (_, index) => addDays('2026-01-05', index * 7)).map(monday => `${shortDate(monday)} ~ ${shortDate(addDays(monday, 6))}`);
      const layout = await page.evaluate(ranges => {
        const range = document.querySelector('.range')!, rights = ranges.map(text => { range.textContent = text; return range.getBoundingClientRect().right; });
        const box = ({ left, right, top, bottom }: DOMRect) => ({ left, right, top, bottom });
        return { widest: Math.max(...rights), others: [...document.querySelectorAll('h1, .restaurant-info, .weekday')].map(node => box(node.getBoundingClientRect())) };
      }, weeks);
      assert.ok(layout.widest < covered.left, `${kind}: the longest range ends at ${layout.widest}`);
      for (const box of layout.others) assert.ok(box.right < covered.left || box.top > covered.bottom || box.bottom < covered.top, JSON.stringify(box));
    }
  } finally { await page.close(); }
});

test('weekly font grouping minimizes day-weighted shrinkage with deterministic ties', async () => {
  const browser = await openBrowser();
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
      await prepareForEvaluate(page);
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
  const browser = await openBrowser();
  try {
    const data = weeklyDesignData('snack', 'empty');
    data.pages[0]!.days[0]!.sections[0]!.items = ['메밀소바+유부초밥'];
    await renderer.render(data, dir);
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

test('names too long for 24px wrap instead of shrinking their day, and only they wrap', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-weekly-wrap-'));
  const browser = await openBrowser();
  try {
    const data = weeklyDesignData('snack', 'empty');
    const items = ['알마늘돼지불고기', '도토리묵무침*양념장', '백미밥/흑미밥', '나주곰탕&소면사리'];
    items.forEach((item, day) => { data.pages[0]!.days[day]!.sections[0]!.items = [item]; });
    await renderer.render(data, dir);
    const page = await browser.newPage();
    await page.setContent(await readFile(join(dir, `${data.week}-snack-weekly.html`), 'utf8'));
    const dishes = await page.locator('.menu p:not(.empty)').evaluateAll(async nodes => {
      await document.fonts.ready;
      return nodes.map(node => {
        const range = document.createRange();
        range.selectNodeContents(node);
        const lines = [...new Set([...range.getClientRects()].filter(rect => rect.width > 0).map(rect => Math.round(rect.top)))];
        const menu = node.closest('.menu')!.getBoundingClientRect();
        return { text: node.textContent, font: parseFloat(getComputedStyle(node).fontSize), lines: lines.length,
          oneLine: node.classList.contains('one-line'), balance: getComputedStyle(node).textWrapStyle,
          parts: [...node.querySelectorAll('.menu-part')].map(part => {
            const mark = part.querySelector('wbr.split');
            const head = document.createRange();
            if (mark) { head.setStartBefore(part.firstChild!); head.setEndBefore(mark); }
            return { text: part.textContent, free: part.classList.contains('can-wrap'), firstLine: mark ? head.toString() : null,
              top: Math.round(part.getBoundingClientRect().top) };
          }),
          inside: [...range.getClientRects()].every(rect => rect.right <= menu.right + 1) };
      });
    });
    assert.deepEqual(dishes.map(dish => dish.text), items);
    for (const dish of dishes) {
      assert.ok(dish.font >= 24 && dish.font <= 30, `${dish.text} stays at a readable size`);
      assert.ok(dish.inside, `${dish.text} stays inside its column`);
      assert.equal(dish.balance, 'balance');
    }
    const [plain, starred, slashed, joined] = dishes;
    // A name with no separator breaks once at its middle, the same way in every column.
    assert.equal(plain!.lines, 2); assert.equal(plain!.oneLine, false);
    assert.equal(plain!.parts[0]!.firstLine, '알마늘돼'); assert.equal(plain!.parts[0]!.free, false);
    // A separator (+ * & /) is the preferred break: both halves stay whole.
    for (const dish of [starred!, joined!]) {
      assert.equal(dish.lines, 2); assert.equal(dish.parts.length, 2);
      assert.ok(dish.parts.every(part => !part.free && part.firstLine === null)); assert.ok(dish.parts[1]!.top > dish.parts[0]!.top);
    }
    assert.deepEqual(starred!.parts.map(part => part.text), ['도토리묵무침', '*양념장']);
    // A name that fits one line at 24px never breaks at its separator, even where a larger size would not fit.
    assert.equal(slashed!.lines, 1); assert.equal(slashed!.oneLine, true);
    assert.deepEqual(slashed!.parts.map(part => part.text), ['백미밥', '/흑미밥']);

    // A week too dense for the 24px floor lowers it instead of failing, down to the 18px minimum.
    const dense = weeklyDesignData('teacher', 'dense');
    await renderer.render(dense, dir);
    await page.setContent(await readFile(join(dir, `${dense.week}-teacher-weekly.html`), 'utf8'));
    const fonts = await page.locator('.cell:not(:has(.empty)) .menu').evaluateAll(nodes => nodes.map(node => parseFloat(getComputedStyle(node).fontSize)));
    assert.ok(Math.min(...fonts) < 24 && Math.min(...fonts) >= 18);
  } finally { await browser.close(); await rm(dir, { recursive: true, force: true }); }
});

test('replacement uses completion-colored trailing dots while preserving original meal text and date color', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-highlight-'));
  const browser = await openBrowser();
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
          // The dot belongs to the dish's last character, so a full or overfull line cannot wrap it away from the name.
          const dot = getComputedStyle(node.querySelector('.menu-end')!, '::after');
          return { color: style.color, expectedColor: cell.color, fontStyle: style.fontStyle,
            background: style.backgroundColor, font: style.fontFamily, fontSize: parseFloat(style.fontSize),
            inset: parseFloat(style.paddingInlineStart) + parseFloat(style.paddingInlineEnd), leading: getComputedStyle(node, '::before').content,
            ownDot: getComputedStyle(node, '::after').content,
            dot: { content: dot.content, color: dot.backgroundColor, width: dot.width, height: dot.height, radius: dot.borderRadius,
              position: dot.position, gap: parseFloat(dot.marginLeft) } };
        };
        return {
          mark: getComputedStyle(document.querySelector('.status svg')!).color,
          range: getComputedStyle(document.querySelector('.range')!).color,
          rangeStyle: getComputedStyle(document.querySelector('.range')!).fontStyle,
          changed: [...document.querySelectorAll('.changed-menu')].map(menuStyle),
          dinnerChanged: [...document.querySelectorAll('.dinner .changed-menu')].map(menuStyle),
          normal: [...document.querySelectorAll('.menu p:not(.changed-menu):not(.empty)')].map(menuStyle),
        };
      });
      assert.equal(styles.mark, complete ? 'rgb(34, 197, 94)' : 'rgb(255, 194, 46)');
      assert.equal(styles.range, 'rgb(47, 111, 208)');
      assert.equal(styles.rangeStyle, 'normal');
      assert.ok(styles.changed.length > 1);
      styles.changed.forEach(item => {
        assert.equal(item.fontStyle, 'normal');
        assert.equal(item.color, item.expectedColor);
        assert.equal(item.background, 'rgba(0, 0, 0, 0)');
        assert.match(item.font, /Meal/);
        assert.equal(item.dot.content, '""');
        assert.equal(item.dot.color, complete ? 'rgb(34, 197, 94)' : 'rgb(255, 95, 95)');
        assert.ok(parseFloat(item.dot.width) > 0);
        assert.equal(item.dot.width, item.dot.height);
        assert.equal(item.dot.radius, '50%');
        assert.ok(Math.abs(parseFloat(item.dot.width) - item.fontSize * (complete ? .3 : .22)) <= .05);
        assert.equal(item.leading, 'none', 'no dot before the dish name');
        assert.equal(item.ownDot, 'none', 'the dish itself carries no dot');
        assert.equal(item.dot.position, 'absolute');
        assert.equal(item.inset, 0, 'the trailing dot reserves no inline space');
        assert.ok(Math.abs(item.dot.gap - item.fontSize * .2) <= .05, 'dot trails the name by .2em');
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
        dot: getComputedStyle(node, '::after').content })), { font: 'normal', dot: 'none' });
    }
  } finally { await browser.close(); await rm(dir, { recursive: true, force: true }); }
});

test('larger green dots preserve menu font groups, wrapping and row heights', async () => {
  const browser = await openBrowser();
  try {
    const page = await browser.newPage();
    for (const kind of designKinds) for (const scenario of ['repost', 'repost-long'] as const) {
      const data = weeklyDesignData(kind, scenario);
      const html = await weeklyHtml(data.pages[0]!, data.updatedOn, data.menuChanges);
      const measure = async (diameter: number | null) => {
        await page.setContent(html);
        await page.addStyleTag({ content: diameter === null ? '.sheet .changed-menu.changed-menu .menu-end::after { content: none; }'
          : `.sheet[data-complete="true"] .changed-menu .menu-end::after { width: ${diameter}em; height: ${diameter}em; }` });
        await prepareForEvaluate(page);
        await page.evaluate(layoutWeekly);
        return page.locator('.cell').evaluateAll(cells => cells.map(cell => ({
          font: getComputedStyle(cell.querySelector('.menu')!).fontSize,
          cap: (cell as HTMLElement).dataset.fontCap,
          mode: (cell as HTMLElement).dataset.fontMode,
          height: cell.getBoundingClientRect().height,
          wrapped: cell.querySelectorAll('.can-wrap, wbr.split').length,
        })));
      };
      const withDots = await measure(.3);
      assert.deepEqual(withDots, await measure(.22), `${kind}: ${scenario}`);
      assert.deepEqual(withDots, await measure(null), `${kind}: ${scenario} matches a sheet without dots`);
    }
  } finally { await browser.close(); }
});

test('every image states whether its table is complete, and a completing repost since when', async () => {
  const cases = weeklyCompletionDesignCases();
  for (const kind of designKinds) for (const [scenario, complete, changed] of [
    ['partial-repost', false, true], ['complete-repost', true, true],
    ['force-complete', true, false], ['force-incomplete', false, false],
    ['legacy-complete', true, false], ['legacy-incomplete', false, false],
    ['initial-complete', true, false], ['initial-incomplete', false, false],
  ] as const) {
    const { data } = cases.find(item => item.id === `${kind}-${scenario}`)!;
    const isComplete = isWeeklyPageComplete(data.pages[0]!, data.monday);
    const $ = load(await weeklyHtml(data.pages[0]!, data.updatedOn, data.menuChanges, isComplete));
    assert.equal($('.status').text(), !complete ? 'Pending' : scenario.startsWith('initial') ? 'Complete' : 'Updated 10/29', `${kind}: ${scenario}`);
    assert.deepEqual([$('.status.complete svg').length, $('.status.pending svg').length], complete ? [1, 0] : [0, 1], `${kind}: ${scenario}`);
    assert.doesNotMatch($('header').text(), /완성|업데이트/, 'the header carries no sentence');
    assert.equal(load(await weeklyHtml(data.pages[0]!, data.updatedOn, data.menuChanges, isComplete, false))('.status').length, 0, 'the operator can switch it off');
    assert.equal($('.changed-menu').length > 0, changed, `${kind}: ${scenario} dots`);
  }
});

test('change dots trail long names and plus add-ons without leaving their menu columns', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-change-dots-'));
  const browser = await openBrowser();
  try {
    const page = await browser.newPage();
    for (const kind of designKinds) {
      const data = weeklyDesignData(kind, 'repost-long');
      await renderer.render(data, dir);
      await page.setContent(await readFile(join(dir, `${data.week}-${kind}-weekly.html`), 'utf8'));
      const layout = await page.evaluate(async () => {
        await document.fonts.ready;
        const violations: string[] = [];
        const misplaced = (item: Element) => {
          const style = getComputedStyle(item);
          const dot = getComputedStyle(item.querySelector('.menu-end')!, '::after');
          const box = item.closest('.menu')!.getBoundingClientRect();
          const cellNode = item.closest<HTMLElement>('.cell')!;
          const cell = cellNode.getBoundingClientRect();
          const itemBox = item.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(item);
          const lines = [...range.getClientRects()].filter(rect => rect.width > 0);
          const lastTop = Math.max(...lines.map(rect => rect.top));
          const lastLine = lines.filter(rect => Math.abs(rect.top - lastTop) < 1);
          const textRight = Math.max(...lastLine.map(rect => rect.right));
          // An out-of-flow dot resolves left/top to its static position, the end of the last line,
          // measured from its containing block: the cell, so the dot stays out of the menu's overflow.
          const dotLeft = cell.left + cellNode.clientLeft + parseFloat(dot.left) + parseFloat(dot.marginLeft);
          const dotRight = dotLeft + parseFloat(dot.width);
          const dotMiddle = cell.top + cellNode.clientTop + parseFloat(dot.top) + parseFloat(dot.marginTop);
          const dotTop = dotMiddle - parseFloat(dot.height) / 2;
          const dotBottom = dotMiddle + parseFloat(dot.height) / 2;
          const lineHeight = parseFloat(style.lineHeight);
          const lineTop = itemBox.bottom - lineHeight;
          return dot.content !== '""' || !Number.isFinite(dotLeft + dotMiddle)
            || Math.abs(dotLeft - textRight - parseFloat(style.fontSize) * .2) > 1 || dotRight > cell.right + 1
            || dotTop < lineTop || dotBottom > itemBox.bottom
            || Math.abs(dotMiddle - (lineTop + lineHeight / 2)) > 1
            // The dot takes no room: text may use the whole menu column.
            || (lines.some(rect => rect.left < box.left - 1 || rect.right > box.right + 1));
        };
        for (const item of document.querySelectorAll('.changed-menu')) if (misplaced(item)) violations.push(item.textContent!);
        // Linux rounds glyph advances, so a name the layout accepted may overfill its line by a fraction
        // of a pixel. The dot must stay behind the name instead of wrapping to the start of the next line.
        let overfull = 0;
        for (const item of document.querySelectorAll('.changed-menu')) {
          if (item.querySelector('.can-wrap')) continue;
          const menu = item.closest<HTMLElement>('.menu')!;
          // A one-line name is a single unbreakable line; any other breaks between its parts.
          const line = document.createRange();
          line.selectNodeContents(item);
          const widest = item.classList.contains('one-line') ? line.getBoundingClientRect().width
            : Math.max(...[...item.querySelectorAll('.menu-part')].map(part => part.getBoundingClientRect().width));
          menu.style.width = `${widest - .5}px`;
          if (misplaced(item)) violations.push(`overfull: ${item.textContent!}`);
          menu.style.width = '';
          overfull++;
        }
        return { violations, overfull, wraps: document.querySelectorAll('.changed-menu .can-wrap, .changed-menu wbr.split').length,
          addOns: [...document.querySelectorAll('.changed-menu .menu-part')].filter(node => node.textContent!.startsWith('+')).length };
      });
      assert.deepEqual(layout.violations, [], kind);
      assert.ok(layout.wraps > 0, 'names too long for the column still wrap at the minimum size');
      assert.ok(layout.overfull > 0, 'overfull lines are covered');
      assert.ok(layout.addOns > 0, 'plus add-ons are covered');
    }
  } finally { await browser.close(); await rm(dir, { recursive: true, force: true }); }
});

test('embeds the rounded font in the HTML and keeps pill blur and shadow', async () => {
  const browser = await openBrowser();
  try {
    const page = await browser.newPage();
    for (const kind of designKinds) {
      const data = weeklyDesignData(kind, 'normal');
      const html = await weeklyHtml(data.pages[0]!);
      assert.ok(!html.includes('data:image/'));
      assert.ok(html.includes('font-family: Meal;') && html.includes('font-family: MealTitle;'));
      // Pretendard joins only when a dish needs it.
      const accented = structuredClone(data.pages[0]!);
      accented.days[0]!.sections[0]!.items = ['Crème brûlée'];
      assert.ok(!html.includes('font-family: MealFallback;') && (await weeklyHtml(accented)).includes('font-family: MealFallback;'));
      assert.ok(!html.includes('radial-gradient'));
      assert.equal((html.match(/class="meal-surface /g) ?? []).length, data.pages[0]!.days[0]!.sections.length);
      await page.setContent(html);
      const labels = await page.locator('.meal-label').evaluateAll(nodes => nodes.map(node => {
        const style = getComputedStyle(node);
        return { background: style.backgroundColor, blur: style.backdropFilter, shadow: style.boxShadow,
          color: style.color, dinner: Boolean(node.closest('.dinner')) };
      }));
      labels.forEach(label => {
        // Dinner alone gets a brighter glass so the shared navy label text stays readable on the deep band.
        assert.equal(label.background, label.dinner ? 'rgba(255, 255, 255, 0.62)' : 'rgba(255, 255, 255, 0.22)');
        assert.equal(label.color, 'rgb(14, 42, 92)');
        assert.match(label.blur, /blur\(3px\)/);
        assert.notEqual(label.shadow, 'none');
      });
    }
  } finally { await browser.close(); }
});
