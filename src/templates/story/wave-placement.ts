import { intersects, type ArtRect, type ArtSlot, type StoryArtLayout } from './art-placement.js';
import { WAVE_RISE, waveEdge } from '../common/wave.js';

/** A 해양이 pose as it sits in the water. */
export interface WavePose {
  /** Height over width of the picture. */
  aspect: number;
  /**
   * Where the water crosses the picture, as a share of its height from the top: through a ring, under a board or
   * a boat, at the waist of a pose standing in the water. Never deeper, so a prop is always seen.
   */
  water: number;
  /** Height shown above the water at full size. */
  rise: number;
  /**
   * How much of the water's slope the pose leans with: most for what floats (a board, a boat, a ring), little for
   * one standing in the water, who would look as if falling over.
   */
  lean: number;
}
/**
 * The picture's box before tilting, the point where it meets the water (`pivot`, which it turns about), how far it
 * leans with the wave (degrees, clockwise) and the box that shows above the water.
 */
export interface WaveSpot extends ArtRect {
  slot: ArtSlot; place: 'wave' | 'header'; angle: number; pivot: { x: number; y: number }; visible: ArtRect;
}

const TEXT_GAP = 12;
const EDGE = 24;
/** Slots every 45 px: each crest, trough and the slopes between them, so the pose always meets the wave the same way. */
const STEP = 45;
const HEADER_SCALE = .9;

/** The y of the water line at `x`, on the wave at the top of `band`. */
export function waterLine(band: ArtRect, x: number): number {
  return band.y - WAVE_RISE + waveEdge(x - band.x);
}

/**
 * A dish fills the ellipse inside its box, not the corners: 해양이 may swim into a corner the plate leaves
 * empty, so the gap between a short last line of menu and the plate below it still counts.
 */
function touchesPlate(box: ArtRect, plate: ArtRect): boolean {
  const rx = plate.width / 2 + TEXT_GAP, ry = plate.height / 2 + TEXT_GAP;
  const cx = plate.x + plate.width / 2, cy = plate.y + plate.height / 2;
  const nearX = Math.max(box.x, Math.min(cx, box.x + box.width)), nearY = Math.max(box.y, Math.min(cy, box.y + box.height));
  return ((nearX - cx) / rx) ** 2 + ((nearY - cy) / ry) ** 2 < 1;
}

/** The lean of the water at `x`, in degrees clockwise. */
export function waveAngle(band: ArtRect, x: number): number {
  return Math.atan((waterLine(band, x + 1) - waterLine(band, x - 1)) / 2) * 180 / Math.PI;
}

function mix(value: number): number {
  let n = Math.imul(value ^ (value >>> 15), 0x2c1b3c6d);
  n = Math.imul(n ^ (n >>> 12), 0x297a2d39);
  return (n ^ (n >>> 15)) >>> 0;
}

/**
 * Where 해양이 swims today. The candidates are the slots on the waves between meals (breakfast/lunch and
 * lunch/dinner) that keep clear of text, labels and plates, at full size where possible. `seed` picks one of the
 * waves that has room and a slot on it, so neighbouring days land in different places and a re-render lands in the
 * same one. Only when neither wave has room does it take the top right of the header, which `headerOnly` (the
 * snack bar, whose cells leave no wave free) always takes.
 */
export function findWaveSpot(layout: StoryArtLayout, taken: readonly ArtRect[], pose: WavePose, seed: number,
  headerOnly = false): WaveSpot | undefined {
  const bands = (Object.entries(layout.meals) as [ArtSlot, ArtRect][]).sort(([, a], [, b]) => a.y - b.y || b.x - a.x);
  if (!bands.length) return undefined;
  const baseWidth = pose.rise / pose.water / pose.aspect;
  const clear = (box: ArtRect) => layout.obstacles.every(o => !intersects(box, o, TEXT_GAP))
    && taken.every(plate => !touchesPlate(box, plate));
  const spot = (slot: ArtSlot, band: ArtRect, centre: number, scale: number, place: WaveSpot['place']) => {
    const width = Math.round(baseWidth * scale), height = Math.round(width * pose.aspect);
    const angle = Math.round(waveAngle(band, centre) * pose.lean * 10) / 10;
    const turn = angle * Math.PI / 180, above = pose.water * height;
    // It floats: in a trough the water rises on both sides, so lift it until no part of its water line dips under.
    const dips = Array.from({ length: 19 }, (_, i) => (i / 18 - .5) * width * .9)
      .map(dx => waterLine(band, centre) + Math.tan(turn) * dx - waterLine(band, centre + dx));
    const pivot = { x: Math.round(centre), y: Math.round(waterLine(band, centre) - Math.max(0, ...dips)) };
    // The part above the water, turned about the pivot: its top corners and its two ends at the water.
    const corners = [[-width / 2, -above], [width / 2, -above], [-width / 2, 0], [width / 2, 0]]
      .map(([dx, dy]) => [pivot.x + dx! * Math.cos(turn) - dy! * Math.sin(turn), pivot.y + dx! * Math.sin(turn) + dy! * Math.cos(turn)] as const);
    const left = Math.min(...corners.map(([x]) => x)), right = Math.max(...corners.map(([x]) => x));
    if (left < EDGE || right > layout.width - EDGE) return undefined;
    const top = Math.min(...corners.map(([, y]) => y));
    const bottom = Math.max(...[left, centre, right].map(at => waterLine(band, at)));
    const visible = { x: Math.floor(left), y: Math.floor(top), width: Math.ceil(right - left), height: Math.ceil(bottom - top) };
    // Everything above the water must be free; below it the band covers the pose.
    if (!clear(visible)) return undefined;
    return { x: Math.round(centre - width / 2), y: Math.round(pivot.y - above), width, height, slot, place, angle, pivot, visible };
  };

  const [topSlot, topBand] = bands[0]!;
  const header = (() => {
    // As far right as it fits once it leans with the wave there.
    const right = Math.min(topBand.x + topBand.width, layout.width) - EDGE - baseWidth * HEADER_SCALE / 2;
    for (let shift = 0; shift <= 90; shift += 10) {
      const found = spot(topSlot, topBand, right - shift, HEADER_SCALE, 'header');
      if (found) return found;
    }
    return undefined;
  })();
  if (headerOnly) return header;

  // Full size where possible, otherwise a little smaller; never deeper in the water.
  const scales = [1, .9, .8];
  const waves = bands.slice(1).filter(([, band]) => band.width > layout.width * .75).map(([slot, band]) => {
    const free: WaveSpot[] = [];
    for (let centre = band.x + STEP; centre < band.x + band.width; centre += STEP) {
      for (const scale of scales) {
        const found = spot(slot, band, centre, scale, 'wave');
        if (found) { free.push(found); break; }
      }
    }
    return free;
  }).filter(free => free.length);

  if (!waves.length) return header;
  const wave = waves[mix(seed * 31 + 7) % waves.length]!;
  return wave[mix(seed * 17 + 1) % wave.length];
}
