import type { OverlayOptions } from 'sharp';
import type { ArtRect } from '../../templates/story/art-placement.js';

import sharp from 'sharp';

/** Room kept free under the plate for its shadow, relative to the picture's height; the faint tail runs past it. */
export const PLATE_SHADOW = .06;
/**
 * The shadow is the dish's own outline, a little narrower and lower, so it shows only as a soft edge under
 * the rim. An ellipse of its own stuck out beside the narrow foot of a bowl. All but the opacity are
 * relative to the dish's width.
 */
const SHADOW = { color: { r: 9, g: 34, b: 86 }, opacity: .3, width: .96, drop: .035, blur: .028 };

/** Keep the largest connected shape, removing detached specks a generated picture leaves on its backdrop. */
export async function cleanCutout(input: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const count = info.width * info.height;
  const labels = new Int32Array(count), queue = new Int32Array(count);
  let label = 0, largest = 0, largestSize = 0;
  for (let start = 0; start < count; start++) {
    if (labels[start] || data[start * 4 + 3]! <= 16) continue;
    label++;
    let head = 0, tail = 1;
    queue[0] = start; labels[start] = label;
    const visit = (pixel: number) => {
      if (!labels[pixel] && data[pixel * 4 + 3]! > 16) {
        labels[pixel] = label; queue[tail++] = pixel;
      }
    };
    while (head < tail) {
      const pixel = queue[head++]!, x = pixel % info.width;
      if (x) visit(pixel - 1);
      if (x < info.width - 1) visit(pixel + 1);
      if (pixel >= info.width) visit(pixel - info.width);
      if (pixel + info.width < count) visit(pixel + info.width);
    }
    if (tail > largestSize) { largest = label; largestSize = tail; }
  }
  if (!largestSize) throw new Error('음식 그림이 비어 있습니다.');
  for (let pixel = 0; pixel < count; pixel++) if (labels[pixel] !== largest) data[pixel * 4 + 3] = 0;
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).trim().png().toBuffer();
}

/** Height over width of the box a picture needs once its shadow is added. */
export async function plateAspect(food: Buffer): Promise<number> {
  const { width = 1, height = 1 } = await sharp(food).metadata();
  return height / width * (1 + PLATE_SHADOW);
}

/** The cut-out dish scaled into its box, over a shadow that fades out around the box instead of ending at its edge. */
export async function renderPlate(food: Buffer, box: ArtRect): Promise<OverlayOptions> {
  const foodHeight = Math.round(box.height / (1 + PLATE_SHADOW));
  const dish = await sharp(food).resize(box.width, foodHeight, { fit: 'inside' }).png().toBuffer({ resolveWithObject: true });
  const { width, height } = dish.info;
  const drop = Math.round(width * SHADOW.drop), blur = width * SHADOW.blur;
  const bleed = Math.ceil(drop + blur * 3);
  const left = bleed + Math.round((box.width - width) / 2), top = bleed + foodHeight - height;
  const canvas = { width: box.width + bleed * 2, height: box.height + bleed * 2, channels: 4 as const };
  const shadowWidth = Math.round(width * SHADOW.width);
  const outline = await sharp(dish.data).resize(shadowWidth, height, { fit: 'fill' }).png().toBuffer();
  const shape = await sharp({ create: { ...canvas, background: { ...SHADOW.color, alpha: 1 } } })
    .composite([{ input: outline, left: left + Math.round((width - shadowWidth) / 2), top: top + drop, blend: 'dest-in' }])
    .png().toBuffer();
  const shadow = await sharp(shape).blur(blur).linear([1, 1, 1, SHADOW.opacity], [0, 0, 0, 0]).png().toBuffer();
  const input = await sharp(shadow).composite([{ input: dish.data, left, top }]).png().toBuffer();
  return { input, left: box.x - bleed, top: box.y - bleed };
}
