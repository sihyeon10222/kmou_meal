import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Page } from 'playwright';
import { prepareForEvaluate } from '../../../src/renderer/browser.js';
import { storyHtml } from '../../../src/renderer/story-renderer.js';
import { weeklyHtml } from '../../../src/renderer/weekly-renderer.js';
import { layoutStory } from '../../../src/templates/story/layout.js';
import { layoutWeekly } from '../../../src/templates/weekly/layout.js';
import { sharedBrowser } from '../../helpers/browser.js';
import { storyDesignData } from '../../fixtures/design/story-design.js';
import { weeklyDesignData } from '../../fixtures/design/weekly-design.js';

const openBrowser = sharedBrowser();
const event = '*9/10(목) 중식은 취업박람회 행사로 인해 12:30까지 운영됩니다.';

/** Each requested cell: its text, colour, size and how far the painted lines sit from the middle of the cell. */
const read = (page: Page, selectors: string[]) => page.evaluate(list => list.map(selector => {
  const line = document.querySelector<HTMLElement>(selector)!, style = getComputedStyle(line);
  const cell = line.closest('.cell, .meal')!.getBoundingClientRect(), range = document.createRange();
  range.selectNodeContents(line);
  const box = range.getBoundingClientRect(), menu = getComputedStyle(line.parentElement!);
  return { text: line.textContent, color: style.color, size: parseFloat(style.fontSize), menuSize: parseFloat(menu.fontSize), lines: new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size,
    offX: (box.left + box.right - cell.left - cell.right) / 2, offY: (box.top + box.bottom - cell.top - cell.bottom) / 2,
    inside: box.left >= cell.left && box.right <= cell.right && box.top >= cell.top && box.bottom <= cell.bottom };
}), selectors);
const GREY = 'rgba(14, 42, 92, 0.45)', GREY_ON_DEEP = 'rgba(255, 255, 255, 0.6)';

test('a weekly cell the school closed reads like a holiday closure, not like a dish', async () => {
  const page = await (await openBrowser()).newPage({ viewport: { width: 1080, height: 1440 } });
  const data = weeklyDesignData('teacher', 'repost').pages[0]!;
  const put = (day: number, row: number, items: string[]) => { data.days[day]!.sections[row]!.items = items; };
  put(0, 2, ['미운영']); put(1, 0, ['* 단체 예약으로 미운영']); put(2, 1, ['-']); put(3, 1, ['제육볶음', '콩나물국', event]);
  const changes = [[0, 2, 0], [1, 0, 0], [3, 1, 2]].map(([day, row, index]) => ({ kind: 'teacher' as const, date: data.days[day!]!.date, section: data.days[day!]!.sections[row!]!.key, indexes: [index!] }));
  await page.setContent(await weeklyHtml(data, '2026-10-08', changes));
  await prepareForEvaluate(page);
  await page.evaluate(layoutWeekly);
  const cell = (day: number, key: string) => `.day:nth-child(${day + 1}) .cell.${key} .menu`;
  const [closed, reserved, filler, beside] = await read(page, [`${cell(0, 'dinner')} .empty`, `${cell(1, 'breakfast')} .empty`, `${cell(2, 'lunch')} .empty`, `${cell(3, 'lunch')} .notice`]);
  assert.deepEqual([closed!.text, reserved!.text, filler!.text, beside!.text], ['미운영', '단체 예약으로 미운영', '등록된 식단 없음', event]);
  assert.deepEqual([closed!.color, reserved!.color, filler!.color, beside!.color], [GREY_ON_DEEP, GREY, GREY, GREY]);
  assert.deepEqual([closed!.lines, reserved!.lines], [1, 2], 'a longer notice breaks between its words');
  for (const notice of [closed!, reserved!, filler!]) assert.ok(notice.size === 24 && notice.inside && Math.abs(notice.offX) <= 2 && Math.abs(notice.offY) <= 3, JSON.stringify(notice));
  assert.ok(beside!.inside && beside!.lines > 1 && Math.abs(beside!.size - beside!.menuSize * .8) < .1, 'smaller than the dishes above it');
  assert.equal(await page.locator('.changed-menu').count(), 0, 'dots mark changed dishes only');
  await page.close();
});

