import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { CloudflareAiError, createFoodAi, cloudflareConfig } from '../../../src/clients/cloudflare/food-ai.js';
import { DEFAULT_READERS } from '../../../src/domain/reader-model.js';
import { artMenus, createStoryArt, validateSelection, type StoryArtReport } from '../../../src/renderer/art/decorate.js';
import { artMode } from '../../../src/domain/art.js';
import { cutOutBackdrop, libraryPicture as cutLibraryPicture, removeSpill } from '../../../src/renderer/art/image-processing.js';
import {
  GROUP, GROUP_MIN, MASCOT_MAX, MASCOT_MIN, PAIR, PLATE_MAX, PLATE_MIN, findArtPlacement, hidesFood, intersects, touchesText, type ArtRect, type ArtSlot, type StoryArtLayout,
} from '../../../src/templates/story/art-placement.js';
import { createStoryRenderer, storyHtml } from '../../../src/renderer/story-renderer.js';
import { prepareForEvaluate } from '../../../src/renderer/browser.js';
import { layoutStory } from '../../../src/templates/story/layout.js';
import { measureStoryArt } from '../../../src/templates/story/measure-art.js';
import { storyDesignData } from '../../fixtures/design/story-design.js';
import { parseCliOptions } from '../../../src/commands/options.js';
import { safeError } from '../../../src/utils/safe-error.js';
import { PLATE_SHADOW, plateShape, renderPlate } from '../../../src/renderer/art/plate-compositor.js';
import { MASCOTS, MASCOT_FRAME, mascotFor } from '../../../src/renderer/art/mascot.js';
import { WAVE_POSE_NAMES, wavePicture, wavePoseFor, wavePoseOrder } from '../../../src/renderer/art/wave-mascot.js';
import { findWaveSpot, waterLine, type WavePose } from '../../../src/templates/story/wave-placement.js';
import { waveEdge } from '../../../src/templates/common/wave.js';
import { assetUrl } from '../../../src/config/paths.js';
import { FOOD_LIBRARY_SIZE, bundledFoodLibrary, createFoodLibrary, extendFoodLibrary, menuKey, type FoodLibraryEntry } from '../../../src/renderer/art/food-library.js';
import { DISH_RANK, dishRank, guessRank } from '../../../src/renderer/art/dish-rank.js';
import type { FoodPainter } from '../../../src/renderer/art/decorate.js';

const { reader: FOOD_SELECTION_MODEL, judge: FOOD_DESCRIPTION_MODEL } = DEFAULT_READERS;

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
const generatedPlate = () => sharp(Buffer.from('<svg width="512" height="512"><rect width="512" height="512" fill="#ff00ff"/><ellipse cx="256" cy="250" rx="200" ry="150" fill="white" stroke="#cccccc" stroke-width="6"/><ellipse cx="256" cy="245" rx="110" ry="70" fill="#dc8f42"/></svg>')).png().toBuffer();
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
  assert.ok(sizes(layout, ['lunch']).every(width => width === PLATE_MAX.band), 'a lone plate takes all its room');
});

test('a plate alone in its meal is not made small by a short band or by a main plate that made room for sides', () => {
  // The staff restaurant without dinner: the short breakfast band once shrank the lunch plate to its own size.
  const alone = findArtPlacement(staffLayout, [{ slot: 'lunch', aspect: .8 }])!.plates.lunch!.width;
  const both = findArtPlacement(staffLayout, [{ slot: 'breakfast', aspect: .8 }, { slot: 'lunch', aspect: .8 }])!.plates;
  assert.equal(both.lunch!.width, alone);
  assert.ok(both.breakfast!.width < alone * .85, 'matching it would cost more than 15%');
  const beside = findArtPlacement(layout, [{ slot: 'lunch', aspect: .8, sides: [{ aspect: .8 }, { aspect: .8 }] }, { slot: 'dinner', aspect: .8 }])!;
  assert.ok(beside.sides!.lunch && beside.plates.lunch!.width <= GROUP[2].max);
  assert.equal(beside.plates.dinner!.width, findArtPlacement(layout, [{ slot: 'dinner', aspect: .8 }])!.plates.dinner!.width);
  // Rooms that nearly match still get one size.
  const lower = { ...staffLayout, meals: { ...staffLayout.meals, lunch: { x: 0, y: 730, width: 1080, height: 420 } } };
  const near = findArtPlacement(lower, [{ slot: 'lunch', aspect: .8 }, { slot: 'dinner', aspect: .8 }])!.plates;
  assert.ok(near.lunch!.width < PLATE_MAX.band);
  assert.equal(near.dinner!.width, near.lunch!.width);
});

test('side plates lean on the main plate of their own meal: large enough to recognise, clear of the text, never over its food', () => {
  const placement = findArtPlacement(layout, [{ slot: 'breakfast', aspect: .8 }, { slot: 'lunch', aspect: .8, sides: [{ aspect: .75 }, { aspect: .8 }] }, { slot: 'dinner', aspect: .9, sides: [{ aspect: .8 }] }])!;
  assert.equal(placement.sides!.breakfast, undefined);
  for (const [slot, count] of [['lunch', 2], ['dinner', 1]] as const) {
    const main = placement.plates[slot]!, sides = placement.sides![slot]!, band = layout.meals[slot]!;
    assert.equal(sides.length, count);
    assert.ok(main.width >= GROUP_MIN && main.width <= GROUP[count].max, `${slot} main plate makes room`);
    for (const side of sides) {
      assert.ok(side.width < main.width && Math.abs(side.width - main.width * GROUP[count].side) <= 1, `${slot} side plate size`);
      assert.ok(inside(side, band) && side.x + side.width <= 1080 - 48, `${slot} side plate stays in its band`);
      assert.ok(layout.obstacles.every(obstacle => !intersects(side, obstacle, 16)), `${slot} side plate keeps 16px from text`);
      assert.ok(!hidesFood(side, main), `${slot} side plate covers the rim at most`);
      assert.ok(side.y + side.height > main.y + main.height, 'it stands in front');
    }
  }
  const [first, second] = placement.sides!.lunch!;
  assert.ok(first!.x < second!.x && !intersects(first!, second!, -GROUP[2].max * .06), 'the first at the left, the second at the right');
  // A band with room for one plate only keeps the main dish; the count drops before the picture does.
  const tight = { ...layout, obstacles: [...layout.obstacles, { x: 64, y: 850, width: 900, height: 180 }] };
  const alone = findArtPlacement(tight, [{ slot: 'lunch', aspect: .8, sides: [{ aspect: .8 }, { aspect: .8 }] }])!;
  assert.ok(alone.plates.lunch && !alone.sides?.lunch);
  const squeezed = findArtPlacement(layout, [{ slot: 'dinner', aspect: .8, sides: [{ aspect: .8 }] }], undefined, .84)!;
  assert.ok(squeezed.plates.dinner!.width <= GROUP[1].max * .84, 'a squeeze leaves room on the wave');
});

