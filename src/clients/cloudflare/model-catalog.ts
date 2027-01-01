import { isReaderId } from '../../domain/reader-model.js';

/** Web-standard code only, for the Telegram bot: Cloudflare publishes its catalog of Workers AI models as Markdown, without any key. */
export const CATALOG_PAGE = 'https://developers.cloudflare.com/workers-ai/models/';
const REQUEST_TIMEOUT_MS = 8_000;
const get = (path: string) => fetch(`${CATALOG_PAGE}${path}index.md`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });

/** The short names of the models that answer with text, in Cloudflare's order. */
export function parseTextModels(markdown: string): string[] {
  return [...markdown.matchAll(/<h3>([\w.-]+)<\/h3>[^\]\n]*?Text Generation[^\]\n]*\]\(https:\/\/developers\.cloudflare\.com\/workers-ai\/models\//g)].map(match => match[1]!);
}
export async function textModels(): Promise<string[]> {
  const response = await get('');
  if (!response.ok) throw new Error(`Cloudflare 모델 목록 조회 실패: HTTP ${response.status}`);
  return parseTextModels(await response.text());
}
/**
 * `gpt-oss-120b` or `@cf/openai/gpt-oss-120b` as the name the API knows, read from the model's own page; undefined when
 * there is no such page. Rejects while the site cannot be read.
 */
export async function findReader(name: string): Promise<string | undefined> {
  const slug = name.trim().replace(/^`+|`+$/g, '').split('/').at(-1)!.toLowerCase();
  if (!/^[\w-]+(\.[\w-]+)*$/.test(slug)) return undefined;
  const response = await get(`${slug}/`);
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`Cloudflare 모델 조회 실패: HTTP ${response.status}`);
  return [...(await response.text()).matchAll(/@(?:cf|hf)\/[\w.-]+\/[\w.-]+/g)].map(match => match[0].replace(/\.$/, '')).find(id => isReaderId(id) && id.split('/')[2]!.toLowerCase() === slug);
}
