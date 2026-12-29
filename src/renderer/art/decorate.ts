import { assetUrl } from '../../config/paths.js';
import { readOptional, save } from './cache.js';
import { cutOutBackdrop } from './image-processing.js';
import type { StoryArtMode } from '../../domain/art.js';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { cleanCutout, plateAspect, renderPlate } from './plate-compositor.js';
import { CloudflareAiError, cloudflareConfig, createFoodAi, FOOD_IMAGE_MODEL, FOOD_SELECTION_MODEL, type CloudflareAiFailure, type FoodAi } from '../../clients/cloudflare/food-ai.js';
import { safeError } from '../../utils/safe-error.js';
import { JPEG_OPTIONS } from '../jpeg.js';
import type { Restaurant, StoryRenderData } from '../../domain/story.js';
import { ART_SECTIONS, findArtPlacement, type ArtPlacement, type ArtSlot, type StoryArtLayout } from '../../templates/story/art-placement.js';
import { MASCOT_FRAME, mascotFor, type Mascot } from './mascot.js';
import { renderWaveMascot, wavePicture, wavePoseFor, wavePoseOrder, type WavePicture, type WavePoseName } from './wave-mascot.js';
import { findWaveSpot, type WaveSpot } from '../../templates/story/wave-placement.js';
import type { FoodLibrary, FoodLibraryEntry } from './food-library.js';
import { cellLines } from '../../domain/closure.js';

import sharp, { type OverlayOptions } from 'sharp';

export interface SelectedDish {
  meal: ArtSlot; item: string; dish?: string; description: string;
  /** The library picture the description model linked this dish to; checked against the library before use. */
  library?: string;
  /** Where the picture shown came from: `library:<id>` or `generated`. */
  source?: string;
}
/** A meal shown without a picture, so the next pictures to make can be read from the run. */
export interface MissingDish {
  meal: ArtSlot; items: string[];
  reason: 'not-in-library' | 'no-room' | 'selection-cache-miss' | 'image-cache-miss' | 'missing-cloudflare-config' | 'image-budget' | 'image-failed';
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
  selected?: SelectedDish[]; missing?: MissingDish[]; placement?: ArtPlacement; mascot?: Mascot;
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
  mode: StoryArtMode; cacheDir?: string; size?: number; ai?: FoodAi;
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
  /** Pre-made pictures, used before anything is generated. */
  library?: () => Promise<FoodLibrary>;
  /** In `generate` mode, draws what the library lacks instead of Workers AI's image model. */
  painter?: FoodPainter;
}
const STYLE_VERSION = 'food-only-v9-photo';
const SELECTION_VERSION = 'main-dish-v3-item-described';
const DEFAULT_CHARACTER = assetUrl('illustrations/haeyangi.png');
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** The meals that get a picture. */
const ILLUSTRATED: Record<Restaurant, readonly ArtSlot[]> = {
  badaro: ['breakfast', 'lunch', 'dinner'],
  dormitory: ['breakfast', 'lunch', 'dinner'],
  teacher: ['breakfast', 'lunch', 'dinner'],
  snack: ['western', 'set-meal', 'ramen', 'snack'],
};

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

export function foodPrompt(dish: SelectedDish): string {
  const description = dish.description.replace(/\b(?:with a side of|alongside|accompanied by|served alongside)\b[\s\S]*$/i, '').trim().replace(/[.,;\s]+$/, '');
  // Naming the dish first lets the image model use what it knows about it; the description fills in the rest.
  const subject = dish.dish ? `${dish.dish.replace(/[.\s]+$/, '')}: ${description}` : description;
  return `A photorealistic, appetizing studio food photograph of ${subject}. Show ONLY this ONE dish in one bowl or plate, seen from a 45-degree angle, with soft even lighting, sharp focus and natural colors. No separate rice bowl, side dishes, cutlery, table, hands, people, mascot, cloud, speech bubble, thought bubble, icons, text, letters, labels, writing or watermark. The entire dish and plate must be fully visible, centered with generous even margin on all sides. The dish fills about 70 percent of the square. Outside the dish and plate is perfectly flat solid vivid magenta #FF00FF filling all four canvas edges. No shadow, reflection or glow outside the plate.`;
}

interface Plate { dish: SelectedDish; entry?: FoodLibraryEntry | undefined; picture?: Buffer; raw?: Buffer; key?: string; path?: string }

