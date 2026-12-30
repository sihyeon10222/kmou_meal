import { englishWeekday, validateDate } from './dates.js';
import { DEFAULT_PICTURE_MODEL, isModelId } from './picture-model.js';
import type { Restaurant } from './story.js';

/** Meals with serving hours of their own. The snack bar serves one session, kept as its lunch. */
export const HOUR_MEALS = ['breakfast', 'lunch', 'dinner'] as const;
export type HourMeal = typeof HOUR_MEALS[number];
/** `HH:MM~HH:MM` per meal; an empty string shows nothing. */
export type MealHours = Record<HourMeal, string>;

export interface RestaurantSettings {
  /** Building and floor, or an empty string to show nothing. */
  place: string;
  hours: {
    weekday: MealHours;
    /** Saturdays, Sundays and public holidays. */
    weekend: MealHours;
    /** Days outside the semesters; null keeps the hours above. */
    vacation: MealHours | null;
  };
  /**
   * The meals, or the snack bar's corners, that are not served in a vacation. Only a cell the school left blank
   * is judged by it: it reads `미운영` and no longer keeps the week from being complete.
   */
  vacationClosed: Record<string, boolean>;
}

export type Feed = 'story' | 'weekly';
export type Weekday = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat';
export const weekdayOf = (date: string) => englishWeekday(date).toLowerCase() as Weekday;

/**
 * Everything the operator changes without a code change, stored as JSON in the GitHub Actions variable
 * `KMOU_SETTINGS`. The Telegram bot edits it, and so can GitHub's own settings page.
 */
export interface Settings {
  posting: {
    /** The master switch: off, scheduled runs post nothing and still finish green. */
    enabled: boolean;
    /** The day `enabled` was switched off, so a forgotten pause can be reported. */
    pausedOn: string;
    /** The day a switched-off `enabled` counts as on again (`asOf`); an empty string waits for the operator. */
    resumeOn: string;
    story: boolean;
    weekly: boolean;
    /** Whether the restaurant is posted; a feed's name posts it to that feed only. */
    restaurants: Record<Restaurant, boolean | Feed>;
    /** By the day of the menu, which goes out the evening before. */
    storyDays: Record<Weekday, boolean>;
    /** The day a week's posts go out; which week follows from it (`weeksOn`). The days after only keep them up to date. */
    weeklyDay: Weekday;
    /** Whose menus go out on that day. `auto` follows the day (`postedWeek`); the others are the operator's own choice. */
    weeklyWeek: 'auto' | 'this' | 'next';
    vacation: boolean;
    /** Replace a posted week when the school adds a future meal. */
    replaceWeekly: boolean;
  };
  display: { place: boolean; hours: boolean; thousandWon: boolean; changedDots: boolean; completion: boolean };
  /** The government-subsidised 1,000-won breakfast. */
  thousandWon: { restaurant: Restaurant; vacation: boolean };
  art: {
    food: 'generate' | 'library' | 'off';
    /** The most dishes shown beside a meal's main dish; any at all shows two equals in the snack bar's corners that serve several. */
    sides: 0 | 1 | 2;
    mascot: boolean;
    /** The Gemini model that draws new dishes. Its price is read from Google when it is needed. */
    model: string;
    /** Monthly Gemini budget in USD; null leaves it to `GEMINI_MONTHLY_BUDGET_USD`. */
    monthlyBudget: number | null;
  };
  notify: 'off' | 'failures' | 'all';
  restaurants: Record<Restaurant, RestaurantSettings>;
}

export const SETTINGS_RESTAURANTS = ['teacher', 'snack', 'dormitory', 'badaro'] as const satisfies readonly Restaurant[];
export const MAX_MONTHLY_BUDGET = 20;
/** The Actions variable that holds the budget until the operator picks one in the bot, and what applies without it. */
export const BUDGET_VARIABLE = 'GEMINI_MONTHLY_BUDGET_USD';
const DEFAULT_MONTHLY_BUDGET = 3;

const NO_HOURS: MealHours = { breakfast: '', lunch: '', dinner: '' };
const ALL_SERVED = { breakfast: false, lunch: false, dinner: false };

/**
 * Hours and places as the school announced them for the second semester of 2026 and the winter vacation after it.
 * The residence's vacation hours, and that it serves no breakfast then, are the same in its notices for the summer and
 * the winter of 2026. 승선생활관 announces no serving hours: its floor comes from the school's floor plan and its hours
 * from the weekday routine in its house rules (revised 2026-02-19), which give none for weekends, and it serves no
 * meals in a vacation.
 */