test('a long line of text in the middle of a band neither pushes the plates to one end nor shrinks them much', () => {
  // The staff lunch of 2026-12-31: seven lines, the fifth reaching far into the room of the plates.
  const line = (y: number, width: number) => ({ x: 64, y, width, height: 53 });
  const band = { x: 0, y: 742, width: 1080, height: 790 };
  const long: StoryArtLayout = { width: 1080, height: 1920, meals: { lunch: band },
    obstacles: [{ x: 64, y: 711, width: 326, height: 54 }, line(813, 320), line(890, 296), line(966, 296), line(1043, 198), line(1120, 562), line(1196, 199), line(1273, 297)] };
  const plate = { slot: 'lunch', aspect: .77 } as const, side = { aspect: .76 };
  const middle = (boxes: readonly ArtRect[]) => (Math.min(...boxes.map(box => box.y)) + Math.max(...boxes.map(box => box.y + box.height))) / 2 - (band.y + band.height / 2);
  const round = findArtPlacement(long, [{ ...plate, reach: 1, sides: [{ ...side, reach: 1 }] }])!;
  const main = round.plates.lunch!, [small] = round.sides!.lunch!;
  assert.ok(Math.abs(middle([main, small!])) <= 40, `in the middle of the band, not ${middle([main, small!])}px off`);
  assert.ok(main.width > findArtPlacement(long, [{ ...plate, sides: [side] }])!.plates.lunch!.width, 'text may stand in the empty corners of a round plate');
  assert.ok([main, small!].every(box => long.obstacles.every(text => !touchesText(box, text, 1))), 'the plates themselves keep off the text');
  assert.ok(small!.y < main.y + main.height, 'the side plate still leans on the main one');
  const alone = findArtPlacement(long, [{ ...plate, reach: 1 }])!.plates.lunch!;
  assert.ok(Math.abs(middle([alone])) <= 40, `a plate alone too, not ${middle([alone])}px off`);
  assert.ok(alone.width >= 380, 'beside the long line there is room for this much');
});

test('a plate keeps off the text by its outline: the corners of its box count only for a picture that fills them', () => {
  const plate = { x: 100, y: 100, width: 400, height: 300 };
  const corner = { x: 0, y: 60, width: 130, height: 60 }, edge = { x: 0, y: 230, width: 90, height: 40 };
  assert.equal(touchesText(plate, corner, 1), false);
  assert.equal(touchesText(plate, corner), true, 'without its outline the whole box is kept free');
  assert.equal(touchesText(plate, edge, 1), true, 'nearer than 16px');
  assert.equal(touchesText(plate, { ...edge, width: 80 }, 1), false);
});

test('text is measured by its painted letters, and none of them lies outside', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
    const data = storyDesignData('teacher');
    data.sections[1]!.items = ['양상추샐러드*블루베리D', '꿀호떡브릘레', '밥/김치(3,000원)'];
    await page.setContent(await storyHtml(data), { waitUntil: 'load' });
    await prepareForEvaluate(page);
    await page.evaluate(layoutStory);
    const measured = await page.evaluate(measureStoryArt), band = measured.meals.lunch!;
    // Only the menu, black on white, so that every dark pixel is part of a letter.
    await page.addStyleTag({ content: '*{background:#fff!important;color:#000!important;box-shadow:none!important}svg,header,.meal-heading,.restaurant-info{visibility:hidden!important}' });
    const { data: pixels, info } = await sharp(await page.screenshot({ type: 'png' })).greyscale().raw().toBuffer({ resolveWithObject: true });
    const text = measured.obstacles.filter(box => box.y > band.y + 40 && box.y < band.y + band.height);
    const size = Number.parseFloat(await page.locator('.lunch .menu').evaluate(menu => getComputedStyle(menu).fontSize));
    assert.ok(text.length >= 3 && text.every(box => box.height < size * 1.2), 'not the whole line box');
    for (let y = Math.ceil(band.y) + 40; y < band.y + band.height - 40; y++) for (let x = 0; x < info.width; x++) {
      if (pixels[y * info.width + x]! < 90) assert.ok(text.some(box => x >= box.x - 2 && x <= box.x + box.width + 2 && y >= box.y - 2 && y <= box.y + box.height + 2), `a letter at ${x}, ${y} is outside`);
    }
  } finally { await browser.close(); }
});

test('two dishes of a snack-bar corner are equals: one size, inside the cell, neither over the food of the other', () => {
  const placement = findArtPlacement(cornerLayout, [{ slot: 'set-meal', aspect: .8, sides: [{ aspect: .75 }] }, { slot: 'ramen', aspect: .8 }, { slot: 'snack', aspect: .8, sides: [{ aspect: .8 }, { aspect: .8 }] }])!;
  for (const slot of ['set-meal', 'snack'] as const) {
    const first = placement.plates[slot]!, [second, ...more] = placement.sides![slot]!, cell = cornerLayout.meals[slot]!;
    assert.equal(more.length, 0, 'a cell holds two at most');
    assert.equal(first.width, second!.width);
    assert.ok(first.width >= PAIR.min && first.width <= PAIR.max);
    for (const box of [first, second!]) {
      assert.ok(inside(box, cell) && cornerLayout.obstacles.every(obstacle => !intersects(box, obstacle, 16)), `${slot} keeps to its cell`);
    }
    assert.ok(!hidesFood(first, second!), 'the lower plate lies over the rim at most');
  }
  assert.ok(placement.plates.ramen && !placement.sides!.ramen);
});

test('a plate is the cut-out dish filling its box, over a soft shadow of its own outline', async () => {
  const food = await cutLibraryPicture(await generatedPlate());
  const cut = await sharp(food).metadata();
  const { aspect, reach } = await plateShape(food);
  assert.ok(Math.abs(aspect - cut.height! / cut.width! * (1 + PLATE_SHADOW)) < 1e-9);
  assert.ok(reach >= 1 && reach < 1.03, 'an oval plate fills its box as an ellipse');
  const square = await sharp({ create: { width: 200, height: 150, channels: 4, background: '#c60' } }).png().toBuffer();
  assert.ok((await plateShape(square)).reach > 1.36, 'a square one reaches into the corners');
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
  notices.sections[1]!.items = ['※ 떡볶이 소진 시 쫄면으로 대체하여 제공합니다.', '제육덮밥'];
  notices.sections[2]!.items = ['적도제 행사'];
  assert.deepEqual(artMenus(notices), { lunch: ['제육덮밥'] }, 'neither food named in a sentence nor an event is drawn');
});

