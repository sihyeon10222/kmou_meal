export interface ArtRect { x: number; y: number; width: number; height: number }
/** Every section a Story can show: the three meals and the four snack-bar corners. */
export const ART_SECTIONS = ['breakfast', 'lunch', 'dinner', 'western', 'set-meal', 'ramen', 'snack'] as const;
export type ArtSlot = typeof ART_SECTIONS[number];
export interface StoryArtLayout {
  width: number; height: number;
  /** The band (or snack-bar cell) of each section, as rendered. */
  meals: Partial<Record<ArtSlot, ArtRect>>;
  /** Header, labels and every line of menu text. */
  obstacles: ArtRect[];
}
/** A plate in the band of its own meal; the mascot only in a band left without one. */
export interface ArtPlacement {
  plates: Partial<Record<ArtSlot, ArtRect>>;
  character?: ArtRect;
}
export interface PlateRequest {
  slot: ArtSlot;
  /** Height over width of the picture, shadow included. */
  aspect: number;
}

/** A full-width band holds a plate up to 520 px wide; a half-width snack-bar cell up to 400 px. */
export const PLATE_MAX = { band: 520, cell: 400 } as const;
export const PLATE_MIN = { band: 260, cell: 240 } as const;
export const MASCOT_MAX = { band: 280, cell: 240 } as const;
export const MASCOT_MIN = 180;
const TEXT_GAP = 16;
const OTHER_ART_GAP = 12;

export function intersects(a: ArtRect, b: ArtRect, gap = 0): boolean {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x
    && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
}

/** The part of a band art may use: inside the menu margins, below its wave and above the next band's wave. */
function usableArea(layout: StoryArtLayout, band: ArtRect): ArtRect {
  const full = band.width > layout.width * .75;
  const left = band.x + (full || band.x < 1 ? 64 : 40);
  const right = band.x + band.width - (full ? 48 : band.x + band.width > layout.width - 1 ? 40 : 24);
  const top = band.y + 24, bottom = Math.min(band.y + band.height - 32, layout.height - 40);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * The largest box of this shape that fits at the right of the area without touching text, labels or
 * other art. `anchor` is the vertical position tried first: a plate centred, the mascot standing low.
 */
function fitRight(layout: StoryArtLayout, area: ArtRect, aspect: number, max: number, min: number,
  taken: ArtRect[], anchor: 'center' | 'bottom'): ArtRect | undefined {
  for (let width = Math.min(max, Math.floor(area.width)); width >= min; width -= 4) {
    const height = Math.round(width * aspect);
    if (height > area.height) continue;
    const x = Math.round(area.x + area.width - width), free = area.height - height;
    const preferred = area.y + (anchor === 'center' ? free / 2 : free);
    const positions: number[] = [];
    for (let y = area.y; y <= area.y + free; y += 8) positions.push(Math.round(y));
    positions.push(Math.round(area.y + free));
    positions.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred));
    for (const y of positions) {
      const box = { x, y, width, height };
      if (layout.obstacles.every(obstacle => !intersects(box, obstacle, TEXT_GAP))
        && taken.every(other => !intersects(box, other, OTHER_ART_GAP))) return box;
    }
  }
}

/**
 * A snack-bar cell has its menu on top and empty space below: the plate goes in the middle of the cell's width
 * and of that space, as large as the cell allows, shrinking only when the text leaves less room.
 */
function fitBelowText(layout: StoryArtLayout, area: ArtRect, aspect: number, taken: ArtRect[],
  max: number, min: number, cell: ArtRect): ArtRect | undefined {
  const bottom = area.y + area.height;
  // The next row's label pill hangs into the bottom of the cell; only text above the cell's floor counts here.
  const inRow = (o: ArtRect) => o.y >= area.y - 80 && o.y + o.height <= bottom;
  const text = layout.obstacles.filter(o => o.x < area.x + area.width && o.x + o.width > area.x && inRow(o));
  const top = Math.max(area.y, ...text.map(o => o.y + o.height + TEXT_GAP));
  // Both cells of a row centre their plates in the room under the row's longer menu, so the plates line up.
  const rowTop = Math.max(top, ...layout.obstacles.filter(inRow).map(o => o.y + o.height + TEXT_GAP));
  const centre = cell.x + cell.width / 2;
  const clear = (box: ArtRect) => layout.obstacles.every(o => !intersects(box, o, TEXT_GAP)) && taken.every(o => !intersects(box, o, OTHER_ART_GAP));
  for (let width = Math.min(max, Math.floor(area.width)); width >= min; width -= 4) {
    const height = Math.round(width * aspect);
    if (height <= bottom - top) {
      const x = Math.round(Math.min(Math.max(centre - width / 2, area.x), area.x + area.width - width));
      const preferred = Math.max(top, rowTop + (bottom - rowTop - height) / 2);
      // Whole pixels inside the room, both ends included: rounding a fractional top up keeps the text gap.
      const lowest = Math.ceil(top), highest = Math.floor(bottom - height);
      const positions = [Math.min(highest, Math.max(lowest, Math.round(preferred)))];
      for (let y = lowest; y < highest; y += 4) positions.push(y);
      positions.push(highest);
      positions.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred));
      for (const y of positions) {
        const box = { x, y, width, height };
        if (clear(box)) return box;
      }
    }
    // Text wider on one side may still leave room beside it: the right-aligned position, as in a full band.
    const side = fitRight(layout, area, aspect, width, width, taken, 'center');
    if (side) return side;
  }
}