export const DEFAULT_SETTINGS: Settings = {
  posting: {
    enabled: true, pausedOn: '', resumeOn: '', story: true, weekly: true,
    restaurants: { dormitory: true, badaro: true, snack: true, teacher: true },
    storyDays: { mon: true, tue: true, wed: true, thu: true, fri: true, sat: true, sun: true },
    weeklyDay: 'sun', weeklyWeek: 'auto',
    vacation: true, replaceWeekly: true,
  },
  display: { place: true, hours: true, thousandWon: true, changedDots: true, completion: true },
  thousandWon: { restaurant: 'teacher', vacation: true },
  art: { food: 'generate', sides: 2, mascot: true, model: DEFAULT_PICTURE_MODEL, monthlyBudget: null },
  notify: 'failures',
  restaurants: {
    teacher: { place: '어울림관 5층', hours: {
      weekday: { breakfast: '08:00~10:00', lunch: '11:30~13:30', dinner: '17:00~18:30' }, weekend: { ...NO_HOURS }, vacation: null,
    }, vacationClosed: { ...ALL_SERVED } },
    snack: { place: '어울림관 3층', hours: { weekday: { ...NO_HOURS, lunch: '11:00~14:00' }, weekend: { ...NO_HOURS }, vacation: null },
      vacationClosed: { western: false, 'set-meal': false, ramen: false, snack: false } },
    dormitory: { place: '아라관 2층', hours: {
      weekday: { breakfast: '08:00~09:00', lunch: '11:40~13:30', dinner: '17:00~18:30' },
      weekend: { breakfast: '08:00~09:00', lunch: '12:00~13:00', dinner: '17:00~18:00' },
      vacation: { ...NO_HOURS, lunch: '12:00~13:00', dinner: '17:00~18:00' },
    }, vacationClosed: { ...ALL_SERVED, breakfast: true } },
    badaro: { place: '승선생활관 1층', hours: {
      weekday: { breakfast: '07:40~09:00', lunch: '11:50~13:00', dinner: '17:30~19:00' }, weekend: { ...NO_HOURS }, vacation: { ...NO_HOURS },
    }, vacationClosed: { ...ALL_SERVED } },
  },
};

export const REST_DAY = '쉬는 요일';
/** Why a Story is left out that an earlier run of that day posted already, by hand or by the clock. */
export const ALREADY_UP = '이미 올림';

/** The restaurant's own switch, which also holds for a run the operator starts for all restaurants at once. */
export function switchedOff({ posting }: Settings, feed: Feed, restaurant: Restaurant): string | undefined {
  const posted = posting.restaurants[restaurant];
  if (!posted) return '식당 꺼짐';
  return posted === true || posted === feed ? undefined : feed === 'story' ? '주간 피드만 올리는 식당' : 'Story만 올리는 식당';
}

/**
 * Why a restaurant is not posted, or undefined when it is. The master switch stops every real run. The finer
 * switches shape scheduled runs only (`scheduled`, a run for all restaurants): one that names a restaurant is the
 * operator's own choice. `menuDay` is the day of a Story's menu; the weekly feed's day picks its weeks instead
 * (`weeksOn`).
 */
export function heldBy(settings: Settings, feed: Feed, restaurant: Restaurant, scheduled: boolean, menuDay?: string): string | undefined {
  const { posting } = settings;
  if (!posting.enabled) return '자동 게시 꺼짐';
  if (!scheduled) return undefined;
  if (!posting[feed]) return feed === 'story' ? 'Story 꺼짐' : '주간 피드 꺼짐';
  return switchedOff(settings, feed, restaurant) ?? (menuDay !== undefined && !posting.storyDays[weekdayOf(menuDay)] ? REST_DAY : undefined);
}

/**
 * The settings as they apply on a day: a pause that has reached its end is over, though nobody saved that. Everything
 * that reads the stored settings passes them through here first.
 */
export function asOf(settings: Settings, today: string): Settings {
  const { enabled, resumeOn } = settings.posting;
  if (!resumeOn || (!enabled && resumeOn > today)) return settings;
  return { ...settings, posting: { ...settings.posting, enabled: true, pausedOn: '', resumeOn: '' } };
}

/** The USD a month of drawing may cost. `variable` is what `GEMINI_MONTHLY_BUDGET_USD` holds, the choice before the bot. */
export function drawingBudget({ art }: Settings, variable: string | undefined): number {
  const value = Number(variable);
  return art.monthlyBudget ?? (variable?.trim() && Number.isFinite(value) && value >= 0 ? value : DEFAULT_MONTHLY_BUDGET);
}

const MAX_PLACE = 12;
/** Hangul and plain ASCII: what the menu fonts draw, and nothing that could break that line. */
const PLACE = /^[가-힣A-Za-z0-9 ()\-·]+$/u;

