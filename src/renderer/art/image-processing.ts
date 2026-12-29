import sharp from 'sharp';

/** Pictures arrive on a flat magenta backdrop. Remove it while keeping the white plate. */
export async function cutOutBackdrop(input: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(input, { limitInputPixels: 4_194_304 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  // Flood from the edges so pink ingredients enclosed inside a white plate are preserved.
  const count = info.width * info.height, visited = new Uint8Array(count), queue = new Uint32Array(count);
  let head = 0, tail = 0;
  // The underside of a bowl reflects the backdrop at up to two thirds of its tint, so in the lower half a pixel
  // counts as backdrop only from three quarters of it. The tint itself is 70-95% on Gemini photos and about 50%
  // on Workers AI pictures. In the upper half pale pink is steam.
  const tint = (pixel: number) => {
    const i = pixel * 4, r = data[i]!, b = data[i + 2]!;
    return (Math.min(r, b) - data[i + 1]!) / Math.max(1, r, b);
  };
  const edge: number[] = [];
  for (let x = 0; x < info.width; x++) edge.push(tint(x), tint((info.height - 1) * info.width + x));
  for (let y = 0; y < info.height; y++) edge.push(tint(y * info.width), tint(y * info.width + info.width - 1));
  const least = edge.sort((a, b) => a - b)[edge.length >> 1]! * .75;
  const visit = (pixel: number) => {
    if (visited[pixel]) return;
    const i = pixel * 4, r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    if (data[i + 3]! >= 16 && !(r > g + 15 && b > g + 15 && r > 90 && b > 90 && (pixel < count / 2 || tint(pixel) > least))) return;
    visited[pixel] = 1; queue[tail++] = pixel;
  };
  for (let x = 0; x < info.width; x++) { visit(x); visit((info.height - 1) * info.width + x); }
  for (let y = 0; y < info.height; y++) { visit(y * info.width); visit(y * info.width + info.width - 1); }
  while (head < tail) {
    const pixel = queue[head++]!, x = pixel % info.width;
    data[pixel * 4 + 3] = 0;
    if (x) visit(pixel - 1);
    if (x < info.width - 1) visit(pixel + 1);
    if (pixel >= info.width) visit(pixel - info.width);
    if (pixel + info.width < count) visit(pixel + info.width);
  }
  let transparent = 0, borderOpaque = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const i = (y * info.width + x) * 4;
    if (data[i + 3]! < 16) transparent++;
    else if (x === 0 || y === 0 || x === info.width - 1 || y === info.height - 1) borderOpaque++;
  }
  const fraction = transparent / (info.width * info.height);
  if (fraction < .15 || fraction > .9 || borderOpaque > (info.width + info.height) * .04) {
    throw new Error('음식 그림의 배경 분리 또는 가장자리 검증에 실패했습니다.');
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).trim().png().toBuffer();
}

/**
 * How magenta a dark pixel is, `(red - green) / red`. The backdrop's shadow under a dish stays above the second;
 * a black or steel pot reflecting the backdrop stays below the first. Measured on seven Gemini originals.
 */
const GLAZE_TINT = .78, SHADOW_TINT = .88;

/**
 * What the edge fill leaves behind on a photo: magenta enclosed by the dish (inside a pot handle), the
 * backdrop's darker shadow under a plate, a pink rim on the outline and magenta reflected in a black glaze.
 * Clear the first two and pull the others back to the pixel's own green level.
 */
export async function removeSpill(input: Buffer): Promise<Buffer> {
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
  // Chili oil is as far from green as the shadow, but has no blue.
  const shadow = (pixel: number) => {
    const red = data[pixel * 4]!, green = data[pixel * 4 + 1]!, blue = data[pixel * 4 + 2]!;
    return red < 150 && red - green > 15 && blue > red * .5 && (red - green) / red > SHADOW_TINT;
  };
  for (let head = 0; head < tail; head++) neighbours(queue[head]!, next => {
    if (clear[next] || (spill(next) <= 70 && !shadow(next))) return;
    data[next * 4 + 3] = 0; clear[next] = 1; queue[tail++] = next;
  });
  let rim = clear;
  for (let step = 0; step < 3; step++) {
    const grown = Uint8Array.from(rim);
    for (let pixel = 0; pixel < count; pixel++) if (rim[pixel]) neighbours(pixel, next => { grown[next] = 1; });
    rim = grown;
  }
  // A bowl's underside and a dark pot pick up a magenta glow well inside the outline: red rises above green while
  // blue stays at or above it. Pull that back to neutral within a band along the lower outline. The band spreads
  // only through glowing or dark pixels, so the bowl's plain rim keeps it off the food (raw tuna has the same hue).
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
      const red = data[near * 4]!, green = data[near * 4 + 1]!, blue = data[near * 4 + 2]!;
      if (distance[near]! <= head + 1 || (!(red - green > 6 && blue >= green - 4) && Math.max(red, green, blue) > 110)) return;
      distance[near] = head + 1; next.push(near);
    });
    frontier = Uint32Array.from(next);
  }
  const lower = top + (bottom - top) * 0.55;
  for (let pixel = 0; pixel < count; pixel++) {
    // WebP stores color at half resolution, so magenta left under a transparent pixel would tint the outline.
    if (clear[pixel]) { data.fill(255, pixel * 4, pixel * 4 + 3); continue; }
    const i = pixel * 4, red = data[i]!, green = data[i + 1]!, blue = data[i + 2]!, cast = spill(pixel);
    const near = distance[pixel]! <= reach && pixel / width >= lower && red - green > 15;
    const glaze = near && green < 60 && red < 130 && blue > red * .4;
    // Where a dark pot meets its shadow the outline is a mix of both.
    if (glaze && rim[pixel]) data[i + 3] = Math.round(data[i + 3]! * Math.min(1, Math.max(0, (SHADOW_TINT - (red - green) / red) / (SHADOW_TINT - GLAZE_TINT))));
    if (glaze || (near && blue >= green - 4 && (green > red * .45 || red < 110))) {
      data[i] = Math.min(red, green + 8); data[i + 2] = Math.min(blue, green + 6);
      continue;
    }
    const limit = rim[pixel] && cast > 24 ? green + 24 : cast > 20 && green < 70 ? green + 10 : 255;
    data[i] = Math.min(data[i]!, limit); data[i + 2] = Math.min(data[i + 2]!, limit);
  }
  return sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

/** Longest side of a library picture; a plate is shown at up to 600 px wide. */
export const FOOD_LIBRARY_SIZE = 640;

/** A photo on a flat magenta backdrop, cut out and sized as a library picture (transparent WebP). */
export async function libraryPicture(photo: Buffer): Promise<Buffer> {
  const cut = await removeSpill(await cutOutBackdrop(await sharp(photo, { limitInputPixels: 4_194_304 }).png().toBuffer()));
  return sharp(cut).trim().resize(FOOD_LIBRARY_SIZE, FOOD_LIBRARY_SIZE, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 90, alphaQuality: 100, effort: 4 }).toBuffer();
}
