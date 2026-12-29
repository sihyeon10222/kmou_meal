import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { assetUrl } from '../../config/paths.js';

/**
 * What a dish is on a Korean cafeteria tray. A meal shows its main dish; a soup or stew only when the
 * meal has no main dish in the library, and a side dish only when it has neither.
 */
export type FoodRole = 'main' | 'soup' | 'side';
/** A pre-made, already cut-out picture of one dish and the menu names it stands for. */
export interface FoodLibraryEntry { id: string; name: string; looks: string; names: string[]; source: string; role?: FoodRole }
export interface LibraryPick { item: string; entry: FoodLibraryEntry }
export interface FoodLibrary {
  entries: readonly FoodLibraryEntry[];
  /** Changes with every added picture or name, so cached selections are linked again. */
  version: string;
  /** The picture whose names include this menu item; needs no AI. */
  match(item: string): FoodLibraryEntry | undefined;
  /** The dish of a meal to show: see `pickDish`. */
  pick(items: readonly string[]): LibraryPick | undefined;
  find(id: string): FoodLibraryEntry | undefined;
  image(id: string): Promise<Buffer>;
}
export { FOOD_LIBRARY_SIZE } from './image-processing.js';
/** A listed name this short is matched only exactly: "라면" or "우동" inside a longer name is often a side. */
const FAMILY_MIN_LENGTH = 3;
const ROLE_RANK: Record<FoodRole, number> = { main: 0, soup: 1, side: 2 };

