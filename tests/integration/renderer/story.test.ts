import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { load } from '../../helpers/html.js';
import { createStoryRenderer, storyHtml } from '../../../src/renderer/story-renderer.js';
import { coopStory, dormitoryStory } from '../../../src/services/story/data.js';
import { STORY_MODES } from '../../../src/domain/story.js';
import { resolveStoryRequest } from '../../../src/services/story/modes.js';
import { storyDesignData } from '../../fixtures/design/story-design.js';
import { coopMenu, emptyCoop } from '../../helpers/menus.js';
import type { CoopDailyMenu } from '../../../src/domain/menu.js';
import { sharedBrowser } from '../../helpers/browser.js';

// One Chromium and one renderer serve the whole file; each test opens its own pages.
const openBrowser = sharedBrowser();
const renderer = createStoryRenderer();
after(() => renderer.close());

test('escapes menu HTML, shares the header and keeps partially empty sections', async () => {
  const data = dormitoryStory(resolveStoryRequest('today_dormitory_full', '2026-09-18'), {
    date: '2026/09/18', breakfast: [], lunch: ['<script>alert(1)</script>', '밥&김치'], dinner: [],
  });
  const html = await storyHtml(data);
  const $ = load(html);
  assert.equal($('script').length, 0);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.equal($('.dinner .menu').text(), '등록된 식단 없음');
  assert.equal($('h1').text(), '기숙사');
  assert.equal($('.date').text(), '9/18(Fri)');
  assert.equal($('footer').length, 0);
  assert.equal($('.eyebrow').length, 0);
});

test('never splits dish names and allows breaks only before an add-on plus sign', async () => {
  const request = resolveStoryRequest('today_snack', '2026-09-18');
  const html = await storyHtml(coopStory(request, {
    snackCorner: { western: ['삼겹살구이*상추쌈'], setMeal: [], ramen: [], snack: ['메밀소바+유부초밥/김치'], },
    staffRestaurant: { breakfast: [], lunch: [], dinner: [] }, date: '2026-09-18',
  }));
  assert.equal((html.match(/\.dish:first-child/g) ?? []).length, 0);
  assert.equal((html.match(/<wbr>/g) ?? []).length, 1);
  assert.match(load(html)('.meal.western .dish').html() ?? '', /<span class="dish-part">삼겹살구이\*상추쌈<\/span>/);
  assert.match(load(html)('.meal.snack .dish').html() ?? '', /메밀소바<\/span><wbr><span class="dish-part">\+유부초밥\/김치/);
});

test('the DOM of all 26 modes contains only the requested sections with English meal labels', async () => {
  for (const mode of STORY_MODES) {
    const request = resolveStoryRequest(mode, '2026-09-17');
    const data = (request.restaurant === 'dormitory' || request.restaurant === 'badaro') ? dormitoryStory(request, null) : coopStory(request, coopMenu);
    const $ = load(await storyHtml(data));
    assert.equal($('.meal').length, request.restaurant === 'snack' ? 4 : request.scope !== 'full' ? 1 : 3);
    assert.equal($('.meal.breakfast').length, request.restaurant !== 'snack' && ['full', 'breakfast'].includes(request.scope) ? 1 : 0);
    if (request.restaurant !== 'snack') {
      const labels = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', full: 'Breakfast|Lunch|Dinner' };
      assert.equal($('h2').toArray().map(el => $(el).text()).join('|'), labels[request.scope]);
    }
    assert.equal($('h1').text(), { dormitory: '기숙사', badaro: '승선생활관', snack: '학식', teacher: '교직원식당' }[request.restaurant]);
  }
});

