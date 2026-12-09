// Cuts the pre-made food photos out of their magenta background and writes the bundled library pictures.
// Local only: no model is called. The originals are made by hand in an image generator, one dish per file.
//   npx tsx scripts/illustrations/food-library.ts [--inbox=output/food-library/inbox] [--sheet=output/food-library/sheet.jpg]
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { assetUrl } from '../../src/config/paths.js';
import { cutOutBackdrop } from '../../src/renderer/art/image-processing.js';
import { plateAspect, renderPlate } from '../../src/renderer/art/plate-compositor.js';
import { FOOD_LIBRARY_SIZE, type FoodLibraryEntry } from '../../src/renderer/art/food-library.js';

const OUTPUT = fileURLToPath(assetUrl('illustrations/food/'));
const argument = (name: string) => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const inbox = resolve(argument('inbox') ?? 'output/food-library/inbox');
const sheet = argument('sheet');
const library = JSON.parse(await readFile(resolve(OUTPUT, 'library.json'), 'utf8')) as FoodLibraryEntry[];

/**
 * What the edge fill leaves behind on a photo: magenta enclosed by the dish (inside a pot handle), the
 * backdrop's darker shadow under a plate, a pink rim on the outline and magenta reflected in a black glaze.
 * Clear the first two and pull the others back to the pixel's own green level.
 */
