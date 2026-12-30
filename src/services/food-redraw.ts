import { GeminiCreditError, GeminiImageError, GeminiSpendCapError, type FoodImageClient } from '../clients/google/food-image.js';
import type { FoodPictureStore, MonthlySpend } from '../clients/supabase/food-store.js';
import { toWon, wonText } from '../domain/drawing-cost.js';
import { libraryPicture } from '../renderer/art/image-processing.js';
import { foodPhotoPrompt, seoulMonth } from './story/food-painter.js';

export interface Redrawn { name: string; picture: Buffer; cost?: number; month?: MonthlySpend }

/**
 * Draws a dish again because the operator did not like its picture. It is held to the same monthly budget as the nightly
 * runs, and what Google charges is written down even when the answer cannot be used.
 */
export async function redrawFood(id: string, store: FoodPictureStore, client: FoodImageClient,
  { monthlyBudget, pictureUsd }: { monthlyBudget: number; pictureUsd: () => Promise<number> }, now: () => Date = () => new Date()): Promise<Redrawn> {
  const food = (await store.list()).find(entry => entry.id === id);
  if (!food) throw new Error('이 그림은 이제 쓰지 않습니다.');
  const month = seoulMonth(now()), spent = await store.spend(month);
  if (spent.usd + await pictureUsd() > monthlyBudget) throw new Error(`이번 달 그림 예산(${wonText(toWon(monthlyBudget))})이 모자랍니다. 그림 화면에서 월 예산을 올리면 그릴 수 있습니다.`);
  let drawn;
  try { drawn = await client.draw(foodPhotoPrompt({ meal: 'lunch', item: food.name, dish: '', description: food.looks === food.name ? '' : food.looks })); }
  catch (error) {
    if (error instanceof GeminiImageError && error.cost) await store.addSpend(month, error.cost, 0);
    if (error instanceof GeminiCreditError) throw new Error('Gemini 선불 잔고가 없습니다. AI Studio에서 충전하면 다시 그릴 수 있습니다.', { cause: error });
    if (error instanceof GeminiSpendCapError) throw new Error('AI Studio의 월 지출 한도에 닿았습니다. 한도를 올리거나 다음 달에 다시 그려 주세요.', { cause: error });
    throw error;
  }
  // Paid for, so counted even if the cut-out below rejects the picture.
  const total = await store.addSpend(month, drawn.cost, 1);
  const picture = await libraryPicture(drawn.image);
  await store.replace(id, picture);
  return { name: food.name, picture, cost: drawn.cost, month: total };
}

/** Takes the picture before the last one back. */
export async function restoreFood(id: string, store: FoodPictureStore): Promise<Redrawn> {
  const food = (await store.list()).find(entry => entry.id === id);
  if (!food) throw new Error('이 그림은 이제 쓰지 않습니다.');
  const picture = await store.restore(id);
  if (!picture) throw new Error('이전 그림이 없습니다. 다시 그린 적이 있는 그림만 되돌릴 수 있습니다.');
  return { name: food.name, picture };
}
