import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharp from 'sharp';
import { GeminiCreditError, GeminiImageError, type FoodImageClient } from '../../../src/clients/google/food-image.js';
import type { FoodPictureStore, StoredFood } from '../../../src/clients/supabase/food-store.js';
import { redrawFood, restoreFood } from '../../../src/services/food-redraw.js';

const ID = 'g-dcf82d5dfa', food: StoredFood = { id: ID, name: '순대전골', looks: 'Spicy blood sausage stew', names: ['순대전골'], source: 'gemini-api', cost: 0.0375, created: '2026-12-22T13:05:00Z' };
const photo = (fill = '#ff00ff') => sharp(Buffer.from(`<svg width="512" height="512"><rect width="512" height="512" fill="${fill}"/><ellipse cx="256" cy="256" rx="200" ry="150" fill="white"/></svg>`)).png().toBuffer();
function world(spent = 0) {
  const state = { picture: Buffer.from('old') as Buffer, previous: undefined as Buffer | undefined, usd: spent, images: 0 }, prompts: string[] = [];
  const store: FoodPictureStore = {
    list: async () => [food], read: async () => state.picture, add: async () => assert.fail('the list stays as it is'),
    replace: async (_, picture) => { state.previous = state.picture; state.picture = picture; },
    restore: async () => { if (!state.previous) return undefined; [state.picture, state.previous] = [state.previous, state.picture]; return state.picture; },
    spend: async month => ({ month, usd: state.usd, images: state.images }),
    addSpend: async (month, usd, images) => { state.usd += usd; state.images += images; return { month, usd: state.usd, images: state.images }; },
  };
  const client = (image: () => Promise<Buffer>): FoodImageClient => ({ draw: async prompt => { prompts.push(prompt); return { image: await image(), mimeType: 'image/png', usage: { inputTokens: 1, textTokens: 1, imageTokens: 1 }, cost: 0.037 }; } });
  return { state, store, client, prompts };
}
const limits = { monthlyBudget: 3, pictureUsd: async () => 0.037 }, now = () => new Date('2026-12-30T10:00:00Z');

test('a dish is drawn again from the same brief, paid for, and the old picture can come back', async () => {
  const { state, store, client, prompts } = world(1);
  const { name, picture, cost, month } = await redrawFood(ID, store, client(photo), limits, now);
  assert.deepEqual([name, cost, month], ['순대전골', 0.037, { month: '2026-12', usd: 1.037, images: 1 }]);
  assert.match(prompts[0]!, /음식: 순대전골 \(Spicy blood sausage stew\)/);
  assert.deepEqual([state.picture, state.previous], [picture, Buffer.from('old')]);
  assert.deepEqual((await restoreFood(ID, store)).picture, Buffer.from('old'));
  assert.deepEqual((await restoreFood(ID, store)).picture, picture, 'a second time swaps them back');
});

test('what stops a drawing is said in words, and the picture in use stays', async () => {
  const poor = world(2.98);
  await assert.rejects(redrawFood(ID, poor.store, poor.client(photo), limits, now), /그림 예산\(4,485원\)이 모자랍니다/);
  assert.equal(poor.prompts.length, 0, 'nothing is asked of Gemini');
  const w = world(), failing = (error: Error): FoodImageClient => ({ draw: async () => { throw error; } });
  await assert.rejects(redrawFood(ID, w.store, failing(new GeminiCreditError('x')), limits, now), /선불 잔고가 없습니다/);
  await assert.rejects(redrawFood(ID, w.store, failing(new GeminiImageError('막힘', 200, 0.01)), limits, now), /막힘/);
  assert.deepEqual([w.state.usd, w.state.images], [0.01, 0], 'an answer without a picture still costs');
  await assert.rejects(redrawFood(ID, w.store, w.client(() => photo('#ffffff')), limits, now), /배경/);
  assert.deepEqual([w.state.images, w.state.picture], [1, Buffer.from('old')], 'paid for, but not used');
  await assert.rejects(redrawFood('g-0000000000', w.store, w.client(photo), limits, now), /이제 쓰지 않습니다/);
  await assert.rejects(restoreFood(ID, w.store), /이전 그림이 없습니다/);
});