/** `8:00 - 10:00` as `08:00~10:00`; `없음` or a blank clears the value. Undefined when it is not a time range. */
export function normalizeHours(text: string): string | undefined {
  const compact = text.replace(/\s+/gu, '');
  if (!compact || compact === '없음') return '';
  const match = /^(\d{1,2}):(\d{2})[~\-–—∼～](\d{1,2}):(\d{2})$/u.exec(compact);
  if (!match) return undefined;
  const [from, to] = [[match[1]!, match[2]!], [match[3]!, match[4]!]].map(([hour, minute]) => ({ hour: Number(hour), minute: Number(minute) })) as [{ hour: number; minute: number }, { hour: number; minute: number }];
  if (from.minute > 59 || to.minute > 59 || to.hour * 60 + to.minute > 24 * 60) return undefined;
  if (from.hour * 60 + from.minute >= to.hour * 60 + to.minute) return undefined;
  const clock = ({ hour, minute }: { hour: number; minute: number }) => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return `${clock(from)}~${clock(to)}`;
}

/** A building and floor short enough for the line under the title; `없음` or a blank clears it. Undefined when it cannot be shown. */
export function normalizePlace(text: string): string | undefined {
  const place = text.replace(/\s+/gu, ' ').trim();
  if (!place || place === '없음') return '';
  return [...place].length <= MAX_PLACE && PLACE.test(place) ? place : undefined;
}

