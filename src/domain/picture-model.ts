/** The Gemini models that can draw a new dish, by the name Google's API knows them, and what a picture of each costs. */

/** USD per million tokens. */
export interface PictureRates { input: number; text: number; image: number }
export interface PictureModel {
  id: string;
  rates: PictureRates;
  /** The USD Google names for one 1K picture, before the prompt and the thinking. */
  picture: number;
}
/** What Google announced about a model's end. A model without either is there to stay for now. */
export interface ModelLifetime { shutdown?: string; replacement?: string }

export const DEFAULT_PICTURE_MODEL = 'gemini-nano-banana-3';
/**
 * The models there were on 2026-12-30, from aistudio.google.com/docs/pricing. Anything else on that page is a new one;
 * the prices here stand in only while the page cannot be read.
 */
export const KNOWN_PICTURE_MODELS: readonly PictureModel[] = [
  { id: DEFAULT_PICTURE_MODEL, rates: { input: 1.5, text: 7.5, image: 30 }, picture: 0.0336 },
  { id: 'gemini-nano-banana-2.1', rates: { input: 1.5, text: 7.5, image: 30 }, picture: 0.0336 },
  { id: 'gemini-3.1-flash-image', rates: { input: 0.5, text: 3, image: 60 }, picture: 0.067 },
  { id: 'gemini-3.1-flash-lite-image', rates: { input: 0.25, text: 1.5, image: 30 }, picture: 0.0336 },
  { id: 'gemini-3-pro-image', rates: { input: 2, text: 12, image: 120 }, picture: 0.134 },
  { id: 'gemini-2.5-flash-image', rates: { input: 0.3, text: 2.5, image: 30 }, picture: 0.039 },
];
const COSTLIEST = KNOWN_PICTURE_MODELS.reduce((most, model) => model.picture > most.picture ? model : most);

/** The prompt and the least thinking of one picture, as the pictures drawn so far used them. */
const PROMPT_TOKENS = 300, THINKING_TOKENS = 450;

export interface PicturePrice {
  rates: PictureRates;
  /** USD for a whole picture, prompt and thinking included. */
  usd: number;
  /** False when nobody knows the price: it is then taken for the costliest, so the month's budget still holds. */
  known: boolean;
}
/** `models` is Google's page as just read; without it the known prices answer. */
export function picturePrice(id: string, models?: readonly PictureModel[]): PicturePrice {
  const found = [...models ?? [], ...KNOWN_PICTURE_MODELS].find(model => model.id === id);
  const { rates, picture } = found ?? COSTLIEST;
  return { rates, usd: picture + (PROMPT_TOKENS * rates.input + THINKING_TOKENS * rates.text) / 1_000_000, known: found !== undefined };
}

/** Short enough for a Telegram button, and nothing that could lead the request to another address. */
const MODEL_ID = /^[a-z0-9]+([.-][a-z0-9]+)*$/;
const MAX_MODEL_ID = 50;
export const isModelId = (id: string): boolean => id.length <= MAX_MODEL_ID && MODEL_ID.test(id);
/** `models/gemini-nano-banana-3` or `Gemini Nano Banana 3` as the API's own name; undefined when it cannot be one. */
export function normalizeModel(text: string): string | undefined {
  const id = text.trim().replace(/^`+|`+$/g, '').replace(/^models\//i, '').trim().replace(/\s+/gu, '-').toLowerCase();
  return isModelId(id) ? id : undefined;
}
/** Google's own names for models that draw. Told by the name alone, for one whose price does not read like the others'. */
export const drawsPictures = (id: string): boolean => /image|banana/.test(id);
/** The listed model a typed name means; `nano-banana-3` is enough. */
export const findModel = (id: string, models: readonly PictureModel[]): PictureModel | undefined =>
  models.find(model => model.id === id) ?? models.find(model => model.id === `gemini-${id}`);