export function createStoryArt(options: StoryArtOptions): StoryArtDecorator {
  const cacheDir = resolve(options.cacheDir ?? '.cache/story-art');
  const size = options.size ?? 1024;
  if (![256, 512, 768, 1024].includes(size)) throw new Error('Story 음식 이미지 크기: 256 / 512 / 768 / 1024');
  const characters = new Map<string, Promise<Buffer>>();
  const usesAi = options.mode === 'generate' || options.mode === 'cache';
  return {
    async decorate(data, layout, base) {
      const report: StoryArtReport = { status: 'skipped', selectionCalls: 0, imageCalls: 0, cacheHits: 0 };
      const skip = (reason: string): StoryArtResult => ({ report: { ...report, reason } });
      if (options.mode === 'off') return skip('disabled');
      // Only meals whose band is on this Story; a scoped Story shows one band.
      const menus = Object.fromEntries(Object.entries(artMenus(data)).filter(([slot]) => layout.meals[slot as ArtSlot]));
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
        for (const [meal, items] of (options.food === false ? [] : Object.entries(menus)) as [ArtSlot, string[]][]) {
          const pick = pictures?.pick(items);
          if (pick) plates.push({ dish: { meal, item: pick.item, description: pick.entry.looks, source: `library:${pick.entry.id}` }, entry: pick.entry });
          else open[meal] = items;
        }
        const lack = (meal: ArtSlot, reason: MissingDish['reason']) => { missing.push({ meal, items: menus[meal]!, reason }); };
        if (!usesAi) for (const meal of Object.keys(open) as ArtSlot[]) lack(meal, 'not-in-library');
        else if (Object.keys(open).length) {
          try { await drawWithAi(open, pictures, plates, report, lack); }
          catch (error) {
            // With a painter, the library plates still go out when the AI fails; only the open meals lose theirs.
            if (!options.painter) throw error;
            report.imageError = safeError(error);
            if (error instanceof CloudflareAiError) report.cloudflareError = error.failure;
            for (const meal of Object.keys(open) as ArtSlot[]) {
              if (!plates.some(plate => plate.dish.meal === meal) && !missing.some(dish => dish.meal === meal)) lack(meal, 'image-failed');
            }
          }
        }
        // Placement goes band by band from the top, as the menu reads.
        plates.sort((a, b) => ART_SECTIONS.indexOf(a.dish.meal) - ART_SECTIONS.indexOf(b.dish.meal));

        const foods = await Promise.all(plates.map(async plate => plate.picture ?? (plate.entry
          ? pictures!.image(plate.entry.id) : cleanCutout(await cutOutBackdrop(plate.raw!)))));
        const aspects = await Promise.all(foods.map(plateAspect));
        const placement = findArtPlacement(layout, plates.map((plate, index) => ({ slot: plate.dish.meal, aspect: aspects[index]! })),
          // The mascot fills a meal the library has no picture for before a band that is never illustrated.
          options.mascots === false ? undefined
            : { aspect: MASCOT_FRAME.height / MASCOT_FRAME.width, prefer: Object.keys(open) as ArtSlot[], bands: Object.keys(menus) as ArtSlot[] });
        const placed = plates.filter(plate => placement?.plates[plate.dish.meal]);
        for (const plate of plates) if (!placed.includes(plate)) lack(plate.dish.meal, 'no-room');
        report.selected = placed.map(plate => plate.dish);
        if (missing.length) report.missing = missing;
        if (!placement) return skip('insufficient-space');
        const composites: OverlayOptions[] = await Promise.all(placed.map(plate =>
          renderPlate(foods[plates.indexOf(plate)]!, placement.plates[plate.dish.meal]!)));
        const person = placement.character;
        if (person) {
          if (mascot) report.mascot = mascot;
          composites.push({ input: await sharp(characterImage).resize(person.width, person.height, { fit: 'contain', background: '#00000000' }).png().toBuffer(), left: person.x, top: person.y });
        } else if (options.waveMascot !== false && options.mascots !== false) {
          // One 해양이 per Story: the wave pose only where no band already shows the mascot.
          const { flip, seed } = wavePoseFor(data.request);
          const snack = data.request.restaurant === 'snack';
          // Another pose on a wave comes before the dealt one in the header corner, which is only for the snack bar
          // and for waves without room for any pose.
          let found: { pose: WavePoseName; picture: WavePicture; spot: WaveSpot } | undefined;
          for (const pose of wavePoseOrder(seed)) {
            const picture = await wavePicture(pose);
            const spot = findWaveSpot(layout, Object.values(placement.plates), picture.pose, seed, snack);
            if (spot && (!found || spot.place === 'wave')) found = { pose, picture, spot };
            if (spot && (snack || spot.place === 'wave')) break;
          }
          if (found) {
            const { pose, picture, spot } = found;
            const band = layout.meals[spot.slot]!;
            // The band's own colour, read just inside the band, under the lowest trough of its wave.
            const { data: sea } = await sharp(base).extract({ left: spot.pivot.x, top: Math.round(band.y + 8), width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
            composites.push(...await renderWaveMascot(picture, spot, band, flip, `rgb(${sea[0]},${sea[1]},${sea[2]})`));
            report.wave = { pose, flip, spot };
          }
        }
        const image = await sharp(base).composite(composites).jpeg(JPEG_OPTIONS).toBuffer();
        return { image, report: { ...report, status: 'applied', placement } };
      } catch (error) {
        return { report: {
          ...report, status: 'failed', reason: safeError(error),
          ...(error instanceof CloudflareAiError ? { cloudflareError: error.failure } : {}),
        } };
      }
    },
  };

  /**
   * Kept for when the library covers too few meals: Workers AI chooses the main dish of each meal the
   * library lacks, links it to a library picture when it is the same dish, and otherwise draws it.
   */
  async function drawWithAi(open: Partial<Record<ArtSlot, string[]>>, pictures: FoodLibrary | undefined, plates: Plate[],
    report: StoryArtReport, lack: (meal: ArtSlot, reason: MissingDish['reason']) => void): Promise<void> {
    const meals = Object.keys(open) as ArtSlot[];
    const config = options.mode === 'generate' && !options.ai ? cloudflareConfig() : undefined;
    const ai = options.ai ?? (config ? createFoodAi(config) : undefined);
    // A new picture changes the key, so earlier selections are linked to the library again.
    const selectionKey = hash({ model: FOOD_SELECTION_MODEL, version: SELECTION_VERSION, menus: open, ...(pictures ? { library: pictures.version } : {}) });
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
    const drawn: Plate[] = chosen.map(dish => {
      // The model's link counts only when that picture really exists.
      const entry = pictures?.match(dish.item) ?? (dish.library ? pictures?.find(dish.library) : undefined);
      return { dish: { ...dish, source: entry ? `library:${entry.id}` : 'generated' }, entry };
    });
    if (options.painter) {
      await paint(options.painter, drawn, plates, report, lack);
      return;
    }
    // Check every cached image before spending anything on generation.
    const ready: Plate[] = [];
    for (const plate of drawn) {
      if (!plate.entry) {
        // A different translation or menu context must not regenerate the same dish.
        plate.key = hash({ model: FOOD_IMAGE_MODEL, version: STYLE_VERSION, size, item: plate.dish.item.normalize('NFC'), meal: plate.dish.meal });
        plate.path = resolve(cacheDir, 'images', `${plate.key}.raw.png`);
        const raw = await readOptional(plate.path);
        if (raw) { plate.raw = raw; report.cacheHits++; }
        else if (options.mode !== 'generate' || !ai) {
          lack(plate.dish.meal, options.mode !== 'generate' ? 'image-cache-miss' : 'missing-cloudflare-config');
          continue;
        }
      }
      ready.push(plate);
    }
    // Generate missing dishes concurrently.
    await Promise.all(ready.map(async plate => {
      if (!plate.entry && !plate.raw) {
        const prompt = foodPrompt(plate.dish);
        report.imageCalls++;
        const generated = await ai!.image(prompt, size, parseInt(plate.key!.slice(0, 8), 16) % 2147483647);
        // Save raw results too: changing the matte/composition must never require generation again.
        plate.raw = await sharp(generated, { limitInputPixels: 4_194_304 }).png().toBuffer();
        await save(plate.path!, plate.raw);
        await save(plate.path!.replace('.raw.png', '.json'), JSON.stringify({ model: FOOD_IMAGE_MODEL, size, prompt, dish: plate.dish }));
      }
    }));
    plates.push(...ready);
  }

  /** One dish at a time, so a spending limit is checked before each picture. */
  async function paint(painter: FoodPainter, drawn: Plate[], plates: Plate[], report: StoryArtReport,
    lack: (meal: ArtSlot, reason: MissingDish['reason']) => void): Promise<void> {
    for (const plate of drawn) {
      if (plate.entry) { plates.push(plate); continue; }
      try {
        const result = await painter.paint(plate.dish);
        if ('skipped' in result) { lack(plate.dish.meal, result.skipped); continue; }
        report.imageCalls++;
        report.imageCost = (report.imageCost ?? 0) + result.cost;
        plates.push({ ...plate, entry: result.entry, picture: result.picture, dish: { ...plate.dish, library: result.entry.id, source: 'generated' } });
      } catch (error) {
        // A failed picture costs the meal its plate, not the Story: the mascot fills it.
        report.imageError = safeError(error);
        lack(plate.dish.meal, 'image-failed');
      }
    }
  }
}
