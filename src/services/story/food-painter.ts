import { createHash } from 'node:crypto';
import { GeminiCreditError, GeminiImageError, GeminiSpendCapError, type FoodImageClient } from '../../clients/google/food-image.js';
import type { FoodPictureStore, MonthlySpend, StoredFood } from '../../clients/supabase/food-store.js';
import { DEFAULT_PICTURE_MODEL, picturePrice } from '../../domain/picture-model.js';
import type { FoodPainter, SelectedDish } from '../../renderer/art/decorate.js';
import { menuKey } from '../../renderer/art/food-library.js';
import { libraryPicture } from '../../renderer/art/image-processing.js';

export interface PainterLimits {
  /** Pictures one run may draw; unset in production, where the monthly budget is the only limit. */
  perRun: number;
  /** Computed USD the month may spend; Google's own spend cap stops requests beyond the project limit too. */
  monthlyBudget: number;
  /** What the next picture is expected to cost in USD; without it, what the default model takes. */
  pictureUsd?: () => Promise<number>;
}
export interface PainterSummary {
  images: number; usd: number; month?: MonthlySpend; budget: number; stopped?: 'per-run' | 'monthly-budget' | 'spend-cap' | 'no-credit';
  /** Each dish this run paid for, in the order it was drawn. */
  drawn: { name: string; usd: number }[];
}
export interface RunPainter extends FoodPainter { summary(): PainterSummary }

/** The same Korean photo brief the bundled library was made with, so drawn and bundled plates match. */
export function foodPhotoPrompt(dish: SelectedDish): string {
  const name = baseName(dish.item);
  const about = [dish.dish, dish.description].filter(Boolean).join(': ').slice(0, 400);
  return `음식 사진을 한 장 만들어 줘. 음식: ${name}${about ? ` (${about})` : ''}. 조건: 한국 대학 구내식당에서 실제로 나오는 모습, 실제 사진처럼, 접시나 그릇 하나만, 45도 위에서 본 구도, 고른 스튜디오 조명, 정사각형 1:1, 접시 전체가 잘리지 않고 가운데에 오고 사방에 여백. 배경은 그림자와 반사가 없는 완전한 단색 마젠타(#FF00FF). 수저, 반찬, 밥, 받침, 식탁, 손, 글자는 넣지 마.`;
}

/** "우동장국(국내산)" and "돈까스&소스" are filed under the dish itself. */
export const baseName = (item: string) => (item.normalize('NFC').split(/[&*+/(]/u)[0] ?? item).trim();

export const seoulMonth = (date: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit' }).format(date);

export function createFoodPainter(client: FoodImageClient, store: FoodPictureStore, limits: PainterLimits,
  now: () => Date = () => new Date()): RunPainter {
  const drawn = new Map<string, ReturnType<FoodPainter['paint']>>();
  const summary: PainterSummary = { images: 0, usd: 0, budget: limits.monthlyBudget, drawn: [] };
  let month: Promise<MonthlySpend> | undefined;
  let kept: Promise<Map<string, StoredFood>> | undefined;
  // One dish at a time across the whole run, so every limit is checked against what was really spent.
  let queue: Promise<unknown> = Promise.resolve();

  const draw = async (dish: SelectedDish) => {
    const name = baseName(dish.item);
    const id = `g-${createHash('sha256').update(menuKey(name)).digest('hex').slice(0, 10)}`;
    // A name the library lookup misses (too short to find inside a longer menu line) is still drawn only once.
    kept ??= store.list().then(list => new Map(list.map(food => [food.id, food])));
    const stored = (await kept).get(id);
    if (stored) {
      const entry = { id, name: stored.name, looks: stored.looks, names: stored.names, source: stored.source, ...(stored.role ? { role: stored.role } : {}) };
      return { picture: await store.read(id), entry, cost: 0 };
    }
    if (summary.stopped) return { skipped: 'image-budget' as const };
    if (summary.images >= limits.perRun) { summary.stopped = 'per-run'; return { skipped: 'image-budget' as const }; }
    const key = seoulMonth(now());
    month ??= store.spend(key);
    const spent = await month;
    if (spent.usd + (await limits.pictureUsd?.() ?? picturePrice(DEFAULT_PICTURE_MODEL).usd) > limits.monthlyBudget) {
      summary.month = spent; summary.stopped = 'monthly-budget';
      return { skipped: 'image-budget' as const };
    }
    let picture;
    try { picture = await client.draw(foodPhotoPrompt(dish)); }
    catch (error) {
      if (error instanceof GeminiSpendCapError) { summary.stopped = 'spend-cap'; return { skipped: 'image-budget' as const }; }
      if (error instanceof GeminiCreditError) { summary.stopped = 'no-credit'; return { skipped: 'image-budget' as const }; }
      if (error instanceof GeminiImageError && error.cost) {
        summary.usd += error.cost;
        month = store.addSpend(key, error.cost, 0);
        summary.month = await month;
      }
      throw error;
    }
    summary.images++;
    summary.usd += picture.cost;
    summary.drawn.push({ name, usd: picture.cost });
    // Paid for, so counted even if the cut-out below rejects the picture.
    month = store.addSpend(key, picture.cost, 1);
    summary.month = await month;
    const cut = await libraryPicture(picture.image);
    const soup = /국$/u.test(menuKey(name)) && !/(국수|국밥)$/u.test(menuKey(name));
    const entry: StoredFood = {
      id,
      name, looks: (dish.description || name).slice(0, 300), names: [name], source: 'gemini-api',
      ...(soup ? { role: 'soup' as const } : {}), cost: picture.cost, created: now().toISOString(),
    };
    await store.add(entry, cut);
    return { picture: cut, entry, cost: picture.cost };
  };

  return {
    paint(dish) {
      const key = menuKey(baseName(dish.item));
      let result = drawn.get(key);
      const first = !result;
      if (!result) {
        result = queue.then(() => draw(dish));
        queue = result.catch(() => undefined);
        drawn.set(key, result);
        // A failure is not remembered, so the next Story of the run may try the dish again.
        result.then(value => { if ('skipped' in value) drawn.delete(key); }, () => drawn.delete(key));
      }
      // The same dish on a second Story of the run reuses the picture without paying again.
      return first ? result : result.then(value => 'skipped' in value ? value : { ...value, cost: 0 });
    },
    summary: () => ({ ...summary, drawn: [...summary.drawn] }),
  };
}