test('a meal that rests in the vacation reads like the school had written it, and the week can be complete', async () => {
  const browser = await openBrowser(), week = await browser.newPage({ viewport: { width: 2160, height: 1440 } });
  const data = weeklyDesignData('dormitory', 'normal').pages[0]!;
  for (const day of data.days) { day.vacation = true; day.sections.forEach(section => { section.items = section.key === 'breakfast' ? [] : ['비빔밥']; }); day.unserved = { breakfast: '미운영' }; }
  data.days[6]!.sections[1]!.items = [];
  const status = async () => { await week.setContent(await weeklyHtml(data)); await prepareForEvaluate(week); await week.evaluate(layoutWeekly); return week.locator('.status').textContent(); };
  assert.equal(await status(), 'Pending', 'a blank lunch is still waited for');
  const [rest, waiting] = await read(week, ['.day:nth-child(1) .cell.breakfast .menu .empty', '.day:nth-child(7) .cell.lunch .menu .empty']);
  assert.deepEqual([rest!.text, waiting!.text, rest!.color], ['미운영', '등록된 식단 없음', GREY]);
  data.days[6]!.sections[1]!.items = ['비빔밥'];
  assert.equal(await status(), 'Complete');
  await week.close();
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  const story = storyDesignData('dormitory');
  story.sections[0]!.items = []; story.unserved = { breakfast: '학식에서 운영' };
  await page.setContent(await storyHtml(story));
  await prepareForEvaluate(page);
  await page.evaluate(layoutStory);
  const [breakfast] = await read(page, ['.breakfast .empty']);
  assert.ok(breakfast!.text === '학식에서 운영' && breakfast!.color === GREY && breakfast!.inside, JSON.stringify(breakfast));
  await page.close();
});

test('a Story shows notices the same way, and a long one no longer keeps it from being posted', async () => {
  const page = await (await openBrowser()).newPage({ viewport: { width: 1080, height: 1920 } });
  const show = async (kind: 'teacher' | 'snack', items: Record<string, string[]>) => {
    const data = storyDesignData(kind);
    data.sections = data.sections.map(section => ({ ...section, items: items[section.key] ?? section.items }));
    await page.setContent(await storyHtml(data));
    await prepareForEvaluate(page);
    await page.evaluate(layoutStory);
  };
  await show('teacher', { breakfast: ['단체 예약으로 미운영'], lunch: ['제육볶음', event], dinner: ['미운영'] });
  const [reserved, beside, closed] = await read(page, ['.breakfast .empty', '.lunch .notice', '.dinner .empty']);
  assert.deepEqual([reserved!.text, beside!.text, closed!.text], ['단체 예약으로 미운영', event, '미운영']);
  assert.deepEqual([reserved!.color, beside!.color, closed!.color], [GREY, GREY, GREY_ON_DEEP]);
  for (const notice of [reserved!, closed!]) assert.ok(notice.size === 36 && notice.inside && Math.abs(notice.offX) <= 2 && Math.abs(notice.offY) <= 4, JSON.stringify(notice));
  assert.ok(beside!.size <= 36 && beside!.inside);
  // A real cell of 2025-01-08, wider than half a Story at the smallest type size.
  await show('snack', { 'set-meal': ['방학기간 백반 대신 덮밥코너로 운영됩니다.', '라면코너에서 이용해주세요.'], ramen: ['라면코너', '방학기간 백반 대신 덮밥코너로 운영됩니다.'] });
  for (const notice of await read(page, ['.set-meal .empty', '.ramen .notice'])) assert.ok(notice.lines > 1 && notice.inside, JSON.stringify(notice));
  // The real corners of 2026-05-14: read as a dish, which never breaks, the notice was too wide for any Story.
  await show('snack', {
    western: ['★단체행사로 인해 금일 돈가스 영업은 12시50분 부터 시작됩니다★', '돈까스', '치킨치즈돈가스', '파채돈가스', '더블돈가스', '치킨치즈더블돈가스', '파채더블돈가스', '빅고구마치즈돈가스', '빅등심돈가스'],
    ramen: ['★단체행사로 인해 라면 영업은 12시 50분 부터 시작됩니다★', '계란라면', '계란치즈라면', '부대찌개라면+공깃밥'],
  });
  for (const notice of await read(page, ['.western .notice', '.ramen .notice'])) assert.ok(notice.lines > 1 && notice.inside, JSON.stringify(notice));
  await page.close();
});
