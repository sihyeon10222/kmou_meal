export interface ArtRect { x: number; y: number; width: number; height: number }
export type ArtMeal = 'lunch' | 'dinner';
export interface StoryArtLayout {
  width: number; height: number;
  meals: Partial<Record<ArtMeal, ArtRect>>;
  obstacles: ArtRect[];
}
export interface ArtPlacement {
  width: number;
  character: ArtRect;
  bubbles: Partial<Record<ArtMeal, ArtRect>>;
}

export const ART_MAX_WIDTH = 678;
export const ART_MIN_WIDTH = 348;
export const ART_TEXT_GAP = 16;
const CHARACTER_RATIO = 1149 / 970;
const BUBBLE_MAX_GROWTH = .2;

export function bubbleBodyHeight(box: ArtRect): number {
  return Math.round(box.height - 72 * Math.max(.6, box.width / 375));
}

/** Reserve the trail's central corridor without reserving its transparent lower corners. */
export function bubbleCollisionParts(box: ArtRect): ArtRect[] {
  const height = bubbleBodyHeight(box);
  return [
    { ...box, height },
    { x: box.x + box.width * .15, y: box.y + height, width: box.width * .7, height: box.height - height },
  ];
}

export function intersects(a: ArtRect, b: ArtRect, gap = 0): boolean {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x
    && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
}

/** The compositor fits the dish inside the central 72% of the cloud body. */
function foodBounds(box: ArtRect): ArtRect {
  const height = bubbleBodyHeight(box);
  return { x: box.x + box.width * .14, y: box.y + height * .14, width: box.width * .72, height: height * .72 };
}

/** The supplied mascot's upper-left corner is transparent; its head starts to the right. */
function characterContent(box: ArtRect): ArtRect[] {
  return [
    { x: box.x + box.width * .25, y: box.y, width: box.width * .75, height: box.height * .2 },
    { ...box, y: box.y + box.height * .2, height: box.height * .8 },
  ];
}

/** Resize only the decoration. Menu positions, font sizes, and card heights never change. */
export function findArtPlacement(layout: StoryArtLayout, meals: ArtMeal[]): ArtPlacement | undefined {
  const regions = meals.flatMap(meal => layout.meals[meal] ? [layout.meals[meal]!] : []);
  if (!regions.length) return;
  const top = Math.min(...regions.map(r => r.y)) + 32;
  const bottom = Math.min(layout.height - 64, Math.max(...regions.map(r => r.y + r.height)) - 32);
  for (let width = ART_MAX_WIDTH; width >= ART_MIN_WIDTH; width -= 4) {
    const scale = width / ART_MAX_WIDTH;
    const characterHeight = Math.round(442 * CHARACTER_RATIO * scale);
    const height = Math.round(532 * scale) + characterHeight;
    // Use the same canvas anchor as the approved Badaro preview for every restaurant.
    // The group's transparent top does not need to be inside the menu card.
    const minimumY = top - (meals.length === 2 ? 170 : 180) * scale;
    if (height > bottom - minimumY) continue;
    const preferred = meals.length === 2 ? 691 : minimumY + (bottom - minimumY - height) / 2;
    const positions: number[] = [Math.round(Math.max(minimumY, Math.min(preferred, bottom - height)))];
    for (let y = Math.ceil(minimumY); y <= bottom - height; y += 8) positions.push(y);
    positions.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred));
    const anchors = positions.flatMap(y => {
      const result = [];
      for (let inset = 32; inset <= 96; inset += 8) {
        const x = layout.width - inset - width;
        const character: ArtRect = {
          x: Math.round(x + 236 * scale), y: Math.round(y + 532 * scale),
          width: Math.round(442 * scale), height: characterHeight,
        };
        // This check is independent of cloud growth and the Lunch offset.
        if (character.y + character.height <= bottom + 1
          && layout.obstacles.every(obstacle => !intersects(character, obstacle, ART_TEXT_GAP))) {
          result.push({ x, y, character });
        }
      }
      return result;
    });
    // Enlarge the clouds first, retaining the mascot's size and right-hand anchor.
    // If text limits the space, reduce cloud growth before shrinking the whole group.
    for (let growth = BUBBLE_MAX_GROWTH; growth >= -.001; growth -= .02) {
      const progress = Math.max(0, growth) / BUBBLE_MAX_GROWTH;
      const lerp = (small: number, large: number) => small + (large - small) * progress;
      for (const { x, y, character } of anchors) for (let lunchOffset = 0; lunchOffset <= (meals.length === 2 ? 96 : 0); lunchOffset += 8) {
        const box = (dx: number, dy: number, w: number, h: number): ArtRect => ({
          x: Math.round(x + dx * scale), y: Math.round(y + dy * scale),
          width: Math.round(w * scale), height: Math.round(h * scale),
        });
        const bubbles: Partial<Record<ArtMeal, ArtRect>> = {};
        meals.forEach(meal => { bubbles[meal] = meals.length === 1
          ? box(327 - 312 * Math.max(0, growth), lerp(180, 118), 312 * (1 + Math.max(0, growth)), lerp(372, 446))
          : meal === 'lunch' ? box(lerp(80, 0), lerp(260, 199) + lunchOffset, lerp(300, 360), lerp(358, 430))
            : box(lerp(341, 318), lerp(170, 109), lerp(300, 360), lerp(358, 430)); });
        const clouds = Object.values(bubbles);
        const parts = [character, ...clouds];
        // The enlarged top may use empty space just above the Lunch card, but
        // header, labels and every text line remain protected by the same 16px gap.
        if (parts.every(part => part.x >= 32 && part.y >= top - 72 * scale * progress && part.x + part.width <= layout.width - 32
          && part.y + part.height <= bottom + 1)
          && clouds.flatMap(bubbleCollisionParts).every(part =>
            layout.obstacles.every(obstacle => !intersects(part, obstacle, ART_TEXT_GAP)))
          && clouds.every((cloud, index) => characterContent(character).every(part => !intersects(foodBounds(cloud), part))
            && clouds.every((other, otherIndex) => index === otherIndex || !intersects(foodBounds(cloud), { ...other, height: bubbleBodyHeight(other) })))) {
          return { width, character, bubbles };
        }
      }
    }
  }
}
