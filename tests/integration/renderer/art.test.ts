import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { CloudflareAiError, createFoodAi, cloudflareConfig, FOOD_DESCRIPTION_MODEL, FOOD_IMAGE_MODEL, FOOD_SELECTION_MODEL } from '../../../src/clients/cloudflare/food-ai.js';
import { artMenus, createStoryArt, validateSelection, foodPrompt } from '../../../src/renderer/art/decorate.js';
import { artMode } from '../../../src/domain/art.js';
import { cutOutBackdrop, libraryPicture as cutLibraryPicture, removeSpill } from '../../../src/renderer/art/image-processing.js';
import {
  MASCOT_MAX, MASCOT_MIN, PLATE_MAX, PLATE_MIN, findArtPlacement, intersects, type ArtRect, type ArtSlot, type StoryArtLayout,
} from '../../../src/templates/story/art-placement.js';
import { createStoryRenderer } from '../../../src/renderer/story-renderer.js';
import { storyDesignData } from '../../fixtures/design/story-design.js';
import { parseCliOptions } from '../../../src/commands/options.js';
import { safeError } from '../../../src/utils/safe-error.js';
import { PLATE_SHADOW, cleanCutout, plateAspect, renderPlate } from '../../../src/renderer/art/plate-compositor.js';
import { MASCOTS, MASCOT_FRAME, mascotFor } from '../../../src/renderer/art/mascot.js';
import { WAVE_POSE_NAMES, wavePicture, wavePoseFor, wavePoseOrder } from '../../../src/renderer/art/wave-mascot.js';
import { findWaveSpot, waterLine, type WavePose } from '../../../src/templates/story/wave-placement.js';
import { waveEdge } from '../../../src/templates/common/wave.js';
import { assetUrl } from '../../../src/config/paths.js';
import { FOOD_LIBRARY_SIZE, bundledFoodLibrary, createFoodLibrary, extendFoodLibrary, menuKey, type FoodLibraryEntry } from '../../../src/renderer/art/food-library.js';
import type { FoodPainter } from '../../../src/renderer/art/decorate.js';

// Three full-width bands as a residence Story renders them; the menu text runs down the left.
const layout: StoryArtLayout = {
  width: 1080, height: 1920,
  meals: {
    breakfast: { x: 0, y: 330, width: 1080, height: 440 },
    lunch: { x: 0, y: 770, width: 1080, height: 560 },
    dinner: { x: 0, y: 1330, width: 1080, height: 590 },
  },
  obstacles: [{ x: 64, y: 120, width: 700, height: 100 }, { x: 64, y: 400, width: 380, height: 330 }, { x: 64, y: 850, width: 340, height: 420 }, { x: 64, y: 1410, width: 420, height: 440 }],
};
const MASCOT = { aspect: MASCOT_FRAME.height / MASCOT_FRAME.width };
const inside = (box: { x: number; y: number; width: number; height: number }, band: { x: number; y: number; width: number; height: number }) =>
  box.x >= band.x && box.y >= band.y && box.x + box.width <= band.x + band.width && box.y + box.height <= band.y + band.height;
// Picks the first lunch item and the second dinner item of whatever menu is asked about, as a real answer would name them.
const choose = (menus: Record<string, string[]>) => Object.fromEntries(Object.entries(menus).map(([meal, items]) => [meal, meal === 'lunch'
  ? { item: items[0]!, dish: 'Beef and mushroom stew', description: 'Spicy beef and mushroom stew' }
  : { item: items[Math.min(1, items.length - 1)]!, dish: 'Pork ribs', description: 'Spicy Korean pork ribs' }]));
const choice = choose({ lunch: ['찌개'], dinner: ['밥', '갈비'] });
// A generated picture: a plate on the magenta backdrop, with a detached speck the cut-out must drop.
const generatedPlate = () => sharp(Buffer.from('<svg width="512" height="512"><rect width="512" height="512" fill="#ff00ff"/><ellipse cx="256" cy="250" rx="200" ry="150" fill="white" stroke="#cccccc" stroke-width="6"/><ellipse cx="256" cy="245" rx="110" ry="70" fill="#dc8f42"/><circle cx="256" cy="470" r="14" fill="white"/></svg>')).png().toBuffer();
const plainBase = () => sharp({ create: { width: 1080, height: 1920, channels: 3, background: '#f6f8fb' } }).png().toBuffer();

test('a plate takes the free right side of its own band; the mascot only a band left without one', () => {
  const placement = findArtPlacement(layout, [{ slot: 'lunch', aspect: .8 }, { slot: 'dinner', aspect: .8 }], MASCOT)!;
  for (const meal of ['lunch', 'dinner'] as const) {
    const box = placement.plates[meal]!, band = layout.meals[meal]!;
    assert.ok(inside(box, band), `${meal} plate stays in its band`);
    assert.ok(box.width >= PLATE_MIN.band && box.width <= PLATE_MAX.band, `${meal} plate size`);
    assert.ok(box.x + box.width <= band.x + band.width - 48, `${meal} plate keeps the right margin`);
    assert.ok(layout.obstacles.every(obstacle => !intersects(box, obstacle, 16)), `${meal} plate keeps 16px from text`);
  }
  assert.equal(placement.plates.lunch!.width, PLATE_MAX.band, 'a roomy band gets the largest plate');
  const person = placement.character!;
  assert.ok(inside(person, layout.meals.breakfast!), 'the mascot takes the band without a plate');
  assert.ok(person.width >= MASCOT_MIN && person.width <= MASCOT_MAX.band);
  assert.ok(layout.obstacles.every(obstacle => !intersects(person, obstacle, 16)));
  const full = findArtPlacement(layout, (['breakfast', 'lunch', 'dinner'] as const).map(slot => ({ slot, aspect: .8 })), MASCOT)!;
  assert.deepEqual(Object.keys(full.plates), ['breakfast', 'lunch', 'dinner']);
  assert.equal(full.character, undefined, 'every band has a plate: no mascot');
  // A long line leaves the lunch band too little room: its plate is omitted and the mascot may not use it either.
  const crowded = { ...layout, obstacles: [...layout.obstacles, { x: 64, y: 800, width: 900, height: 500 }] };
  const fit = findArtPlacement(crowded, [{ slot: 'lunch', aspect: .8 }, { slot: 'dinner', aspect: .8 }], MASCOT)!;
  assert.deepEqual(Object.keys(fit.plates), ['dinner']);
  assert.ok(inside(fit.character!, layout.meals.breakfast!));
  assert.equal(findArtPlacement({ ...layout, obstacles: [{ x: 0, y: 0, width: 1080, height: 1920 }] }, [{ slot: 'lunch', aspect: .8 }], MASCOT), undefined);
});

// The staff restaurant: a one-line breakfast band, lifted to the 380px floor, above a lunch band with room on the right.
const staffLayout: StoryArtLayout = {
  width: 1080, height: 1920,
  meals: {
    breakfast: { x: 0, y: 350, width: 1080, height: 380 },
    lunch: { x: 0, y: 730, width: 1080, height: 600 },
    dinner: { x: 0, y: 1330, width: 1080, height: 590 },
  },
  obstacles: [{ x: 64, y: 120, width: 700, height: 100 }, { x: 64, y: 310, width: 240, height: 54 }, { x: 64, y: 398, width: 350, height: 79 },
    { x: 64, y: 692, width: 160, height: 54 }, { x: 64, y: 790, width: 420, height: 480 }, { x: 64, y: 1292, width: 160, height: 54 }, { x: 64, y: 1390, width: 420, height: 450 }],
};

test('a one-line band keeps its picture inside the band; the mascot fills a meal without a picture first', () => {
  const soup = findArtPlacement(staffLayout, (['breakfast', 'lunch', 'dinner'] as const).map(slot => ({ slot, aspect: .9 })), MASCOT)!;
  const bowl = soup.plates.breakfast!;
  assert.ok(bowl.width >= PLATE_MIN.band, 'the one-line breakfast shows its dish at a readable size');
  assert.ok(inside(bowl, staffLayout.meals.breakfast!), 'it never crosses the wave into the next band');
  assert.ok(staffLayout.obstacles.every(obstacle => !intersects(bowl, obstacle, 16)));

  const plates = (['lunch', 'dinner'] as const).map(slot => ({ slot, aspect: .9 }));
  const person = findArtPlacement(staffLayout, plates, { ...MASCOT, prefer: ['breakfast'] })!.character!;
  assert.ok(inside(person, staffLayout.meals.breakfast!) && person.width >= MASCOT_MIN, 'the mascot stands in the breakfast band that has no picture');
});

