import type { Restaurant, StoryRequest } from '../../domain/story.js';

/**
 * 해양이's expressions and poses. `classic` is the supplied original; the others are drawn from it by
 * scripts/illustrations/haeyangi-variants.ts into assets/illustrations/haeyangi/.
 */
export const MASCOTS = [
  'classic', 'smile', 'wink', 'sparkle', 'heart', 'yummy', 'delicious', 'wow',
  'content', 'star', 'drool', 'hum', 'cheer', 'love', 'cheeky', 'proud',
] as const;
export type Mascot = typeof MASCOTS[number];

/** Every variant file has this frame: the original's painted area, so one placement fits them all. */
export const MASCOT_FRAME = { width: 970, height: 1149 };

const RESTAURANTS: Restaurant[] = ['dormitory', 'badaro', 'teacher', 'snack'];

/**
 * Deals the variants like cards. A deck is shuffled for every round of 16 Stories (four days), so the
 * mascot changes at random, none returns before the round ends, the Stories of one day never share
 * one, and rendering a Story again gives it the same mascot.
 */
export function mascotFor({ targetDate, restaurant }: Pick<StoryRequest, 'targetDate' | 'restaurant'>): Mascot {
  const day = Math.floor(Date.parse(`${targetDate}T00:00:00Z`) / 86_400_000);
  const slot = day * RESTAURANTS.length + RESTAURANTS.indexOf(restaurant);
  let state = Math.imul(Math.floor(slot / MASCOTS.length) ^ 0x9E3779B9, 0x85EBCA6B);
  const random = () => {
    state = (state + 0x6D2B79F5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const deck: Mascot[] = [...MASCOTS];
  for (let last = deck.length - 1; last > 0; last--) {
    const other = Math.floor(random() * (last + 1));
    [deck[last], deck[other]] = [deck[other]!, deck[last]!];
  }
  return deck[slot % MASCOTS.length]!;
}