async function removeSpill(input: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info, count = width * height;
  const spill = (pixel: number) => Math.min(data[pixel * 4]!, data[pixel * 4 + 2]!) - data[pixel * 4 + 1]!;
  const neighbours = (pixel: number, visit: (next: number) => void) => {
    const x = pixel % width;
    if (x) visit(pixel - 1);
    if (x < width - 1) visit(pixel + 1);
    if (pixel >= width) visit(pixel - width);
    if (pixel + width < count) visit(pixel + width);
  };
  const clear = new Uint8Array(count), queue = new Uint32Array(count);
  let tail = 0;
  // The backdrop cut crops tight, so the shadow under a dish can reach the picture's edge without touching
  // the transparent area: a strongly magenta pixel on the border starts the clearing too.
  const border = (pixel: number) => pixel < width || pixel >= count - width || pixel % width === 0 || pixel % width === width - 1;
  for (let pixel = 0; pixel < count; pixel++) {
    const i = pixel * 4;
    if (data[i + 3]! >= 16 && !(spill(pixel) > 90 && data[i]! > 150 && data[i + 2]! > 150) && !(border(pixel) && spill(pixel) > 70)) continue;
    data[i + 3] = 0; clear[pixel] = 1; queue[tail++] = pixel;
  }
  for (let head = 0; head < tail; head++) neighbours(queue[head]!, next => {
    if (clear[next] || spill(next) <= 70) return;
    data[next * 4 + 3] = 0; clear[next] = 1; queue[tail++] = next;
  });
  let rim = clear;
  for (let step = 0; step < 3; step++) {
    const grown = Uint8Array.from(rim);
    for (let pixel = 0; pixel < count; pixel++) if (rim[pixel]) neighbours(pixel, next => { grown[next] = 1; });
    rim = grown;
  }
  // A bowl's shaded underside picks up a magenta glow well inside the outline: red rises far above green
  // while blue stays just above it. Food with blue above green is either strongly coloured (tuna, berries)
  // or rare, so within a band along the lower outline a pale tint of that kind is pulled back to neutral.
  const reach = Math.round(Math.min(width, height) * .2), distance = new Uint16Array(count).fill(65535);
  let top = height, bottom = 0;
  const seeds: number[] = [];
  for (let pixel = 0; pixel < count; pixel++) {
    if (clear[pixel] || border(pixel)) { distance[pixel] = 0; seeds.push(pixel); }
    if (!clear[pixel]) { const y = Math.floor(pixel / width); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  }
  for (let head = 0, frontier = Uint32Array.from(seeds); frontier.length && head < reach; head++) {
    const next: number[] = [];
    for (const pixel of frontier) neighbours(pixel, near => {
      if (distance[near]! <= head + 1) return;
      distance[near] = head + 1; next.push(near);
    });
    frontier = Uint32Array.from(next);
  }
  const lower = top + (bottom - top) * 0.55;
  for (let pixel = 0; pixel < count; pixel++) {
    if (clear[pixel]) continue;
    const i = pixel * 4, red = data[i]!, green = data[i + 1]!, blue = data[i + 2]!, cast = spill(pixel);
    const tinted = distance[pixel]! <= reach && pixel / width >= lower && blue >= green - 4 && red - green > 15 && (green > red * .45 || red < 110);
    // A dark one near the outline is mostly the backdrop's shadow under the dish: fade it by its tint.
    const shadow = distance[pixel]! <= 24 && pixel / width >= lower && green < 60 && red < 130 && blue >= green - 4 && red - green > 15;
    if (shadow) data[i + 3] = Math.round(data[i + 3]! * Math.max(0, 1 - 1.5 * (red - green) / red));
    if (tinted || shadow) { data[i] = Math.min(red, Math.max(green, blue) + 6); data[i + 2] = Math.min(blue, green + 6); continue; }
    const limit = rim[pixel] && cast > 24 ? green + 24 : cast > 20 && green < 70 ? green + 10 : 255;
    data[i] = Math.min(data[i]!, limit); data[i + 2] = Math.min(data[i + 2]!, limit);
  }
  return sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

const originals = new Map((await readdir(inbox).catch(() => [] as string[]))
  .filter(name => /\.(webp|png|jpe?g)$/i.test(name)).map(name => [name.replace(/\.[^.]+$/, ''), resolve(inbox, name)]));
const known = new Set(library.map(entry => entry.id));
for (const id of originals.keys()) if (!known.has(id)) console.warn(`library.json에 없는 원본: ${id}`);

let written = 0;
const tiles: OverlayOptions[] = [];
const columns = 7, cell = 320, row = 330;
for (const [index, entry] of library.entries()) {
  const target = resolve(OUTPUT, `${entry.id}.webp`);
  const original = originals.get(entry.id);
  if (original) {
    const cut = await removeSpill(await cutOutBackdrop(await sharp(await readFile(original)).png().toBuffer()));
    await sharp(cut).trim().resize(FOOD_LIBRARY_SIZE, FOOD_LIBRARY_SIZE, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 90, alphaQuality: 100, effort: 4 }).toFile(target);
    written++;
  }
  const picture = await readFile(target).catch(() => undefined);
  if (!picture) { console.warn(`그림이 없는 목록 항목: ${entry.id}`); continue; }
  if (!sheet) continue;
  const left = (index % columns) * cell, top = Math.floor(index / columns) * row;
  // Alternate the lunch and dinner bands so the cut-out is checked on light and dark navy.
  const dark = index % 2 === 1;
  const width = 280, height = Math.round(width * await plateAspect(picture));
  const fit = height > 250 ? { width: Math.round(width * 250 / height), height: 250 } : { width, height };
  const plate = await renderPlate(picture, { x: 0, y: 0, ...fit });
  const label = Buffer.from(`<svg width="${cell}" height="${row}" xmlns="http://www.w3.org/2000/svg"><rect width="${cell}" height="${row}" fill="${dark ? '#1D4F9F' : '#A9D2FB'}"/><text x="${cell / 2}" y="${row - 22}" text-anchor="middle" font-family="Apple SD Gothic Neo, sans-serif" font-size="22" font-weight="600" fill="${dark ? '#ffffff' : '#0E2A5C'}">${entry.name}</text></svg>`);
  tiles.push({ input: label, left, top }, { input: plate, left: left + Math.round((cell - fit.width) / 2), top: top + 12 + Math.round((250 - fit.height) / 2) });
}
console.log(`${written}개 그림을 ${OUTPUT}에 썼습니다 (목록 ${library.length}개).`);
if (sheet) {
  await writeFile(resolve(sheet), await sharp({ create: {
    width: Math.min(library.length, columns) * cell, height: Math.ceil(library.length / columns) * row, channels: 3, background: '#d9ebfb',
  } }).composite(tiles).jpeg({ quality: 92 }).toBuffer());
  console.log(`견본 시트: ${resolve(sheet)}`);
}
