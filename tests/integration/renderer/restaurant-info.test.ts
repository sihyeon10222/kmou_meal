import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { addDays } from '../../../src/domain/dates.js';
import { restaurantInfo, type RestaurantInfo } from '../../../src/domain/restaurant-info.js';
import { DEFAULT_SETTINGS, SETTINGS_RESTAURANTS } from '../../../src/domain/settings.js';
import type { Restaurant } from '../../../src/domain/story.js';
import { createStoryArt } from '../../../src/renderer/art/decorate.js';
import { bundledFoodLibrary } from '../../../src/renderer/art/food-library.js';
import { WAVE_POSE_NAMES } from '../../../src/renderer/art/wave-mascot.js';
import { prepareForEvaluate } from '../../../src/renderer/browser.js';
import { createWeeklyRenderer, weeklyHtml } from '../../../src/renderer/weekly-renderer.js';
import { storyHtml } from '../../../src/renderer/story-renderer.js';
import { layoutStory } from '../../../src/templates/story/layout.js';
import { measureStoryArt } from '../../../src/templates/story/measure-art.js';
import { layoutWeekly } from '../../../src/templates/weekly/layout.js';
import { sharedBrowser } from '../../helpers/browser.js';
import { storyDesignData } from '../../fixtures/design/story-design.js';
import { weeklyDesignData } from '../../fixtures/design/weekly-design.js';

const openBrowser = sharedBrowser();
const weekly = createWeeklyRenderer();
after(() => weekly.close());
const calendar = { holidays: new Map<string, string>() };
// Digits differ in width: these are the widest hours an operator can enter, with a place for every restaurant.
const widest = structuredClone(DEFAULT_SETTINGS);
for (const restaurant of SETTINGS_RESTAURANTS) {
  widest.restaurants[restaurant].place ||= '승선생활관 1층';
  widest.restaurants[restaurant].hours = { weekday: { breakfast: '08:00~20:00', lunch: '08:00~20:00', dinner: '08:00~20:00' }, weekend: { breakfast: '08:00~20:00', lunch: '09:00~20:00', dinner: '08:00~20:00' }, vacation: null };
}
const storyWithInfo = (kind: Restaurant, scenario: Parameters<typeof storyDesignData>[1], settings = widest) => {
  const data = storyDesignData(kind, scenario);
  const info = restaurantInfo(kind, [{ date: data.request.targetDate, sections: data.sections }], settings, calendar);
  return info ? { ...data, info } : data;
};
async function laidOutStory(data: Parameters<typeof storyHtml>[0]) {
  const page = await (await openBrowser()).newPage({ viewport: { width: 1080, height: 1920 } });
  await page.setContent(await storyHtml(data), { waitUntil: 'load' });
  await prepareForEvaluate(page);
  return { page, omitted: await page.evaluate(layoutStory) };
}