const libraryPicture = () => sharp(Buffer.from('<svg width="256" height="200"><ellipse cx="128" cy="100" rx="120" ry="90" fill="#fff"/><ellipse cx="128" cy="100" rx="70" ry="50" fill="#c8502f"/></svg>')).png().toBuffer();
const libraryEntry = (id: string, ...names: string[]): FoodLibraryEntry => ({ id, name: names[0]!, looks: `${names[0]} 그림`, names, source: 'test' });
const libraryOf = (...entries: FoodLibraryEntry[]) => async () => createFoodLibrary(entries, libraryPicture);
const refuse = async () => { throw new Error('unexpected call'); };
/** The food check, for tests about what follows it. */
const eats = async () => true;

test('the library alone decorates a Story: no AI, a plate for every known meal, the mascot where one is missing', async () => {
  const data = storyDesignData('badaro'), menus = artMenus(data);
  // Names only one meal has; rice and kimchi lines are on every meal.
  const breakfast = libraryEntry('breakfast-dish', menus.breakfast![1]!), lunch = libraryEntry('lunch-dish', menus.lunch![0]!);
  const art = createStoryArt({ mode: 'library', ai: { isFood: refuse, select: refuse }, library: libraryOf(breakfast, lunch) });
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
});

test('the choice of a dish and its link to a picture are reused offline; without them the meal goes without', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'story-art-'));
  let selections = 0;
  const links: Record<string, string> = { lunch: 'stew', dinner: 'ribs' };
  const ai = {
    isFood: eats,
    select: async (menus: Record<string, string[]>) => {
      selections++;
      return Object.fromEntries(Object.entries(choose(menus)).map(([meal, dish]) => [meal, { ...dish, library: links[meal] }]));
    },
  };
  const base = await plainBase(), library = libraryOf(libraryEntry('stew', '식단에없는국'), libraryEntry('ribs', '식단에없는고기'));
  try {
    // Two restaurants are dealt different mascots and wave poses, so the comparison below pins one and drops the other.
    const art = createStoryArt({ mode: 'generate', cacheDir, ai, library, mascot: 'classic', waveMascot: false });
    const first = await art.decorate(lunchAndDinner('dormitory'), layout, base);
    assert.equal(first.report.status, 'applied');
    assert.deepEqual(first.report.selected!.map(dish => dish.source), ['library:stew', 'library:ribs']);
    assert.equal(selections, 1);
    const cached = await createStoryArt({ mode: 'cache', cacheDir, library, mascot: 'classic', waveMascot: false }).decorate(lunchAndDinner('teacher'), layout, base);
    assert.equal(cached.report.status, 'applied');
    assert.ok(cached.report.cacheHits > 0 && cached.report.selectionCalls + cached.report.imageCalls === 0);
    assert.deepEqual(cached.image, first.image);
    const selectionFile = join(cacheDir, 'selections', (await readdir(join(cacheDir, 'selections')))[0]!);
    await writeFile(selectionFile, JSON.stringify({ ...JSON.parse(await readFile(selectionFile, 'utf8')), dinner: null }));
    const incomplete = await createStoryArt({ mode: 'cache', cacheDir, library }).decorate(lunchAndDinner('dormitory'), layout, base);
    assert.deepEqual(incomplete.report.missing!.map(dish => dish.reason), ['selection-cache-miss', 'selection-cache-miss']);
    const repaired = await art.decorate(lunchAndDinner('dormitory'), layout, base);
    assert.deepEqual(Object.keys(repaired.report.placement!.plates), ['lunch', 'dinner']);
    assert.equal(selections, 2);
    const different = lunchAndDinner('dormitory');
    different.sections.find(section => section.key === 'lunch')!.items = ['닭갈비'];
    const miss = await createStoryArt({ mode: 'cache', cacheDir, ai, library }).decorate(different, layout, base);
    assert.deepEqual(miss.report.missing!.map(dish => dish.reason), ['selection-cache-miss', 'selection-cache-miss']);
    assert.equal(selections, 2);
    // Only where no account is configured, so the test never reaches Cloudflare.
    if (!cloudflareConfig()) {
      const unconfigured = await createStoryArt({ mode: 'generate', cacheDir: join(cacheDir, 'empty'), library }).decorate(lunchAndDinner('dormitory'), layout, base);
      assert.deepEqual(unconfigured.report.missing!.map(dish => dish.reason), ['missing-cloudflare-config', 'missing-cloudflare-config']);
    }
  } finally { await rm(cacheDir, { recursive: true, force: true }); }
});