// The snack-bar grid as rendered: the cutlet corner is full, and the pills of the lower band hang into the upper cells.
const cornerLayout: StoryArtLayout = {
  width: 1080, height: 1920,
  meals: {
    western: { x: 0, y: 340, width: 540, height: 790 },
    'set-meal': { x: 540, y: 340, width: 540, height: 790 },
    ramen: { x: 0, y: 1130, width: 540, height: 790 },
    snack: { x: 540, y: 1130, width: 540, height: 790 },
  },
  obstacles: [
    { x: 64, y: 302, width: 110, height: 54 }, { x: 64, y: 410, width: 420, height: 700 },
    { x: 580, y: 302, width: 110, height: 54 }, { x: 580, y: 410, width: 380, height: 420 },
    { x: 64, y: 1092, width: 180, height: 54 }, { x: 580, y: 1092, width: 180, height: 54 },
    { x: 64, y: 1200, width: 370, height: 200 }, { x: 580, y: 1200, width: 190, height: 50 },
  ],
};
const corners = ['western', 'set-meal', 'ramen', 'snack'] as const satisfies readonly ArtSlot[];

test('snack-bar plates sit in the middle of their own cell under the menu, smaller in a tight cell and none in a full one', () => {
  const fit = findArtPlacement(cornerLayout, corners.map(slot => ({ slot, aspect: .8 })), MASCOT)!;
  assert.deepEqual(Object.keys(fit.plates), ['set-meal', 'ramen', 'snack'], 'the cutlet corner has no room');
  for (const corner of ['set-meal', 'ramen', 'snack'] as const) {
    const box = fit.plates[corner]!, cell = cornerLayout.meals[corner]!;
    assert.ok(box.width >= PLATE_MIN.cell && box.width <= PLATE_MAX.cell, `${corner} plate stays readable`);
    assert.ok(inside(box, cell), `${corner} plate stays in its cell`);
    assert.ok(box.y + box.height <= 1880, `${corner} plate clears the bottom margin`);
    assert.ok(cornerLayout.obstacles.every(obstacle => !intersects(box, obstacle, 16)), `${corner} plate keeps 16px from text and labels`);
  }
  const ramen = fit.plates.ramen!, snack = fit.plates.snack!;
  assert.equal(ramen.width, PLATE_MAX.cell, 'an empty cell gets the largest plate');
  assert.equal(snack.width, ramen.width, 'the two roomy cells share one size');
  for (const corner of ['ramen', 'snack'] as const) {
    const box = fit.plates[corner]!, cell = cornerLayout.meals[corner]!;
    assert.ok(Math.abs(box.x + box.width / 2 - (cell.x + cell.width / 2)) <= 1, `${corner} plate is centred across its cell, not pushed right`);
  }
  assert.equal(ramen.y + ramen.height, snack.y + snack.height, 'plates of one row line up');
  assert.ok(fit.plates['set-meal']!.width < ramen.width, 'a tighter cell gets a smaller plate instead of moving text');
  assert.equal(fit.character, undefined, 'the full cutlet cell has no room for the mascot either');
});

test('a snack-bar plate stays centred when its room is only a fraction of a pixel taller than the plate', () => {
  // The ramen menu ends at y 1590.27, so the plate may start no higher than 1606.27 and no lower than 1609.
  const tight: StoryArtLayout = { ...cornerLayout, obstacles: [{ x: 64, y: 1200, width: 370, height: 390.27 }] };
  const box = findArtPlacement(tight, [{ slot: 'ramen', aspect: .94 }])!.plates.ramen!;
  assert.equal(box.width, 288);
  assert.equal(box.x + box.width / 2, 270, 'centred, not moved to the right edge');
  assert.ok(box.y >= 1606.27 && box.y + box.height <= 1880);
});

test('plates are as large as their room allows, but all except the tightest share one size', () => {
  const sizes = (layoutUsed: StoryArtLayout, slots: readonly ArtSlot[]) =>
    Object.values(findArtPlacement(layoutUsed, slots.map(slot => ({ slot, aspect: .8 })))!.plates).map(box => box.width);
  // Breakfast has one line and the least room; lunch and dinner end up the same size.
  const [breakfast, lunch, dinner] = sizes(staffLayout, ['breakfast', 'lunch', 'dinner']);
  assert.equal(lunch, dinner);
  assert.ok(breakfast! <= lunch!);
  // Two plates always match.
  const pair = sizes(staffLayout, ['breakfast', 'lunch']);
  assert.equal(pair[0], pair[1]);
  assert.ok(sizes(layout, ['lunch']).every(width => width === PLATE_MAX.band), 'a lone plate takes all its room');
});

test('a plate is the cut-out dish filling its box, over a soft shadow of its own outline', async () => {
  const food = await cleanCutout(await cutOutBackdrop(await generatedPlate()));
  const cut = await sharp(food).metadata();
  assert.ok(cut.height! < 330, 'the detached speck is removed');
  const aspect = await plateAspect(food);
  assert.ok(Math.abs(aspect - cut.height! / cut.width! * (1 + PLATE_SHADOW)) < 1e-9);
  const box = { x: 300, y: 500, width: 400, height: Math.round(400 * aspect) };
  const plate = await renderPlate(food, box);
  const { data, info } = await sharp(plate.input as Buffer).raw().toBuffer({ resolveWithObject: true });
  const bleed = { x: box.x - plate.left!, y: box.y - plate.top! };
  assert.deepEqual([info.width, info.height], [box.width + bleed.x * 2, box.height + bleed.y * 2], 'the shadow runs out evenly around the box');
  const alpha = (x: number, y: number) => data[((y + bleed.y) * info.width + x + bleed.x) * 4 + 3]!;
  assert.equal(alpha(0, 0), 0, 'outside the plate stays transparent');
  assert.equal(alpha(200, Math.round(box.height * .45)), 255, 'the dish is opaque');
  assert.ok(alpha(2, Math.round(box.height / (1 + PLATE_SHADOW) / 2)) > 200, 'the dish is as wide as its box');
  const foot = Math.round(box.height / (1 + PLATE_SHADOW));
  const below = alpha(200, foot + 3);
  assert.ok(below > 0 && below < 120, 'a faint shadow lies under the plate');
  // A shadow cut off by its canvas would end in a straight line on the band.
  for (let x = 0; x < info.width; x++) assert.ok(data[((info.height - 1) * info.width + x) * 4 + 3]! <= 3, 'it fades out before the lower edge');
  for (let y = 0; y < info.height; y++) for (const x of [0, info.width - 1]) assert.ok(data[(y * info.width + x) * 4 + 3]! <= 3, 'and before the sides');
  // An ellipse of its own was darkest beside the plate and nearly absent under it, like two patches.
  const underRim = (x: number) => {
    let y = box.height - 1;
    while (alpha(x, y) < 200) y--;
    return alpha(x, y + 8);
  };
  for (const x of [40, 80, 120, 280, 320, 360]) assert.ok(underRim(x) <= underRim(200) + 3, `the shadow is strongest under the foot, not at ${x}`);
});

test('chroma removal preserves opaque plate whites; invalid backgrounds are rejected', async () => {
  const image = await cutOutBackdrop(await generatedPlate());
  const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 4);
  assert.ok(data.some((value, index) => index % 4 === 3 && value === 0));
  assert.ok(data.some((value, index) => index % 4 === 3 && value === 255));
  await assert.rejects(cutOutBackdrop(await sharp({ create: { width: 512, height: 512, channels: 3, background: 'white' } }).png().toBuffer()));
});

test('a small white bowl keeps a white outline once stored as WebP', async () => {
  // Under 640 px the picture is not resized, so nothing but the cut-out itself clears the backdrop's color.
  const photo = await sharp(Buffer.from('<svg width="800" height="700"><rect width="800" height="700" fill="#f0f"/><ellipse cx="400" cy="350" rx="290" ry="220" fill="#fff"/></svg>')).png().toBuffer();
  const { data, info } = await sharp(await cutLibraryPicture(photo)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.ok(info.width < 640);
  let tinted = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3]! > 200 && Math.min(data[i]!, data[i + 2]!) - data[i + 1]! > 12) tinted++;
  assert.equal(tinted, 0, 'no pink pixel is left on the outline');
});

