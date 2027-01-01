import { assetUrl } from '../../config/paths.js';
import { readOptional, save } from './cache.js';
import type { StoryArtMode } from '../../domain/art.js';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { plateShape, renderPlate } from './plate-compositor.js';
import { CloudflareAiError, cloudflareConfig, createFoodAi, type CloudflareAiFailure, type FoodAi } from '../../clients/cloudflare/food-ai.js';
import { safeError } from '../../utils/safe-error.js';
import { JPEG_OPTIONS } from '../jpeg.js';
import type { Restaurant, StoryRenderData } from '../../domain/story.js';
import { ART_SECTIONS, findArtPlacement, type ArtPlacement, type ArtSlot, type PlateRequest, type StoryArtLayout } from '../../templates/story/art-placement.js';
import { MASCOT_FRAME, mascotFor, type Mascot } from './mascot.js';
import { renderWaveMascot, wavePicture, wavePoseFor, wavePoseOrder, type WavePicture, type WavePoseName } from './wave-mascot.js';
import { findWaveSpot, type WaveSpot } from '../../templates/story/wave-placement.js';
import { isPlainRice, type FoodLibrary, type FoodLibraryEntry } from './food-library.js';
import { cellLines } from '../../domain/closure.js';
import { applyDishRules, type DishRules } from '../../domain/dish-rules.js';
import { DEFAULT_READERS, type ReaderModels } from '../../domain/reader-model.js';

import sharp, { type OverlayOptions } from 'sharp';

export interface SelectedDish {
  meal: ArtSlot; item: string; dish?: string; description: string;
  /** The library picture the description model linked this dish to; checked against the library before use. */
  library?: string;
  /** Where the picture shown came from: `library:<id>` or `generated`. */
  source?: string;
  /** The dishes shown beside it. */
  sides?: { item: string; source: string }[];
}
/** A meal shown without a picture, so the next pictures to make can be read from the run. */
export interface MissingDish {
  meal: ArtSlot; items: string[];
  /** The dish shown instead, when a new main dish could not be drawn but the meal has another one with a picture. */
  standIn?: string;
  reason: 'not-in-library' | 'no-room' | 'selection-cache-miss' | 'missing-cloudflare-config' | 'image-budget' | 'image-failed';
}
/**
 * Draws a dish neither the library nor a model link covers, and keeps it, so each dish is paid for once.
 * `skipped` means a spending limit stopped it; the meal then shows the mascot.
 */
export interface FoodPainter {
  paint(dish: SelectedDish): Promise<{ picture: Buffer; entry: FoodLibraryEntry; cost: number } | { skipped: 'image-budget' }>;
}
export interface StoryArtReport {
  status: 'applied' | 'skipped' | 'failed'; reason?: string;
  selected?: SelectedDish[]; missing?: MissingDish[];
  /** New names taken for something other than food, such as an event: no picture was looked for. */
  notFood?: { meal: ArtSlot; items: string[] }[];
  placement?: ArtPlacement; mascot?: Mascot;
  /** 해양이 in the water, when no meal band shows the mascot. */
  wave?: { pose: WavePoseName; flip: boolean; spot: WaveSpot };
  selectionCalls: number; imageCalls: number; cacheHits: number;
  /** Computed USD the painter spent on this Story, and why a picture could not be drawn. */
  imageCost?: number; imageError?: string;
  cloudflareError?: CloudflareAiFailure;
}
export interface StoryArtResult { image?: Buffer; report: StoryArtReport }
export interface StoryArtDecorator {
  decorate(data: StoryRenderData, layout: StoryArtLayout, base: Buffer): Promise<StoryArtResult>;
}
export interface StoryArtOptions {
  mode: StoryArtMode; cacheDir?: string; ai?: FoodAi;
  /** Shows this variant on every Story instead of the one dealt for its date and restaurant. */
  mascot?: Mascot;
  /** Replaces the mascot artwork altogether. */
  characterPath?: string;
  /** 해양이 swimming on a wave of every Story whose bands do not already show the mascot. On by default. */
  waveMascot?: boolean;
  /** False leaves 해양이 out altogether. */
  mascots?: boolean;
  /** False shows no dish, only 해양이, and reports no meal as missing its picture. */
  food?: boolean;
  /** The most dishes shown beside a meal's main dish; 2 by default. They only ever come from the library: a side dish is never drawn. */
  sides?: number;
  /** Pre-made pictures, used before anything is drawn. */
  library?: () => Promise<FoodLibrary>;
  /** What the operator decided about single dishes. */
  dishes?: DishRules;
  /** The models that read the names of dishes, where they are not the usual ones. */
  readers?: ReaderModels;
  /** In `generate` mode, draws what the library lacks. Without it such a meal goes without its picture. */
  painter?: FoodPainter;
}
const SELECTION_VERSION = 'main-dish-v3-item-described';
const FOOD_CHECK_VERSION = 'food-check-v2-two-readers';
/** The kept answers stay good when another model reads the next names, so their keys always hold the usual one. */
const KEPT_BY = DEFAULT_READERS.reader;
const DEFAULT_CHARACTER = assetUrl('illustrations/haeyangi.png');
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** The meals that get a picture. */
const ILLUSTRATED: Record<Restaurant, readonly ArtSlot[]> = {
  badaro: ['breakfast', 'lunch', 'dinner'],
  dormitory: ['breakfast', 'lunch', 'dinner'],
  teacher: ['breakfast', 'lunch', 'dinner'],
  snack: ['western', 'set-meal', 'ramen', 'snack'],
};
/** The lines of these corners are versions of one dish, of which a guest buys one: a second picture would look served with it. */
const ONE_DISH: readonly ArtSlot[] = ['western', 'ramen'];
/** How much smaller plates with side dishes may get for 해양이 to find room on a wave. */
const SQUEEZES = [1, .92, .84] as const;

