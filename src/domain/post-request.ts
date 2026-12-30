import { addDays, mondayOf, validateDate } from './dates.js';
import { dayLabel, weekLabel } from './schedule.js';
import { SETTINGS_RESTAURANTS, weekdayOf, type Feed } from './settings.js';
import type { Restaurant } from './story.js';
import { isPanorama } from './weekly.js';

/** Something the operator can have posted now: a day's Stories, or the week that begins on a Monday. */
export interface PostTarget { feed: Feed; date: string }
export interface PostRequest extends PostTarget { restaurant: Restaurant | 'all' }

export const targetName = ({ feed, date }: PostTarget) => feed === 'story' ? `${dayLabel(date)} Story` : `${weekLabel(date)} 주간 식단표`;

/** On a weekend only the residences serve meals. */
export const serving = ({ feed, date }: PostTarget): Restaurant[] => SETTINGS_RESTAURANTS.filter(restaurant =>
  feed === 'weekly' || !['sat', 'sun'].includes(weekdayOf(date)) || isPanorama(restaurant));

/** What there is to post: older days help nobody, and later ones have no menus. */
export function postTargets(today: string): { when: string; target: PostTarget }[] {
  const monday = mondayOf(today);
  return [
    { when: '오늘', target: { feed: 'story', date: today } }, { when: '내일', target: { feed: 'story', date: addDays(today, 1) } },
    { when: '이번 주', target: { feed: 'weekly', date: monday } }, { when: '다음 주', target: { feed: 'weekly', date: addDays(monday, 7) } },
  ];
}

/** The button that leads to the question how, and then to the confirmation, `n:story:2026-12-30:teacher`; the reports of a run offer it as well. */
export const postButton = ({ feed, date, restaurant }: PostRequest) => `n:${feed}:${date}:${restaurant}`;

/** Reads `story:2026-12-30` with or without a restaurant; undefined for an old button whose day has passed. */
export function parsePostRequest(text: string, today: string): PostTarget & { restaurant?: Restaurant | 'all' } | undefined {
  const [feed, date, name, ...rest] = text.split(':');
  const found = postTargets(today).find(({ target }) => target.feed === feed && target.date === date);
  if (!found || rest.length) return undefined;
  if (name === undefined) return found.target;
  const restaurant = name === 'all' ? name : SETTINGS_RESTAURANTS.find(key => key === name);
  return restaurant && { ...found.target, restaurant };
}

/** Test images may show any day the school's site may have a menu for, not only what can be posted now. */
const TEST_YEARS_BACK = 5;
export const testRange = (today: string): [from: string, to: string] => [addDays(today, -365 * TEST_YEARS_BACK), addDays(today, 365)];
/** The button that asks for a test image, `t:story:2026-10-15:teacher`; without a restaurant it leads to that choice. */
export const testButton = ({ feed, date, restaurant }: PostTarget & { restaurant?: Restaurant | 'all' }) => `t:${feed}:${date}${restaurant ? `:${restaurant}` : ''}`;
/** Reads what `testButton` wrote, without its `t:`. */
export function parseTestRequest(text: string, today: string): PostTarget & { restaurant?: Restaurant | 'all' } | undefined {
  const [feed, date = '', name, ...rest] = text.split(':'), [from, to] = testRange(today);
  if ((feed !== 'story' && feed !== 'weekly') || rest.length) return undefined;
  try { validateDate(date); } catch { return undefined; }
  // The week of the first day still begins before the range.
  if (date < mondayOf(from) || date > to || (feed === 'weekly' && mondayOf(date) !== date)) return undefined;
  const target = { feed, date } as const;
  if (name === undefined) return target;
  const restaurant = name === 'all' ? name : serving(target).find(key => key === name);
  return restaurant && { ...target, restaurant };
}
/** The target's name, with its year when the day alone could be taken for another one. */
export const datedName = (target: PostTarget, today: string) => `${Math.abs(Date.parse(target.date) - Date.parse(today)) < 150 * 86_400_000 ? '' : `${target.date.slice(0, 4)}년 `}${targetName(target)}`;