test('a black pot tinted by the backdrop keeps its lower edge, while the shadow under it is cleared', async () => {
  // Colours measured on Gemini photos: a pot loses 20-70% from red to green, its shadow about 90%, 40 px deep here.
  const photo = await sharp(Buffer.from(`<svg width="400" height="320">
    <ellipse cx="200" cy="180" rx="150" ry="120" fill="rgb(80,8,74)"/>
    <ellipse cx="200" cy="140" rx="180" ry="120" fill="rgb(60,36,48)"/>
    <path d="M200 140 L380 140 A180 120 0 0 1 200 260 Z" fill="rgb(88,28,56)"/>
    <ellipse cx="200" cy="120" rx="150" ry="80" fill="rgb(200,80,47)"/></svg>`)).png().toBuffer();
  const { data, info } = await sharp(await removeSpill(photo)).raw().toBuffer({ resolveWithObject: true });
  const pixel = (x: number, y: number) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
  for (const [x, y] of [[200, 257], [200, 245], [120, 243], [280, 243]] as const) {
    const [red, green, blue, alpha] = pixel(x, y);
    assert.equal(alpha, 255, `the pot is whole at ${x},${y}`);
    assert.ok(red! - green! <= 18 && blue! - green! <= 6, 'and its magenta tint is gone');
  }
  for (const y of [264, 280, 296]) assert.equal(pixel(200, y)[3], 0, `the shadow is gone at ${y}`);
});

test('a white bowl keeps the underside the backdrop lights pink, and dark red food keeps its colour', async () => {
  const photo = await sharp(Buffer.from(`<svg width="512" height="512"><rect width="512" height="512" fill="#f0f"/>
    <ellipse cx="256" cy="280" rx="200" ry="150" fill="rgb(170,120,150)"/>
    <ellipse cx="256" cy="250" rx="200" ry="150" fill="rgb(232,225,215)"/>
    <ellipse cx="256" cy="250" rx="180" ry="135" fill="rgb(105,38,50)"/></svg>`)).png().toBuffer();
  const { data, info } = await sharp(await cutLibraryPicture(photo)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const column = (fromBottom: number) => [...data.subarray(((info.height - fromBottom) * info.width + (info.width >> 1)) * 4).subarray(0, 4)];
  assert.ok(Math.abs(info.height - 330) <= 4, `the bowl keeps its full height: ${info.height}`);
  const [red, green, blue, alpha] = column(12);
  assert.equal(alpha, 255);
  assert.ok(red! - green! <= 14 && blue! - green! <= 12, `the underside is neutral: ${red},${green},${blue}`);
  const food = column(60);
  assert.ok(food[0]! - food[1]! > 50, `the food is still red: ${food}`);
});

/** Lunch and dinner only: the two restaurants share these design menus, and the tests below count two plates. */
function lunchAndDinner(restaurant: 'dormitory' | 'teacher') {
  const data = storyDesignData(restaurant);
  data.sections = data.sections.filter(section => section.key !== 'breakfast');
  return data;
}

test('every meal of the three-meal cafeterias gets a picture; empty and closed meals get none', () => {
  assert.deepEqual(Object.keys(artMenus(storyDesignData('badaro'))), ['breakfast', 'lunch', 'dinner']);
  assert.deepEqual(Object.keys(artMenus(storyDesignData('dormitory'))), ['breakfast', 'lunch', 'dinner']);
  assert.deepEqual(Object.keys(artMenus(storyDesignData('teacher'))), ['breakfast', 'lunch', 'dinner']);
  assert.deepEqual(Object.keys(artMenus(storyDesignData('teacher', 'normal', 'breakfast'))), ['breakfast']);
  assert.deepEqual(Object.keys(artMenus(storyDesignData('snack'))), [...corners]);
  assert.deepEqual(artMenus(storyDesignData('dormitory', 'empty')), {});
  const closed = storyDesignData('teacher');
  closed.sections.forEach(s => { s.items = ['*한글날 미운영']; });
  assert.deepEqual(artMenus(closed), {});
  // Notices written among the dishes are never sent to be drawn.
  const notices = storyDesignData('dormitory');
  notices.sections[0]!.items = ['급식없음'];
  notices.sections[1]!.items = ['라면코너에서 이용해주세요.', '제육덮밥'];
  notices.sections[2]!.items = ['추석연휴(9/24~27)'];
  assert.deepEqual(artMenus(notices), { lunch: ['제육덮밥'] });
});

const libraryPicture = () => sharp(Buffer.from('<svg width="256" height="200"><ellipse cx="128" cy="100" rx="120" ry="90" fill="#fff"/><ellipse cx="128" cy="100" rx="70" ry="50" fill="#c8502f"/></svg>')).png().toBuffer();
const libraryEntry = (id: string, ...names: string[]): FoodLibraryEntry => ({ id, name: names[0]!, looks: `${names[0]} 그림`, names, source: 'test' });
const libraryOf = (...entries: FoodLibraryEntry[]) => async () => createFoodLibrary(entries, libraryPicture);
const refuse = async () => { throw new Error('unexpected call'); };

test('the library alone decorates a Story: no AI, a plate for every known meal, the mascot where one is missing', async () => {
  const data = storyDesignData('badaro'), menus = artMenus(data);
  // Names only one meal has; rice and kimchi lines are on every meal.
  const breakfast = libraryEntry('breakfast-dish', menus.breakfast![1]!), lunch = libraryEntry('lunch-dish', menus.lunch![0]!);
  const art = createStoryArt({ mode: 'library', ai: { select: refuse, image: refuse }, library: libraryOf(breakfast, lunch) });
  const result = await art.decorate(data, layout, await plainBase());
  assert.equal(result.report.status, 'applied');
  assert.equal(result.report.selectionCalls + result.report.imageCalls, 0);
  assert.deepEqual(result.report.selected!.map(dish => `${dish.meal}:${dish.source}`), ['breakfast:library:breakfast-dish', 'lunch:library:lunch-dish']);
  assert.deepEqual(result.report.missing, [{ meal: 'dinner', items: menus.dinner, reason: 'not-in-library' }], 'the meal without a picture is recorded');
  assert.deepEqual(Object.keys(result.report.placement!.plates), ['breakfast', 'lunch']);
  assert.ok(inside(result.report.placement!.character!, layout.meals.dinner!), 'the mascot fills the band left without a plate');
  assert.equal(result.report.mascot, mascotFor(data.request));
  const all = await createStoryArt({ mode: 'library', library: libraryOf(breakfast, lunch, libraryEntry('dinner-dish', menus.dinner![1]!)) }).decorate(data, layout, await plainBase());
  assert.equal(all.report.placement!.character, undefined, 'every meal has its plate: no mascot');
  assert.equal(all.report.mascot, undefined);
  const none = await createStoryArt({ mode: 'library' }).decorate(storyDesignData('dormitory'), layout, await plainBase());
  assert.equal(none.report.status, 'applied', 'without any picture the mascot still decorates the Story');
  assert.deepEqual(none.report.missing!.map(dish => dish.meal), ['breakfast', 'lunch', 'dinner']);
  const blocked = await createStoryArt({ mode: 'library', library: libraryOf(breakfast) }).decorate(data, { ...layout, obstacles: [{ x: 0, y: 0, width: 1080, height: 1920 }] }, await plainBase());
  assert.equal(blocked.report.reason, 'insufficient-space');
  assert.equal(blocked.image, undefined);
  assert.equal((await createStoryArt({ mode: 'off' }).decorate(data, layout, await plainBase())).report.reason, 'disabled');
});

test('a scoped Story pictures only its own band', async () => {
  const data = storyDesignData('badaro', 'normal', 'lunch'), menus = artMenus(data);
  const scoped = { ...layout, meals: { lunch: { x: 0, y: 330, width: 1080, height: 1590 } }, obstacles: [layout.obstacles[0]!] };
  const result = await createStoryArt({ mode: 'library', library: libraryOf(libraryEntry('lunch-dish', menus.lunch![0]!)) }).decorate(data, scoped, await plainBase());
  assert.deepEqual(Object.keys(result.report.placement!.plates), ['lunch']);
  assert.equal(result.report.missing, undefined);
});

test('해양이 never stands in a band without menu text, and a Story without any menu gets no art at all', async () => {
  const base = await plainBase();
  for (const blank of [storyDesignData('dormitory', 'empty'), (() => {
    const closed = storyDesignData('teacher');
    closed.sections.forEach(s => { s.items = ['*한글날 미운영']; });
    return closed;
  })()]) {
    const result = await createStoryArt({ mode: 'library' }).decorate(blank, layout, base);
    assert.equal(result.report.reason, 'no-menu');
    assert.equal(result.image, undefined, 'no band mascot and no wave pose');
  }
  const data = storyDesignData('badaro');
  data.sections.find(s => s.key === 'breakfast')!.items = [];
  const menus = artMenus(data);
  const library = libraryOf(libraryEntry('l', menus.lunch![0]!), libraryEntry('d', menus.dinner![1]!));
  const result = await createStoryArt({ mode: 'library', library }).decorate(data, layout, base);
  assert.deepEqual(Object.keys(result.report.placement!.plates), ['lunch', 'dinner']);
  assert.equal(result.report.placement!.character, undefined, 'the empty breakfast band stays empty');
  assert.ok(result.report.wave, 'the Story still has its one 해양이, on a wave');
  const placement = findArtPlacement(layout, [{ slot: 'lunch', aspect: .8 }, { slot: 'dinner', aspect: .8 }], { ...MASCOT, bands: ['lunch', 'dinner'] })!;
  assert.equal(placement.character, undefined);
});

test('every supplied meal must select a real original menu item', () => {
  const menus = { lunch: ['닭갈비', '배추김치'] };
  assert.deepEqual(validateSelection({ lunch: { item: '닭갈비', dish: ' Dakgalbi (spicy stir-fried chicken) ', description: 'Korean stir fried chicken' } }, menus),
    [{ meal: 'lunch', item: '닭갈비', dish: 'Dakgalbi (spicy stir-fried chicken)', description: 'Korean stir fried chicken' }]);
  assert.equal(validateSelection({ lunch: { item: '닭갈비', description: 'Korean stir fried chicken' } }, menus)[0]!.dish, undefined, 'older cached selections have no name');
  for (const value of [{}, { lunch: null }, { lunch: { item: '갈비찜', description: 'Not in menu' } }, { lunch: { item: 0, description: 'An index, not a name' } },
    { lunch: { index: 0, description: 'The old index answer' } }, { lunch: { item: '닭갈비' } }]) {
    assert.throws(() => validateSelection(value, menus));
  }
  assert.throws(() => validateSelection({ ...choice, dinner: null }, { lunch: ['찌개'], dinner: ['밥', '갈비'] }), /dinner/);
  assert.match(foodPrompt({ meal: 'lunch', item: '생선까스', description: 'A golden fish cutlet' }), /photograph of A golden fish cutlet\. .*No separate rice bowl.*thought bubble.*text/);
  // The dish is named before it is described, and a trailing side dish is cut from the description.
  assert.match(foodPrompt({ meal: 'dinner', item: '안동찜닭', dish: 'Andong jjimdak (soy-braised chicken).', description: 'Braised chicken in dark soy sauce, served alongside rice.' }),
    /photograph of Andong jjimdak \(soy-braised chicken\): Braised chicken in dark soy sauce\. Show ONLY/);
});

test('with Workers AI enabled, selections and images are reused offline and a miss is recorded, not drawn', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'story-art-'));
  let selections = 0, images = 0;
  const ai = {
    select: async (menus: Record<string, string[]>) => { selections++; return choose(menus); },
    image: async () => { images++; return generatedPlate(); },
  };
  const base = await plainBase();
  try {
    // Two restaurants are dealt different mascots and wave poses, so the comparison below pins one and drops the other.
    const art = createStoryArt({ mode: 'generate', cacheDir, ai, mascot: 'classic', waveMascot: false });
    const first = await art.decorate(lunchAndDinner('dormitory'), layout, base);
    assert.equal(first.report.status, 'applied');
    assert.deepEqual(first.report.selected!.map(dish => dish.source), ['generated', 'generated']);
    assert.equal(images, 2); assert.equal(selections, 1);
    const staff = lunchAndDinner('teacher');
    const cached = await createStoryArt({ mode: 'cache', cacheDir, mascot: 'classic', waveMascot: false }).decorate(staff, layout, base);
    assert.equal(cached.report.status, 'applied');
    assert.equal(cached.report.cacheHits, 3); assert.equal(cached.report.imageCalls, 0);
    assert.deepEqual(cached.image, first.image);
    const selectionFile = join(cacheDir, 'selections', (await readdir(join(cacheDir, 'selections')))[0]!);
    await writeFile(selectionFile, JSON.stringify({ ...JSON.parse(await readFile(selectionFile, 'utf8')), dinner: null }));
    const incomplete = await createStoryArt({ mode: 'cache', cacheDir }).decorate(lunchAndDinner('dormitory'), layout, base);
    assert.deepEqual(incomplete.report.missing!.map(dish => dish.reason), ['selection-cache-miss', 'selection-cache-miss']);
    const repaired = await art.decorate(lunchAndDinner('dormitory'), layout, base);
    assert.deepEqual(Object.keys(repaired.report.placement!.plates), ['lunch', 'dinner']);
    assert.equal(images, 2); assert.equal(selections, 2);
    const different = lunchAndDinner('dormitory');
    different.sections.find(section => section.key === 'lunch')!.items = ['닭갈비'];
    const miss = await createStoryArt({ mode: 'cache', cacheDir, ai }).decorate(different, layout, base);
    assert.deepEqual(miss.report.missing!.map(dish => dish.reason), ['selection-cache-miss', 'selection-cache-miss']);
    assert.equal(images, 2); assert.equal(selections, 2);
    // Only where no account is configured, so the test never reaches Cloudflare.
    if (!cloudflareConfig()) {
      const unconfigured = await createStoryArt({ mode: 'generate', cacheDir: join(cacheDir, 'empty') }).decorate(lunchAndDinner('dormitory'), layout, base);
      assert.deepEqual(unconfigured.report.missing!.map(dish => dish.reason), ['missing-cloudflare-config', 'missing-cloudflare-config']);
    }
  } finally { await rm(cacheDir, { recursive: true, force: true }); }
});