/** No meaningful food means no picture for that meal: notices are never drawn. Preserve all original menu text. */
export function artMenus(data: StoryRenderData): Partial<Record<ArtSlot, string[]>> {
  if (data.closure !== undefined) return {};
  const slots = ILLUSTRATED[data.request.restaurant];
  return Object.fromEntries(data.sections.filter(s => slots.includes(s.key as ArtSlot)).flatMap(s => {
    const items = cellLines(s.items).lines.filter(line => !line.notice).map(line => line.text);
    return items.length ? [[s.key, items]] : [];
  }));
}

export function validateSelection(value: unknown, menus: Partial<Record<ArtSlot, string[]>>): SelectedDish[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('메뉴 선택 JSON 형식이 잘못되었습니다.');
  return Object.entries(menus).flatMap(([meal, items]) => {
    const choice = (value as Record<string, unknown>)[meal];
    if (!choice || typeof choice !== 'object') throw new Error(`${meal} 메뉴 선택이 없습니다.`);
    const { item, dish, description, library } = choice as Record<string, unknown>;
    if (typeof item !== 'string' || !items.includes(item)
      || typeof description !== 'string' || description.length < 5 || description.length > 600) {
      throw new Error(`${meal} 메뉴 선택이 실제 식단과 일치하지 않습니다.`);
    }
    const name = typeof dish === 'string' ? dish.trim().slice(0, 120) : '';
    const linked = typeof library === 'string' && /^[a-z\d-]{1,64}$/.test(library) && library !== 'none' ? library : '';
    return [{ meal: meal as ArtSlot, item, ...(name ? { dish: name } : {}), description, ...(linked ? { library: linked } : {}) }];
  });
}

/** `picture`: drawn just now, so the library cannot read it yet. */
interface Plate { dish: SelectedDish; entry: FoodLibraryEntry; picture?: Buffer }
interface WaveChoice { pose: WavePoseName; picture: WavePicture; spot: WaveSpot }

/**
 * One 해양이 per Story: a wave pose only where no band already shows the mascot. Another pose on a wave comes before the
 * dealt one in the header corner, which is only for the snack bar and for waves without room for any pose.
 */
async function waveChoice({ request }: StoryRenderData, layout: StoryArtLayout, { plates, sides = {} }: ArtPlacement): Promise<WaveChoice | undefined> {
  const { seed } = wavePoseFor(request), snack = request.restaurant === 'snack';
  const taken = [...Object.values(plates), ...Object.values(sides).flat()];
  let found: WaveChoice | undefined;
  for (const pose of wavePoseOrder(seed)) {
    const picture = await wavePicture(pose);
    const spot = findWaveSpot(layout, taken, picture.pose, seed, snack);
    if (spot && (!found || spot.place === 'wave')) found = { pose, picture, spot };
    if (spot && (snack || spot.place === 'wave')) break;
  }
  return found;
}

