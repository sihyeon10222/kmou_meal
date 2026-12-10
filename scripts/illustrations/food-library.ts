// Cuts the pre-made food photos out of their magenta background and writes the bundled library pictures.
// Local only: no model is called. The originals are made by hand in an image generator, one dish per file.
//   npx tsx scripts/illustrations/food-library.ts [--inbox=output/food-library/inbox] [--sheet=output/food-library/sheet.jpg]
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { assetUrl } from '../../src/config/paths.js';
import { libraryPicture } from '../../src/renderer/art/image-processing.js';
import { plateAspect, renderPlate } from '../../src/renderer/art/plate-compositor.js';
import type { FoodLibraryEntry } from '../../src/renderer/art/food-library.js';

const OUTPUT = fileURLToPath(assetUrl('illustrations/food/'));
const argument = (name: string) => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const inbox = resolve(argument('inbox') ?? 'output/food-library/inbox');
const sheet = argument('sheet');
const library = JSON.parse(await readFile(resolve(OUTPUT, 'library.json'), 'utf8')) as FoodLibraryEntry[];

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
    await writeFile(target, await libraryPicture(await readFile(original)));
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