test('Cloudflare errors and invalid selection fail decoration without producing a replacement image', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'story-art-failure-'));
  try {
    for (const select of [async () => { throw new Error('Cloudflare timeout'); }, async () => ({ lunch: { item: '없는 메뉴', description: 'Invented dish' } })]) {
      const art = createStoryArt({ mode: 'generate', cacheDir, ai: { select, image: async () => { throw new Error('must not generate'); } } });
      const result = await art.decorate(storyDesignData('dormitory'), layout, Buffer.from('base'));
      assert.equal(result.report.status, 'failed'); assert.equal(result.image, undefined); assert.equal(result.report.imageCalls, 0);
    }
  } finally { await rm(cacheDir, { recursive: true, force: true }); }
});

test('every mascot variant keeps the original frame and its transparent top-left corner', async () => {
  assert.equal(new Set(MASCOTS).size, MASCOTS.length);
  assert.equal(MASCOTS.length % 4, 0, 'a round of Stories deals whole days');
  const original = await sharp(await readFile(assetUrl('illustrations/haeyangi.png'))).trim().toBuffer({ resolveWithObject: true });
  assert.deepEqual([original.info.width, original.info.height], [MASCOT_FRAME.width, MASCOT_FRAME.height]);
  for (const mascot of MASCOTS.filter(name => name !== 'classic')) {
    const { data, info } = await sharp(await readFile(assetUrl(`illustrations/haeyangi/${mascot}.webp`))).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([info.width, info.height], [MASCOT_FRAME.width, MASCOT_FRAME.height], mascot);
    let corner = 0, painted = 0;
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      const alpha = data[(y * info.width + x) * 4 + 3]!;
      if (alpha > 128) painted++;
      if (alpha > 24 && x < info.width * .25 && y < info.height * .2) corner++;
    }
    assert.equal(corner, 0, `${mascot} stays out of the transparent top-left corner`);
    assert.ok(painted > info.width * info.height * .4, `${mascot} is drawn`);
  }
});

test('mascots are dealt per date: stable for a Story, distinct within a day and within a round', () => {
  const restaurants = ['dormitory', 'badaro', 'teacher', 'snack'] as const;
  const day = (offset: number) => new Date(Date.UTC(2026, 11, 7) + offset * 86_400_000).toISOString().slice(0, 10);
  assert.equal(mascotFor({ targetDate: '2026-12-09', restaurant: 'dormitory' }), mascotFor({ targetDate: '2026-12-09', restaurant: 'dormitory' }));
  const seen = new Set<string>(), orders = new Set<string>();
  for (let offset = 0; offset < 366; offset++) {
    const dealt = restaurants.map(restaurant => mascotFor({ targetDate: day(offset), restaurant }));
    assert.equal(new Set(dealt).size, restaurants.length, `${day(offset)} repeats a mascot`);
    dealt.forEach(mascot => seen.add(mascot));
    orders.add(dealt.join());
  }
  assert.deepEqual([...seen].sort(), [...MASCOTS].sort(), 'every variant is used');
  assert.ok(orders.size > 300, 'days do not follow a short cycle');
  // A round is 16 Stories, four days: no mascot returns before every other one has appeared.
  const start = Math.ceil(Date.UTC(2026, 11, 7) / 86_400_000 / 4) * 4 - Date.UTC(2026, 11, 7) / 86_400_000;
  const round = [0, 1, 2, 3].flatMap(offset => restaurants.map(restaurant => mascotFor({ targetDate: day(start + offset), restaurant })));
  assert.equal(new Set(round).size, MASCOTS.length);
});

