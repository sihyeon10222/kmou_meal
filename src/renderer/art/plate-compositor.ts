import type { ArtRect } from '../../templates/story/art-placement.js';

import sharp from 'sharp';

/** A soft shadow below the plate this deep, relative to the picture's height, so the plate sits on the band. */
export const PLATE_SHADOW = .06;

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

/** The cut-out dish scaled into its box, with a blurred shadow under the plate. */
export async function renderPlate(food: Buffer, box: ArtRect): Promise<Buffer> {
  const foodHeight = Math.round(box.height / (1 + PLATE_SHADOW));
  const dish = await sharp(food).resize(box.width, foodHeight, { fit: 'inside' }).png().toBuffer({ resolveWithObject: true });
  const { width, height } = dish.info;
  const left = Math.round((box.width - width) / 2), top = foodHeight - height;
  const shadow = Buffer.from(`<svg width="${box.width}" height="${box.height}" xmlns="http://www.w3.org/2000/svg">
    <filter id="s" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="${Math.max(4, width * .025)}"/></filter>
    <ellipse cx="${box.width / 2}" cy="${top + height * .9}" rx="${width * .4}" ry="${height * .1}" fill="#0b2a66" fill-opacity=".26" filter="url(#s)"/>
  </svg>`);
  return sharp({ create: { width: box.width, height: box.height, channels: 4, background: '#00000000' } })
    .composite([{ input: shadow, left: 0, top: 0 }, { input: dish.data, left, top }])
    .png().toBuffer();
}
