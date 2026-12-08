// Draws the 해양이 expression and pose variants from the supplied original. Local only: no model is called.
//   npx tsx scripts/illustrations/haeyangi-variants.ts [--sheet=output/haeyangi]
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import sharp, { type OverlayOptions } from 'sharp';
import { assetUrl } from '../../src/config/paths.js';
import { MASCOTS, MASCOT_FRAME, type Mascot } from '../../src/renderer/art/mascot.js';

const SOURCE = fileURLToPath(assetUrl('illustrations/haeyangi.png'));
const OUTPUT = fileURLToPath(assetUrl('illustrations/haeyangi/'));
const sheet = process.argv.find(arg => arg.startsWith('--sheet='))?.slice('--sheet='.length);
const W = 1317, H = 1194;
/** The original's painted area; every variant keeps this frame so one placement fits them all. */
const BOX = { left: 164, top: 23, width: 970, height: 1149 };
const INK = '#0d0909', SKIN = '#5bcffb', MOUTH = '#ee5262', TONGUE = '#fc8b8c', YELLOW = '#ffcf11', PINK = '#ff6b84';
/** Midpoint between the eyes; the face leans 9.7 degrees with the head. */
const FACE = 'translate(699 510) rotate(9.7)';
const svg = (body: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${body}</svg>`);
const stroke = (d: string, width = 18) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;

const heart = (cx: number, cy: number, size: number, rotate = 0, fill = PINK) => `<path transform="translate(${cx} ${cy}) rotate(${rotate}) scale(${size})" fill="${fill}" d="M0,.42 C-.62,.02 -.52,-.48 -.22,-.48 C-.08,-.48 0,-.38 0,-.28 C0,-.38 .08,-.48 .22,-.48 C.52,-.48 .62,.02 0,.42 Z"/>`;
const star = (cx: number, cy: number, radius: number, attributes: string) => {
  const points = Array.from({ length: 10 }, (_, index) => {
    const reach = index % 2 ? radius * .46 : radius, angle = -Math.PI / 2 + index * Math.PI / 5;
    return `${(cx + reach * Math.cos(angle)).toFixed(1)},${(cy + reach * Math.sin(angle)).toFixed(1)}`;
  });
  return `<polygon points="${points.join(' ')}" ${attributes}/>`;
};
const twinkle = (cx: number, cy: number, radius: number) => `<path transform="translate(${cx} ${cy}) scale(${radius})" fill="${YELLOW}" d="M0,-1 Q.16,-.16 1,0 Q.16,.16 0,1 Q-.16,.16 -1,0 Q-.16,-.16 0,-1 Z"/>`;
const note = (cx: number, cy: number, size: number, rotate: number) => `<g transform="translate(${cx} ${cy}) rotate(${rotate}) scale(${size})" fill="${YELLOW}" stroke="${YELLOW}" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="0" cy="0" rx="17" ry="12.5" transform="rotate(-22)" stroke="none"/><path d="M14,-5 L14,-66" stroke-width="9" fill="none"/><path d="M14,-66 Q40,-58 40,-30 Q32,-46 14,-48 Z" stroke-width="6"/></g>`;

// Eyes sit 80px either side of the face's midpoint; `side` is -1 for the left eye and 1 for the right.
const eyes = {
  dot: (side: number) => `<ellipse cx="${80 * side}" cy="0" rx="26" ry="32" fill="${INK}"/>`,
  up: (side: number) => stroke(`M${80 * side - 30},12 Q${80 * side},-36 ${80 * side + 30},12`),
  down: (side: number) => stroke(`M${80 * side - 30},-10 Q${80 * side},32 ${80 * side + 30},-10`),
  squeeze: (side: number) => stroke(`M${106 * side},-24 L${58 * side},0 L${106 * side},24`),
  sparkle: (side: number) => `<circle cx="${80 * side}" cy="0" r="37" fill="${INK}"/><circle cx="${80 * side - 12}" cy="-14" r="13" fill="#fff"/><circle cx="${80 * side + 14}" cy="14" r="6.5" fill="#fff"/>`,
  heart: (side: number) => heart(80 * side, 2, 94, 0, '#f24a63'),
  star: (side: number) => star(80 * side, 0, 46, `fill="${YELLOW}" stroke="${INK}" stroke-width="8" stroke-linejoin="round"`),
  wide: (side: number) => `<ellipse cx="${80 * side}" cy="-6" rx="24" ry="30" fill="${INK}"/><circle cx="${80 * side - 8}" cy="-16" r="8" fill="#fff"/>`,
};
const OPEN = 'M-62,50 Q0,66 62,50 Q66,96 34,124 Q0,146 -34,124 Q-66,96 -62,50 Z';
const openMouth = (outline: number) => `<clipPath id="mouth"><path d="${OPEN}"/></clipPath><path d="${OPEN}" fill="${MOUTH}"/><ellipse cx="0" cy="136" rx="48" ry="36" fill="${TONGUE}" clip-path="url(#mouth)"/>${stroke(OPEN, outline)}`;
const mouths = {
  open: openMouth(18),
  big: `<g transform="translate(0 -8) scale(1.16)">${openMouth(15.5)}</g>`,
  smile: stroke('M-44,62 Q0,106 44,62'),
  grin: stroke('M-60,54 Q0,122 60,54'),
  cat: stroke('M-48,64 Q-24,100 0,70 Q24,100 48,64'),
  o: `<ellipse cx="0" cy="92" rx="22" ry="28" fill="${MOUTH}" stroke="${INK}" stroke-width="16"/>`,
  tongue: `<path d="M2,86 Q2,128 24,128 Q46,128 44,80 Z" fill="${TONGUE}" stroke="${INK}" stroke-width="14" stroke-linejoin="round"/>${stroke('M-46,60 Q0,108 46,60')}`,
  drool: `${stroke('M-44,62 Q0,106 44,62')}<path d="M40,84 Q26,112 40,122 Q54,112 40,84 Z" fill="#e6f6ff" stroke="${INK}" stroke-width="7" stroke-linejoin="round"/>`,
};
/** The face is one flat colour, so the original eyes and mouth are painted out with it. */
const FACE_PATCH = `<g transform="${FACE}" fill="${SKIN}"><ellipse cx="-80" cy="0" rx="36" ry="42"/><ellipse cx="80" cy="0" rx="36" ry="42"/><ellipse cx="0" cy="92" rx="84" ry="68"/></g>`;

interface Circle { x: number; y: number; r: number }
/** The outline of two circles joined by their outer tangents: a mitten arm from shoulder to hand. */
function hull(a: Circle, b: Circle, grow: number): string {
  const r1 = a.r + grow, r2 = b.r + grow, dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
  const ux = dx / length, uy = dy / length, along = (r1 - r2) / length, across = Math.sqrt(1 - along * along);
  const tangent = (sign: number) => [ux * along - uy * across * sign, uy * along + ux * across * sign] as const;
  const p = tangent(1), q = tangent(-1);
  return `<circle cx="${a.x}" cy="${a.y}" r="${r1}"/><circle cx="${b.x}" cy="${b.y}" r="${r2}"/><polygon points="${a.x + r1 * p[0]},${a.y + r1 * p[1]} ${b.x + r2 * p[0]},${b.y + r2 * p[1]} ${b.x + r2 * q[0]},${b.y + r2 * q[1]} ${a.x + r1 * q[0]},${a.y + r1 * q[1]}"/>`;
}
const SHOULDER: Circle = { x: 886, y: 860, r: 36 };
const hands = {
  up: { x: 992, y: 792, r: 50 },
  out: { x: 1010, y: 880, r: 50 },
  cheek: { x: 942, y: 748, r: 50 },
};
const arm = (hand: Circle) => `<g fill="${INK}">${hull(SHOULDER, hand, 9)}</g><g fill="${SKIN}">${hull(SHOULDER, hand, -9)}</g>`;

// Marks replace the original's yellow accents beside the spoon. They are flat yellow or pink so they
// read on both the light lunch band and the navy dinner band.
const marks = {
  hearts: heart(238, 352, 96, -14) + heart(190, 296, 50, 12),
  twinkles: twinkle(236, 350, 62) + twinkle(198, 290, 26) + twinkle(300, 296, 18),
  notes: note(226, 388, 1.25, -12) + note(288, 330, .8, 14),
  // A figure leaning right lifts its marks, so these start lower and stay out of the bubbles' corner.
  low: twinkle(222, 368, 44) + twinkle(286, 330, 20),
};

interface Recipe {
  face: [keyof typeof eyes, keyof typeof eyes, keyof typeof mouths];
  arm?: keyof typeof hands;
  marks?: keyof typeof marks;
  /** Degrees clockwise. */
  tilt?: number;
}
const recipes: Record<Exclude<Mascot, 'classic'>, Recipe> = {
  smile: { face: ['up', 'up', 'open'] },
  wink: { face: ['dot', 'up', 'open'], arm: 'up' },
  sparkle: { face: ['sparkle', 'sparkle', 'cat'], marks: 'twinkles', tilt: -5 },
  heart: { face: ['heart', 'heart', 'open'], marks: 'hearts', arm: 'cheek' },
  yummy: { face: ['up', 'up', 'tongue'], marks: 'low', tilt: 5 },
  delicious: { face: ['squeeze', 'squeeze', 'big'], arm: 'cheek' },
  wow: { face: ['wide', 'wide', 'o'], arm: 'out' },
  content: { face: ['down', 'down', 'smile'], marks: 'notes' },
  star: { face: ['star', 'star', 'grin'], arm: 'up', marks: 'twinkles' },
  drool: { face: ['sparkle', 'sparkle', 'drool'] },
  hum: { face: ['down', 'down', 'cat'], marks: 'notes', arm: 'up', tilt: -5 },
  cheer: { face: ['up', 'up', 'big'], arm: 'up', marks: 'low', tilt: 4 },
  love: { face: ['heart', 'heart', 'cat'], marks: 'hearts', tilt: -5 },
  cheeky: { face: ['dot', 'up', 'tongue'], arm: 'out' },
  proud: { face: ['up', 'up', 'cat'], arm: 'out', marks: 'twinkles' },
};

const original = await sharp(SOURCE).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
if (original.info.width !== W || original.info.height !== H) throw new Error(`해양이 원본 크기가 ${W}x${H}가 아닙니다.`);
const pixel = (data: Buffer, x: number, y: number) => data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4);

/** Removes the yellow accents by colour: the spoon's outline starts 3px below them. */
function withoutMarks(): Buffer {
  const data = Buffer.from(original.data);
  for (let y = 270; y < 430; y++) for (let x = 150; x < 325; x++) {
    const p = pixel(data, x, y);
    if (p[0]! > 110 && p[2]! < 150) p[3] = 0;
  }
  return data;
}

/** Cuts the lowered right arm away along the head's outline and the body's own edge. */
function armEraser(): Buffer {
  const edge = (x: number) => { for (let y = 760; y < 900; y++) if (pixel(original.data, x, y)[3]! < 128) return y; return 900; };
  // The head's outline is measured where the gap above the arm is open and extended towards the shoulder.
  const y1 = edge(912), slope = (edge(936) - y1) / 24;
  const top: [number, number][] = [];
  for (let x = 862; x <= 1022; x += 8) top.push([x, (x < 912 ? y1 + slope * (x - 912) : edge(x)) + 1]);
  const points = [...top, [1034, top.at(-1)![1]], [1034, 1009], [852, 1009], [848, 998], [856, 988], [867, 974], [860, 950], [857, 917], [864, 845]];
  return svg(`<polygon points="${points.map(point => point.join(',')).join(' ')}" fill="#000"/>`);
}
/** The body's right edge that the arm used to cover, restroked over the cut. */
const BODY_EDGE = stroke('M855,838 L847,915 Q846,950 858,972 Q860,982 848,990');

async function draw(recipe: Recipe): Promise<Buffer> {
  const layers: OverlayOptions[] = [];
  if (recipe.arm) layers.push({ input: armEraser(), blend: 'dest-out' }, { input: svg(BODY_EDGE) });
  layers.push({ input: svg(FACE_PATCH) }, { input: svg(`<g transform="${FACE}">${eyes[recipe.face[0]](-1)}${eyes[recipe.face[1]](1)}${mouths[recipe.face[2]]}</g>`) });
  if (recipe.arm) layers.push({ input: svg(arm(hands[recipe.arm])) });
  if (recipe.marks) layers.push({ input: svg(marks[recipe.marks]) });
  const image = await sharp(recipe.marks ? withoutMarks() : original.data, { raw: { width: W, height: H, channels: 4 } }).composite(layers).png().toBuffer();
  if (!recipe.tilt) return sharp(image).extract(BOX).png().toBuffer();
  // Lean the whole figure, then fit it back into the original frame standing on the same ground.
  const turned = await sharp(image).rotate(recipe.tilt, { background: '#00000000' }).png().toBuffer();
  const trimmed = await sharp(turned).trim().png().toBuffer({ resolveWithObject: true });
  const scale = Math.min(1, BOX.width / trimmed.info.width, BOX.height / trimmed.info.height);
  const fitted = await sharp(trimmed.data).resize({ width: Math.floor(trimmed.info.width * scale) }).png().toBuffer({ resolveWithObject: true });
  return sharp({ create: { width: BOX.width, height: BOX.height, channels: 4, background: '#00000000' } })
    .composite([{ input: fitted.data, left: Math.round((BOX.width - fitted.info.width) / 2), top: BOX.height - fitted.info.height }]).png().toBuffer();
}

await mkdir(OUTPUT, { recursive: true });
const drawn: { name: Mascot; image: Buffer }[] = [];
for (const name of MASCOTS) {
  if (name === 'classic') { drawn.push({ name, image: await sharp(SOURCE).extract(BOX).png().toBuffer() }); continue; }
  const full = await draw(recipes[name]);
  // Nothing may be cut off by the frame, and the thought bubbles may use its empty top-left corner.
  const { data, info } = await sharp(full).raw().toBuffer({ resolveWithObject: true });
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const alpha = data[(y * info.width + x) * 4 + 3]!;
    if (alpha > 24 && x < info.width * .25 && y < info.height * .2) throw new Error(`${name}: 말풍선이 쓰는 왼쪽 위 모서리를 침범합니다.`);
    if (alpha > 200 && (x === 0 || x === info.width - 1) && (y < 250 || y > 700)) throw new Error(`${name}: 그림이 틀 밖으로 잘립니다.`);
  }
  if (info.width !== MASCOT_FRAME.width || info.height !== MASCOT_FRAME.height) throw new Error(`${name}: 틀 크기가 다릅니다.`);
  // The original's fine texture makes PNG five times larger; the Story is published as JPEG anyway.
  const image = await sharp(full).webp({ quality: 96, alphaQuality: 100, effort: 6 }).toBuffer();
  await sharp(image).toFile(resolve(OUTPUT, `${name}.webp`));
  drawn.push({ name, image });
}
console.log(`${drawn.length - 1} variants → ${OUTPUT}`);

if (sheet) {
  // Contact sheets on the two bands the mascot stands on.
  await mkdir(sheet, { recursive: true });
  const cell = 440, columns = 4, rows = Math.ceil(drawn.length / columns);
  for (const [label, background] of [['light', '#a9d3fb'], ['navy', '#1d4f9c']] as const) {
    const tiles = await Promise.all(drawn.map(async ({ image }, index) => ({
      input: await sharp(image).resize({ height: cell - 30 }).png().toBuffer(),
      left: (index % columns) * cell + 45, top: Math.floor(index / columns) * cell + 15,
    })));
    await sharp({ create: { width: columns * cell, height: rows * cell, channels: 3, background } }).composite(tiles).jpeg({ quality: 92 }).toFile(resolve(sheet, `haeyangi-${label}.jpg`));
  }
  console.log(resolve(sheet));
}