test('a failing AI or an answer that is not on the menu costs only the meals without a picture', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'story-art-failure-')), data = lunchAndDinner('dormitory');
  const library = libraryOf(libraryEntry('stew', artMenus(data).lunch![0]!));
  try {
    for (const select of [async () => { throw new Error('Cloudflare timeout'); }, async () => ({ dinner: { item: '없는 메뉴', description: 'Invented dish' } })]) {
      const { report } = await createStoryArt({ mode: 'generate', cacheDir, library, ai: { isFood: eats, select } }).decorate(data, layout, await plainBase());
      assert.deepEqual([report.status, report.selected!.map(dish => dish.source), report.missing!.map(dish => [dish.meal, dish.reason])], ['applied', ['library:stew'], [['dinner', 'image-failed']]]);
      assert.ok(report.imageError && report.imageCalls === 0);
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
  const art = createStoryArt({ mode: 'generate', characterPath: '/missing-kmou-character.png', ai: { isFood: refuse, select: refuse } });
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

test('Cloudflare picks the dish by name and has a second model describe it', async () => {
  const requests: { url: string; init: RequestInit }[] = [];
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
  }));
  const menus = { lunch: ['밥', '닭갈비'], dinner: ['밥', '갈비'] };
  const selected = await ai.select(menus);
  assert.deepEqual(selected, { lunch: { ...described.lunch, item: '닭갈비' }, dinner: { ...described.dinner, item: '갈비' } });
  assert.deepEqual(validateSelection(selected, menus).map(dish => dish.item), ['닭갈비', '갈비']);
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
  assert.equal(new Headers(requests[0]!.init.headers).get('Authorization'), 'Bearer test-token');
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
  // Two models read a new name; the second knows what the first took it for and decides, unless it does not know.
  const check = (first: string, second: string) => createFoodAi({ accountId: 'a'.repeat(32), apiToken: 'test-token' }, respond({
    [FOOD_SELECTION_MODEL]: { response: { text: { meaning: 'Kung Pao chicken', kind: first } } }, [FOOD_DESCRIPTION_MODEL]: { choices: [{ message: { content: JSON.stringify({ text: { kind: second } }) } }] },
  })).isFood('궁보계정');
  for (const [first, second, food] of [['food', 'food', true], ['food', 'other', false], ['other', 'food', true], ['food', 'unsure', true], ['other', 'unsure', false], ['unsure', 'unsure', false]] as const) {
    requests.length = 0;
    assert.equal(await check(first, second), food, `${first}, ${second}`);
  }
  assert.deepEqual(requests.map(request => JSON.parse(JSON.parse(request.init.body as string).messages[1].content)), [{ text: '궁보계정' }, { text: '궁보계정', guess: 'Kung Pao chicken' }]);
  assert.deepEqual(JSON.parse(requests[1]!.init.body as string).response_format.json_schema.required, ['text']);
  await assert.rejects(check('food', 'maybe'), /음식 판별 응답 형식/);
  const failing = createFoodAi({ accountId: 'a'.repeat(32), apiToken: 'secret' }, async () => new Response('secret', { status: 429 }));
  await assert.rejects(failing.select(menus), /HTTP 429/);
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
    await assert.rejects(ai.select({ lunch: ['밥', '닭갈비'] }), error => {
      assert.ok(error instanceof CloudflareAiError);
      assert.equal(error.failure.status, status);
      assert.equal(error.failure.model, FOOD_SELECTION_MODEL);
      assert.equal(error.failure.requestId, 'a50cb8e5ed3bd6ac-IAD');
      assert.deepEqual(error.failure.codes, status === 429 ? [] : [3043]);
      assert.equal(error.failure.responseBody, body.replaceAll('test-token', '[REDACTED]'));
      return true;
    });
    assert.equal(calls, 1, 'a failed request is not automatically retried');
  }
});

