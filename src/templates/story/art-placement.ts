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
  /** The meals whose main plate has side plates against its rim, in the order asked for; as many as had room. */
  sides?: Partial<Record<ArtSlot, ArtRect[]>>;
  character?: ArtRect;
}
export interface PlateShape {
  /** Height over width of the picture, shadow included. */
  aspect: number;
  /**
   * How far its outline reaches from the middle of its box: 1 for an ellipse that fills the box, up to √2 for one
   * with corners. Text may stand in the corners a round plate leaves empty. Without it the whole box is kept free.
   */
  reach?: number;
}
export interface PlateRequest extends PlateShape {
  slot: ArtSlot;
  sides?: readonly PlateShape[];
}

/** A full-width band holds a plate up to 520 px wide; a half-width snack-bar cell up to 400 px. */
export const PLATE_MAX = { band: 520, cell: 400 } as const;
export const PLATE_MIN = { band: 260, cell: 240 } as const;
/** A main plate gives up width to its side plates, so they stay large enough to recognise. By the number of side plates. */
export const GROUP = { 1: { max: 480, side: .78 }, 2: { max: 440, side: .7 } } as const;
export const GROUP_MIN = 300;
/** The largest size that fits gives up at most this much of it to stand in the middle of its band. */
const CENTRED_KEEPS = .75;
/** A snack-bar cell holds two dishes as equals. */
export const PAIR = { max: 360, min: 200 } as const;
/** The inner part of a plate that holds the food, relative to the plate: no other plate may cover it. */
const FOOD = .74;
/** A plate alone in its meal gives up at most this much of its width to match another one. */
const ALONE_KEEPS = .85;
export const MASCOT_MAX = { band: 280, cell: 240 } as const;
export const MASCOT_MIN = 180;
const TEXT_GAP = 16;
const OTHER_ART_GAP = 12;

export function intersects(a: ArtRect, b: ArtRect, gap = 0): boolean {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x
    && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
}

/** Whether a plate comes nearer to a line of text than the gap, by its outline rather than by its box. */
export function touchesText(box: ArtRect, text: ArtRect, reach = Math.SQRT2): boolean {
  if (!intersects(box, text, TEXT_GAP)) return false;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const nearest = (centre: number, from: number, length: number) => Math.min(Math.max(centre, from - TEXT_GAP), from + length + TEXT_GAP) - centre;
  return (nearest(cx, text.x, text.width) / (box.width / 2)) ** 2 + (nearest(cy, text.y, text.height) / (box.height / 2)) ** 2 < reach ** 2;
}

/** The part of a band art may use: inside the menu margins, below its wave and above the next band's wave. */
function usableArea(layout: StoryArtLayout, band: ArtRect): ArtRect {
  const full = band.width > layout.width * .75;
  const left = band.x + (full || band.x < 1 ? 64 : 40);
  const right = band.x + band.width - (full ? 48 : band.x + band.width > layout.width - 1 ? 40 : 24);
  const top = band.y + 24, bottom = Math.min(band.y + band.height - 32, layout.height - 40);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** How badly a plate or a group misses the middle of its area: nothing up to 3% of the height, which no one sees. */
const offCentre = (area: ArtRect, top: number, bottom: number) =>
  Math.max(0, Math.abs((top + bottom) / 2 - area.y - area.height / 2) / area.height - .03) * 8;

/**
 * The best size from the largest that fits down: a long line of text halfway down a band leaves the most room above
 * it, and a plate squeezed up there looks misplaced, so a little size is given up for the middle.
 */
function bestSize<T>(widths: { from: number; to: number; step: number }, fitted: (width: number) => { value: T; miss: number } | undefined): T | undefined {
  let best: T | undefined, lowest = Infinity, widest = 0;
  for (let width = widths.from; width >= Math.max(widths.to, widest * CENTRED_KEEPS); width -= widths.step) {
    const found = fitted(width);
    if (!found) continue;
    widest ||= width;
    // A little smaller goes unnoticed, much smaller only pays off for a plate that is far off the middle.
    const given = 1 - width / widest, cost = found.miss + given * 1.5 + Math.max(0, given - .12) * 6;
    if (cost < lowest) { lowest = cost; best = found.value; }
    // Nothing smaller can stand better than this one.
    if (!found.miss) break;
  }
  return best;
}

/**
 * The largest box of this shape that fits at the right of the area without touching text, labels or
 * other art. `anchor` is the vertical position tried first: a plate centred, the mascot standing low.
 */
function fitRight(layout: StoryArtLayout, area: ArtRect, { aspect, reach }: PlateShape, max: number, min: number,
  taken: ArtRect[], anchor: 'center' | 'bottom'): ArtRect | undefined {
  return bestSize({ from: Math.min(max, Math.floor(area.width)), to: min, step: 4 }, width => {
    const height = Math.round(width * aspect);
    if (height > area.height) return undefined;
    const x = Math.round(area.x + area.width - width), free = area.height - height;
    const preferred = area.y + (anchor === 'center' ? free / 2 : free);
    const positions: number[] = [];
    for (let y = area.y; y <= area.y + free; y += 8) positions.push(Math.round(y));
    positions.push(Math.round(preferred), Math.round(area.y + free));
    positions.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred));
    for (const y of positions) {
      const box = { x, y, width, height };
      if (layout.obstacles.every(obstacle => !touchesText(box, obstacle, reach))
        && taken.every(other => !intersects(box, other, OTHER_ART_GAP))) return { value: box, miss: anchor === 'center' ? offCentre(area, y, y + height) : 0 };
    }
    return undefined;
  });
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
    const side = fitRight(layout, area, { aspect }, width, width, taken, 'center');
    if (side) return side;
  }
}

