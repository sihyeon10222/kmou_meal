import type { OverlayOptions } from 'sharp';
import type { ArtRect, PlateShape } from '../../templates/story/art-placement.js';

import sharp from 'sharp';

/** Room kept free under the plate for its shadow, relative to the picture's height; the faint tail runs past it. */
export const PLATE_SHADOW = .06;
/**
 * The shadow is the dish's own outline, a little narrower and lower, so it shows only as a soft edge under
 * the rim. An ellipse of its own stuck out beside the narrow foot of a bowl. All but the opacity are
 * relative to the dish's width.
 */
const SHADOW = { color: { r: 9, g: 34, b: 86 }, opacity: .3, width: .96, drop: .035, blur: .028 };

/** The box a picture needs once its shadow is added, and how far the dish reaches into the corners of that box. */
export async function plateShape(food: Buffer): Promise<Required<PlateShape>> {
  const { data, info: { width, height } } = await sharp(food).ensureAlpha().extractChannel(3).raw().toBuffer({ resolveWithObject: true });
  const boxHeight = height * (1 + PLATE_SHADOW);
  let reach = 1;
  for (let y = 0; y < height; y++) {
    const row = data.subarray(y * width, (y + 1) * width), first = row.findIndex(alpha => alpha > 16);
    if (first < 0) continue;
    const last = row.findLastIndex(alpha => alpha > 16), middle = width / 2;
    reach = Math.max(reach, Math.hypot(Math.max(middle - first, last + 1 - middle) / middle, (y + .5) / boxHeight * 2 - 1));
  }
  return { aspect: boxHeight / width, reach };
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