/** Boxes of the restaurant line and the labels, with the middle of the painted text beside the middle of its pill. */
const measureLabels = () => {
  const context = document.createElement('canvas').getContext('2d')!;
  const rect = (element: Element) => { const { left, top, right, bottom, height } = element.getBoundingClientRect(); return { left, top, right, bottom, height }; };
  const ink = (element: Element) => {
    const style = getComputedStyle(element), range = document.createRange();
    range.selectNodeContents(element.lastChild!);
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    // The tail of a `p` or `g`, a slash or a bracket pulls the middle of a word down although its letters stand centred.
    const metrics = context.measureText(element.lastChild!.textContent!.replace(/[gjpqy/()]/g, '')), baseline = range.getBoundingClientRect().top + metrics.fontBoundingBoxAscent;
    return { top: baseline - metrics.actualBoundingBoxAscent, bottom: baseline + metrics.actualBoundingBoxDescent };
  };
  const offCentre = (text: Element, pill: Element) => {
    const { top, bottom } = ink(text), box = rect(pill);
    return (top + bottom - box.top - box.bottom) / 2;
  };
  const line = document.querySelector('.restaurant-info'), title = document.querySelector('h1')!;
  return {
    width: document.querySelector('.sheet, .story')!.clientWidth,
    title: { ...rect(title), ink: ink(title) },
    line: line && { ...rect(line), text: [...line.querySelectorAll('.meal-chip:not(.status)')].map(chip => chip.textContent) },
    offCentre: [...document.querySelectorAll('.meal-hours, .meal-chip, .cell .meal-label')].map(text => ({ text: text.textContent, by: offCentre(text, text.closest('.meal-pill') ?? text) })),
    weekdays: [...document.querySelectorAll('.weekday')].map(rect),
    menus: [...document.querySelectorAll('.menu')].map(menu => ({ ...rect(menu), size: parseFloat(getComputedStyle(menu).fontSize) })),
    labels: [...document.querySelectorAll('.meal-heading, .cell h2')].map(label => ({ ...rect(label), band: label.closest('.meal')?.getBoundingClientRect().top ?? 0,
      name: label.querySelector('.meal-label')!.textContent, word: rect(label.querySelector('.meal-label')!), pill: rect(label.querySelector('.meal-pill') ?? label.querySelector('.meal-label')!),
      chips: [...label.querySelectorAll('.meal-chip')].map(rect), parts: [...label.querySelectorAll('.meal-hours, .meal-chip')].map(part => part.textContent) })),
  };
};
const centred = (layout: ReturnType<typeof measureLabels>) =>
  layout.offCentre.forEach(({ text, by }) => assert.ok(Math.abs(by) <= 1, `${text} sits ${by}px off the middle of its pill`));