test('a Story shows the mascot dealt for it, or the pinned one, and reports which', async () => {
  const data = storyDesignData('dormitory'), base = await plainBase();
  const dealt = await createStoryArt({ mode: 'library' }).decorate(data, layout, base);
  assert.equal(dealt.report.status, 'applied');
  assert.equal(dealt.report.mascot, mascotFor(data.request));
  const other = MASCOTS.find(name => name !== dealt.report.mascot && name !== 'classic')!;
  const pinned = await createStoryArt({ mode: 'library', mascot: other }).decorate(data, layout, base);
  assert.equal(pinned.report.mascot, other);
  assert.deepEqual(pinned.report.placement, dealt.report.placement, 'the variant does not move the decoration');
  assert.notDeepEqual(pinned.image, dealt.image);
});

test('missing mascot fails decoration before any AI call, without an unhandled rejection', async () => {
  const art = createStoryArt({ mode: 'generate', characterPath: '/missing-kmou-character.png', ai: { select: refuse, image: refuse } });
  const result = await art.decorate(storyDesignData('dormitory'), layout, Buffer.from('base'));
  assert.equal(result.report.status, 'failed');
  assert.equal(result.report.selectionCalls + result.report.imageCalls, 0);
});

test('a failed mascot read is retried by the next Story in the batch', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'story-art-mascot-'));
  const characterPath = join(dir, 'haeyangi.png');
  try {
    const art = createStoryArt({ mode: 'library', characterPath });
    const missing = await art.decorate(storyDesignData('dormitory'), layout, await plainBase());
    assert.equal(missing.report.status, 'failed');
    await writeFile(characterPath, await sharp({ create: { width: 8, height: 8, channels: 4, background: '#123456ff' } }).png().toBuffer());
    const retried = await art.decorate(storyDesignData('dormitory'), layout, await plainBase());
    assert.equal(retried.report.status, 'applied');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('Cloudflare picks the dish by name, has a second model describe it, and sends multipart FLUX requests without the mascot', async () => {
  assert.equal(FOOD_IMAGE_MODEL, '@cf/black-forest-labs/flux-2-klein-4b');
  const requests: { url: string; init: RequestInit }[] = [];
  const bytes = await generatedPlate();
  const picked = { lunch: { item: '닭갈비' }, dinner: { item: '갈비' } };
  const described = { lunch: { dish: 'Dakgalbi', description: 'Spicy stir-fried chicken with cabbage in red chili sauce' }, dinner: { dish: 'Galbi', description: 'Soy-braised short ribs in a glossy brown sauce' } };
  const respond = (answers: Record<string, unknown>) => async (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init! });
    const model = Object.keys(answers).find(name => String(url).endsWith(name))!;
    return Response.json({ success: true, result: answers[model] });
  };
  const ai = createFoodAi({ accountId: 'a'.repeat(32), apiToken: 'test-token' }, respond({
    [FOOD_SELECTION_MODEL]: { response: picked },
    // The description model answers in the chat-completions shape, as text.
    [FOOD_DESCRIPTION_MODEL]: { choices: [{ message: { content: JSON.stringify(described) } }] },
    [FOOD_IMAGE_MODEL]: { image: bytes.toString('base64') },
  }));
  const menus = { lunch: ['밥', '닭갈비'], dinner: ['밥', '갈비'] };
  const selected = await ai.select(menus);
  assert.deepEqual(selected, { lunch: { ...described.lunch, item: '닭갈비' }, dinner: { ...described.dinner, item: '갈비' } });
  assert.deepEqual(validateSelection(selected, menus).map(dish => dish.item), ['닭갈비', '갈비']);
  assert.deepEqual(await ai.image('Food only', 1024, 42), bytes);
  assert.ok(requests[0]!.url.endsWith(FOOD_SELECTION_MODEL));
  const selectionBody = JSON.parse(requests[0]!.init.body as string);
  assert.equal(selectionBody.response_format.type, 'json_schema');
  assert.deepEqual(selectionBody.response_format.json_schema.required, ['lunch', 'dinner']);
  assert.deepEqual(selectionBody.response_format.json_schema.properties.lunch.properties.item.enum, ['밥', '닭갈비']);
  assert.deepEqual(selectionBody.response_format.json_schema.properties.dinner.properties.item.enum, ['밥', '갈비']);
  assert.deepEqual(JSON.parse(selectionBody.messages[1].content), menus);
  assert.doesNotMatch(selectionBody.messages[0].content, /fried main dish over/, 'the prompt no longer favours fried sides');
  // The describer sees only the chosen names, so it cannot describe another item of the menu.
  assert.ok(requests[1]!.url.endsWith(FOOD_DESCRIPTION_MODEL));
  const descriptionBody = JSON.parse(requests[1]!.init.body as string);
  assert.deepEqual(JSON.parse(descriptionBody.messages[1].content), { lunch: '닭갈비', dinner: '갈비' });
  assert.deepEqual(descriptionBody.response_format.json_schema.properties.dinner.required, ['dish', 'description']);
  const imageRequest = requests[2]!;
  const body = imageRequest.init.body as FormData;
  assert.equal(body.get('width'), '1024'); assert.equal(body.get('height'), '1024');
  assert.deepEqual([...body.keys()].sort(), ['height', 'prompt', 'seed', 'width']);
  assert.equal(new Headers(imageRequest.init.headers).get('Authorization'), 'Bearer test-token');
  assert.equal(new Headers(imageRequest.init.headers).get('Content-Type'), null);
  // A name that is not on that meal's menu stops before the description is paid for.
  requests.length = 0;
  const wrongMeal = createFoodAi({ accountId: 'a'.repeat(32), apiToken: 'test-token' }, respond({ [FOOD_SELECTION_MODEL]: { response: { lunch: { item: '갈비' }, dinner: { item: '갈비' } } } }));
  await assert.rejects(wrongMeal.select(menus), /lunch 메뉴 선택이 실제 식단과 일치하지 않습니다/);
  assert.equal(requests.length, 1);
  // A corner that serves one dish is not sent to the selection model; only the others are.
  requests.length = 0;
  const single = createFoodAi({ accountId: 'a'.repeat(32), apiToken: 'test-token' }, respond({
    [FOOD_SELECTION_MODEL]: { response: { ramen: { item: '김치찌개+공깃밥' } } },
    [FOOD_DESCRIPTION_MODEL]: { response: { ramen: described.lunch, snack: described.dinner } },
  }));
  assert.deepEqual(await single.select({ ramen: ['계란라면', '김치찌개+공깃밥'], snack: ['마제덮밥'] }),
    { ramen: { ...described.lunch, item: '김치찌개+공깃밥' }, snack: { ...described.dinner, item: '마제덮밥' } });
  assert.deepEqual(JSON.parse(JSON.parse(requests[0]!.init.body as string).messages[1].content), { ramen: ['계란라면', '김치찌개+공깃밥'] });
  requests.length = 0;
  await single.select({ snack: ['마제덮밥'] });
  assert.deepEqual(requests.map(request => request.url.endsWith(FOOD_DESCRIPTION_MODEL)), [true], 'one dish everywhere: no selection call at all');
  const failing = createFoodAi({ accountId: 'a'.repeat(32), apiToken: 'secret' }, async () => new Response('secret', { status: 429 }));
  await assert.rejects(failing.image('food', 1024, 42), /HTTP 429/);
});

test('Cloudflare failures preserve JSON and non-JSON response bodies while redacting tokens', async () => {
  for (const [status, body] of [
    [500, '{"success":false,"errors":[{"code":3043,"message":"Inference failed: test-token"}]}'],
    [429, '<html>Too many requests: test-token</html>'],
    [200, '{"success":false,"errors":[{"code":3043,"message":"Model failed"}]}'],
  ] as const) {
    let calls = 0;
    const ai = createFoodAi({ accountId: 'a'.repeat(32), apiToken: 'test-token' }, async () => {
      calls++;
      return new Response(body, { status, headers: { 'cf-ray': 'a50cb8e5ed3bd6ac-IAD' } });
    });
    await assert.rejects(ai.image('food', 512, 42), error => {
      assert.ok(error instanceof CloudflareAiError);
      assert.equal(error.failure.status, status);
      assert.equal(error.failure.model, FOOD_IMAGE_MODEL);
      assert.equal(error.failure.requestId, 'a50cb8e5ed3bd6ac-IAD');
      assert.deepEqual(error.failure.codes, status === 429 ? [] : [3043]);
      assert.equal(error.failure.responseBody, body.replaceAll('test-token', '[REDACTED]'));
      return true;
    });
    assert.equal(calls, 1, 'failed generation is not automatically retried');
  }
});