test('Cloudflare response bodies survive in serializable art reports', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'story-art-provider-failure-'));
  const responseBody = '{"errors":[{"code":3043,"message":"Model unavailable"}]}';
  const ai = createFoodAi({ accountId: 'a'.repeat(32), apiToken: 'test-token' }, async () => new Response(responseBody, { status: 500 }));
  try {
    const result = await createStoryArt({ mode: 'generate', cacheDir, ai }).decorate(storyDesignData('dormitory'), layout, await plainBase());
    assert.equal(result.report.status, 'applied');
    const saved = JSON.parse(JSON.stringify(result.report));
    assert.equal(saved.cloudflareError.responseBody, responseBody);
    assert.equal(saved.cloudflareError.model, FOOD_SELECTION_MODEL);
    assert.equal(saved.cloudflareError.operation, '메뉴 선택');
    // A failure of the second step names that step and its model.
    const describing = createFoodAi({ accountId: 'a'.repeat(32), apiToken: 'test-token' }, async (url, init) => String(url).endsWith(FOOD_SELECTION_MODEL)
      ? Response.json({ success: true, result: { response: Object.fromEntries(Object.entries(JSON.parse(JSON.parse(init!.body as string).messages[1].content) as Record<string, string[]>).map(([meal, items]) => [meal, { item: items[0] }])) } })
      : new Response(responseBody, { status: 500 }));
    const undescribed = await createStoryArt({ mode: 'generate', cacheDir, ai: describing }).decorate(storyDesignData('dormitory'), layout, await plainBase());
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

test('a meal shows its main dish; a stew only without one, and a side dish only without either', () => {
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

test('beside the main dish stand the next dishes in the same order; never rice, clear soup, greens or sweets', () => {
  const as = (role: 'soup' | 'side', id: string, ...names: string[]): FoodLibraryEntry => ({ ...libraryEntry(id, ...names), role });
  const library = createFoodLibrary([
    libraryEntry('jeyuk', '제육볶음'), libraryEntry('donkatsu', '돈까스', '돈가스'), libraryEntry('udon', '우동'), libraryEntry('donut', '도넛'), libraryEntry('jumeokbap', '주먹밥'),
    as('soup', 'jjigae', '김치찌개'), as('soup', 'miyeok', '미역국'), as('side', 'mandu', '군만두'), as('side', 'namul', '콩나물무침'), libraryEntry('jjamppong', '짬뽕'),
  ], libraryPicture);
  const line = (items: string[], limit = 2) => {
    const main = library.pick(items)!;
    return [main.entry.id, ...library.sides(items, main, limit).map(({ entry }) => entry.id)];
  };
  assert.deepEqual(line(['백미밥', '군만두', '주먹밥', '김치찌개', '우동', '제육볶음', '돈까스', '콩나물무침', '도넛'], 9), ['jeyuk', 'donkatsu', 'udon', 'jjigae', 'jumeokbap', 'mandu'],
    'meat, cutlets, one-bowl meals, stews, snacks, hearty sides, whatever order the menu has');
  assert.deepEqual(line(['돈까스', '미니우동', '제육볶음', '우동']), ['jeyuk', 'donkatsu', 'udon'], 'as many as asked for');
  assert.deepEqual(line(['백미밥', '미역국', '제육볶음', '콩나물무침', '배추김치', '도넛']), ['jeyuk'], 'a plain meal keeps its one picture');
  assert.deepEqual(line(['제육볶음', '짬뽕국']), ['jeyuk'], 'a clear soup, whatever picture it borrows');
  assert.deepEqual(line(['돈까스', '치즈돈가스', '우동&군만두']), ['donkatsu', 'udon', 'mandu'], 'two names of one picture count once');
  assert.deepEqual(line(['돈까스&제육볶음']), ['jeyuk', 'donkatsu'], 'one line may hold both');
  assert.deepEqual(line(['제육볶음', '치즈돈가스', '군만두콩나물찜']), ['jeyuk', 'donkatsu'], 'a picture is borrowed only by a name that ends in its own');
  // A drawn main dish has no entry to compare: its own line is left out.
  assert.deepEqual(library.sides(['낙지볶음&우동', '군만두'], { item: '낙지볶음&우동' }, 2).map(({ entry }) => entry.id), ['mandu']);
  assert.deepEqual(library.sides(['제육볶음', '돈까스'], library.pick(['제육볶음'])!, 0), []);
});

test('what a meal is known for comes first, not what the menu lists first', async () => {
  const library = await bundledFoodLibrary();
  const line = (menu: string) => {
    const items = menu.split(' | '), main = library.pick(items)!;
    return [main, ...library.sides(items, main, 2)].map(({ item }) => item);
  };
  // Menus the school really served from October to December 2026.
  for (const [menu, expected] of [
    ['유부잔멸치주먹밥 | 우동장국 | 폭립 | 누들크림떡볶이 | 망고샐러드/할라피뇨 | 깍두기 | 모구모구', ['폭립', '누들크림떡볶이', '유부잔멸치주먹밥']],
    ['백미밥 | 감자탕수제비 | 생선까스*타르타르 | 청포묵김가루무침 | 얼갈이나물 | 깍두기 | 요구르트', ['생선까스*타르타르', '감자탕수제비']],
    ['짜장밥 | 계란파국 | 칠리탕수육 | 참치샐러드&소스 | 밥/김치 | 요구르트', ['칠리탕수육', '짜장밥']],
    ['김치볶음밥 | 우동장국 | 함박스테이스&소스 | 푸실리오일파스타 | 황도토마토샐러드 | 깍두기', ['함박스테이스&소스', '김치볶음밥', '푸실리오일파스타']],
    ['백미밥 | 우동장국 | 카레라이스 | 등심돈가스*소스 | 단무지무침 | 배추김치 | 연근흑임자샐러드', ['등심돈가스*소스', '카레라이스']],
    ['밥 | 순한마라탕 | 자장소스 | 왕새우튀김 | 해물볶음우동 | 단무지 | 베리가득요거트', ['순한마라탕', '해물볶음우동', '왕새우튀김']],
    ['백미밥 | 중식오이무침 | 꿔바로우 | 마라탕 | 배추김치 | 단무지', ['마라탕', '꿔바로우']],
    ['백미밥 | 돼지고기김치찌개 | 자반고등어구이 | 곤약감자조림 | 꽈리고추찜 | 깍두기', ['돼지고기김치찌개', '자반고등어구이']],
    ['밥/김치 | 콩나물김칫국 | 생선까스&소스 | 매콤돼지갈비찜 | 열무된장나물', ['매콤돼지갈비찜', '생선까스&소스']],
    ['밥/잡곡밥 | 부대찌개 | 소불고기 | 매콤코다리조림 | 치커리유자청무침 | 포기김치 | 옥수수빵/듀오안', ['소불고기', '부대찌개', '매콤코다리조림']],
    ['찹쌀밥 | 명란떡갈비 | 닭다리반계탕 | 부추겉절이 | 깍두기', ['닭다리반계탕', '명란떡갈비']],
    ['지파이 | 참치생야채비빔밥 | 유부장국 | 보코치니샐러드 | 포기김치', ['참치생야채비빔밥', '지파이']],
    ['백미밥/흑미밥 | 얼큰닭개장 | 삼치구이 | 배추김치', ['얼큰닭개장', '삼치구이']],
    ['백미밥 | 감자된장찌개 | 고등어구이 | 콩나물무침 | 깍두기', ['고등어구이', '감자된장찌개']],
    ['콩나물밥&양념장 | 돈육김치찌개 | 새우튀김&소스 | 오이소박이 | 김치', ['돈육김치찌개', '콩나물밥&양념장', '새우튀김&소스']],
    ['참치마요&구운파래김 | 부대찌개 | 매운감자조림 | 단무지/김치', ['참치마요&구운파래김', '부대찌개']],
    ['백미밥 | 해물된장찌개 | 적어구이 | 비엔나소시지볶음 | 콩자반 | 배추김치', ['비엔나소시지볶음', '적어구이', '해물된장찌개']],
    ['밥/잡곡밥 | 콩나물해장국 | 비엔나케찹볶음 | 메추리알조림 | 포기김치', ['콩나물해장국', '비엔나케찹볶음', '메추리알조림']],
    ['게살덮밥 | 해물짬뽕탕 | 깐풍기 | 배추김치 | 단무지', ['해물짬뽕탕', '깐풍기', '게살덮밥']],
    ['김가루밥 | 미니김치우동 | 모래치킨 | 배추김치 | 양배추케요네즈', ['모래치킨', '미니김치우동']],
    ['밥/잡곡밥 | 북어국 | 스팸구이 | 감자채당근볶음 | 시금치나물 | 포기김치', ['스팸구이']],
    ['백미밥/흑미밥 | 바싹불고기전 | 미니우동 | 꼬치어묵콩나물찜 | 참치무양념조림 | 배추김치', ['바싹불고기전', '미니우동', '꼬치어묵콩나물찜']],
    ['밥/잡곡밥 | 떡국 | 훈제오리볶음 | 감자채볶음 | 가오리야채무침 | 포기김치', ['훈제오리볶음', '떡국']],
    ['밥/김치 | 셀프토스트/계란후라이 | 순두부찌개 | 콩나물무침', ['순두부찌개']],
    ['우유or두유/시리얼 | 셀프토스트&버터/딸기잼 | 계란후라이 | 야채샐러드&소스 | 바나나', ['셀프토스트&버터/딸기잼']],
    ['케이준치킨&햄샌드위치 | 얼라이브쥬스', ['케이준치킨&햄샌드위치']],
    ['백미밥 | 참치미역국 | 돼지김치두루치기 | 콩나물무침 | 깍두기 | 양배추샐러드', ['돼지김치두루치기']],
    ['백미밥/흑미밥 | 조갯살미역국 | 큐브스테이크 | 궁중잡채 | 양상추샐러드*딸기D | 배추김치 | 꿀호떡브릘레', ['큐브스테이크', '궁중잡채']],
    ['밥/잡곡밥 | 옥수수스프 | 돈까스 | 콩나물쫄면무침 | 새우레몬샐러드 | 할라피뇨/깍두기 | 딸기요거트찹쌀떡', ['돈까스', '콩나물쫄면무침']],
  ] as const) assert.deepEqual(line(menu), expected, menu);
  assert.equal(library.pick(['케이준치킨&햄샌드위치'])!.entry.name, '햄치즈샌드위치', 'what stands before the & is the filling');
  assert.deepEqual(['닭갈비 | 제육볶음', '제육볶음 | 닭갈비'].map(menu => line(menu)[0]), ['닭갈비', '제육볶음'], 'the menu decides between equals');
  assert.equal(library.pick(['계란말이', '스테이크소스'])!.item, '계란말이', 'a sauce is no dish');
});

test('a dish nobody listed is ranked by its name, so a new menu is not passed over for a lesser one with a picture', () => {
  for (const [name, rank] of [
    ['한우마라짬뽕', DISH_RANK.feastSoup], ['얼큰한우국밥', DISH_RANK.feastSoup], ['우거지뼈해장국', DISH_RANK.feastSoup], ['흑마늘오리백불고기', DISH_RANK.meat], ['돈목살묵은지두루치기', DISH_RANK.meat], ['트러플돈까스', DISH_RANK.fried],
    ['명란크림파스타', DISH_RANK.bowl], ['차돌순두부짜글이', DISH_RANK.stew], ['유자삼치구이', DISH_RANK.fish],
    // An ingredient alone makes no main dish, and neither does what is only served with one.
    ['오징어젓갈', undefined], ['치킨무', undefined], ['컵라면', undefined], ['강황밥', undefined], ['차돌된장국', undefined], ['닭가슴살샐러드', undefined], ['소고기계란장조림', undefined], ['갈비만두찜', undefined], ['느타리버섯볶음', undefined],
  ] as const) assert.equal(guessRank(name), rank, name);
  for (const [name, role, rank] of [
    ['파닭', 'main', DISH_RANK.fried], ['비프스튜', 'main', DISH_RANK.stew], ['장떡', 'main', DISH_RANK.snack], ['김떡순', 'main', DISH_RANK.tteokbokki], ['닭꼬치', 'main', DISH_RANK.bites], ['순살감자탕', 'main', DISH_RANK.feastSoup], ['닭볶음탕', 'main', DISH_RANK.meat], ['차돌된장찌개', 'soup', DISH_RANK.soybeanStew], ['동태알탕', 'main', DISH_RANK.stew],
    ['호박전', 'side', DISH_RANK.hearty], ['해쉬브라운', 'side', DISH_RANK.hearty], ['스크램블에그', 'side', DISH_RANK.hearty], ['도넛', 'side', DISH_RANK.light], ['닭가슴살샐러드', 'side', DISH_RANK.light],
  ] as const) assert.equal(dishRank(name, name, role), rank, name);
  // The library has a picture for the stew only; without the name rule it became the main dish.
  const small = createFoodLibrary([
    libraryEntry('jeyuk', '제육볶음'), { ...libraryEntry('jjigae', '부대찌개'), role: 'soup' }, { ...libraryEntry('potato', '감자조림'), role: 'side' }, { ...libraryEntry('beef-soup', '쇠고기국'), role: 'soup' },
  ], libraryPicture);
  assert.equal(small.newcomer(['백미밥', '부대찌개', '흑마늘오리백불고기&쌈채소', '깍두기']), '흑마늘오리백불고기');
  assert.equal(small.newcomer(['백미밥', '제육볶음', '흑마늘오리백불고기']), undefined, 'an equal dish with a picture is as good, and free');
  assert.equal(small.newcomer(['백미밥', '제육볶음', '유자삼치구이']), undefined);
  assert.equal(small.newcomer(['백미밥', '미역국', '느타리버섯볶음', '배추김치']), undefined);
  // A listed name inside a longer one is not borrowed when the whole name says something better.
  assert.equal(small.match('알감자조림')?.id, 'potato');
  assert.equal(small.match('고등어감자조림'), undefined);
  assert.equal(small.match('얼큰쇠고기국밥'), undefined);
  assert.equal(small.newcomer(['고등어감자조림', '감자조림']), '고등어감자조림');
  // What follows a listed dish has to be food too. Otherwise the name settles nothing: it is asked about, not refused.
  for (const name of ['제육볶음덮밥', '제육볶음정식', '감자조림무침']) assert.ok(small.match(name), name);
  for (const name of ['제육볶음 아저씨', '제육볶음 결승전', '제육볶음 먹는 날', '제육볶음한마리']) {
    assert.deepEqual([small.match(name), small.borrow(name)?.id, small.newcomer(['백미밥', name])], [undefined, 'jeyuk', name], name);
  }
  assert.deepEqual([small.borrow('제육볶음'), small.borrow('고등어감자조림'), small.borrow('제육볶음소스')], [undefined, undefined, undefined], 'nothing to borrow for a name that is settled');
});

test('a new main dish goes to the AI alone; when that fails, the best dish with a picture stands in', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'story-art-new-')), base = await plainBase();
  const data = storyDesignData('badaro');
  for (const section of data.sections) section.items = section.key === 'dinner' ? ['백미밥', '김치찌개', '흑마늘오리백불고기&쌈', '깍두기'] : ['백미밥', '제육볶음', '깍두기'];
  const library = libraryOf(libraryEntry('jeyuk', '제육볶음'), { ...libraryEntry('jjigae', '김치찌개'), role: 'soup' }, libraryEntry('ori', '오리불고기'));
  const asked: Record<string, string[]>[] = [], painted: string[] = [];
  const ai = (link: string) => ({ isFood: eats, select: async (menus: Record<string, string[]>) => {
    asked.push(menus);
    return Object.fromEntries(Object.entries(menus).map(([meal, items]) => [meal, { item: items[0], dish: 'Duck bulgogi', description: 'Soy-marinated duck with onions', library: link }]));
  } });
  const painter = (skip: boolean): FoodPainter => ({ async paint(dish) {
    painted.push(dish.item);
    return skip ? { skipped: 'image-budget' } : { picture: await cutLibraryPicture(await generatedPlate()), entry: libraryEntry('g-ori', dish.item), cost: .037 };
  } });
  const dinner = (report: StoryArtReport) => report.selected!.find(dish => dish.meal === 'dinner')!;
  const run = (options: Partial<Parameters<typeof createStoryArt>[0]>, name: string) => createStoryArt({ mode: 'generate', cacheDir: join(cacheDir, name), library, ...options }).decorate(data, layout, base);
  try {
    const linked = (await run({ ai: ai('ori'), painter: painter(false) }, 'linked')).report;
    assert.deepEqual(asked, [{ dinner: ['흑마늘오리백불고기'] }], 'only the new dish is asked about');
    assert.deepEqual([dinner(linked).source, dinner(linked).sides, painted], ['library:ori', [{ item: '김치찌개', source: 'library:jjigae' }], []], 'the same dish by another name costs nothing');

    const drawn = (await run({ ai: ai('none'), painter: painter(false) }, 'drawn')).report;
    assert.deepEqual([dinner(drawn).source, painted, drawn.imageCost], ['generated', ['흑마늘오리백불고기'], .037]);

    for (const [name, options, reason] of [
      ['budget', { ai: ai('none'), painter: painter(true) }, 'image-budget'],
      ['down', { ai: { isFood: eats, select: async () => { throw new Error('AI down'); } }, painter: painter(false) }, 'image-failed'],
    ] as const) {
      const { report } = await run(options, name);
      assert.deepEqual([dinner(report).item, dinner(report).source], ['김치찌개', 'library:jjigae'], name);
      assert.deepEqual(report.missing, [{ meal: 'dinner', items: ['흑마늘오리백불고기'], reason, standIn: '김치찌개' }], name);
      assert.ok(!report.mascot, 'the meal is not left to 해양이');
    }
    const preview = (await createStoryArt({ mode: 'library', library }).decorate(data, layout, base)).report;
    assert.deepEqual([dinner(preview).item, preview.missing], ['김치찌개', undefined], 'without AI the library decides alone');
  } finally { await rm(cacheDir, { recursive: true, force: true }); }
});