test('without information nothing is added to the title or the labels', async () => {
  const story = await storyHtml(storyDesignData('teacher'));
  assert.ok(story.includes('<div class="meal-heading"><h2 class="meal-label">Breakfast</h2></div>'));
  const feed = await weeklyHtml(weeklyDesignData('teacher', 'normal').pages[0]!);
  assert.ok(feed.includes('<h2><span class="meal-label"><span class="pill-text">Breakfast</span></span></h2>'));
  for (const html of [story, feed]) assert.doesNotMatch(html, /class="meal-(pill|chip meal|hours)/);
  assert.doesNotMatch(story, /class="restaurant-info/);
  assert.match(feed, /<div class="restaurant-info"><span class="meal-chip status (pending|complete)">/, 'a weekly table still says whether it is complete');
});

test('every Story has room for the widest hours, with the place under the name and the text centred in its pill', { concurrency: 4 }, async t => {
  await Promise.all(SETTINGS_RESTAURANTS.flatMap(kind => (['normal', 'dense', 'long', 'partial'] as const).map(scenario => t.test(`${kind}: ${scenario}`, async () => {
    const measured = async (data: Parameters<typeof storyHtml>[0]) => {
      const { page, omitted } = await laidOutStory(data);
      const layout = await page.evaluate(measureLabels);
      await page.close();
      return { ...layout, omitted };
    };
    const plain = await measured(storyDesignData(kind, scenario)), extended = await measured(storyWithInfo(kind, scenario));
    assert.deepEqual(extended.omitted, [], 'nothing had to be left out');
    assert.equal(plain.line, null);
    const line = extended.line!, first = extended.labels[0]!;
    assert.match(line.text[0]!, /층$/, 'the place comes first');
    assert.equal(line.text.length, kind === 'snack' ? 2 : 1, 'the snack bar opens once, so its hours stand beside the place');
    assert.equal(line.left, 64);
    assert.ok(line.right <= 1016);
    assert.equal(extended.title.ink.top, plain.title.ink.top, 'the title does not move');
    assert.ok(line.top >= extended.title.ink.bottom + 21 && first.top >= line.bottom + 23, 'clear of the title and of the first label');
    centred(extended);
    extended.labels.forEach((label, index) => {
      const before = plain.labels[index]!, menu = extended.menus[index]!;
      assert.equal(label.name, before.name, 'the label itself still reads as the meal');
      if (kind === 'snack') assert.deepEqual(label.parts, [], 'no corner carries what holds for them all');
      assert.ok(Math.abs(label.pill.height - 54) < .5 && Math.abs((label.pill.top - label.band) - (before.pill.top - before.band)) < .5 && label.left === before.left, 'the pill keeps its height and place on the wave');
      for (const chip of label.chips) assert.ok(chip.top >= label.word.top && chip.bottom <= label.word.bottom, 'chips stay inside the label row');
      assert.ok(label.right <= 1017 && label.bottom < menu.top);
      assert.ok(menu.size >= plain.menus[index]!.size - 2, `the line costs little type size: ${plain.menus[index]!.size} to ${menu.size}`);
    });
  }))));
});

test('the snack bar line keeps the 1,000-won breakfast inside the margins, or gives up its hours first', async () => {
  const info: RestaurantInfo = { place: '어울림관 3층', hours: '11:00~14:00', note: '천원의 아침밥', noteHours: '08:00~10:00', sections: {} };
  const snack = weeklyDesignData('snack', 'normal').pages[0]!;
  const feed = async (change: RestaurantInfo, updatedOn?: string) => {
    const page = await (await openBrowser()).newPage({ viewport: { width: 1080, height: 1440 } });
    await page.setContent(await weeklyHtml({ ...snack, info: change }, updatedOn));
    await prepareForEvaluate(page);
    const omitted = await page.evaluate(layoutWeekly), layout = await page.evaluate(measureLabels), chips = await page.locator('.restaurant-info .meal-chip').evaluateAll(all => all.map(chip => chip.getBoundingClientRect().right));
    await page.close();
    return { omitted, right: Math.max(...chips), text: layout.line!.text, layout };
  };
  for (const updatedOn of [undefined, '2026-12-28']) {
    const shown = await feed(info, updatedOn);
    assert.deepEqual([shown.omitted, shown.text[2]], [[], '천원의 아침밥08:00~10:00']);
    assert.ok(shown.right <= 1041, `${shown.right}`);
    centred(shown.layout);
  }
  const long = await feed({ ...info, place: '산학허브관 2층 별관', hours: '11:00~14:00 (평일)' });
  assert.deepEqual([long.omitted, long.text[2]], [['08:00~10:00'], '천원의 아침밥']);
  assert.ok(long.right <= 1041, `${long.right}`);
  const { page, omitted } = await laidOutStory({ ...storyDesignData('snack'), info });
  const story = await page.evaluate(measureLabels);
  assert.deepEqual([omitted, story.line!.text], [[], ['어울림관 3층', '11:00~14:00', '천원의 아침밥08:00~10:00']]);
  assert.ok(story.line!.right <= 1016);
  await page.close();
});

test('text without room is left out, and the Story still renders', async () => {
  const teacher = storyDesignData('teacher');
  const cases: [RestaurantInfo['sections'][string], string[]][] = [
    [{ hours: '08:00~20:00 (주말·공휴일 08:00~20:00)', note: '천원의 아침밥 (평일)' }, ['천원의 아침밥 (평일)']],
    [{ hours: '08:00~20:00 (주말·공휴일 08:00~20:00), 08:00~20:00 (방학)' }, ['08:00~20:00 (주말·공휴일 08:00~20:00), 08:00~20:00 (방학)']],
  ];
  for (const [breakfast, expected] of cases) {
    const { page, omitted } = await laidOutStory({ ...teacher, info: { sections: { breakfast } } });
    assert.deepEqual(omitted, expected);
    assert.equal(await page.locator('.meal.breakfast h2').textContent(), 'Breakfast');
    await page.close();
  }
  // The centred notice of an empty meal needs its room too when the other two fill the image.
  for (const counts of [[0, 11, 11], [16, 6, 0], [0, 0, 16]]) {
    const crowded = { ...teacher, sections: teacher.sections.map((section, index) => ({ ...section, items: Array.from({ length: counts[index]! }, () => '돈까스') })) };
    const { page, omitted } = await laidOutStory({ ...crowded, info: { place: '어울림관 5층', sections: {} } });
    assert.deepEqual(omitted, [], `${counts.join('/')} keeps the line`);
    await page.close();
  }
  // A menu that fits only without the line under the title takes its room.
  const full = { ...teacher, sections: teacher.sections.map((section, index) => ({ ...section, items: Array.from({ length: index < 2 ? 10 : 8 }, () => '돈까스') })) };
  const { page, omitted } = await laidOutStory({ ...full, info: { place: '어울림관 5층', sections: {} } });
  assert.deepEqual(omitted, ['어울림관 5층']);
  assert.equal(await page.locator('.restaurant-info').count(), 0);
  const layout = await page.evaluate(measureLabels);
  assert.ok(layout.menus.every(menu => menu.size >= 28));
  await page.close();
});

test('extended labels keep 해양이 in the Story, whichever pose the day deals', async () => {
  const data = storyWithInfo('teacher', 'normal');
  const { page } = await laidOutStory(data);
  const [base, layout] = await Promise.all([page.screenshot({ type: 'png' }), page.evaluate(measureStoryArt)]);
  await page.close();
  const art = createStoryArt({ mode: 'library', library: bundledFoodLibrary });
  const spots = await Promise.all(WAVE_POSE_NAMES.map(async (_, index) =>
    (await art.decorate({ ...data, request: { ...data.request, targetDate: addDays(data.request.targetDate, index) } }, layout, base)).report.wave));
  assert.ok(spots.every(wave => wave?.spot.place === 'wave'), 'always on a wave between meals');
});

test('weekly tables stay where they were with the line under the title, and labels touch no menu, weekday or panorama cut', { concurrency: 4 }, async t => {
  await Promise.all(SETTINGS_RESTAURANTS.flatMap(kind => (['normal', 'dense', 'long'] as const).map(scenario => t.test(`${kind}: ${scenario}`, async () => {
    const data = weeklyDesignData(kind, scenario).pages[0]!;
    const measured = async (page: typeof data) => {
      const tab = await (await openBrowser()).newPage({ viewport: { width: 2160, height: 1440 } });
      await tab.setContent(await weeklyHtml(page), { waitUntil: 'load' });
      await prepareForEvaluate(tab);
      const omitted = await tab.evaluate(layoutWeekly);
      const layout = await tab.evaluate(measureLabels);
      await tab.close();
      return { omitted, ...layout };
    };
    const info = restaurantInfo(kind, data.days, widest, calendar)!;
    const plain = await measured(data), extended = await measured({ ...data, info });
    assert.deepEqual(extended.omitted, []);
    assert.deepEqual(extended.menus, plain.menus, 'the menus do not move or shrink');
    const line = extended.line!;
    assert.match(line.text[0]!, /층$/, 'the place comes first');
    assert.equal(line.text.length, kind === 'snack' ? 2 : 1);
    assert.equal(line.left, 40, 'in line with the labels below');
    assert.ok(line.right <= 1016, 'on the first image of a panorama');
    assert.ok(line.top >= extended.title.ink.bottom + 15 && line.bottom <= Math.min(...extended.weekdays.map(day => day.top)) - 10, 'between the title and the weekdays');
    centred(extended);
    if (kind === 'snack') assert.ok(extended.labels.every(label => !label.parts.length));
    else assert.match(extended.labels[0]!.parts[0]!, /^08:00~20:00/);
    // Labels start 40px in and may run to the cut of a panorama or the margin of a single image, 24px short of it.
    for (const label of extended.labels) {
      assert.ok(label.pill.height <= 42.5, 'the pill keeps its height');
      for (const chip of label.chips) assert.ok(chip.top >= label.top && chip.bottom <= label.bottom, 'chips stay inside the label row');
      assert.ok(label.right <= 1080 - 24 + (extended.width > 1080 ? 0 : 1), `ends before the cut or the margin: ${label.right}`);
      const overlaps = (box: { left: number; right: number; top: number; bottom: number }) => box.left < label.right && box.right > label.left && box.top < label.bottom && box.bottom > label.top;
      assert.ok(!extended.menus.some(overlaps));
    }
  }))));
});