/** "부대찌개라면+공깃밥" and "부대찌개 라면" are the same dish: drop what follows & * + / ( and every separator. */
export function menuKey(item: string): string {
  return (item.normalize('NFC').split(/[&*+/(]/u)[0] ?? '').replace(/[^\p{L}\p{N}]/gu, '');
}

export function createFoodLibrary(entries: readonly FoodLibraryEntry[], read: (id: string) => Promise<Buffer>): FoodLibrary {
  const byId = new Map<string, FoodLibraryEntry>(), byName = new Map<string, FoodLibraryEntry>();
  for (const entry of entries) {
    if (!/^[a-z\d]+(?:-[a-z\d]+)*$/.test(entry.id) || byId.has(entry.id)) throw new Error(`음식 보관함 id가 잘못되었습니다: ${entry.id}`);
    if (entry.role !== undefined && !(entry.role in ROLE_RANK)) throw new Error(`음식 보관함 역할이 잘못되었습니다: ${entry.id}`);
    byId.set(entry.id, entry);
    for (const name of entry.names) {
      const key = menuKey(name);
      const taken = byName.get(key);
      if (!key || (taken && taken !== entry)) throw new Error(`음식 보관함 이름이 겹칩니다: ${name}`);
      byName.set(key, entry);
    }
  }
  // Longest first, so "오징어순대볶음" is not taken for "순대" and "황태제육볶음" finds "제육볶음".
  const families = [...byName].filter(([key]) => key.length >= FAMILY_MIN_LENGTH).sort(([a], [b]) => b.length - a.length);
  const lookup = (key: string) => byName.get(key) ?? families.find(([name]) => key.includes(name))?.[1];
  const images = new Map<string, Promise<Buffer>>();
  return {
    entries,
    version: createHash('sha256').update(JSON.stringify(entries.map(({ id, name, looks, names, role }) => [id, name, looks, names, role ?? 'main']))).digest('hex').slice(0, 16),
    match: item => lookup(menuKey(item)),
    pick: items => pickDish(items, lookup),
    find: id => byId.get(id),
    image(id) {
      if (!byId.has(id)) return Promise.reject(new Error(`음식 보관함에 없는 그림입니다: ${id}`));
      let image = images.get(id);
      if (!image) {
        image = read(id);
        images.set(id, image);
        // A failed read is not cached, so the next Story in the batch retries it.
        image.catch(() => { images.delete(id); });
      }
      return image;
    },
  };
}

/** Plain rice served with every tray ("김가루밥", "흑미밥"); never the dish of the day. */
const STAPLE_RICE = /^(?:백미|흑미|잡곡|쌀|흰쌀|현미|발아현미|보리|기장|콩|수수|귀리|김가루|후리가케|차조|팥|오곡|찰|혼합|공기|공깃|추가)?밥(?:반공기)?$/u;
/** "미니김치우동" is a small portion beside the main dish: it yields to any other main dish, not to a soup. */
const SMALL_SIDE = /^미니/u;

/** One line may list several dishes. A comma inside brackets only lists what is in the dish ("모듬탕수(육,가지)"). */
const PARTS = /[&*+/]|,(?![^(]*\))/u;

/**
 * Chooses without AI: every part of every line ("밥/잡곡밥", "제육볶음&쌈채소", "비빔밥,계란후라이") is looked up by its exact
 * name, then by the longest listed name it contains. Plain rice is skipped. A main dish beats a soup and a
 * soup beats a side; a "미니…" dish comes after the other dishes of its role, and among equals the menu's
 * own order decides: the cafeteria lists the dish of the day first.
 */
function pickDish(items: readonly string[], lookup: (key: string) => FoodLibraryEntry | undefined): LibraryPick | undefined {
  let best: (LibraryPick & { rank: number }) | undefined;
  items.forEach((item, position) => {
    for (const part of item.split(PARTS)) {
      const key = menuKey(part);
      if (!key || STAPLE_RICE.test(key)) continue;
      const entry = lookup(key);
      if (!entry) continue;
      // "고기짬뽕국" or "떡국" beside a main dish is that meal's soup, whatever picture it borrows.
      const soup = /국$/u.test(key) && !/(국수|국밥)$/u.test(key);
      const role = Math.max(ROLE_RANK[entry.role ?? 'main'], soup ? ROLE_RANK.soup : 0);
      const rank = role * 1000 + (SMALL_SIDE.test(key) ? 500 : 0) + position;
      if (!best || rank < best.rank) best = { item, entry, rank };
    }
  });
  return best && { item: best.item, entry: best.entry };
}

let bundled: Promise<FoodLibrary> | undefined;
/** The pictures shipped in `src/assets/illustrations/food`. */
export function bundledFoodLibrary(): Promise<FoodLibrary> {
  bundled ??= readFile(assetUrl('illustrations/food/library.json'), 'utf8').then(text => createFoodLibrary(
    JSON.parse(text) as FoodLibraryEntry[], id => readFile(assetUrl(`illustrations/food/${id}.webp`)),
  ));
  bundled.catch(() => { bundled = undefined; });
  return bundled;
}

/**
 * The bundled library plus pictures drawn on earlier runs. A drawn picture loses any name the bundled
 * library already claims, and is dropped when no name is left, so the bundled pictures always win.
 */
export function extendFoodLibrary(base: FoodLibrary, extra: readonly FoodLibraryEntry[], read: (id: string) => Promise<Buffer>): FoodLibrary {
  const taken = new Set(base.entries.flatMap(entry => entry.names.map(menuKey)));
  const ids = new Set(base.entries.map(entry => entry.id));
  const added: FoodLibraryEntry[] = [];
  for (const entry of extra) {
    if (ids.has(entry.id)) continue;
    const names = entry.names.filter(name => { const key = menuKey(name); return key && !taken.has(key); });
    if (!names.length) continue;
    names.forEach(name => taken.add(menuKey(name)));
    ids.add(entry.id);
    const { id, name, looks, source, role } = entry;
    added.push({ id, name, looks, names, source, ...(role ? { role } : {}) });
  }
  if (!added.length) return base;
  const own = new Set(added.map(entry => entry.id));
  return createFoodLibrary([...base.entries, ...added], id => own.has(id) ? read(id) : base.image(id));
}
