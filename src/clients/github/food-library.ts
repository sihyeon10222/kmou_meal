import { dishKey } from '../../domain/dish-rules.js';

/** Web-standard code only, for the Telegram bot: the food pictures that are part of the code, as GitHub serves them. */
export interface LibraryPicture { name: string; url: string }
const REQUEST_TIMEOUT_MS = 10_000;
/** A shorter name inside a longer one is often another dish (`FAMILY_MIN_LENGTH` of the renderer). */
const FAMILY_LENGTH = 3;

/** The picture a menu name stands for: the one listed for it, or for the longest dish its name ends in. Undefined when there is none. */
export async function findPicture(repo: string, name: string): Promise<LibraryPicture | undefined> {
  const folder = `https://raw.githubusercontent.com/${repo}/main/src/assets/illustrations/food`;
  const response = await fetch(`${folder}/library.json`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`음식 보관함 조회 실패: HTTP ${response.status}`);
  const key = dishKey(name), entries = (await response.json() as { id: string; name: string; names: string[] }[]).flatMap(entry => entry.names.map(listed => ({ ...entry, key: dishKey(listed) })));
  const found = entries.find(entry => entry.key === key) ?? entries.filter(entry => entry.key.length >= FAMILY_LENGTH && key.endsWith(entry.key)).sort((a, b) => b.key.length - a.key.length)[0];
  return found && { name: found.name, url: `${folder}/${found.id}.webp` };
}
