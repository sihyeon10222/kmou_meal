import '../config/env.js';
import { pictureButtons, PICTURE_ID } from '../bot/pictures.js';
import { storageConfig } from '../config/publishing.js';
import { loadSettings } from '../config/settings.js';
import { geminiConfig } from '../clients/google/food-image.js';
import { fetchModelGuide } from '../clients/google/picture-models.js';
import { createFoodPictureStore } from '../clients/supabase/food-store.js';
import { TelegramClient } from '../clients/telegram/client.js';
import { toWon, wonText } from '../domain/drawing-cost.js';
import { BUDGET_VARIABLE, drawingBudget } from '../domain/settings.js';
import { redrawFood, restoreFood } from '../services/food-redraw.js';
import { pictureClient } from '../services/story/execute.js';
import { safeError } from '../utils/safe-error.js';

// Usage: tsx src/commands/redraw.ts redraw|undo <picture id>
// Asked for in the bot. The answer, good or bad, goes to the operator there.
const [action, id = ''] = process.argv.slice(2);
const { TELEGRAM_BOT_TOKEN: token, TELEGRAM_OWNER_ID: owner } = process.env;
const telegram = token?.trim() && owner?.trim() ? new TelegramClient(token.trim()) : undefined;
try {
  if ((action !== 'redraw' && action !== 'undo') || !PICTURE_ID.test(id)) throw new Error('사용법: redraw|undo <그림 id>');
  const config = storageConfig();
  if (!config) throw new Error('Supabase 설정이 없습니다.');
  const store = createFoodPictureStore(config);
  let result;
  if (action === 'undo') result = await restoreFood(id, store);
  else {
    const settings = loadSettings(false), gemini = geminiConfig();
    if (!gemini) throw new Error('GEMINI_API_KEY 설정이 없습니다.');
    const { client, pictureUsd } = pictureClient(gemini.apiKey, settings.art.model, () => fetchModelGuide());
    result = await redrawFood(id, store, client, { monthlyBudget: drawingBudget(settings, process.env[BUDGET_VARIABLE]), pictureUsd });
  }
  const { name, picture, cost, month } = result;
  const text = cost === undefined ? `${name}: 이전 그림으로 바꿨습니다.` : `${name}: 새로 그렸습니다. 다음 게시부터 이 그림을 씁니다.\n비용 ${wonText(toWon(cost))}, 이번 달 ${month!.images}장 ${wonText(toWon(month!.usd))}`;
  console.log(text);
  // The picture is changed and paid for by now: one Telegram will not show must not be told as a failure.
  await telegram?.sendPhoto(Number(owner), { name: `${id}.webp`, bytes: new Uint8Array(picture) }, text, pictureButtons(id)).catch(async (error: unknown) => {
    console.warn(`새 그림을 보내지 못했습니다: ${safeError(error)}`);
    await telegram.send(Number(owner), text, pictureButtons(id));
  });
} catch (error) {
  console.error(safeError(error));
  process.exitCode = 1;
  await telegram?.send(Number(owner), `❌ 그림을 바꾸지 못했습니다: ${safeError(error)}`, [[{ text: '← 새로 그린 그림', data: 'm:drawn' }]])
    .catch((failure: unknown) => { console.error(safeError(failure)); });
}