const boxAt = (x: number, y: number, width: number, aspect: number): ArtRect =>
  ({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(width * aspect) });

/** Whether `top`, lying over `under`, hides some of its food. Both are taken as the ellipses that fill their boxes. */
export function hidesFood(top: ArtRect, under: ArtRect): boolean {
  const cx = under.x + under.width / 2, cy = under.y + under.height / 2;
  const x = top.x + top.width / 2 - cx, y = top.y + top.height / 2 - cy;
  const rx = under.width / 2 * FOOD, ry = under.height / 2 * FOOD;
  for (let step = 0; step < 24; step++) {
    const angle = step / 12 * Math.PI;
    if (((x + Math.cos(angle) * top.width / 2) / rx) ** 2 + ((y + Math.sin(angle) * top.height / 2) / ry) ** 2 < 1) return true;
  }
  return (x / rx) ** 2 + (y / ry) ** 2 < 1;
}

/** The one width for all but the tightest of these plates: the second-smallest room's, or the smaller of two. */
function sharedWidth(widths: readonly number[]): number {
  const sorted = [...widths].sort((a, b) => b - a);
  return sorted[Math.max(2, sorted.length - 1) - 1] ?? sorted[0] ?? 0;
}

type Clear = (box: ArtRect, reach?: number) => boolean;
/** Inside the area, and off the text and the plates of other meals. */
const clearIn = (layout: StoryArtLayout, area: ArtRect, taken: readonly ArtRect[]): Clear => {
  const text = layout.obstacles.filter(obstacle => intersects(area, obstacle, TEXT_GAP));
  return (box, reach) =>
    box.x >= area.x && box.y >= area.y && box.x + box.width <= area.x + area.width && box.y + box.height <= area.y + area.height
    && text.every(line => !touchesText(box, line, reach)) && taken.every(other => !intersects(box, other, OTHER_ART_GAP));
};

/**
 * A main plate of this width with its side plates leaning on its lower rim, like dishes on one table: the first at the
 * left, the second at the right. They may cover the rim, never the food. Of all positions that fit it takes the one
 * where the group stands in the middle of its band, towards the right margin; `miss` says how far from the middle that is.
 */