test('an event nobody listed gets neither a picture nor 해양이, and is asked about only once', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'story-art-event-')), base = await plainBase();
  const asked: string[] = [], drawn: string[] = [];
  const ai = {
    isFood: async (text: string) => { asked.push(text); return !['해오름제', '봉사활동', '호국문예', '돈까스 아저씨'].includes(text); },
    select: async (menus: Record<string, string[]>) => choose(menus),
  };
  const painter: FoodPainter = { async paint(dish) {
    drawn.push(dish.item);
    return { picture: await cutLibraryPicture(await generatedPlate()), entry: libraryEntry('g-new', dish.item), cost: .037 };
  } };
  const library = libraryOf(libraryEntry('jeyuk', '제육볶음'));
  const run = (dinner: string[], lunch = ['백미밥', '제육볶음'], more: Partial<Parameters<typeof createStoryArt>[0]> = {}) => {
    const data = storyDesignData('badaro');
    for (const section of data.sections) section.items = section.key === 'dinner' ? dinner : section.key === 'lunch' ? lunch : [];
    return createStoryArt({ mode: 'generate', cacheDir, library, ai, painter, ...more }).decorate(data, layout, base);
  };
  try {
    const event = (await run(['해오름제'])).report;
    assert.deepEqual([asked, drawn, event.selectionCalls], [['해오름제'], [], 0], 'a dish with a picture is not asked about');
    assert.deepEqual([event.selected!.map(dish => dish.item), event.notFood, event.missing], [['제육볶음'], [{ meal: 'dinner', items: ['해오름제'] }], undefined]);
    assert.equal(event.mascot, undefined, 'no 해양이 stands beside an event');
    await run(['해오름제']);
    assert.equal(asked.length, 1, 'the answer is kept');

    const both = (await run(['해오름제', '빠에야'])).report;
    assert.deepEqual([drawn, both.selected!.map(dish => dish.item), both.notFood], [['빠에야'], ['제육볶음', '빠에야'], [{ meal: 'dinner', items: ['해오름제'] }]],
      'a new dish beside an event is still drawn, and the name left out is reported');
    const only = (await run(['해오름제'], ['해오름제'])).report;
    assert.deepEqual([only.status, only.reason], ['skipped', 'no-menu'], 'a Story without any food stays plain');
    // 봉사활동 ends like 규동, so it is taken for the new main dish first.
    drawn.length = 0;
    const other = (await run(['봉사활동', '빠에야'])).report;
    assert.deepEqual([drawn, other.selected!.at(-1)!.item, other.notFood], [['빠에야'], '빠에야', [{ meal: 'dinner', items: ['봉사활동'] }]], 'the other lines get their turn');
    const beside = (await run(['봉사활동', '새우튀김'], undefined, { library: libraryOf(libraryEntry('jeyuk', '제육볶음'), libraryEntry('shrimp', '새우튀김')) })).report;
    assert.deepEqual([beside.selected!.at(-1)!.source, beside.missing, beside.notFood], ['library:shrimp', undefined, [{ meal: 'dinner', items: ['봉사활동'] }]], 'the dish with a picture is the main dish after all');

    // A listed dish inside an unknown name lends its picture once the name is known to be food.
    drawn.length = 0;
    const cutlet = libraryOf(libraryEntry('jeyuk', '제육볶음'), libraryEntry('donkatsu', '돈까스'));
    const borrowed = (await run(['돈까스한마리'], undefined, { library: cutlet })).report;
    assert.deepEqual([borrowed.selected!.at(-1)!.source, drawn], ['library:donkatsu', []]);
    const person = (await run(['백미밥', '돈까스 아저씨'], undefined, { library: cutlet })).report;
    assert.deepEqual([person.selected!.length, person.notFood], [1, [{ meal: 'dinner', items: ['돈까스 아저씨'] }]], 'plain rice is neither asked about nor drawn');

    const down = (await run(['호국문예'], undefined, { ai: { ...ai, isFood: async () => { throw new Error('AI down'); } } })).report;
    assert.deepEqual([down.selected!.map(dish => dish.item), down.missing!.map(dish => dish.reason), drawn.includes('호국문예')], [['제육볶음'], ['image-failed'], false], 'nothing is drawn unchecked');
  } finally { await rm(cacheDir, { recursive: true, force: true }); }
});

