import { addDays, mondayOf } from './dates.js';
import { dayLabel, weekLabel } from './schedule.js';
import { SETTINGS_RESTAURANTS, type Feed } from './settings.js';
import type { Restaurant } from './story.js';

/** Something the operator can have posted now: a day's Stories, or the week that begins on a Monday. */
export interface PostTarget { feed: Feed; date: string }
export interface PostRequest extends PostTarget { restaurant: Restaurant | 'all' }

export const targetName = ({ feed, date }: PostTarget) => feed === 'story' ? `${dayLabel(date)} Story` : `${weekLabel(date)} 주간 식단표`;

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