/**
 * Menu positions and font sizes never change: a plate takes the empty right side of its own band (the middle
 * of a snack-bar cell, under its menu), so the band says which meal it is. A band without a plate (no picture,
 * or a meal not illustrated) may hold the mascot; it goes to the one with the most room, a `prefer`red band
 * (a meal without a picture) first, and nowhere when every band has a plate or none has room. With `bands`, only
 * those bands may hold it: a band with no menu text reads as an empty slot the mascot was dropped into.
 */
export function findArtPlacement(layout: StoryArtLayout, plates: readonly PlateRequest[],
  mascot?: { aspect: number; prefer?: readonly ArtSlot[]; bands?: readonly ArtSlot[] }): ArtPlacement | undefined {
  const placement: ArtPlacement = { plates: {} };
  const taken: ArtRect[] = [];
  const mascotIn = (slots: readonly ArtSlot[]) => {
    let best: ArtRect | undefined;
    for (const slot of slots) {
      const band = layout.meals[slot];
      if (!band || placement.plates[slot]) continue;
      const size = band.width > layout.width * .75 ? 'band' : 'cell';
      const box = fitRight(layout, usableArea(layout, band),
        mascot!.aspect, MASCOT_MAX[size], MASCOT_MIN, taken, 'bottom');
      if (box && (!best || box.width > best.width)) best = box;
    }
    if (best) { placement.character = best; taken.push(best); }
  };
  // The mascot stands in for a missing picture, so it claims that band before the plates below can crowd it out.
  const prefer = ART_SECTIONS.filter(slot => mascot?.prefer?.includes(slot) && !plates.some(plate => plate.slot === slot));
  if (mascot && prefer.length) mascotIn(prefer);
  const fit = (slot: ArtSlot, aspect: number, max?: number, min?: number) => {
    const band = layout.meals[slot]!;
    const size = band.width > layout.width * .75 ? 'band' : 'cell';
    return size === 'band'
      ? fitRight(layout, usableArea(layout, band), aspect, max ?? PLATE_MAX.band, min ?? PLATE_MIN.band, taken, 'center')
      : fitBelowText(layout, usableArea(layout, band), aspect, taken, max ?? PLATE_MAX.cell, min ?? PLATE_MIN.cell, band);
  };
  const mascotOnly = [...taken];
  const largest: Partial<Record<ArtSlot, ArtRect>> = {};
  for (const { slot, aspect } of plates) {
    if (!layout.meals[slot]) continue;
    const box = fit(slot, aspect);
    if (box) { largest[slot] = box; taken.push(box); }
  }
  // Plates as large as their room allows read as a jumble of sizes. All but the tightest plate share one width,
  // the second-smallest room's (both, with two plates), so at least two match; only a plate with even less room
  // stays smaller.
  const widths = Object.values(largest).map(box => box.width).sort((a, b) => b - a);
  const shared = widths[Math.max(2, widths.length - 1) - 1] ?? widths[0];
  taken.splice(0, taken.length, ...mascotOnly);
  for (const { slot, aspect } of plates) {
    const own = largest[slot];
    if (!own) continue;
    const width = Math.min(own.width, shared!);
    const box = fit(slot, aspect, width, width) ?? own;
    placement.plates[slot] = box; taken.push(box);
  }
  if (mascot && !placement.character) mascotIn(ART_SECTIONS.filter(slot => !mascot.bands || mascot.bands.includes(slot)));
  return Object.keys(placement.plates).length || placement.character ? placement : undefined;
}