test('Cloudflare response bodies survive decoration failure in serializable art reports', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'story-art-provider-failure-'));
  const responseBody = '{"errors":[{"code":3043,"message":"Model unavailable"}]}';
  const ai = createFoodAi({ accountId: 'a'.repeat(32), apiToken: 'test-token' }, async () => new Response(responseBody, { status: 500 }));
  try {
    const result = await createStoryArt({ mode: 'generate', cacheDir, ai }).decorate(storyDesignData('dormitory'), layout, Buffer.from('base'));
    assert.equal(result.report.status, 'failed');
    assert.equal(result.image, undefined);
    const saved = JSON.parse(JSON.stringify(result.report));
    assert.equal(saved.cloudflareError.responseBody, responseBody);
    assert.equal(saved.cloudflareError.model, FOOD_SELECTION_MODEL);
    assert.equal(saved.cloudflareError.operation, '메뉴 선택');
    // A failure of the second step names that step and its model.
    const describing = createFoodAi({ accountId: 'a'.repeat(32), apiToken: 'test-token' }, async (url, init) => String(url).endsWith(FOOD_SELECTION_MODEL)
      ? Response.json({ success: true, result: { response: Object.fromEntries(Object.entries(JSON.parse(JSON.parse(init!.body as string).messages[1].content) as Record<string, string[]>).map(([meal, items]) => [meal, { item: items[0] }])) } })
      : new Response(responseBody, { status: 500 }));
    const undescribed = await createStoryArt({ mode: 'generate', cacheDir, ai: describing }).decorate(storyDesignData('dormitory'), layout, Buffer.from('base'));
    assert.equal(undescribed.report.status, 'failed');
    assert.equal(undescribed.report.cloudflareError!.operation, '음식 설명');
    assert.equal(undescribed.report.cloudflareError!.model, FOOD_DESCRIPTION_MODEL);
    assert.equal(undescribed.report.imageCalls, 0);
  } finally { await rm(cacheDir, { recursive: true, force: true }); }
});

test('CLI validates art modes, configuration is optional, and Cloudflare token is redacted', () => {
  assert.equal(artMode(undefined, 'library'), 'library');
  assert.equal(artMode('library', 'off'), 'library');
  const library = parseCliOptions(['story', '--preview', '--art', 'library']);
  assert.equal(library.command === 'story' && library.art, 'library');
  const options = parseCliOptions(['story', '--preview', '--art', 'generate']);
  assert.equal(options.command === 'story' && options.art, 'generate');
  assert.throws(() => parseCliOptions(['story', '--art', 'bad']));
  assert.throws(() => parseCliOptions(['feed', '--art', 'off']));
  assert.equal(cloudflareConfig({}), undefined);
  assert.throws(() => cloudflareConfig({ CLOUDFLARE_ACCOUNT_ID: 'bad', CLOUDFLARE_API_TOKEN: 'test' }));
  assert.equal(safeError(new Error('oops secret-token'), { CLOUDFLARE_API_TOKEN: 'secret-token' }), 'oops [REDACTED]');
});

test('a decoration failure still returns the unchanged publishable Story', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'story-art-render-'));
  const normal = createStoryRenderer();
  const failed = createStoryRenderer({ art: { decorate: async () => { throw new Error('optional AI failed'); } } });
  try {
    const data = storyDesignData('dormitory');
    const before = await normal.render(data, join(dir, 'base'));
    const after = await failed.render(data, join(dir, 'failed'));
    assert.deepEqual(await readFile(before), await readFile(after));
  } finally { await normal.close(); await failed.close(); await rm(dir, { recursive: true, force: true }); }
});

test('every bundled food picture exists, is cut out, and no two pictures claim the same menu name', async () => {
  const library = await bundledFoodLibrary();
  assert.ok(library.entries.length >= 40);
  for (const entry of library.entries) {
    assert.ok(entry.name && entry.looks && entry.names.length, entry.id);
    for (const name of entry.names) assert.equal(library.match(name)?.id, entry.id, name);
    const { data, info } = await sharp(await library.image(entry.id)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.ok(Math.max(info.width, info.height) <= FOOD_LIBRARY_SIZE && Math.min(info.width, info.height) >= 128, `${entry.id} size`);
    for (const [x, y] of [[0, 0], [info.width - 1, 0], [0, info.height - 1], [info.width - 1, info.height - 1]] as const) {
      assert.ok(data[(y * info.width + x) * 4 + 3]! < 16, `${entry.id} keeps a transparent corner`);
    }
  }
  const files = (await readdir(assetUrl('illustrations/food/'))).filter(name => name.endsWith('.webp')).map(name => name.replace('.webp', ''));
  assert.deepEqual(files.sort(), library.entries.map(entry => entry.id).sort(), 'no picture without a list entry');
  // The dormitory breakfast lists cereal first, but the toast is the plate of that meal.
  assert.equal(library.pick(['우유or두유/시리얼', '셀프토스트&버터/딸기잼', '계란후라이', '야채샐러드&소스', '바나나'])?.entry.id, 'butter-toast');
  assert.equal(library.pick(['우유/시리얼'])?.entry.id, 'cereal');
});

test('a menu name finds its picture without AI; sauces, sides and spacing are ignored', async () => {
  const pork = libraryEntry('jeyuk-bokkeum', '제육볶음', '고추장불고기'), ramen = libraryEntry('budae-ramyeon', '부대찌개라면');
  const library = createFoodLibrary([pork, ramen], libraryPicture);
  assert.equal(menuKey('부대찌개 라면+공깃밥'), '부대찌개라면');
  assert.equal(library.match('제육볶음&쌈채소')?.id, 'jeyuk-bokkeum');
  assert.equal(library.match('고추장불고기(국내산)')?.id, 'jeyuk-bokkeum');
  assert.equal(library.match('부대찌개라면+공깃밥')?.id, 'budae-ramyeon');
  // A longer name containing a listed name of three or more letters is the same family of dish.
  assert.equal(library.match('미나리제육볶음')?.id, 'jeyuk-bokkeum');
  assert.equal(createFoodLibrary([libraryEntry('tteokguk', '떡국')], libraryPicture).match('만두떡국'), undefined, 'a two-letter name matches only itself');
  assert.equal(library.find('missing'), undefined);
  await assert.rejects(library.image('missing'), /보관함에 없는 그림/);
  assert.notEqual(library.version, createFoodLibrary([pork], libraryPicture).version, 'an added picture changes the version');
  assert.throws(() => createFoodLibrary([pork, { ...ramen, names: ['제육 볶음'] }], libraryPicture), /이름이 겹칩니다/);
  assert.throws(() => createFoodLibrary([pork, pork], libraryPicture), /id가 잘못되었습니다/);
});

test('a meal shows its main dish; a soup only without one, and a side dish only without either', () => {
  const library = createFoodLibrary([
    libraryEntry('jeyuk-bokkeum', '제육볶음'), { ...libraryEntry('doenjang-jjigae', '된장찌개'), role: 'soup' },
    { ...libraryEntry('gyeranmari', '계란말이'), role: 'side' }, libraryEntry('tteok-mandutguk', '떡만둣국', '떡국'),
  ], libraryPicture);
  assert.deepEqual(library.pick(['백미밥', '된장찌개', '계란말이', '미나리제육볶음&쌈']), { item: '미나리제육볶음&쌈', entry: library.find('jeyuk-bokkeum') });
  assert.equal(library.pick(['백미밥', '된장찌개', '계란말이'])?.item, '된장찌개');
  assert.equal(library.pick(['백미밥', '계란말이'])?.item, '계란말이');
  // A soup borrowing a main-dish picture still ranks as the soup.
  assert.equal(library.pick(['떡국', '계란말이', '제육볶음'])?.item, '제육볶음');
  assert.equal(library.pick(['떡국', '계란말이'])?.item, '떡국');
  assert.equal(library.pick(['밥/김치', '공깃밥']), undefined);
  // A line may list dishes with commas; inside brackets a comma only lists what is in the dish.
  assert.equal(library.pick(['된장찌개', '제육볶음,계란말이'])?.entry, library.match('제육볶음'));
  assert.equal(library.pick(['모듬(감자,제육볶음)', '계란말이'])?.item, '계란말이');
  // Plain rice is never the dish, even when the library lists the name; a "미니…" bowl yields to the main dish.
  const rice = createFoodLibrary([
    libraryEntry('jumeokbap', '주먹밥', '김가루밥'), libraryEntry('udon', '우동', '김치우동'), libraryEntry('fried-chicken', '치킨', '모래치킨'),
    { ...libraryEntry('doenjang-jjigae', '된장찌개'), role: 'soup' },
  ], libraryPicture);
  assert.equal(rice.pick(['김가루밥', '미니김치우동', '모래치킨', '배추김치'])?.item, '모래치킨');
  assert.equal(rice.pick(['김가루밥', '미니김치우동', '된장찌개'])?.item, '미니김치우동');
  assert.equal(rice.pick(['김가루밥', '배추김치']), undefined);
  assert.throws(() => createFoodLibrary([{ ...libraryEntry('soup', '국'), role: 'dessert' as never }], libraryPicture), /역할/);
});

test('snack-bar corners the library has are pictured without AI, even offline', async () => {
  const data = storyDesignData('snack');
  for (const section of data.sections) {
    if (section.key === 'ramen') section.items = ['돈코츠라멘+공깃밥'];
    if (section.key === 'snack') section.items = ['마제덮밥'];
  }
  const library = libraryOf(libraryEntry('tonkotsu-ramen', '돈코츠라멘'), libraryEntry('maze-soba', '마제소바', '마제덮밥'));
  for (const mode of ['library', 'cache'] as const) {
    const result = await createStoryArt({ mode, ai: { select: refuse, image: refuse }, library, cacheDir: join(tmpdir(), 'story-art-no-cache') }).decorate(data, cornerLayout, await plainBase());
    assert.equal(result.report.status, 'applied', mode);
    assert.equal(result.report.selectionCalls + result.report.imageCalls, 0);
    assert.deepEqual(result.report.selected!.map(dish => `${dish.meal}:${dish.source}`), ['ramen:library:tonkotsu-ramen', 'snack:library:maze-soba']);
  }
});

test('with Workers AI enabled, library pictures come first and a model link counts only for a real picture', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'story-art-library-'));
  const offered: (string[] | undefined)[] = [];
  let images = 0, link = 'ghost';
  const ai = {
    select: async (menus: Record<string, string[]>, library?: readonly { id: string }[]) => {
      offered.push(library?.map(entry => entry.id));
      const answer = choose(menus) as Record<string, Record<string, string>>;
      if (answer.dinner) answer.dinner.library = link;
      return answer;
    },
    image: async () => { images++; return generatedPlate(); },
  };
  const base = await plainBase();
  try {
    const data = lunchAndDinner('dormitory'), menus = artMenus(data);
    const stew = libraryEntry('stew', `${menus.lunch![0]!}&소스`), ribs = libraryEntry('ribs', '식단에없는이름');
    const first = await createStoryArt({ mode: 'generate', cacheDir, ai, library: libraryOf(stew) }).decorate(data, layout, base);
    assert.equal(first.report.status, 'applied');
    assert.deepEqual(first.report.selected!.map(dish => dish.source), ['library:stew', 'generated'], 'an unknown id is not a picture');
    assert.equal(images, 1); assert.equal(first.report.imageCalls, 1);
    assert.deepEqual(offered, [['stew']]);
    link = 'ribs';
    const linked = await createStoryArt({ mode: 'generate', cacheDir, ai, library: libraryOf(stew, ribs) }).decorate(data, layout, base);
    assert.deepEqual(linked.report.selected!.map(dish => dish.source), ['library:stew', 'library:ribs']);
    assert.equal(linked.report.selectionCalls, 1, 'a new picture links the cached selection again');
    assert.equal(images, 1); assert.equal(linked.report.imageCalls, 0);
    const offline = await createStoryArt({ mode: 'cache', cacheDir, library: libraryOf(stew, ribs) }).decorate(data, layout, base);
    assert.equal(offline.report.selectionCalls + offline.report.imageCalls, 0);
    assert.deepEqual(offline.image, linked.image);
  } finally { await rm(cacheDir, { recursive: true, force: true }); }
});