test('side dishes come with the main dish of a meal, only from the library, and not in corners that sell versions of one dish', async () => {
  const data = storyDesignData('badaro'), base = await plainBase();
  for (const section of data.sections) section.items = section.key === 'dinner' ? ['백미밥', '갈비', '우동', '군만두'] : ['백미밥', '제육볶음', '돈까스', '우동'];
  const entries = [libraryEntry('jeyuk', '제육볶음'), libraryEntry('donkatsu', '돈까스'), libraryEntry('udon', '우동')];
  const run = (sides?: number) => createStoryArt({ mode: 'library', library: libraryOf(...entries), ...(sides === undefined ? {} : { sides }) }).decorate(data, layout, base);
  const { report, image } = await run();
  const lunch = report.selected!.find(dish => dish.meal === 'lunch')!;
  assert.deepEqual([lunch.item, lunch.sides], ['제육볶음', [{ item: '돈까스', source: 'library:donkatsu' }, { item: '우동', source: 'library:udon' }]]);
  assert.equal(report.placement!.sides!.lunch!.length, 2);
  assert.equal(report.missing, undefined, 'a side dish without a picture is not a gap to fill');
  const wave = report.wave!.spot.visible;
  for (const plate of Object.values(report.placement!.sides!).flat()) {
    const x = Math.max(wave.x, Math.min(plate.x + plate.width / 2, wave.x + wave.width)), y = Math.max(wave.y, Math.min(plate.y + plate.height / 2, wave.y + wave.height));
    assert.ok(((x - plate.x - plate.width / 2) / (plate.width / 2)) ** 2 + ((y - plate.y - plate.height / 2) / (plate.height / 2)) ** 2 >= 1, '해양이 keeps off the side plates');
  }
  assert.equal((await run(1)).report.placement!.sides!.lunch!.length, 1);
  const none = await run(0);
  assert.equal(none.report.placement!.sides, undefined);
  assert.ok(none.report.selected!.every(dish => !dish.sides) && !none.image!.equals(image!));

  const snack = storyDesignData('snack');
  for (const section of snack.sections) section.items = ['제육볶음', '돈까스', '우동'];
  const corners = await createStoryArt({ mode: 'library', library: libraryOf(...entries) }).decorate(snack, cornerLayout, base);
  assert.deepEqual(Object.keys(corners.report.placement!.sides!).sort(), ['set-meal', 'snack']);
});