export function createStoryArt(options: StoryArtOptions): StoryArtDecorator {
  const cacheDir = resolve(options.cacheDir ?? '.cache/story-art');
  const characters = new Map<string, Promise<Buffer>>();
  const usesAi = options.mode === 'generate' || options.mode === 'cache';
  return {
    async decorate(data, layout, base) {
      const report: StoryArtReport = { status: 'skipped', selectionCalls: 0, imageCalls: 0, cacheHits: 0 };
      const skip = (reason: string): StoryArtResult => ({ report: { ...report, reason } });
      if (options.mode === 'off') return skip('disabled');
      // Only meals whose band is on this Story; a scoped Story shows one band.
      const ruled = Object.entries(artMenus(data)).filter(([slot]) => layout.meals[slot as ArtSlot]).map(([slot, items]) => [slot as ArtSlot, applyDishRules(items, options.dishes ?? {})] as const)
        .filter(([, { items }]) => items.length);
      const menus = Object.fromEntries(ruled.map(([slot, { items }]) => [slot, items])), chosen = new Map(ruled.flatMap(([slot, { main }]) => main.length ? [[slot, main] as const] : []));
      const confirmed = ruled.flatMap(([, { food }]) => food);
      // Without a single menu line there is nothing to decorate: 해양이 beside a blank or closed day looks out of place.
      if (!Object.keys(menus).length) return skip('no-menu');
      const missing: MissingDish[] = [];
      try {
        // A failed read is not cached, so the next Story in the batch retries it.
        const mascot = options.characterPath ? undefined : options.mascot ?? mascotFor(data.request);
        const framed = mascot !== undefined && mascot !== 'classic';
        const source = options.characterPath ?? (framed ? assetUrl(`illustrations/haeyangi/${mascot}.webp`) : DEFAULT_CHARACTER);
        let character = characters.get(String(source));
        if (!character) {
          // Only the supplied original carries empty margins; the variants are already framed like its trimmed form.
          character = readFile(source).then(bytes => framed ? bytes : sharp(bytes).trim().png().toBuffer());
          characters.set(String(source), character);
          character.catch(() => { characters.delete(String(source)); });
        }
        const characterImage = await character;

        const pictures = await options.library?.();
        const plates: Plate[] = [];
        const open: Partial<Record<ArtSlot, string[]>> = {};
        /** What a meal shows when its new main dish cannot be drawn. */
        const standIns = new Map<ArtSlot, Plate>();
        for (const [meal, all] of (options.food === false ? [] : Object.entries(menus)) as [ArtSlot, string[]][]) {
          // The dish the operator named comes first, whatever else the meal has.
          const items = chosen.get(meal) ?? all;
          const pick = pictures?.pick(items);
          const plate: Plate | undefined = pick && { dish: { meal, item: pick.item, description: pick.entry.looks, source: `library:${pick.entry.id}` }, entry: pick.entry };
          // A new dish that outranks everything with a picture is the main dish: the AI links or draws just that one.
          const newcomer = usesAi ? pictures?.newcomer(items) : undefined;
          if (newcomer !== undefined) {
            open[meal] = [newcomer];
            if (plate) standIns.set(meal, plate);
          } else if (plate) plates.push(plate);
          else open[meal] = items;
        }
        const lack = (meal: ArtSlot, reason: MissingDish['reason']) => {
          const standIn = reason === 'no-room' ? undefined : standIns.get(meal);
          if (standIn) plates.push(standIn);
          missing.push({ meal, items: standIn ? open[meal]! : menus[meal]!, reason, ...(standIn ? { standIn: standIn.dish.item } : {}) });
        };
        /** Leaves out of `open` what is no food; a meal of which nothing remains shows what it has a picture of, or nothing. */
        const keepFood = async (isFood: (item: string) => Promise<boolean>) => {
          await Promise.all((Object.keys(open) as ArtSlot[]).map(async meal => {
            const asked = open[meal]!, standIn = standIns.get(meal), others: string[] = [];
            const edible = async (lines: string[]) => {
              const items = lines.filter(item => !isPlainRice(item)), food = await Promise.all(items.map(isFood));
              others.push(...items.filter((_, index) => !food[index]));
              return items.filter((_, index) => food[index]);
            };
            let food = await edible(asked);
            // The name taken for a new main dish was none, but the other lines of the meal have not been asked about.
            if (!food.length && !standIn) food = await edible(menus[meal]!.filter(item => !asked.some(name => item.includes(name))));
            // Beside real food too: that report is the only sign of a dish the AI did not know.
            if (others.length) (report.notFood ??= []).push({ meal, items: others });
            if (food.length) { open[meal] = food; return; }
            delete open[meal];
            if (standIn) plates.push(standIn);
            else delete menus[meal];
          }));
        };
        if (!usesAi) for (const meal of Object.keys(open) as ArtSlot[]) lack(meal, 'not-in-library');
        else if (Object.keys(open).length) {
          try { await drawWithAi(open, pictures, plates, report, lack, isFood => keepFood(async item => confirmed.some(line => line.includes(item)) || isFood(item))); }
          catch (error) {
            // The library plates still go out when the AI fails; only the open meals lose theirs.
            report.imageError = safeError(error);
            if (error instanceof CloudflareAiError) report.cloudflareError = error.failure;
            for (const meal of Object.keys(open) as ArtSlot[]) {
              if (!plates.some(plate => plate.dish.meal === meal) && !missing.some(dish => dish.meal === meal)) lack(meal, 'image-failed');
            }
          }
        }
        if (!Object.keys(menus).length) return skip('no-menu');
        // Placement goes band by band from the top, as the menu reads.
        plates.sort((a, b) => ART_SECTIONS.indexOf(a.dish.meal) - ART_SECTIONS.indexOf(b.dish.meal));

        const foods = await Promise.all(plates.map(({ picture, entry }) => picture ?? pictures!.image(entry.id)));
        const sides = plates.map(({ dish, entry }) => pictures && !ONE_DISH.includes(dish.meal)
          ? pictures.sides(menus[dish.meal]!, { item: dish.item, entry }, options.sides ?? 2) : []);
        const sideFoods = await Promise.all(sides.map(picks => Promise.all(picks.map(({ entry }) => pictures!.image(entry.id)))));
        const requests: PlateRequest[] = await Promise.all(plates.map(async (plate, index) => ({
          slot: plate.dish.meal, ...await plateShape(foods[index]!), sides: await Promise.all(sideFoods[index]!.map(plateShape)),
        })));
        const place = (squeeze: number) => findArtPlacement(layout, requests,
          // The mascot fills a meal the library has no picture for before a band that is never illustrated.
          options.mascots === false ? undefined
            : { aspect: MASCOT_FRAME.height / MASCOT_FRAME.width, prefer: Object.keys(open) as ArtSlot[], bands: Object.keys(menus) as ArtSlot[] }, squeeze);
        let placement = place(1), wave: WaveChoice | undefined;
        if (placement && !placement.character && options.waveMascot !== false && options.mascots !== false) {
          wave = await waveChoice(data, layout, placement);
          // Side plates can crowd 해양이 off every wave: a little smaller, they usually leave it room.
          if (placement.sides && data.request.restaurant !== 'snack') for (const squeeze of SQUEEZES.slice(1)) {
            if (wave?.spot.place === 'wave') break;
            const smaller = place(squeeze)!, found = await waveChoice(data, layout, smaller);
            if (found?.spot.place === 'wave') { placement = smaller; wave = found; }
          }
        }
        const placed = plates.filter(plate => placement?.plates[plate.dish.meal]);
        for (const plate of plates) if (!placed.includes(plate)) lack(plate.dish.meal, 'no-room');
        report.selected = placed.map(({ dish }) => {
          const beside = sides[plates.findIndex(plate => plate.dish === dish)]!.slice(0, placement!.sides?.[dish.meal]?.length ?? 0);
          return beside.length ? { ...dish, sides: beside.map(({ item, entry }) => ({ item, source: `library:${entry.id}` })) } : dish;
        });
        if (missing.length) report.missing = missing;
        if (!placement) return skip('insufficient-space');
        const dishes = placed.flatMap(plate => {
          const index = plates.indexOf(plate), slot = plate.dish.meal;
          return [{ food: foods[index]!, box: placement.plates[slot]! },
            ...(placement.sides?.[slot] ?? []).map((box, side) => ({ food: sideFoods[index]![side]!, box }))];
          // The plate standing lower is the nearer one, so it lies over the other.
        }).sort((a, b) => a.box.y + a.box.height - b.box.y - b.box.height);
        const composites: OverlayOptions[] = await Promise.all(dishes.map(({ food, box }) => renderPlate(food, box)));
        const person = placement.character;
        if (person) {
          if (mascot) report.mascot = mascot;
          composites.push({ input: await sharp(characterImage).resize(person.width, person.height, { fit: 'contain', background: '#00000000' }).png().toBuffer(), left: person.x, top: person.y });
        } else if (wave) {
          const { pose, picture, spot } = wave, { flip } = wavePoseFor(data.request);
          const band = layout.meals[spot.slot]!;
          // The band's own colour, read just inside the band, under the lowest trough of its wave.
          const { data: sea } = await sharp(base).extract({ left: spot.pivot.x, top: Math.round(band.y + 8), width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
          composites.push(...await renderWaveMascot(picture, spot, band, flip, `rgb(${sea[0]},${sea[1]},${sea[2]})`));
          report.wave = { pose, flip, spot };
        }
        const image = await sharp(base).composite(composites).jpeg(JPEG_OPTIONS).toBuffer();
        return { image, report: { ...report, status: 'applied', placement } };
      } catch (error) {
        return { report: { ...report, status: 'failed', reason: safeError(error) } };
      }
    },
  };

  /**
   * Workers AI chooses the main dish of each meal without a single picture, links it to a library picture when it is
   * the same dish, and otherwise has it drawn. For a new main dish that the names already settled, only the last two.
   * `keepFood` first leaves out what is no food: a name can even end like a dish, as 봉사활동 does like 규동.
   */
  async function drawWithAi(open: Partial<Record<ArtSlot, string[]>>, pictures: FoodLibrary | undefined, plates: Plate[],
    report: StoryArtReport, lack: (meal: ArtSlot, reason: MissingDish['reason']) => void,
    keepFood: (isFood: (item: string) => Promise<boolean>) => Promise<void>): Promise<void> {
    const config = options.mode === 'generate' && !options.ai ? cloudflareConfig() : undefined;
    const ai = options.ai ?? (config ? createFoodAi(config, fetch, options.readers) : undefined);
    // Without a library every dish of the day is open, and nearly all of them are plain food.
    if (pictures) await keepFood(item => isFood(item, ai, report));
    const meals = Object.keys(open) as ArtSlot[];
    if (!meals.length) return;
    // A new picture changes the key, so earlier selections are linked to the library again.
    const selectionKey = hash({ model: KEPT_BY, version: SELECTION_VERSION, menus: open, ...(pictures ? { library: pictures.version } : {}) });
    const selectionPath = resolve(cacheDir, 'selections', `${selectionKey}.json`);
    const selectionCache = await readOptional(selectionPath);
    let chosen: SelectedDish[] | undefined;
    // Older cached responses could omit dinner despite having real dinner dishes.
    if (selectionCache) {
      try { chosen = validateSelection(JSON.parse(selectionCache.toString()), open); }
      catch { /* Invalid or incomplete selections are cache misses. */ }
    }
    if (chosen) report.cacheHits++;
    else {
      if (options.mode !== 'generate' || !ai) {
        for (const meal of meals) lack(meal, options.mode !== 'generate' ? 'selection-cache-miss' : 'missing-cloudflare-config');
        return;
      }
      report.selectionCalls++;
      const rawSelection = await ai.select(open, pictures?.entries);
      chosen = validateSelection(rawSelection, open);
      await save(selectionPath, JSON.stringify(rawSelection));
    }
    const linked = chosen.map(dish => {
      // The model's link counts only when that picture really exists.
      const entry = pictures?.match(dish.item) ?? pictures?.borrow(dish.item) ?? (dish.library ? pictures?.find(dish.library) : undefined);
      return { dish: { ...dish, source: entry ? `library:${entry.id}` : 'generated' }, entry };
    });
    // One dish at a time, so a spending limit is checked before each picture.
    for (const { dish, entry } of linked) {
      if (entry) { plates.push({ dish, entry }); continue; }
      if (!options.painter) { lack(dish.meal, 'not-in-library'); continue; }
      try {
        const result = await options.painter.paint(dish);
        if ('skipped' in result) { lack(dish.meal, result.skipped); continue; }
        report.imageCalls++;
        report.imageCost = (report.imageCost ?? 0) + result.cost;
        plates.push({ dish: { ...dish, library: result.entry.id }, entry: result.entry, picture: result.picture });
      } catch (error) {
        // A failed picture costs the meal its plate, not the Story: the mascot fills it.
        report.imageError = safeError(error);
        lack(dish.meal, 'image-failed');
      }
    }
  }

  /** Without an answer kept or to be had, a text passes for food: nothing is drawn then either. */
  async function isFood(item: string, ai: FoodAi | undefined, report: StoryArtReport): Promise<boolean> {
    const path = resolve(cacheDir, 'foods', `${hash({ model: KEPT_BY, version: FOOD_CHECK_VERSION, item: item.normalize('NFC') })}.json`);
    const kept = (await readOptional(path))?.toString();
    if (kept === 'true' || kept === 'false') {
      report.cacheHits++;
      return kept === 'true';
    }
    if (options.mode !== 'generate' || !ai) return true;
    const food = await ai.isFood(item);
    await save(path, String(food));
    return food;
  }
}
