import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { assetUrl } from '../../config/paths.js';
import { dishRank, followsDish, guessRank, LAST_SIDE_RANK } from './dish-rank.js';

/** What a dish is on a Korean cafeteria tray. With the name it decides which dish of a meal comes first (`dishRank`). */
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
  /** The picture of a listed dish inside an unlisted name that may be no food at all (`붕어빵 아저씨`): only once it is known to be. */
  borrow(item: string): FoodLibraryEntry | undefined;
  /** The dish of a meal to show: the first by `dishRank`, then by the menu's own order. */
  pick(items: readonly string[]): LibraryPick | undefined;
  /**
   * A dish without a picture that comes before every dish with one, by its name alone: the real main dish of the meal,
   * if it is food.
   */
  newcomer(items: readonly string[]): string | undefined;
  /** The next dishes in the same order: see `pickSides`. `main` is the dish shown, wherever its picture came from. */
  sides(items: readonly string[], main: { item: string; entry?: FoodLibraryEntry | undefined }, limit: number): LibraryPick[];
  find(id: string): FoodLibraryEntry | undefined;
  image(id: string): Promise<Buffer>;
}
export { FOOD_LIBRARY_SIZE } from './image-processing.js';
/** A listed name this short is matched only exactly: "라면" or "우동" inside a longer name is often a side. */
const FAMILY_MIN_LENGTH = 3;
/** Short names that always mean the dish itself at the end of a longer one: "궁중잡채", "돈육잡채". */
const SHORT_FAMILY = /잡채$/u;
const ROLES: readonly FoodRole[] = ['main', 'soup', 'side'];

/** "부대찌개라면+공깃밥" and "부대찌개 라면" are the same dish: drop what follows & * + / ( and every separator. */
export function menuKey(item: string): string {
  return (item.normalize('NFC').split(/[&*+/(]/u)[0] ?? '').replace(/[^\p{L}\p{N}]/gu, '');
}

export function createFoodLibrary(entries: readonly FoodLibraryEntry[], read: (id: string) => Promise<Buffer>): FoodLibrary {
  const byId = new Map<string, FoodLibraryEntry>(), byName = new Map<string, FoodLibraryEntry>();
  for (const entry of entries) {
    if (!/^[a-z\d]+(?:-[a-z\d]+)*$/.test(entry.id) || byId.has(entry.id)) throw new Error(`음식 보관함 id가 잘못되었습니다: ${entry.id}`);
    if (entry.role !== undefined && !ROLES.includes(entry.role)) throw new Error(`음식 보관함 역할이 잘못되었습니다: ${entry.id}`);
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
  const lookup = (key: string) => {
    const exact = byName.get(key);
    if (exact) return exact;
    const family = families.find(([name]) => key.includes(name) && followsDish(key.slice(key.lastIndexOf(name) + name.length)))?.[1] ?? byName.get(SHORT_FAMILY.exec(key)?.[0] ?? '');
    // "스테이크소스" borrows no steak, "얼큰쇠고기국밥" no beef soup and "고등어감자조림" no potatoes.
    if (!family || key.endsWith('소스')) return undefined;
    const guess = family.role ? guessRank(key) : undefined;
    return guess !== undefined && guess < dishRank(key, menuKey(family.name), family.role!) ? undefined : family;
  };
  const borrow = (key: string) => key.endsWith('소스') || guessRank(key) !== undefined || lookup(key) ? undefined : families.find(([name]) => key.includes(name))?.[1];
  const images = new Map<string, Promise<Buffer>>();
  return {
    entries,
    version: createHash('sha256').update(JSON.stringify(entries.map(({ id, name, looks, names, role }) => [id, name, looks, names, role ?? 'main']))).digest('hex').slice(0, 16),
    match: item => lookup(menuKey(item)),
    borrow: item => borrow(menuKey(item)),
    pick: items => menuDishes(items, lookup).map(({ item, entry }) => ({ item, entry }))[0],
    newcomer: items => findNewcomer(items, lookup, borrow),
    sides: (items, main, limit) => pickSides(items, lookup, main, limit),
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

/** One line may list several dishes. A comma inside brackets only lists what is in the dish ("모듬탕수(육,가지)"). */
const PARTS = /[&*+/]|,(?![^(]*\))/u;
/** "케이준치킨&햄샌드위치" is one sandwich: what stands before the & is its filling. */
const FILLED_BREAD = /&[^&]*(샌드위치|버거|토스트)$/u;

const dishParts = (item: string): string[] => FILLED_BREAD.test(item) ? item.split(PARTS).slice(-1) : item.split(PARTS);

/** Whether a line is nothing but plain rice. */
export const isPlainRice = (item: string): boolean => dishParts(item).every(part => STAPLE_RICE.test(menuKey(part)));

interface MenuDish extends LibraryPick { key: string; rank: number }
/**
 * Every dish of a menu the library has, the most important first. Every part of every line ("밥/잡곡밥",
 * "제육볶음&쌈채소", "비빔밥,계란후라이") is looked up by its exact name, then by the longest listed name it contains.
 * Plain rice is skipped.
 */
function menuDishes(items: readonly string[], lookup: (key: string) => FoodLibraryEntry | undefined): MenuDish[] {
  return items.flatMap(item => dishParts(item).flatMap(part => {
    const key = menuKey(part);
    const entry = key && !STAPLE_RICE.test(key) ? lookup(key) : undefined;
    return entry ? [{ item, entry, key, rank: dishRank(key, menuKey(entry.name), entry.role ?? 'main') }] : [];
  })).sort((a, b) => a.rank - b.rank);
}

/** Only a strictly higher rank counts: among equals the dish with a picture is as good a main dish, and free. */
function findNewcomer(items: readonly string[], lookup: (key: string) => FoodLibraryEntry | undefined, borrow: typeof lookup): string | undefined {
  let best: { part: string; rank: number } | undefined;
  for (const part of items.flatMap(dishParts)) {
    const key = menuKey(part);
    const borrowed = borrow(key);
    const rank = !key || lookup(key) ? undefined : borrowed ? dishRank(key, menuKey(borrowed.name), borrowed.role ?? 'main') : guessRank(key);
    if (rank !== undefined && (!best || rank < best.rank)) best = { part: part.trim(), rank };
  }
  const known = menuDishes(items, lookup)[0];
  return best && (!known || best.rank < known.rank) ? best.part : undefined;
}

/**
 * The dishes that follow the main one, as far as they are worth a picture: kimchi, clear soups, greens, salads and
 * sweets are never shown, so a plain meal keeps its one picture. Two names that share a picture count once. A meal
 * does well without a side picture but not with a wrong one, so a listed name must be the whole menu name or its end:
 * "맛살계란말이" is a 계란말이, "고기산적조림" no 산적.
 */
function pickSides(items: readonly string[], lookup: (key: string) => FoodLibraryEntry | undefined,
  main: { item: string; entry?: FoodLibraryEntry | undefined }, limit: number): LibraryPick[] {
  const shown = new Set(main.entry ? [main.entry.id] : []);
  return menuDishes(items, lookup)
    // Without a library picture for the main dish, nothing tells which part of its own line it is.
    .filter(dish => main.entry || dish.item !== main.item)
    .filter(({ entry, key, rank }) => rank <= LAST_SIDE_RANK
      && entry.names.map(menuKey).some(name => key === name || ((name.length >= FAMILY_MIN_LENGTH || SHORT_FAMILY.test(name)) && key.endsWith(name))))
    .filter(({ entry }) => !shown.has(entry.id) && shown.add(entry.id))
    .slice(0, limit).map(({ item, entry }) => ({ item, entry }));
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
