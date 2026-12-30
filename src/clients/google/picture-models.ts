import type { ModelLifetime, PictureModel } from '../../domain/picture-model.js';

/**
 * Web-standard code only: the Telegram bot runs it inside a Supabase Edge Function. No Google API tells what a model
 * costs or when it ends, so both come from the Markdown Google publishes of its documentation, without any key.
 */
const DOCS = 'https://aistudio.google.com/docs';
export const PRICING_PAGE = `${DOCS}/pricing`, LIFETIME_PAGE = `${DOCS}/deprecations`;
const REQUEST_TIMEOUT_MS = 8_000;

/** `changed`: the page is gone, refused or reads differently, which waiting does not repair. */
export class ModelPageError extends Error {
  constructor(message: string, readonly changed: boolean) { super(message); this.name = 'ModelPageError'; }
}
export interface ModelGuide {
  /** Every model with a price for pictures, in Google's order. */
  models: PictureModel[];
  /** By model; missing altogether when that page could not be read, for the reason in `lifetimesError`. */
  lifetimes?: ReadonlyMap<string, ModelLifetime>;
  lifetimesError?: ModelPageError;
}

const amount = (text: string, pattern: RegExp): number | undefined => {
  const value = Number(pattern.exec(text)?.[1]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
};

/** The sections of the pricing page that charge for pictures by the token. The standard prices come first in each. */
export function parsePrices(markdown: string): PictureModel[] {
  return markdown.split(/^## /m).slice(1).flatMap(section => {
    const start = section.search(/^Standard\s*$/m);
    if (start < 0) return [];
    const ids = [...section.slice(0, start).matchAll(/^\*?\[`([a-z0-9.-]+)`\]/gm)].map(match => match[1]!);
    const rest = section.slice(start), end = rest.search(/^(Batch|Flex|Priority)\s*$/m), standard = end < 0 ? rest : rest.slice(0, end);
    const input = amount(standard, /Input price[^$]*\$([\d.]+)/), text = amount(standard, /\$([\d.]+) \(text[^)]*\bthinking\b[^)]*\)/), image = amount(standard, /\$([\d.]+) \(images?\)/);
    const picture = amount(standard, /\$([\d.]+) per 1K\b/);
    return input && text && image && picture ? ids.map(id => ({ id, rates: { input, text, image }, picture })) : [];
  });
}

/** `March 15, 2027` as `2027-03-15`; undefined for `No shutdown date announced` and anything else. */
function isoDate(text: string): string | undefined {
  const match = /^([A-Z][a-z]+) (\d{1,2}), (\d{4})$/.exec(text);
  const month = match ? ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'].indexOf(match[1]!) + 1 : 0;
  return month ? `${match![3]}-${String(month).padStart(2, '0')}-${match![2]!.padStart(2, '0')}` : undefined;
}
/** Every row `model, release, shutdown, replacement` of the page's tables. */
export function parseLifetimes(markdown: string): Map<string, ModelLifetime> {
  const named = (cell: string) => /`([a-z0-9.-]+)`/.exec(cell)?.[1];
  return new Map([...markdown.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].flatMap(([, row]) => {
    const cells = [...row!.matchAll(/<t[hd]>([\s\S]*?)<\/t[hd]>/g)].map(match => match[1]!.trim()), id = named(cells[0] ?? '');
    if (cells.length !== 4 || !id) return [];
    const shutdown = isoDate(cells[2]!), replacement = named(cells[3]!);
    return [[id, { ...(shutdown ? { shutdown } : {}), ...(replacement ? { replacement } : {}) }] as const];
  }));
}

async function read(request: typeof fetch, url: string): Promise<string> {
  let response: Response, markdown: string;
  try {
    response = await request(`${url}.md`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    markdown = await response.text();
  } catch { throw new ModelPageError('Google 모델 안내에 연결하지 못했습니다.', false); }
  if (!response.ok) throw new ModelPageError(`Google 모델 안내 조회 실패: HTTP ${response.status}`, response.status < 500 && ![408, 429].includes(response.status));
  return markdown;
}
const reshaped = (url: string) => new ModelPageError(`Google 모델 안내의 형식이 바뀌었습니다: ${url}`, true);
async function readPrices(request: typeof fetch): Promise<PictureModel[]> {
  const models = parsePrices(await read(request, PRICING_PAGE));
  if (!models.length) throw reshaped(PRICING_PAGE);
  return models;
}
async function readLifetimes(request: typeof fetch): Promise<Pick<ModelGuide, 'lifetimes' | 'lifetimesError'>> {
  try {
    const lifetimes = parseLifetimes(await read(request, LIFETIME_PAGE));
    return lifetimes.size ? { lifetimes } : { lifetimesError: reshaped(LIFETIME_PAGE) };
  } catch (error) { return { lifetimesError: error as ModelPageError }; }
}

/** Rejects with a `ModelPageError` when the prices cannot be read; without the lifetimes they are still of use. */
export async function fetchModelGuide(request: typeof fetch = (...args) => fetch(...args)): Promise<ModelGuide> {
  const [models, lifetimes] = await Promise.all([readPrices(request), readLifetimes(request)]);
  return { models, ...lifetimes };
}
