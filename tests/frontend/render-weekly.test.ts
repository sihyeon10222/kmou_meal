import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { chromium } from 'playwright';
import { load } from 'cheerio';
import { createWeeklyFetcher } from '../../src/backend/features/weekly/fetch.js';
import { createResidenceMenuFetcher } from '../../src/backend/integrations/kmou/residence.js';
import { weeklyRange } from '../../src/shared/dates.js';
import { renderWeekly, weeklyHtml } from '../../src/backend/rendering/weekly-renderer.js';
import { coopMenu } from '../helpers/menus.js';
import { publishableWeekly } from '../../src/backend/features/weekly/snapshot.js';
import { layoutWeekly } from '../../src/frontend/weekly/layout.js';
import { designKinds, designScenarios, weeklyDesignData } from '../../fixtures/design/weekly-design.js';
import { weeklyCompletionDesignCases } from '../../fixtures/design/weekly-completion.js';
import { weeklyCompletion } from '../../src/shared/weekly-completion.js';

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
test('괄호 안 날짜 범위와 닫는 괄호는 한 줄 단위로 유지한다', async () => {
  const data = await fetcher('badaro', range);
  data.pages[0]!.days[0]!.sections[0]!.items = ['추석연휴(9/24~27)'];
  const html = await weeklyHtml(data.pages[0]!);
  assert.match(html, /추석연휴<span class="no-break">\(9\/24~27\)<\/span>/);
  assert.doesNotMatch(html, /<wbr>\)/);
});
test('긴 기숙사 괄호 재료 목록은 줄바꿈해 30px로 표시하고 짧은 날짜는 유지한다', async t => {
  const response: unknown = JSON.parse(await readFile(new URL('../fixtures/dormitory-2026-11-04.json', import.meta.url), 'utf8'));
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

test('all four restaurants keep balanced margins and shared meal rows in every design scenario', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-weekly-design-'));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    for (const kind of designKinds) for (const scenario of designScenarios) {
      await t.test(`${kind}: ${scenario}`, async () => {
        const data = weeklyDesignData(kind, scenario);
        await renderWeekly(data, dir);
        await page.setContent(await readFile(join(dir, `${data.week}-${kind}-weekly.html`), 'utf8'));
        const layout = await page.evaluate(async () => {
          await document.fonts.ready;
          const rect = (node: Element) => {
            const r = node.getBoundingClientRect();
            return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
          };
          const ink = (node: Element) => {
            const style = getComputedStyle(node);
            const context = document.createElement('canvas').getContext('2d')!;
            context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            context.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
            const metrics = context.measureText(node.textContent!);
            const text = document.createRange(); text.selectNodeContents(node);
            const r = text.getBoundingClientRect();
            const baseline = r.top + metrics.fontBoundingBoxAscent;
            return { top: baseline - metrics.actualBoundingBoxAscent, bottom: baseline + metrics.actualBoundingBoxDescent,
              left: r.left - metrics.actualBoundingBoxLeft, right: r.left + metrics.actualBoundingBoxRight };
          };
          const title = document.querySelector('h1')!;
          const date = document.querySelector('.range')!;
          const check = document.querySelector('.completion-check');
          const notice = document.querySelector('.update-notice');
          const days = [...document.querySelectorAll('.day')].map(day => ({ ...rect(day),
            cells: [...day.querySelectorAll('.cell')].map(cell => {
              const menu = cell.querySelector<HTMLElement>('.menu')!;
              const heading = cell.querySelector('h2');
              const style = getComputedStyle(cell);
              return { ...rect(cell), menu: rect(menu), heading: heading ? rect(heading) : null,
                emptyFont: cell.querySelector('.empty') ? getComputedStyle(cell.querySelector('.empty')!).fontSize : null,
                emptyInk: cell.querySelector('.empty') ? ink(cell.querySelector('.empty')!) : null,
                emptyColor: cell.querySelector('.empty') ? getComputedStyle(cell.querySelector('.empty')!).color : null,
                mode: (cell as HTMLElement).dataset.fontMode,
                cap: Number((cell as HTMLElement).dataset.fontCap),
                itemFonts: [...menu.querySelectorAll('p:not(.empty)')].map(item => parseFloat(getComputedStyle(item).fontSize)),
                font: parseFloat(getComputedStyle(menu).fontSize), color: getComputedStyle(menu).color,
                line: parseFloat(getComputedStyle(menu).lineHeight), spacing: getComputedStyle(menu).letterSpacing,
                background: style.backgroundColor, padding: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft],
                labelVisible: Boolean(heading),
                overflow: menu.scrollWidth > menu.clientWidth + 1,
                parts: [...menu.querySelectorAll('.menu-part, .empty')].map(part => {
                  const range = document.createRange(); range.selectNodeContents(part);
                  const lines = [...range.getClientRects()];
                  const font = getComputedStyle(part);
                  const context = document.createElement('canvas').getContext('2d')!;
                  context.font = `${font.fontStyle} ${font.fontWeight} 18px ${font.fontFamily}`;
                  const dotGutter = part.closest('p')!.classList.contains('changed-menu') ? 9 : 0;
                  return { wraps: new Set(lines.map(line => Math.round(line.top))).size > 1,
                    fallback: part.classList.contains('can-wrap'),
                    minimumWidth: context.measureText(part.textContent!).width,
                    minimumUsable: menu.getBoundingClientRect().width - dotGutter,
                    overflow: lines.some(line => line.right > menu.getBoundingClientRect().right + 1) };
                }),
              };
            }),
          }));
          return { title: ink(title), titleBox: rect(title), date: rect(date), dateInk: ink(date), dateColor: getComputedStyle(date).color,
            check: check ? rect(check) : null, complete: document.querySelector<HTMLElement>('.sheet')!.dataset.complete,
            headingBottom: Math.max(ink(title).bottom, ink(date).bottom), notice: notice ? ink(notice) : null,
            surfaces: [...document.querySelectorAll('.meal-surface')].map(node => ({ ...rect(node), color: getComputedStyle(node).backgroundColor, blur: getComputedStyle(node).backdropFilter, shadow: getComputedStyle(node).boxShadow, radius: getComputedStyle(node).borderRadius })),
            weekday: ink(document.querySelector('.weekday')!), weekdays: [...document.querySelectorAll('.weekday')].map(node => node.textContent), sheet: rect(document.querySelector('.sheet')!), calendar: rect(document.querySelector('.calendar')!), days };
        });
        const close = (actual: number, expected: number, label: string) => assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${actual} vs ${expected}`);
        close(layout.title.top, 64, 'visible title top');
        close(layout.title.left, 64, 'visible title left');
        close(layout.calendar.left, 24, 'table left');
        close(layout.sheet.width - layout.calendar.right, 24, 'table right');
        close(layout.sheet.height - layout.calendar.bottom, 24, 'table bottom');
        close(layout.dateInk.left - layout.title.right, layout.title.left, 'visible name/date gap matches left margin');
        assert.equal(layout.dateColor, 'rgb(0, 0, 0)');
        assert.equal(Boolean(layout.check), layout.complete === 'true');
        if (layout.check) {
          close(layout.check.width, 48, 'completion check width');
          close(layout.check.height, 48, 'completion check height');
          close(layout.check.left - layout.dateInk.right, layout.dateInk.left - layout.title.right, 'date/check visible gap matches name/date gap');
          close((layout.check.top + layout.check.bottom) / 2, (layout.dateInk.top + layout.dateInk.bottom) / 2, 'date/check ink centers');
        }
        close(layout.weekday.top - layout.headingBottom, 56, 'header/weekday visible gap is identical on reposts');
        assert.deepEqual(layout.weekdays, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].slice(0, layout.days.length));
        close(layout.days[0]!.cells[0]!.top - layout.weekday.bottom, 32, 'weekday/card edge gap');
        assert.equal(layout.surfaces.length, layout.days[0]!.cells.length);
        layout.surfaces.forEach((surface, index) => {
          const first = layout.days[0]!.cells[index]!;
          const last = layout.days.at(-1)!.cells[index]!;
          close(surface.top, first.top, 'surface top'); close(surface.height, first.height, 'surface height');
          close(surface.left, first.left, 'surface left'); close(surface.right, last.right, 'one continuous surface');
          assert.equal(surface.radius, '48px'); assert.equal(surface.blur, 'none'); assert.notEqual(surface.shadow, 'none'); assert.match(surface.shadow, /inset/);
          assert.equal(surface.color, kind === 'snack' ? 'rgb(218, 233, 255)' : ['rgb(255, 255, 255)', 'rgb(218, 233, 255)', 'rgb(34, 89, 177)'][index]);
        });
        assert.equal(Boolean(layout.notice), Boolean(data.updatedOn));
        if (layout.notice) {
          assert.ok(layout.notice.top >= layout.headingBottom);
          assert.ok(layout.notice.bottom <= layout.weekday.top);
          close(layout.notice.top - layout.headingBottom, layout.weekday.top - layout.notice.bottom, 'notice fits centrally inside existing gap');
        }
        for (let row = 0; row < layout.days[0]!.cells.length; row++) {
          const populated = layout.days.map(day => day.cells[row]!).filter(cell => !cell.emptyFont);
          const sizes = [...new Set(populated.map(cell => cell.font))].sort((a, b) => a - b);
          assert.ok(sizes.length <= 3, 'at most three menu sizes per meal row');
          sizes.slice(1).forEach((size, index) => assert.ok(size - sizes[index]! >= 3, 'adjacent modes differ by at least 3px'));
          for (const cell of populated) {
            assert.equal(cell.mode, cell.font === sizes.at(-1) ? 'normal' : cell.font === sizes[0] ? 'small' : 'medium');
            assert.ok(cell.font <= cell.cap, 'group size never exceeds the individual fit');
            assert.ok(cell.itemFonts.every(font => font === cell.font), 'one size within each day/meal');
          }
        }
        for (const day of layout.days) {
          assert.equal(day.cells.length, kind === 'snack' ? 4 : 3);
          close(day.width, layout.days[0]!.width, 'day width');
          for (const [row, cell] of day.cells.entries()) {
            const reference = layout.days[0]!.cells[row]!;
            close(cell.top, reference.top, 'row top');
            close(cell.bottom, reference.bottom, 'row bottom');
            assert.equal(cell.labelVisible, day === layout.days[0], 'each meal label appears only once across the row');
            assert.ok(cell.font >= 18 && cell.font <= 30);
            close(cell.line, cell.font * 1.4, 'menu line height');
            assert.equal(cell.spacing, 'normal');
            assert.equal(cell.color, kind !== 'snack' && row === 2 ? 'rgb(255, 255, 255)' : 'rgb(24, 61, 68)');
            assert.deepEqual(cell.padding, ['32px', '16px', '16px', '16px']);
            if (!cell.emptyFont) close(cell.menu.top - cell.top, 32, 'menu top alignment without a reserved heading row');
            if (cell.heading) {
              close((cell.heading.top + cell.heading.bottom) / 2, cell.top, 'label straddles the card boundary');
              assert.ok(cell.heading.bottom < cell.menu.top);
            }
            assert.ok(cell.bottom - cell.menu.bottom >= 16 - 0.1, 'minimum bottom padding');
            if (!cell.emptyFont) {
              assert.ok(cell.menu.left - cell.left >= 16 - 0.1);
              assert.ok(cell.right - cell.menu.right >= 16 - 0.1);
            }
            assert.equal(cell.overflow, false);
            for (const part of cell.parts) {
              assert.equal(part.overflow, false);
              if (part.fallback) assert.ok(part.minimumWidth > part.minimumUsable + 1, 'only wrap names that cannot fit on one line at 18px');
              else assert.equal(part.wraps, false, 'ordinary names stay intact');
            }
            assert.equal(cell.background, 'rgba(0, 0, 0, 0)', 'columns share the row surface');
            if (cell.emptyFont) {
              assert.equal(cell.mode, 'empty', 'empty notices do not participate in font grouping');
              assert.equal(cell.emptyFont, ['dormitory', 'badaro'].includes(kind) ? '30px' : '24px');
              assert.equal(cell.emptyColor, 'rgb(255, 95, 95)');
              close((cell.emptyInk!.left + cell.emptyInk!.right) / 2, (cell.left + cell.right) / 2, 'empty horizontal ink center');
              close((cell.emptyInk!.top + cell.emptyInk!.bottom) / 2, (cell.top + cell.bottom) / 2, 'empty vertical ink center');
            }
            if (scenario === 'empty') assert.ok(cell.font <= 24);
          }
        }
        layout.days[0]!.cells.slice(1).forEach((cell, index) => close(cell.top - layout.days[0]!.cells[index]!.bottom, 24, 'equal spacing between meal bands'));
        if (scenario === 'empty') {
          const cells = layout.days[0]!.cells;
          cells.forEach(cell => close(cell.height, cells[0]!.height, 'empty rows have equal heights'));
        }
        if (scenario === 'dense') assert.ok(layout.days[0]!.cells[1]!.height > layout.days[0]!.cells[0]!.height * 2);
        if (scenario === 'long') assert.ok(layout.days.some(day => day.cells.some(cell => cell.parts.some(part => part.fallback))));
        if (scenario === 'one-long-day' || scenario === 'two-size') {
          const cells = layout.days.map(day => day.cells[0]!);
          const smallDays = scenario === 'two-size' ? 2 : 1;
          assert.ok(cells.slice(0, smallDays).every(cell => cell.mode === 'small'));
          assert.ok(cells.slice(smallDays).every(cell => cell.mode === 'normal' && cell.font === 30));
          assert.equal(new Set(cells.slice(0, smallDays).map(cell => cell.font)).size, 1);
        }
        if (scenario === 'near-size') {
          const cells = layout.days.map(day => day.cells[0]!);
          assert.equal(new Set(cells.map(cell => cell.font)).size, 1, '1–2px differences use a single mode');
          assert.ok(cells[0]!.font >= 28);
        }
        if (scenario === 'three-size') {
          for (const [row, smallDay, mediumDay] of [[0, 0, 1], [1, 2, 3]] as const) {
            const cells = layout.days.map(day => day.cells[row]!);
            assert.equal(new Set(cells.map(cell => cell.font)).size, 3);
            assert.equal(cells[smallDay]!.mode, 'small');
            assert.equal(cells[mediumDay]!.mode, 'medium');
            assert.ok(cells.filter((_, day) => day !== smallDay && day !== mediumDay)
              .every(cell => cell.mode === 'normal' && cell.font === 30));
          }
        }
      });
    }
  } finally { await browser.close(); await rm(dir, { recursive: true, force: true }); }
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
  try {
    const page = await browser.newPage();
    for (const kind of designKinds) for (const complete of [true, false]) {
      const data = weeklyDesignData(kind, 'repost');
      if (!complete) data.pages[0]!.days[0]!.sections[0]!.items = [];
      await renderWeekly(data, dir);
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
  } finally { await browser.close(); await rm(dir, { recursive: true, force: true }); }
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
  try {
    const page = await browser.newPage();
    for (const kind of designKinds) {
      const data = weeklyDesignData(kind, 'repost-long');
      await renderWeekly(data, dir);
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
  } finally { await browser.close(); await rm(dir, { recursive: true, force: true }); }
});

test('단색 디자인의 둥근 폰트는 HTML에 내장되고 알약은 블러와 그림자를 유지한다', async () => {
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