test('the description request offers the library pictures, so linking costs no extra request', async () => {
  const bodies: Record<string, { messages: { content: string }[]; response_format: { json_schema: { properties: Record<string, { properties: Record<string, { enum?: string[] }> }> } } }> = {};
  let requests = 0;
  const ai = createFoodAi({ accountId: 'a'.repeat(32), apiToken: 'test-token' }, async (url, init) => {
    requests++;
    const model = String(url).split('/ai/run/')[1]!;
    bodies[model] = JSON.parse(String(init!.body));
    const result = model === FOOD_SELECTION_MODEL ? { response: { lunch: { item: '미나리제육볶음' } } }
      : { choices: [{ message: { content: JSON.stringify({ lunch: { dish: 'Jeyuk bokkeum (spicy stir-fried pork)', description: 'Thin pork slices stir-fried in red chili paste with onion and scallion on a white plate.', library: 'jeyuk-bokkeum' } }) } }] };
    return new Response(JSON.stringify({ success: true, result }), { status: 200 });
  });
  const selected = await ai.select({ lunch: ['밥', '미나리제육볶음'] }, [{ id: 'jeyuk-bokkeum', name: '제육볶음', looks: '빨간 돼지고기 볶음' }]) as Record<string, Record<string, string>>;
  assert.equal(requests, 2);
  assert.equal(selected.lunch!.library, 'jeyuk-bokkeum');
  const description = bodies[FOOD_DESCRIPTION_MODEL]!;
  assert.match(description.messages[0]!.content, /jeyuk-bokkeum: 제육볶음 \(빨간 돼지고기 볶음\)/);
  assert.deepEqual(description.response_format.json_schema.properties.lunch!.properties.library!.enum, ['jeyuk-bokkeum', 'none']);
  assert.ok(!JSON.stringify(bodies[FOOD_SELECTION_MODEL]).includes('jeyuk-bokkeum'), 'choosing the main dish does not see the library');
  assert.deepEqual(validateSelection({ lunch: { ...selected.lunch, library: 'none' } }, { lunch: ['밥', '미나리제육볶음'] })[0]!.library, undefined);
});

test('with a painter, a dish the library and its links lack is drawn and placed; a spent budget leaves the mascot', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'story-art-painter-')), downDir = await mkdtemp(join(tmpdir(), 'story-art-down-'));
  const ai = { select: async (menus: Record<string, string[]>) => choose(menus), image: refuse };
  const painted: string[] = [];
  const painter = (skip: boolean): FoodPainter => ({
    async paint(dish) {
      painted.push(dish.item);
      if (skip) return { skipped: 'image-budget' };
      return { picture: await cleanCutout(await cutOutBackdrop(await generatedPlate())), entry: libraryEntry('g-drawn', dish.item), cost: 0.035 };
    },
  });
  const base = await plainBase();
  try {
    const data = lunchAndDinner('dormitory'), menus = artMenus(data);
    const stew = libraryEntry('stew', menus.lunch![0]!);
    const drawn = await createStoryArt({ mode: 'generate', cacheDir, ai, library: libraryOf(stew), painter: painter(false), mascot: 'classic' }).decorate(data, layout, base);
    assert.equal(drawn.report.status, 'applied');
    assert.deepEqual(drawn.report.selected!.map(dish => [dish.source, dish.library]), [['library:stew', undefined], ['generated', 'g-drawn']]);
    assert.equal(drawn.report.imageCost, 0.035);
    assert.deepEqual(painted, [menus.dinner![1]], 'only the dish the library lacks is painted');
    assert.ok(drawn.report.placement!.plates.dinner);

    const spent = await createStoryArt({ mode: 'generate', cacheDir, ai, library: libraryOf(stew), painter: painter(true), mascot: 'classic' }).decorate(data, layout, base);
    assert.deepEqual(spent.report.missing!.map(dish => [dish.meal, dish.reason]), [['dinner', 'image-budget']]);
    assert.ok(spent.report.placement!.character, 'the mascot fills the meal');

    const down = { select: async () => { throw new CloudflareAiError('Workers AI down', { status: 503 } as never); }, image: refuse };
    const failing = await createStoryArt({ mode: 'generate', cacheDir: downDir, ai: down, library: libraryOf(stew), painter: painter(false), mascot: 'classic' }).decorate(data, layout, base);
    assert.equal(failing.report.status, 'applied', 'the library plates still go out');
    assert.deepEqual(failing.report.selected!.map(dish => dish.source), ['library:stew']);
    assert.deepEqual(failing.report.missing!.map(dish => dish.reason), ['image-failed']);
  } finally { await Promise.all([cacheDir, downDir].map(dir => rm(dir, { recursive: true, force: true }))); }
});

