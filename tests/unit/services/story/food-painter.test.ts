import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { GeminiCreditError, GeminiImageError, GeminiSpendCapError, type FoodImageClient } from '../../../../src/clients/google/food-image.js';
import type { FoodPictureStore, MonthlySpend, StoredFood } from '../../../../src/clients/supabase/food-store.js';
import { baseName, createFoodPainter, foodPhotoPrompt } from '../../../../src/services/story/food-painter.js';
import { paintingLine } from '../../../../src/services/story/summary.js';
import type { SelectedDish } from '../../../../src/renderer/art/decorate.js';

// A dish photographed on the magenta backdrop, as the prompt asks for.
const photo = () => sharp(Buffer.from('<svg width="512" height="512"><rect width="512" height="512" fill="#ff00ff"/><ellipse cx="256" cy="256" rx="200" ry="150" fill="white"/><ellipse cx="256" cy="250" rx="110" ry="70" fill="#c0562a"/></svg>')).png().toBuffer();

function fakeStore(spent = 0) {
  const foods: StoredFood[] = [], pictures = new Map<string, Buffer>();
  let month: MonthlySpend = { month: '2026-12', usd: spent, images: 0 };
  const store: FoodPictureStore = {
    list: async () => foods,
    read: async id => pictures.get(id)!,
    add: async (food, picture) => { foods.push(food); pictures.set(food.id, picture); },
    replace: async () => { throw new Error('a nightly run replaces nothing'); }, restore: async () => undefined,
    spend: async key => ({ ...month, month: key }),
    addSpend: async (key, usd, images) => (month = { month: key, usd: month.usd + usd, images: month.images + images }),
  };
  return { store, foods };
}
const dish = (item: string, meal: SelectedDish['meal'] = 'lunch'): SelectedDish => ({ meal, item, dish: 'Udon', description: 'Wheat noodles in clear broth' });
const now = () => new Date('2026-12-11T13:00:00Z');

test('a dish is drawn once, cut out, kept, and charged once even when two Stories show it', async () => {
  let calls = 0;
  const client: FoodImageClient = { draw: async () => { calls++; return { image: await photo(), mimeType: 'image/png', usage: { inputTokens: 100, textTokens: 100, imageTokens: 1120 }, cost: 0.035 }; } };
  const { store, foods } = fakeStore(0.5);
  const painter = createFoodPainter(client, store, { perRun: 4, monthlyBudget: 3 }, now);
  const [first, second] = await Promise.all([painter.paint(dish('우동장국(국내산)')), painter.paint(dish('우동장국', 'dinner'))]);
  assert.equal(calls, 1);
  assert.ok(!('skipped' in first) && !('skipped' in second));
  assert.equal(first.cost, 0.035); assert.equal(second.cost, 0);
  assert.equal(foods.length, 1);
  assert.equal(foods[0]!.name, '우동장국'); assert.deepEqual(foods[0]!.names, ['우동장국']);
  assert.equal(foods[0]!.role, 'soup');
  assert.match(foods[0]!.id, /^g-[\da-f]{10}$/);
  const { width, height } = await sharp(first.picture).metadata();
  const corner = await sharp(first.picture).ensureAlpha().extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
  assert.ok(width! <= 640 && height! < width!, 'trimmed to the plate');
  assert.equal(corner[3], 0, 'the backdrop is gone');
  const summary = painter.summary();
  assert.deepEqual({ images: summary.images, usd: summary.usd, month: summary.month }, { images: 1, usd: 0.035, month: { month: '2026-12', usd: 0.535, images: 1 } });
  assert.match(paintingLine(summary), /이번 실행 1장 \$0\.0350, 이번 달 \$0\.5350 \/ 예산 \$3\.0000 \(잔액 \$2\.4650\)/);

  // A later run that misses the library lookup reuses the kept picture instead of paying again.
  const later = createFoodPainter(client, store, { perRun: 4, monthlyBudget: 3 }, now);
  const again = await later.paint(dish('우동장국'));
  assert.ok(!('skipped' in again));
  assert.equal(again.cost, 0); assert.equal(calls, 1);
  assert.equal(again.entry.id, foods[0]!.id);
});

test('the run limit, the monthly budget and Google\'s spend cap each stop drawing without failing the Story', async () => {
  const client: FoodImageClient = { draw: async () => ({ image: await photo(), mimeType: 'image/png', usage: { inputTokens: 0, textTokens: 0, imageTokens: 1120 }, cost: 0.0336 }) };
  const perRun = createFoodPainter(client, fakeStore().store, { perRun: 1, monthlyBudget: 3 }, now);
  assert.ok(!('skipped' in await perRun.paint(dish('짜장면'))));
  assert.deepEqual(await perRun.paint(dish('짬뽕')), { skipped: 'image-budget' });
  assert.equal(perRun.summary().stopped, 'per-run');

  let drawn = 0;
  const counting: FoodImageClient = { draw: async () => { drawn++; return client.draw(''); } };
  const budget = createFoodPainter(counting, fakeStore(2.98).store, { perRun: 4, monthlyBudget: 3 }, now);
  assert.deepEqual(await budget.paint(dish('짜장면')), { skipped: 'image-budget' });
  assert.equal(drawn, 0, 'nothing is requested once the month would go over budget');
  const costly = createFoodPainter(counting, fakeStore(2.9).store, { perRun: 4, monthlyBudget: 3, pictureUsd: async () => 0.14 }, now);
  assert.deepEqual(await costly.paint(dish('짜장면')), { skipped: 'image-budget' }, 'a costlier model reaches the budget sooner');
  assert.equal(drawn, 0);
  assert.match(paintingLine(budget.summary()), /잔액 \$0\.0200\) — 월 예산을 넘지 않도록 멈췄습니다/);

  const capped = createFoodPainter({ draw: async () => { throw new GeminiSpendCapError('cap'); } }, fakeStore().store, { perRun: 4, monthlyBudget: 3 }, now);
  assert.deepEqual(await capped.paint(dish('짜장면')), { skipped: 'image-budget' });
  assert.equal(capped.summary().stopped, 'spend-cap');
  const empty = createFoodPainter({ draw: async () => { throw new GeminiCreditError('depleted'); } }, fakeStore().store, { perRun: 4, monthlyBudget: 3 }, now);
  assert.deepEqual(await empty.paint(dish('짜장면')), { skipped: 'image-budget' });
  assert.equal(empty.summary().stopped, 'no-credit');
});

test('an answer without a picture is charged, so it counts towards the month', async () => {
  const kept = fakeStore(1);
  const blocked = createFoodPainter({ draw: async () => { throw new GeminiImageError('SAFETY', 200, 0.01); } }, kept.store, { perRun: 4, monthlyBudget: 3 }, now);
  await assert.rejects(blocked.paint(dish('짜장면')), /SAFETY/);
  const { usd, images, month } = blocked.summary();
  assert.deepEqual([usd, images, month?.usd, month?.images], [0.01, 0, 1.01, 0]);
});

test('the prompt asks for the library\'s magenta studio photo of the named dish', () => {
  const prompt = foodPhotoPrompt(dish('돈까스&소스'));
  assert.match(prompt, /음식: 돈까스 \(Udon: Wheat noodles in clear broth\)/);
  assert.match(prompt, /마젠타\(#FF00FF\)/);
  assert.equal(baseName(' 부대찌개라면+공깃밥 '), '부대찌개라면');
});
