import { readFile } from 'node:fs/promises';
import sharp, { type OverlayOptions } from 'sharp';
import { assetUrl } from '../../config/paths.js';
import type { Restaurant, StoryRequest } from '../../domain/story.js';
import { waterLine, type WavePose, type WaveSpot } from '../../templates/story/wave-placement.js';
import type { ArtRect } from '../../templates/story/art-placement.js';

/**
 * 해양이 in the water, one pose per Story: drawn in the Gemini app from the original and cut out by
 * scripts/illustrations/haeyangi-wave.ts into assets/illustrations/haeyangi-wave/.
 * `water`, `rise` and `lean` are explained on {@link WavePose}; they were set by eye for each drawing. A pose that
 * `ride`s (a board, a boat, a shell, a dolphin) sits on top of the water, so no swell laps over what it rides.
 */
export const WAVE_POSES = {
  tube: { water: .86, rise: 150, lean: .7 },
  surf: { ride: true, water: .985, rise: 160, lean: .7 },
  boat: { ride: true, water: .93, rise: 160, lean: .7 },
  jump: { water: .9, rise: 160, lean: .4 },
  telescope: { water: .8, rise: 150, lean: .2 },
  snorkel: { water: .84, rise: 150, lean: .2 },
  ramen: { water: .86, rise: 150, lean: .2 },
  fishing: { water: .84, rise: 150, lean: .2 },
  duck: { water: .86, rise: 150, lean: .7 },
  shell: { ride: true, water: .94, rise: 160, lean: .7 },
  dolphin: { ride: true, water: .88, rise: 160, lean: .7 },
} as const satisfies Record<string, Omit<WavePose, 'aspect'> & { ride?: true }>;
export type WavePoseName = keyof typeof WAVE_POSES;
export const WAVE_POSE_NAMES = Object.keys(WAVE_POSES) as WavePoseName[];

const RESTAURANTS: Restaurant[] = ['dormitory', 'badaro', 'teacher', 'snack'];

/**
 * The pose of a Story and whether it faces the other way. The four Stories of a day take consecutive poses and
 * the next day moves on by four, so all poses come round every three days; `seed` drives the slot.
 */
export function wavePoseFor({ targetDate, restaurant }: Pick<StoryRequest, 'targetDate' | 'restaurant'>): { pose: WavePoseName; flip: boolean; seed: number } {
  const day = Math.floor(Date.parse(`${targetDate}T00:00:00Z`) / 86_400_000);
  const seed = day * RESTAURANTS.length + RESTAURANTS.indexOf(restaurant);
  const flip = ((Math.imul(seed ^ 0x5bd1e995, 0x27d4eb2d) >>> 13) & 1) === 1;
  return { pose: WAVE_POSE_NAMES[seed % WAVE_POSE_NAMES.length]!, flip, seed };
}

/**
 * The dealt pose first, then the others for a Story whose waves have no room for it: first the poses no other
 * Story of the day can hold (they lie within three of this one), then the rest.
 */
export function wavePoseOrder(seed: number): WavePoseName[] {
  return [0, 4, 5, 6, 7, 1, 2, 3, 8, 9, 10].map(step => WAVE_POSE_NAMES[(seed + step) % WAVE_POSE_NAMES.length]!);
}

export interface WavePicture { image: Buffer; pose: WavePose; ride: boolean }
const pictures = new Map<WavePoseName, Promise<WavePicture>>();

/** Reads a pose once per process; a failed read is retried by the next Story. */
export function wavePicture(name: WavePoseName): Promise<WavePicture> {
  let picture = pictures.get(name);
  if (!picture) {
    picture = readFile(assetUrl(`illustrations/haeyangi-wave/${name}.webp`)).then(async image => {
      const { width, height } = await sharp(image).metadata();
      return { image, pose: { ...WAVE_POSES[name], aspect: height! / width! }, ride: 'ride' in WAVE_POSES[name] };
    });
    pictures.set(name, picture);
    picture.catch(() => { pictures.delete(name); });
  }
  return picture;
}

/**
 * The pose at its spot, leaning with the wave and cut along the water line so everything below it is under the
 * band. Unless it rides on the water, a few small swells in the band's own colour lap over
 * it where it meets the water, so it sits in the sea instead of behind a cut-out edge.
 */
export async function renderWaveMascot(picture: WavePicture, spot: WaveSpot, band: ArtRect, flip: boolean, sea: string): Promise<OverlayOptions[]> {
  const { width, height, pivot, angle } = spot;
  const sized = await sharp(picture.image).resize(width, height, { fit: 'fill' }).flop(flip).png().toBuffer();
  const turned = await sharp(sized).rotate(angle, { background: '#00000000' }).png().toBuffer({ resolveWithObject: true });
  const turn = angle * Math.PI / 180, below = picture.pose.water * height - height / 2;
  const left = Math.round(pivot.x - (turned.info.width / 2 - below * Math.sin(turn)));
  const top = Math.round(pivot.y - (turned.info.height / 2 + below * Math.cos(turn)));
  const w = turned.info.width, h = turned.info.height;
  const edge = Array.from({ length: w + 1 }, (_, i) => `L${w - i} ${(waterLine(band, left + w - i) - top).toFixed(1)}`).join(' ');
  const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><path d="M0 ${Math.min(0, -top)} H${w} ${edge} Z" fill="#fff"/></svg>`);
  const cut = await sharp(turned.data).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
  if (picture.ride) return [{ input: cut, left, top }];

  // Swells across the width the pose meets the water, highest in the middle and gone at its ends.
  const span = Math.round(width * .9), from = Math.round(pivot.x - span / 2), swells = 3;
  const rise = Math.max(5, Math.round(width * .045)), lapTop = pivot.y - rise - 4;
  const lapHeight = Math.ceil(Math.max(...[from, pivot.x, from + span].map(x => waterLine(band, x))) - lapTop) + 4;
  const lap = Array.from({ length: span + 1 }, (_, i) => {
    const t = i / span, lift = rise * Math.sin(Math.PI * t) * Math.abs(Math.sin(Math.PI * swells * t)) ** .8;
    return `${i ? 'L' : 'M'}${i} ${(waterLine(band, from + i) - lift - lapTop).toFixed(1)}`;
  }).join(' ');
  const swell = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${span + 1}" height="${lapHeight}"><path d="${lap} V${lapHeight} H0 Z" fill="${sea}"/></svg>`);
  return [{ input: cut, left, top }, { input: swell, left: from, top: lapTop }];
}