function isDate(value: unknown): value is string {
  try { return typeof value === 'string' && validateDate(value) === value; } catch { return false; }
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Reads the stored settings over the defaults, so an old document still works after settings were added.
 * An unreadable document, or a wrong value under `posting`, throws: a run that cannot tell whether it may post must
 * not post. A wrong value anywhere else only costs its default and is listed in `warnings`.
 */
export function parseSettings(text: string | undefined): { settings: Settings; warnings: string[] } {
  const settings = structuredClone(DEFAULT_SETTINGS);
  const warnings: string[] = [];
  if (!text?.trim()) return { settings, warnings };
  let stored: unknown;
  try { stored = JSON.parse(text); } catch { throw new Error('KMOU_SETTINGS가 올바른 JSON이 아닙니다.'); }
  if (!isObject(stored)) throw new Error('KMOU_SETTINGS는 JSON 객체여야 합니다.');

  const branch = (parent: Json, key: string, path: string, strict = false): Json => {
    const value = parent[key];
    if (value === undefined || isObject(value)) return value ?? {};
    if (strict) throw new Error(`KMOU_SETTINGS의 ${path} 값이 잘못되었습니다.`);
    warnings.push(path);
    return {};
  };
  /** Takes the stored value when `accept` returns one; undefined means the value is wrong. */
  const read = <T>(parent: Json, key: string, path: string, fallback: T, accept: (value: unknown) => T | undefined, strict = false): T => {
    if (parent[key] === undefined) return fallback;
    const value = accept(parent[key]);
    if (value !== undefined) return value;
    if (strict) throw new Error(`KMOU_SETTINGS의 ${path}.${key} 값이 잘못되었습니다.`);
    warnings.push(`${path}.${key}`);
    return fallback;
  };
  const flag = (value: unknown) => typeof value === 'boolean' ? value : undefined;
  const oneOf = <T extends string>(...choices: readonly T[]) => (value: unknown) => choices.find(choice => choice === value);

  // A misspelled switch must not read as "still on": `enable`, `Posting` or `posting.enabled` as one key.
  const unknown = Object.keys(stored).find(key => !(key in DEFAULT_SETTINGS) && (/^posting/i.test(key) || key in DEFAULT_SETTINGS.posting));
  if (unknown !== undefined) throw new Error(`KMOU_SETTINGS에 알 수 없는 게시 항목이 있습니다: ${unknown}`);
  const known = (part: Json, allowed: object, path: string) => {
    const wrong = Object.keys(part).find(key => !(key in allowed));
    if (wrong !== undefined) throw new Error(`KMOU_SETTINGS에 알 수 없는 게시 항목이 있습니다: ${path}.${wrong}`);
  };
  const posting = branch(stored, 'posting', 'posting', true);
  known(posting, DEFAULT_SETTINGS.posting, 'posting');
  for (const key of ['enabled', 'story', 'weekly', 'vacation', 'replaceWeekly'] as const) {
    settings.posting[key] = read(posting, key, 'posting', settings.posting[key], flag, true);
  }
  const posted = branch(posting, 'restaurants', 'posting.restaurants', true);
  known(posted, DEFAULT_SETTINGS.posting.restaurants, 'posting.restaurants');
  for (const key of SETTINGS_RESTAURANTS) {
    settings.posting.restaurants[key] = read(posted, key, 'posting.restaurants', settings.posting.restaurants[key], value => flag(value) ?? oneOf<Feed>('story', 'weekly')(value), true);
  }
  const storyDays = branch(posting, 'storyDays', 'posting.storyDays', true);
  known(storyDays, DEFAULT_SETTINGS.posting.storyDays, 'posting.storyDays');
  const weekdays = Object.keys(DEFAULT_SETTINGS.posting.storyDays) as Weekday[];
  for (const day of weekdays) settings.posting.storyDays[day] = read(storyDays, day, 'posting.storyDays', settings.posting.storyDays[day], flag, true);
  settings.posting.weeklyDay = read(posting, 'weeklyDay', 'posting', settings.posting.weeklyDay, oneOf(...weekdays), true);
  settings.posting.weeklyWeek = read(posting, 'weeklyWeek', 'posting', settings.posting.weeklyWeek, oneOf('auto', 'this', 'next'), true);
  settings.posting.resumeOn = read(posting, 'resumeOn', 'posting', '', value => value === '' || isDate(value) ? value : undefined, true);
  settings.posting.pausedOn = read(posting, 'pausedOn', 'posting', '', value => typeof value === 'string' && /^(\d{4}-\d{2}-\d{2})?$/.test(value) ? value : undefined);

  const display = branch(stored, 'display', 'display');
  for (const key of ['place', 'hours', 'thousandWon', 'changedDots', 'completion'] as const) {
    settings.display[key] = read(display, key, 'display', settings.display[key], flag);
  }
  const thousandWon = branch(stored, 'thousandWon', 'thousandWon');
  settings.thousandWon.restaurant = read(thousandWon, 'restaurant', 'thousandWon', settings.thousandWon.restaurant, oneOf<Restaurant>(...SETTINGS_RESTAURANTS));
  settings.thousandWon.vacation = read(thousandWon, 'vacation', 'thousandWon', settings.thousandWon.vacation, flag);

  const art = branch(stored, 'art', 'art');
  settings.art.food = read(art, 'food', 'art', settings.art.food, oneOf('generate', 'library', 'off'));
  settings.art.sides = read(art, 'sides', 'art', settings.art.sides, value => ([0, 1, 2] as const).find(count => count === value));
  settings.art.mascot = read(art, 'mascot', 'art', settings.art.mascot, flag);
  settings.art.model = read(art, 'model', 'art', settings.art.model, value => typeof value === 'string' && isModelId(value) ? value : undefined);
  settings.art.monthlyBudget = read<number | null>(art, 'monthlyBudget', 'art', settings.art.monthlyBudget,
    value => value === null || (typeof value === 'number' && value >= 0 && value <= MAX_MONTHLY_BUDGET) ? value : undefined);
  settings.notify = read(stored, 'notify', 'settings', settings.notify, oneOf('off', 'failures', 'all'));

  const restaurants = branch(stored, 'restaurants', 'restaurants');
  for (const key of SETTINGS_RESTAURANTS) {
    const path = `restaurants.${key}`, target = settings.restaurants[key];
    const source = branch(restaurants, key, path);
    target.place = read(source, 'place', path, target.place, value => typeof value === 'string' ? normalizePlace(value) : undefined);
    const hours = branch(source, 'hours', `${path}.hours`);
    const meals = (day: Json, name: string, base: MealHours): MealHours => Object.fromEntries(HOUR_MEALS.map(meal =>
      [meal, read(day, meal, `${path}.hours.${name}`, base[meal], value => typeof value === 'string' ? normalizeHours(value) : undefined)])) as MealHours;
    target.hours.weekday = meals(branch(hours, 'weekday', `${path}.hours.weekday`), 'weekday', target.hours.weekday);
    target.hours.weekend = meals(branch(hours, 'weekend', `${path}.hours.weekend`), 'weekend', target.hours.weekend);
    if (hours.vacation === null) target.hours.vacation = null;
    else if (hours.vacation !== undefined) {
      target.hours.vacation = meals(branch(hours, 'vacation', `${path}.hours.vacation`), 'vacation', target.hours.vacation ?? NO_HOURS);
    }
    const closed = branch(source, 'vacationClosed', `${path}.vacationClosed`);
    for (const cell of Object.keys(target.vacationClosed)) {
      target.vacationClosed[cell] = read(closed, cell, `${path}.vacationClosed`, target.vacationClosed[cell]!, flag);
    }
  }
  return { settings, warnings };
}

/** Only what differs from the defaults, so the stored JSON stays short enough to edit by hand on GitHub. */
export function serializeSettings(settings: Settings): string {
  const difference = (value: unknown, base: unknown): unknown => {
    if (!isObject(value)) return value === base ? undefined : value;
    // Hours of its own where the default follows the weekday: every meal is kept, even a blank one.
    if (!isObject(base)) return value;
    const entries = Object.entries(value).flatMap(([key, child]) => {
      const changed = difference(child, base[key]);
      return changed === undefined ? [] : [[key, changed] as const];
    });
    return entries.length ? Object.fromEntries(entries) : undefined;
  };
  return JSON.stringify(difference(settings, DEFAULT_SETTINGS) ?? {});
}