test('pictures drawn on earlier runs join the library, but never take a name a bundled picture has', async () => {
  const base = createFoodLibrary([libraryEntry('jeyuk', '제육볶음')], async () => Buffer.from('bundled'));
  const library = extendFoodLibrary(base, [
    { ...libraryEntry('g-udon', '우동장국'), cost: 0.035 } as FoodLibraryEntry,
    libraryEntry('g-jeyuk', '제육볶음'),
    libraryEntry('jeyuk', '다른이름'),
  ], async id => Buffer.from(`stored ${id}`));
  assert.deepEqual(library.entries.map(entry => entry.id), ['jeyuk', 'g-udon']);
  assert.equal(library.match('미니우동장국')!.id, 'g-udon');
  assert.equal(library.match('미나리제육볶음')!.id, 'jeyuk');
  assert.equal((await library.image('g-udon')).toString(), 'stored g-udon');
  assert.equal((await library.image('jeyuk')).toString(), 'bundled');
  assert.equal(extendFoodLibrary(base, [], async () => Buffer.alloc(0)), base);
});


const POSE: WavePose = { aspect: 1.2, water: .85, rise: 150, lean: .5 };
const allPlated = { breakfast: { x: 640, y: 360, width: 380, height: 260 }, lunch: { x: 560, y: 830, width: 460, height: 420 }, dinner: { x: 560, y: 1400, width: 460, height: 440 } };

test('the water line follows the drawn wave: crests at 45 + 180k, troughs halfway, 23 px above the band', () => {
  assert.equal(waveEdge(0), 12);
  assert.equal(waveEdge(45), 3);
  assert.equal(waveEdge(135), 21);
  assert.equal(waveEdge(45 + 180 * 3), 3);
  assert.equal(waterLine(layout.meals.lunch!, 45), 770 - 23 + 3);
});

test('해양이 swims on a wave between meals clear of text and plates, the header corner only without room, the same spot every time', () => {
  const plates = Object.values(allPlated);
  const places = new Set<string>();
  for (let seed = 0; seed < 64; seed++) {
    const spot = findWaveSpot(layout, plates, POSE, seed)!;
    assert.ok(spot, `seed ${seed} finds a spot`);
    assert.deepEqual(findWaveSpot(layout, plates, POSE, seed), spot, 'a re-render lands in the same spot');
    places.add(spot.place === 'header' ? 'header' : spot.slot);
    const shown = spot.visible;
    assert.ok(shown.x >= 24 && shown.x + shown.width <= 1056, 'inside the page margins');
    const band = layout.meals[spot.slot]!;
    const water = waterLine(band, spot.pivot.x);
    assert.ok(spot.pivot.y <= Math.round(water) && spot.pivot.y > water - 20, 'the pose floats at the water line');
    assert.ok(Math.abs(spot.angle) <= 12, 'it leans with the wave, not over');
    assert.ok(shown.y < spot.pivot.y - 100, 'most of it shows above the water');
    if (spot.place === 'wave') {
      assert.notEqual(spot.slot, 'breakfast', 'the wave under the header is the header corner, not a wave slot');
      assert.ok(layout.obstacles.every(o => !intersects(shown, o)), `seed ${seed} keeps clear of the menu text`);
    } else assert.ok(shown.x + shown.width > 1000, 'the header spot is the top right');
  }
  assert.deepEqual([...places].sort(), ['dinner', 'lunch'], 'both waves between meals are used, and the header never while they have room');
  assert.equal(findWaveSpot(layout, plates, POSE, 3, true)!.place, 'header', 'the snack bar always takes the header');
  // Text everywhere above the waves leaves only the header.
  const crowded = { ...layout, obstacles: [...layout.obstacles, { x: 0, y: 560, width: 1080, height: 200 }, { x: 0, y: 1120, width: 1080, height: 200 }] };
  for (let seed = 0; seed < 8; seed++) assert.equal(findWaveSpot(crowded, plates, POSE, seed)!.place, 'header');
});

test('wave poses are dealt per date: stable, distinct within a day, all of them within three days', () => {
  const restaurants = ['dormitory', 'badaro', 'teacher', 'snack'] as const;
  assert.deepEqual(wavePoseFor({ targetDate: '2026-12-09', restaurant: 'teacher' }), wavePoseFor({ targetDate: '2026-12-09', restaurant: 'teacher' }));
  const seen = new Set<string>();
  for (const date of ['2026-12-09', '2026-12-10', '2026-12-11']) {
    const day = restaurants.map(restaurant => wavePoseFor({ targetDate: date, restaurant }).pose);
    assert.equal(new Set(day).size, restaurants.length, `${date} repeats a pose`);
    day.forEach(pose => seen.add(pose));
  }
  assert.equal(seen.size, WAVE_POSE_NAMES.length);
});

test('every wave pose exists and is cut out', async () => {
  for (const name of WAVE_POSE_NAMES) {
    const { image, pose } = await wavePicture(name);
    const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.ok(Math.max(info.width, info.height) <= 640 && pose.aspect > .5 && pose.aspect < 2, name);
    assert.equal(data[3], 0, `${name} has a transparent corner`);
    let painted = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i]! > 200) painted++;
    assert.ok(painted > info.width * info.height * .3, `${name} is drawn`);
  }
});

test('a Story without the band mascot shows 해양이 on a wave; with it, or switched off, none', async () => {
  const data = storyDesignData('badaro'), menus = artMenus(data), base = await plainBase();
  const library = libraryOf(libraryEntry('b', menus.breakfast![1]!), libraryEntry('l', menus.lunch![0]!), libraryEntry('d', menus.dinner![1]!));
  const plated = await createStoryArt({ mode: 'library', library }).decorate(data, layout, base);
  assert.equal(plated.report.mascot, undefined);
  const wave = plated.report.wave!;
  // The dealt pose, or the day's next one with room on a wave: the header corner is for waves without any room.
  const { pose: dealt, seed } = wavePoseFor(data.request), order = wavePoseOrder(seed);
  assert.equal(order[0], dealt);
  assert.deepEqual([...order].sort(), [...WAVE_POSE_NAMES].sort(), 'every pose is tried');
  const roomy = [];
  for (const name of order) {
    const { pose } = await wavePicture(name);
    if (findWaveSpot(layout, Object.values(plated.report.placement!.plates), pose, seed)?.place === 'wave') roomy.push(name);
  }
  assert.equal(wave.pose, roomy[0]);
  assert.equal(wave.spot.place, 'wave');
  // A dish fills the ellipse in its box: the pose may use the empty corners, never the ellipse.
  const offPlate = (box: ArtRect, plate: ArtRect) => {
    const cx = plate.x + plate.width / 2, cy = plate.y + plate.height / 2;
    const x = Math.max(box.x, Math.min(cx, box.x + box.width)), y = Math.max(box.y, Math.min(cy, box.y + box.height));
    return ((x - cx) / (plate.width / 2)) ** 2 + ((y - cy) / (plate.height / 2)) ** 2 >= 1;
  };
  assert.ok(Object.values(plated.report.placement!.plates).every(plate => offPlate(wave.spot.visible, plate)), 'the pose keeps off the plates');
  const off = await createStoryArt({ mode: 'library', library, waveMascot: false }).decorate(data, layout, base);
  assert.equal(off.report.wave, undefined);
  assert.notDeepEqual(off.image, plated.image);
  const missing = await createStoryArt({ mode: 'library', library: libraryOf(libraryEntry('b', menus.breakfast![1]!)) }).decorate(data, layout, base);
  assert.ok(missing.report.mascot && !missing.report.wave, 'one 해양이 per Story: the band mascot rules out the wave pose');
});

test('dishes and 해양이 are switched off separately', async () => {
  const data = storyDesignData('badaro'), menus = artMenus(data), base = await plainBase();
  const library = libraryOf(libraryEntry('b', menus.breakfast![1]!), libraryEntry('l', menus.lunch![0]!));
  const both = await createStoryArt({ mode: 'library', library }).decorate(data, layout, base);
  assert.ok(both.report.selected!.length === 2 && both.report.mascot, 'the meal without a picture shows the mascot');
  const plain = await createStoryArt({ mode: 'library', library, mascots: false }).decorate(data, layout, base);
  assert.equal(plain.report.selected!.length, 2);
  assert.ok(!plain.report.mascot && !plain.report.wave && !plain.report.placement!.character, 'no wave pose takes the band mascot\'s place');
  const mascot = await createStoryArt({ mode: 'library', library, food: false }).decorate(data, layout, base);
  assert.deepEqual([mascot.report.selected, mascot.report.missing], [[], undefined], 'pictures left out on purpose are not missing');
  assert.ok(mascot.report.mascot && !Object.keys(mascot.report.placement!.plates).length);
});
