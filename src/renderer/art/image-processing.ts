import sharp from 'sharp';

/** Pictures arrive on a flat magenta backdrop. Remove it while keeping the white plate. */
export async function cutOutBackdrop(input: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(input, { limitInputPixels: 4_194_304 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  // Flood from the edges so pink ingredients enclosed inside a white plate are preserved.
  const count = info.width * info.height, visited = new Uint8Array(count), queue = new Uint32Array(count);
  let head = 0, tail = 0;
  const visit = (pixel: number) => {
    if (visited[pixel]) return;
    const i = pixel * 4, r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    if (data[i + 3]! >= 16 && !(r > g + 15 && b > g + 15 && r > 90 && b > 90)) return;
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

/** How magenta a dark pixel is, `(red - green) / red`: up to the first it is the dish, from the second the backdrop's shadow. */
const GLAZE_TINT = .5, SHADOW_TINT = .8;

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
    // A dark one near the outline is either the backdrop's shadow under the dish or a black glaze reflecting the
    // backdrop. The shadow is still magenta (red loses about 90% to green), the glaze only tinted (20-50%), so
    // fade between the two: fading by tint alone tore the lower edge of black pots.
    const shadow = distance[pixel]! <= 24 && pixel / width >= lower && green < 60 && red < 130 && blue >= green - 4 && red - green > 15;
    if (shadow) data[i + 3] = Math.round(data[i + 3]! * Math.min(1, Math.max(0, (SHADOW_TINT - (red - green) / red) / (SHADOW_TINT - GLAZE_TINT))));
    if (tinted || shadow) { data[i] = Math.min(red, Math.max(green, blue) + 6); data[i + 2] = Math.min(blue, green + 6); continue; }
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