function groupOf(area: ArtRect, clear: Clear, width: number, { aspect, reach }: PlateShape, sides: readonly PlateShape[]): { value: ArtRect[]; miss: number } | undefined {
  const height = Math.round(width * aspect), right = area.x + area.width, bottom = area.y + area.height;
  const sideWidth = Math.round(width * GROUP[sides.length === 1 ? 1 : 2].side);
  let best: { value: ArtRect[]; miss: number } | undefined, lowest = Infinity;
  for (let x = right - width; x >= Math.max(area.x, right - width * 1.25); x -= 10) {
    for (let y = area.y; y <= bottom - height; y += 8) {
      const main = boxAt(x, y, width, aspect);
      if (!clear(main, reach)) continue;
      const group = [main];
      let cost = (right - width - x) / width;
      if (cost >= lowest) continue;
      for (const [index, { aspect: sideAspect, reach: sideReach }] of sides.entries()) {
        const sideHeight = Math.round(sideWidth * sideAspect);
        let side: ArtRect | undefined, nearest = Infinity;
        // Two sides take a corner each; a single one the left, or the right where a long line of text is in its way.
        for (const left of sides.length === 1 ? [true, false] : [index === 0]) {
          // Its middle is aimed at the main plate's lower corner, where the rim curves away.
          const aim = { x: x + width * (left ? .16 : .84), y: y + height };
          for (let top = bottom - sideHeight; top >= y + height * .45; top -= 8) {
            for (let shift = -.45; shift <= .5; shift += .05) {
              const middle = left ? x + width * shift + sideWidth / 2 : x + width * (1 - shift) - sideWidth / 2;
              if (left ? middle > x + width / 2 : middle < x + width / 2) continue;
              const down = top + sideHeight / 2;
              // From about .95 up the two rims no longer overlap: a plate standing off reads as another meal's.
              const apart = Math.hypot((middle - x - width / 2) / (width + sideWidth), (down - y - height / 2) / (height + sideHeight)) * 2;
              const distance = Math.abs(middle - aim.x) / width + Math.abs(down - aim.y) / height + Math.max(0, apart - .95) * 6
                + offCentre(area, y, Math.max(y + height, top + sideHeight));
              if (distance >= nearest) continue;
              const box = boxAt(middle - sideWidth / 2, top, sideWidth, sideAspect);
              if (!clear(box, sideReach) || hidesFood(box, main) || group.slice(1).some(other => intersects(box, other, -sideWidth * .06))) continue;
              side = box; nearest = distance;
            }
          }
        }
        if (!side) { cost = Infinity; break; }
        group.push(side); cost += nearest;
      }
      const top = Math.min(...group.map(box => box.y)), end = Math.max(...group.map(box => box.y + box.height));
      const miss = offCentre(area, top, end);
      cost += miss * 2;
      if (cost < lowest) { lowest = cost; best = { value: group, miss }; }
    }
  }
  return best;
}

/** Two plates of one size under and beside the menu of a snack-bar cell, the first low on the left, the second higher on the right. */
function pairOf(layout: StoryArtLayout, area: ArtRect, clear: Clear, cell: ArtRect, width: number, aspects: readonly [number, number]): ArtRect[] | undefined {
  const [first, second] = aspects.map(aspect => Math.round(width * aspect)) as [number, number], bottom = area.y + area.height;
  const under = Math.max(area.y, ...layout.obstacles.filter(o => o.x < area.x + area.width && o.x + o.width > area.x
    && o.y >= area.y - 80 && o.y + o.height <= bottom).map(o => o.y + o.height + TEXT_GAP));
  let best: ArtRect[] | undefined, lowest = Infinity;
  for (let apart = area.width - width; apart >= width * .6; apart -= 8) {
    // As near the middle of the cell as the area's own margins allow.
    const x = Math.min(Math.max(cell.x + (cell.width - width - apart) / 2, area.x), area.x + area.width - width - apart);
    for (let rise = 0; rise <= width; rise += 8) {
      if (hidesFood(boxAt(0, rise, width, aspects[0]), boxAt(apart, first - second, width, aspects[1]))) continue;
      for (let y = bottom - first; y >= area.y; y -= 8) {
        const pair = [boxAt(x, y, width, aspects[0]), boxAt(x + apart, y + first - second - rise, width, aspects[1])];
        const top = Math.min(...pair.map(box => box.y));
        const cost = Math.abs((top + y + first - under - bottom) / 2) / 60 + rise / 400 - apart / width;
        if (cost < lowest && pair.every(box => clear(box))) { lowest = cost; best = pair; }
      }
    }
  }
  return best;
}

/**
 * Menu positions and font sizes never change: a plate takes the empty right side of its own band (the middle
 * of a snack-bar cell, under its menu), so the band says which meal it is. A band without a plate (no picture,
 * or a meal not illustrated) may hold the mascot; it goes to the one with the most room, a `prefer`red band
 * (a meal without a picture) first, and nowhere when every band has a plate or none has room. With `bands`, only
 * those bands may hold it: a band with no menu text reads as an empty slot the mascot was dropped into.
 * `squeeze` below 1 makes plates with side dishes that much smaller, to leave room on the waves.
 */