test('keeps snack bar and staff sections when all or part of the menu is missing', async () => {
  for (const mode of ['today_snack', 'today_teacher_full'] as const) {
    const request = resolveStoryRequest(mode, '2026-09-18');
    const $ = load(await storyHtml(coopStory(request, emptyCoop)));
    assert.equal($('.empty').length, mode === 'today_snack' ? 4 : 3);
    assert.ok($('.empty').toArray().every(node => $(node).text() === '학교 업데이트 전'));
    const partial = structuredClone(coopMenu);
    partial.snackCorner.snack = [];
    partial.staffRestaurant.breakfast = [];
    const p = load(await storyHtml(coopStory(request, partial)));
    assert.equal(p('.empty').length, 1);
    assert.equal(p(mode === 'today_snack' ? '.meal.snack .menu' : '.breakfast .menu').text(), '등록된 식단 없음');
  }
});

test('a closed day shows its closure notice in every section and still renders', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kmou-story-closure-'));
  try {
    for (const mode of ['today_snack', 'today_teacher_full', 'today_dormitory_lunch'] as const) {
      const request = resolveStoryRequest(mode, '2026-10-05');
      const data = { ...(mode === 'today_dormitory_lunch' ? dormitoryStory(request, null) : coopStory(request, emptyCoop)), closure: '대체공휴일 휴무' };
      const $ = load(await storyHtml(data));
      assert.ok($('.empty').length >= 1 && $('.empty').toArray().every(node => $(node).text() === '대체공휴일 휴무'), mode);
      assert.equal($('.dish:not(.empty)').length, 0);
      await access(await renderer.render(data, dir));
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('long 10/2 snack bar dish names keep both columns and every item inside the safe area', async () => {
  // School response fetched for 2026-10-02; the old 1fr grid reproduces the logged failure.
  const menu: CoopDailyMenu = JSON.parse(await readFile(new URL('../../fixtures/kmou/coop-2026-10-02.json', import.meta.url), 'utf8'));
  const data = coopStory(resolveStoryRequest('today_snack', menu.date), menu);
  const directory = await mkdtemp(join(tmpdir(), 'kmou-snack-regression-'));
  const browser = await openBrowser();
  try {
    const file = await renderer.render(data, directory);
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    await page.setContent(await readFile(file.replace('.jpg', '.html'), 'utf8'));
    const measured = await page.evaluate(async () => {
      await document.fonts.ready;
      const safe = document.querySelector('.sections')!.getBoundingClientRect();
      const sections = [...document.querySelectorAll('.meal')].map(section => {
        const rect = section.getBoundingClientRect();
        const menu = section.querySelector('.menu')!;
        return { left: rect.left, right: rect.right, bottom: rect.bottom, width: rect.width,
          fontSize: parseFloat(getComputedStyle(menu).fontSize),
          text: [...menu.querySelectorAll('.dish')].map(item => item.textContent),
          // Font ascent/descent may extend past a line box without clipping.
          // Check the rendered text against the band's actual safe area.
          fits: menu.scrollWidth <= menu.clientWidth + 1 && [...menu.querySelectorAll('.dish')].every(item => {
            const text = document.createRange(); text.selectNodeContents(item);
            return [...text.getClientRects()].every(line => line.left >= rect.left + 39
              && line.right <= rect.right - 31 && line.top >= rect.top + 31 && line.bottom <= rect.bottom - 31);
          }) };
      });
      return { safe: { left: safe.left, right: safe.right, bottom: safe.bottom }, sections };
    });
    assert.equal(measured.sections.length, 4);
    for (const [index, section] of measured.sections.entries()) {
      assert.deepEqual(section.text, data.sections[index]!.items);
      assert.ok(section.left >= measured.safe.left && section.right <= measured.safe.right);
      assert.ok(section.bottom <= measured.safe.bottom + 1);
      assert.equal(section.width, 540);
      assert.ok(section.fits && section.fontSize >= 28);
    }
  } finally {
    await browser.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('renders three real fixtures, shrinks long menus and fails on overflow without dropping items', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'kmou-render-'));
  try {
    for (const mode of ['today_snack', 'today_teacher_full', 'today_dormitory_full', 'today_dormitory_breakfast', 'today_teacher_breakfast', 'today_badaro_full', 'today_badaro_breakfast', 'today_badaro_lunch', 'today_badaro_dinner'] as const) {
      const request = resolveStoryRequest(mode, '2026-09-18');
      const data = (request.restaurant === 'dormitory' || request.restaurant === 'badaro')
        ? dormitoryStory(request, { date: '2026/09/18', breakfast: ['아침 메뉴'], lunch: Array(8).fill('점심 메뉴'), dinner: Array(5).fill('저녁 메뉴') })
        : coopStory(request, coopMenu);
      const file = await renderer.render(data, directory);
      assert.deepEqual([...(await readFile(file)).subarray(0, 2)], [0xff, 0xd8]);
      const html = load(await readFile(file.replace('.jpg', '.html'), 'utf8'));
      assert.equal(html('.dish').length, data.sections.reduce((sum, s) => sum + Math.max(s.items.length, 1), 0));
      assert.ok(html('.dish').toArray().every((node, index) => html(node).text() === data.sections.flatMap(s => s.items.length ? s.items : ['등록된 식단 없음'])[index]));
      const numberFromStyle = (selector: string, property: string) => {
        const match = html(selector).attr('style')?.match(new RegExp(`${property}:\\s*([\\d.]+)px`));
        assert.ok(match, `${selector}의 ${property} 동적 스타일이 필요합니다.`);
        return Number(match[1]);
      };
      if (mode === 'today_snack') {
        assert.equal(html('.meal').length, 4);
        assert.equal(numberFromStyle('.menu:first', 'font-size'), numberFromStyle('.menu:last', 'font-size'));
        // Both rows keep the same room below their longest menu for the plates, so the longer row is taller.
        const lines = (from: number) => Math.max(...data.sections.slice(from, from + 2).map(section => section.items.length));
        const [top, bottom] = [numberFromStyle('.sections', '--snack-row-1'), numberFromStyle('.sections', '--snack-row-2')];
        assert.equal(Math.sign(top - bottom), Math.sign(lines(0) - lines(2)));
      }
      if (mode === 'today_teacher_full') {
        assert.equal(html('.meal').length, 3);
        assert.ok(numberFromStyle('.breakfast', 'height') < numberFromStyle('.lunch', 'height'));
        assert.equal(numberFromStyle('.breakfast .menu', 'font-size'), numberFromStyle('.lunch .menu', 'font-size'));
      }
      if (mode === 'today_dormitory_full') {
        assert.ok(numberFromStyle('.breakfast', 'height') < numberFromStyle('.lunch', 'height'));
        assert.equal(numberFromStyle('.breakfast .menu', 'font-size'), numberFromStyle('.lunch .menu', 'font-size'));
      }
    }
    for (const mode of ['today_snack', 'today_teacher_full'] as const) {
      const empty = coopStory(resolveStoryRequest(mode, '2026-09-18'), emptyCoop);
      const file = await renderer.render(empty, directory);
      const html = load(await readFile(file.replace('.jpg', '.html'), 'utf8'));
      assert.equal(html('.empty').length, mode === 'today_snack' ? 4 : 3);
    }
    const tooLong = coopStory(resolveStoryRequest('today_snack', '2026-09-18'), coopMenu);
    tooLong.sections[0]!.items = Array(70).fill('매우 긴 메뉴');
    const overflowDir = join(directory, 'overflow');
    await assert.rejects(renderer.render(tooLong, overflowDir), /메뉴가 이미지 영역을 초과/);
    const stem = join(overflowDir, '2026-09-18-today_snack');
    await assert.rejects(access(`${stem}.jpg`));
    assert.deepEqual(JSON.parse(await readFile(`${stem}.menu.json`, 'utf8')), tooLong);
    assert.ok((await readFile(`${stem}.failed.png`)).length > 0);
    assert.equal(load(await readFile(`${stem}.failed.html`, 'utf8'))('.meal.western .dish').length, 70);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('every Story mode places the title and date on one line inside the safe area', async () => {
  const browser = await openBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    for (const mode of STORY_MODES) {
      const request = resolveStoryRequest(mode, '2026-12-30');
      const data = ['dormitory', 'badaro'].includes(request.restaurant) ? dormitoryStory(request, null) : coopStory(request, emptyCoop);
      await page.setContent(await storyHtml(data));
      await page.evaluate(() => document.fonts.ready);
      const layout = await page.evaluate(() => {
        const header = document.querySelector('header')!.getBoundingClientRect();
        const title = document.querySelector('h1')!.getBoundingClientRect();
        const date = document.querySelector('.date')!.getBoundingClientRect();
        return { left: header.left, right: header.right, top: header.top, bottom: header.bottom,
          titleTop: title.top, dateTop: date.top, titleRight: title.right, dateLeft: date.left,
          titleSize: getComputedStyle(document.querySelector('h1')!).fontSize,
          dateSize: getComputedStyle(document.querySelector('.date')!).fontSize,
          dateWeight: getComputedStyle(document.querySelector('.date')!).fontWeight,
          menuTop: document.querySelector('.sections')!.getBoundingClientRect().top };
      });
      assert.equal(layout.left, 64);
      assert.equal(layout.right, 1016);
      assert.equal(layout.top, 132);
      assert.equal(layout.titleSize, '84px');
      assert.equal(layout.dateSize, '72px');
      assert.equal(layout.dateWeight, '700');
      assert.ok(layout.dateTop > layout.titleTop, 'before layout the smaller date sits on the title baseline');
      assert.ok(Math.abs(layout.dateLeft - layout.titleRight - 64) <= 1);
      assert.ok(layout.bottom < layout.menuTop);
    }
  } finally { await browser.close(); }
});

test('all four cafeterias keep a readable font size and every item', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'kmou-story-spacing-'));
  try {
    const dailyMenu = {
      date: '2026/10/10',
      breakfast: ['우유or두유/시리얼', '셀프토스트&버터/딸기잼', '찐계란', '맛살샐러드', '포도'],
      lunch: ['얼큰쇠고기버섯찌개', '케이준샐러드', '모듬묵&양념장', '오이부추무침', '밥/석박지'],
      dinner: ['건새우아욱국', '매콤돼지갈비찜', '마카로니샐러드', '건파래무침', '밥/김치'],
    };
    for (const mode of ['today_dormitory_full', 'today_badaro_full', 'today_teacher_full', 'today_snack'] as const) {
      const request = resolveStoryRequest(mode, '2026-10-10');
      const data = request.restaurant === 'snack' ? coopStory(request, coopMenu)
        : request.restaurant === 'teacher' ? coopStory(request, { ...coopMenu, staffRestaurant: dailyMenu })
        : dormitoryStory(request, dailyMenu);
      const file = await renderer.render(data, directory);
      const html = load(await readFile(file.replace('.jpg', '.html'), 'utf8'));
      for (const menu of html('.menu').toArray()) {
        const style = html(menu).attr('style')!;
        // The cafeteria may shrink further to keep long names on one line.
        assert.ok(Number(/font-size:\s*(\d+)px/.exec(style)![1]) >= (request.restaurant === 'snack' ? 28 : 44));
        assert.equal(Number(/gap:\s*(\d+)px/.exec(style)![1]), Math.max(8, Math.round(Number(/font-size:\s*(\d+)px/.exec(style)![1]) * .16)));
      }
      assert.equal(html('.dish').length, data.sections.reduce((sum, section) => sum + section.items.length, 0));
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('fails before publishing instead of clipping when 16 snack bar items overflow one box', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'kmou-story-dense-overflow-'));
  try {
    const data = storyDesignData('snack', 'dense');
    data.sections[1]!.items = Array.from({ length: 16 }, (_, index) => ['백미밥', '돼지불고기', '미역국', '배추김치'][index % 4]!);
    await assert.rejects(renderer.render(data, directory), /메뉴가 이미지 영역을 초과/);
    const stem = join(directory, '2026-10-05-today_snack');
    await assert.rejects(access(`${stem}.jpg`));
    const html = load(await readFile(`${stem}.failed.html`, 'utf8'));
    assert.equal(html('.meal.set-meal .dish').length, 16);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
