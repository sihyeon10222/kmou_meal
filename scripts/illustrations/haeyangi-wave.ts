// Cuts the 해양이 wave poses out of their magenta background and writes the bundled pictures.
// Local only: no model is called. The originals were drawn in the Gemini app from the original mascot, one pose per file.
//   npx tsx scripts/illustrations/haeyangi-wave.ts [--inbox=output/haeyangi-wave] [--sheet=output/haeyangi-wave/sheet.jpg]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { assetUrl } from '../../src/config/paths.js';
import { cutOutBackdrop, FOOD_LIBRARY_SIZE, libraryPicture } from '../../src/renderer/art/image-processing.js';
import { WAVE_POSE_NAMES } from '../../src/renderer/art/wave-mascot.js';

const OUTPUT = fileURLToPath(assetUrl('illustrations/haeyangi-wave/'));
const argument = (name: string) => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const inbox = resolve(argument('inbox') ?? 'output/haeyangi-wave');
const sheet = argument('sheet');
// Pink is close enough to magenta that spill removal greys it out: these keep their colours and skip that step.
const PINK = new Set(['shell']);

await mkdir(OUTPUT, { recursive: true });
let written = 0;
const tiles: OverlayOptions[] = [];
for (const [index, name] of WAVE_POSE_NAMES.entries()) {
  const original = await readFile(resolve(inbox, `${name}.png`)).catch(() => undefined);
  const target = resolve(OUTPUT, `${name}.webp`);
  if (original) {
    const picture = PINK.has(name)
      ? await sharp(await cutOutBackdrop(await sharp(original, { limitInputPixels: 4_194_304 }).png().toBuffer())).trim()
        .resize(FOOD_LIBRARY_SIZE, FOOD_LIBRARY_SIZE, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 90, alphaQuality: 100, effort: 4 }).toBuffer()
      : await libraryPicture(original);
    await writeFile(target, picture);
    written++;
  }
  if (!sheet) continue;
  const picture = await readFile(target).catch(() => undefined);
  if (!picture) { console.warn(`그림이 없는 포즈: ${name}`); continue; }
  // Each pose on the light lunch band and the navy dinner band, to check the cut-out on both.
  for (const [row, background] of ['#A9D2FB', '#1D4F9F'].entries()) {
    tiles.push({ input: await sharp(picture).resize(280, 280, { fit: 'contain', background }).flatten({ background })
      .extend({ top: 10, bottom: 10, left: 10, right: 10, background }).toBuffer(), left: index * 300, top: row * 300 });
  }
}
console.log(`${written}개 포즈를 ${OUTPUT}에 썼습니다 (목록 ${WAVE_POSE_NAMES.length}개).`);
if (sheet) {
  await writeFile(resolve(sheet), await sharp({ create: { width: WAVE_POSE_NAMES.length * 300, height: 600, channels: 3, background: '#ffffff' } })
    .composite(tiles).jpeg({ quality: 90 }).toBuffer());
  console.log(`견본 시트: ${resolve(sheet)}`);
}