export function findArtPlacement(layout: StoryArtLayout, plates: readonly PlateRequest[],
  mascot?: { aspect: number; prefer?: readonly ArtSlot[]; bands?: readonly ArtSlot[] }, squeeze = 1): ArtPlacement | undefined {
  const placement: ArtPlacement = { plates: {} };
  const taken: ArtRect[] = [];
  const mascotIn = (slots: readonly ArtSlot[]) => {
    let best: ArtRect | undefined;
    for (const slot of slots) {
      const band = layout.meals[slot];
      if (!band || placement.plates[slot]) continue;
      const size = band.width > layout.width * .75 ? 'band' : 'cell';
      const box = fitRight(layout, usableArea(layout, band),
        { aspect: mascot!.aspect }, MASCOT_MAX[size], MASCOT_MIN, taken, 'bottom');
      if (box && (!best || box.width > best.width)) best = box;
    }
    if (best) { placement.character = best; taken.push(best); }
  };
  // The mascot stands in for a missing picture, so it claims that band before the plates below can crowd it out.
  const prefer = ART_SECTIONS.filter(slot => mascot?.prefer?.includes(slot) && !plates.some(plate => plate.slot === slot));
  if (mascot && prefer.length) mascotIn(prefer);
  const fit = ({ slot, aspect, reach }: PlateRequest, max?: number, min?: number) => {
    const band = layout.meals[slot]!;
    const size = band.width > layout.width * .75 ? 'band' : 'cell';
    return size === 'band'
      ? fitRight(layout, usableArea(layout, band), { aspect, ...(reach ? { reach } : {}) }, max ?? PLATE_MAX.band, min ?? PLATE_MIN.band, taken, 'center')
      : fitBelowText(layout, usableArea(layout, band), aspect, taken, max ?? PLATE_MAX.cell, min ?? PLATE_MIN.cell, band);
  };
  /** The main plate no wider than `limit` with `count` of its side plates. */
  const fitGroup = (plate: PlateRequest, count: number, limit = Infinity): ArtRect[] | undefined => {
    const { slot, aspect, sides = [] } = plate;
    const band = layout.meals[slot]!, area = usableArea(layout, band), clear = clearIn(layout, area, taken);
    if (band.width > layout.width * .75) {
      const { max } = GROUP[count === 1 ? 1 : 2];
      return bestSize({ from: Math.floor(Math.min(max * squeeze, limit, area.width)), to: GROUP_MIN, step: 6 },
        width => groupOf(area, clear, width, plate, sides.slice(0, count)));
    } else if (count === 1) {
      for (let width = Math.min(PAIR.max, limit); width >= PAIR.min; width -= 4) {
        const pair = pairOf(layout, area, clear, band, width, [aspect, sides[0]!.aspect]);
        if (pair) return pair;
      }
    }
  };
  /** As many side plates as there is room for, and the main plate alone when there is none. */
  const fitAll = (plate: PlateRequest): ArtRect[] | undefined => {
    for (let count = Math.min(2, plate.sides?.length ?? 0); count > 0; count--) {
      const group = fitGroup(plate, count);
      if (group) return group;
    }
    const alone = fit(plate);
    return alone && [alone];
  };
  const mascotOnly = [...taken];
  const largest: Partial<Record<ArtSlot, ArtRect[]>> = {};
  for (const plate of plates) {
    if (!layout.meals[plate.slot]) continue;
    const group = fitAll(plate);
    if (group) { largest[plate.slot] = group; taken.push(...group); }
  }
  // Plates as large as their room allows read as a jumble of sizes, so all but the tightest share one width and at
  // least two of three match. A plate alone in its meal is the exception: only side plates are a reason to be small,
  // so a main plate that made room for them or a short band never makes it smaller than it needs to be. It is matched
  // to other lone plates, as long as that costs it no more than 15% or two of three lone ones would not match.
  const mains = (alone: boolean) => Object.values(largest).filter(own => own.length === 1 === alone).map(([main]) => main!.width);
  const lone = mains(true), withSides = mains(false);
  const loneWidth = sharedWidth(lone), groupWidth = sharedWidth(lone.length + withSides.length > 2 ? [...lone, ...withSides] : withSides);
  const matched = lone.length < 3 || lone.filter(width => Math.abs(width - loneWidth) <= loneWidth * .05).length > 1;
  const widthOf = ([main, ...sides]: ArtRect[]) => Math.min(main!.width, sides.length ? groupWidth
    : matched && loneWidth < main!.width * ALONE_KEEPS ? Infinity : Math.max(loneWidth, groupWidth));
  taken.splice(0, taken.length, ...mascotOnly);
  for (const plate of plates) {
    const own = largest[plate.slot];
    if (!own) continue;
    const width = widthOf(own);
    const alone = own.length === 1 ? fit(plate, width, width) : undefined;
    const [main, ...sides] = (alone ? [alone] : width < own[0]!.width ? fitGroup(plate, own.length - 1, width) : undefined) ?? own;
    placement.plates[plate.slot] = main!;
    if (sides.length) (placement.sides ??= {})[plate.slot] = sides;
    taken.push(main!, ...sides);
  }
  if (mascot && !placement.character) mascotIn(ART_SECTIONS.filter(slot => !mascot.bands || mascot.bands.includes(slot)));
  return Object.keys(placement.plates).length || placement.character ? placement : undefined;
}