test('snack-bar corners the library has are pictured without AI, even offline', async () => {
  const data = storyDesignData('snack');
  for (const section of data.sections) {
    if (section.key === 'ramen') section.items = ['돈코츠라멘+공깃밥'];
    if (section.key === 'snack') section.items = ['마제덮밥'];
  }
  const library = libraryOf(libraryEntry('tonkotsu-ramen', '돈코츠라멘'), libraryEntry('maze-soba', '마제소바', '마제덮밥'));
  for (const mode of ['library', 'cache'] as const) {
    const result = await createStoryArt({ mode, ai: { isFood: refuse, select: refuse }, library, cacheDir: join(tmpdir(), 'story-art-no-cache') }).decorate(data, cornerLayout, await plainBase());
    assert.equal(result.report.status, 'applied', mode);
    assert.equal(result.report.selectionCalls + result.report.imageCalls, 0);
    assert.deepEqual(result.report.selected!.map(dish => `${dish.meal}:${dish.source}`), ['ramen:library:tonkotsu-ramen', 'snack:library:maze-soba']);
  }
});

test('with Workers AI enabled, library pictures come first and a model link counts only for a real picture', async () => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'story-art-library-'));
  const offered: (string[] | undefined)[] = [];
  let link = 'ghost';
  const ai = {
    isFood: eats,
    select: async (menus: Record<string, string[]>, library?: readonly { id: string }[]) => {
      offered.push(library?.map(entry => entry.id));
      const answer = choose(menus) as Record<string, Record<string, string>>;
      if (answer.dinner) answer.dinner.library = link;
      return answer;
    },
  };
  const base = await plainBase();
  try {
    const data = lunchAndDinner('dormitory'), menus = artMenus(data);
    const stew = libraryEntry('stew', `${menus.lunch![0]!}&소스`), ribs = libraryEntry('ribs', '식단에없는이름');
    const first = await createStoryArt({ mode: 'generate', cacheDir, ai, library: libraryOf(stew) }).decorate(data, layout, base);
    assert.equal(first.report.status, 'applied');
    assert.deepEqual(first.report.selected!.map(dish => dish.source), ['library:stew'], 'an unknown id is not a picture');
    assert.deepEqual(first.report.missing!.map(dish => [dish.meal, dish.reason]), [['dinner', 'not-in-library']], 'without a painter nothing is drawn');
    assert.deepEqual(offered, [['stew']]);
    link = 'ribs';
    const linked = await createStoryArt({ mode: 'generate', cacheDir, ai, library: libraryOf(stew, ribs) }).decorate(data, layout, base);
    assert.deepEqual(linked.report.selected!.map(dish => dish.source), ['library:stew', 'library:ribs']);
    assert.equal(linked.report.selectionCalls, 1, 'a new picture links the cached selection again');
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
  const ai = { isFood: eats, select: async (menus: Record<string, string[]>) => choose(menus) };
  const painted: string[] = [];
  const painter = (skip: boolean): FoodPainter => ({
    async paint(dish) {
      painted.push(dish.item);
      if (skip) return { skipped: 'image-budget' };
      return { picture: await cutLibraryPicture(await generatedPlate()), entry: libraryEntry('g-drawn', dish.item), cost: 0.035 };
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

    const down = { isFood: eats, select: async () => { throw new CloudflareAiError('Workers AI down', { status: 503 } as never); } };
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

test('a dish rule hides a picture, lends another one, names the main dish or vouches that a name is food', async () => {
  const base = await plainBase(), data = storyDesignData('badaro');
  for (const section of data.sections) section.items = section.key === 'dinner' ? ['백미밥', '제육볶음', '김치찌개', '궁보계정'] : ['백미밥', '별밤마실'];
  const library = libraryOf(libraryEntry('jeyuk', '제육볶음'), { ...libraryEntry('jjigae', '김치찌개'), role: 'soup' });
  const dinner = async (dishes: Record<string, string>) => (await createStoryArt({ mode: 'library', library, dishes }).decorate(data, layout, base)).report;
  const shown = (report: StoryArtReport) => { const dish = report.selected?.find(({ meal }) => meal === 'dinner'); return dish && [dish.source, ...(dish.sides ?? []).map(({ source }) => source)]; };
  assert.deepEqual(shown(await dinner({})), ['library:jeyuk', 'library:jjigae']);
  assert.deepEqual(shown(await dinner({ 제육볶음: 'hide' })), ['library:jjigae']);
  assert.deepEqual(shown(await dinner({ 김치찌개: 'main' })), ['library:jjigae', 'library:jeyuk']);
  assert.deepEqual(shown(await dinner({ 제육볶음: 'hide', 김치찌개: 'hide', 궁보계정: 'as:제육볶음' })), ['library:jeyuk']);
  const hidden = await dinner({ 별밤마실: 'hide', 백미밥: 'hide' });
  assert.deepEqual(hidden.missing, undefined, 'a meal of which nothing is left asks for no picture');
  const asked: string[] = [];
  const cacheDir = await mkdtemp(join(tmpdir(), 'story-art-rules-'));
  try {
    const ai = { isFood: async (item: string) => { asked.push(item); return false; }, select: async (menus: Record<string, string[]>) => Object.fromEntries(Object.entries(menus).map(([meal, items]) => [meal, { item: items[0], description: 'Kung Pao chicken', library: 'jeyuk' }])) };
    const { report } = await createStoryArt({ mode: 'generate', cacheDir, library, ai, dishes: { 궁보계정: 'main' } }).decorate(data, layout, base);
    assert.ok(!asked.includes('궁보계정') && asked.includes('별밤마실'), 'the operator\'s word is not asked about again');
    assert.equal(report.selected!.find(({ meal }) => meal === 'dinner')!.item, '궁보계정');
  } finally { await rm(cacheDir, { recursive: true, force: true }); }
});
