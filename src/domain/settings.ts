import { englishWeekday, mondayOf, validateDate } from './dates.js';
import { DEFAULT_CAPTION, normalizeNote, normalizeTags, type CaptionSettings } from './caption.js';
import { isDishRule, MAX_DISH_RULES, normalizeDish } from './dish-rules.js';
import { DEFAULT_PICTURE_MODEL, isModelId } from './picture-model.js';
import { DEFAULT_READERS, isReaderId } from './reader-model.js';
import type { Restaurant } from './story.js';

/** Meals with serving hours of their own. The snack bar serves one session, kept as its lunch. */
export const HOUR_MEALS = ['breakfast', 'lunch', 'dinner'] as const;
export type HourMeal = typeof HOUR_MEALS[number];
/** `HH:MM~HH:MM` per meal; an empty string shows nothing. */
export type MealHours = Record<HourMeal, string>;

export interface RestaurantSettings {
  /** The title of its images where that is not the usual name; an empty string keeps the usual one. */
  name: string;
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
  /** The same for the whole year, such as the staff restaurant's breakfast once it is served elsewhere. */
  closed: Record<string, boolean>;
}

/** The part of the settings the school changes: what it serves where and when. Only this can be set for a day to come. */
export interface InfoSettings {
  /** The government-subsidised 1,000-won breakfast. The snack bar keeps its hours as its breakfast. */
  thousandWon: { restaurant: Restaurant; vacation: boolean };
  restaurants: Record<Restaurant, RestaurantSettings>;
}
/**
 * What changes for the menus of a day and after it, announced ahead of time. `until` ends it by itself; an empty string
 * keeps it. `change` holds only what differs, so an edit made meanwhile to anything else still counts on that day.
 */
export interface DatedChange { from: string; until: string; change: Record<string, unknown> }

export type Feed = 'story' | 'weekly';
export type Weekday = 'sun' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat';
export const weekdayOf = (date: string) => englishWeekday(date).toLowerCase() as Weekday;

/**
 * Everything the operator changes without a code change, stored as JSON in the GitHub Actions variable
 * `KMOU_SETTINGS`. The Telegram bot edits it, and so can GitHub's own settings page.
 */
export interface Settings extends InfoSettings {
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
    /** When the runs start every day, in Korea (`HH:MM`). cron-job.org holds the schedule itself, so only the bot changes these. */
    storyTime: string;
    weeklyTime: string;
    /** Whose menu a Story run shows. `auto` follows its time (`postedMenu`); the others are the operator's own choice. */
    storyMenu: 'auto' | 'today' | 'tomorrow';
    /** The instant a time was last changed, so a run nobody had scheduled yet is not missed; an empty string after a while. */
    timesSetAt: string;
    /** The day a week's posts go out; which week follows from it (`weeksOn`). The days after only keep them up to date. */
    weeklyDay: Weekday;
    /** Whose menus go out on that day. `auto` follows the day (`postedWeek`); the others are the operator's own choice. */
    weeklyWeek: 'auto' | 'this' | 'next';
    vacation: boolean;
    /** Replace a posted week when the school adds a future meal. */
    replaceWeekly: boolean;
  };
  display: { place: boolean; hours: boolean; thousandWon: boolean; changedDots: boolean; completion: boolean };
  /** Oldest first. Whatever is shown for a menu's day goes through `settingsOn`. */
  dated: DatedChange[];
  art: {
    food: 'generate' | 'library' | 'off';
    /** The most dishes shown beside a meal's main dish; any at all shows two equals in the snack bar's corners that serve several. */
    sides: 0 | 1 | 2;
    mascot: boolean;
    /** The Gemini model that draws new dishes. Its price is read from Google when it is needed. */
    model: string;
    /** The free Workers AI models that read the names of dishes (`ReaderModels`). */
    reader: string;
    judge: string;
    /** What the operator decided about single dishes, by name (`DishRule`). */
    dishes: Record<string, string>;
    /** Monthly Gemini budget in USD; null leaves it to `GEMINI_MONTHLY_BUDGET_USD`. */
    monthlyBudget: number | null;
  };
  caption: CaptionSettings;
  notify: 'off' | 'failures' | 'all';
  /** News of these kinds stays out of Telegram; GitHub's issues still get it. */
  muted: Record<Topic, boolean>;
  /** Start a scheduled run that never began, half an hour late, instead of only telling about it. */
  restartMissed: boolean;
}
/** The kinds of news the operator can do without. That posting or the bot itself is broken is none of them. */
export const TOPICS = ['notices', 'menus', 'art', 'model', 'updates'] as const;
export type Topic = typeof TOPICS[number];

export const SETTINGS_RESTAURANTS = ['teacher', 'snack', 'dormitory', 'badaro'] as const satisfies readonly Restaurant[];
export const MAX_MONTHLY_BUDGET = 20;
/** The Actions variable that holds the budget until the operator picks one in the bot, and what applies without it. */
export const BUDGET_VARIABLE = 'GEMINI_MONTHLY_BUDGET_USD';
const DEFAULT_MONTHLY_BUDGET = 3;

const NO_HOURS: MealHours = { breakfast: '', lunch: '', dinner: '' };
const ALL_SERVED = { breakfast: false, lunch: false, dinner: false };
const ALL_CORNERS = { western: false, 'set-meal': false, ramen: false, snack: false };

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
    storyTime: '22:00', weeklyTime: '18:00', storyMenu: 'auto', timesSetAt: '',
    weeklyDay: 'sun', weeklyWeek: 'auto',
    vacation: true, replaceWeekly: true,
  },
  display: { place: true, hours: true, thousandWon: true, changedDots: true, completion: true },
  thousandWon: { restaurant: 'teacher', vacation: true },
  dated: [],
  art: { food: 'generate', sides: 2, mascot: true, model: DEFAULT_PICTURE_MODEL, ...DEFAULT_READERS, dishes: {}, monthlyBudget: null },
  caption: DEFAULT_CAPTION,
  notify: 'failures',
  muted: { notices: false, menus: false, art: false, model: false, updates: false },
  restartMissed: false,
  restaurants: {
    teacher: { name: '', place: '어울림관 5층', hours: {
      weekday: { breakfast: '08:00~10:00', lunch: '11:30~13:30', dinner: '17:00~18:30' }, weekend: { ...NO_HOURS }, vacation: null,
    }, vacationClosed: { ...ALL_SERVED }, closed: { ...ALL_SERVED } },
    snack: { name: '', place: '어울림관 3층', hours: { weekday: { ...NO_HOURS, lunch: '11:00~14:00' }, weekend: { ...NO_HOURS }, vacation: null },
      vacationClosed: { ...ALL_CORNERS }, closed: { ...ALL_CORNERS } },
    dormitory: { name: '', place: '아라관 2층', hours: {
      weekday: { breakfast: '08:00~09:00', lunch: '11:40~13:30', dinner: '17:00~18:30' },
      weekend: { breakfast: '08:00~09:00', lunch: '12:00~13:00', dinner: '17:00~18:00' },
      vacation: { ...NO_HOURS, lunch: '12:00~13:00', dinner: '17:00~18:00' },
    }, vacationClosed: { ...ALL_SERVED, breakfast: true }, closed: { ...ALL_SERVED } },
    badaro: { name: '', place: '승선생활관 1층', hours: {
      weekday: { breakfast: '07:40~09:00', lunch: '11:50~13:00', dinner: '17:30~19:00' }, weekend: { ...NO_HOURS }, vacation: { ...NO_HOURS },
    }, vacationClosed: { ...ALL_SERVED }, closed: { ...ALL_SERVED } },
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
  const { enabled, resumeOn, timesSetAt } = settings.posting;
  settings = settled(settings, today);
  const over = resumeOn !== '' && (enabled || resumeOn <= today), old = timesSetAt !== '' && Date.parse(today) - Date.parse(timesSetAt) > 2 * 86_400_000;
  if (!over && !old) return settings;
  return { ...settings, posting: { ...settings.posting, ...(over ? { enabled: true, pausedOn: '', resumeOn: '' } : {}), ...(old ? { timesSetAt: '' } : {}) } };
}

const infoOf = ({ thousandWon, restaurants }: InfoSettings): InfoSettings => ({ thousandWon, restaurants });
/** `change` over `base`, as deep as both are objects. */
function merged(base: unknown, change: unknown): unknown {
  if (!isObject(base) || !isObject(change)) return change;
  return { ...base, ...Object.fromEntries(Object.entries(change).map(([key, value]) => [key, merged(base[key], value)])) };
}
const changed = (settings: Settings, { change }: DatedChange): Settings => ({ ...settings, ...merged(infoOf(settings), change) as InfoSettings });
/** The settings as they apply to the menu of a day: with every announced change that has begun by then and is not over. */
export const settingsOn = (settings: Settings, date: string): Settings =>
  settings.dated.filter(({ from, until }) => from <= date && (!until || date <= until)).reduce(changed, settings);

/**
 * The settings with what `edited` says from a day on, where `edited` is the view of that day (`settingsOn`) after the
 * operator changed it. Without a difference nothing is left to wait for.
 */
export function withDated(settings: Settings, from: string, edited: InfoSettings, until = settings.dated.find(entry => entry.from === from)?.until ?? ''): Settings {
  const others = settings.dated.filter(entry => entry.from !== from), before = settingsOn({ ...settings, dated: others }, from);
  const change = difference(infoOf(edited), infoOf(before));
  return { ...settings, dated: [...others, ...(isObject(change) ? [{ from, until, change }] : [])].sort((a, b) => a.from.localeCompare(b.from)) };
}

/**
 * Changes no image will show the days before of any more become the settings themselves, and those that are over are
 * dropped. A repost still draws its whole week, so both wait for the week to end.
 */
function settled(settings: Settings, today: string): Settings {
  const monday = mondayOf(today), done = settings.dated.filter(({ from, until }) => until ? until < monday : from <= monday);
  if (!done.length) return settings;
  return { ...done.filter(({ until }) => !until).reduce(changed, settings), dated: settings.dated.filter(entry => !done.includes(entry)) };
}

/** The USD a month of drawing may cost. `variable` is what `GEMINI_MONTHLY_BUDGET_USD` holds, the choice before the bot. */
export function drawingBudget({ art }: Settings, variable: string | undefined): number {
  const value = Number(variable);
  return art.monthlyBudget ?? (variable?.trim() && Number.isFinite(value) && value >= 0 ? value : DEFAULT_MONTHLY_BUDGET);
}

/** Runs start between these: a start delayed past midnight would show the menu of the wrong day. */
const FIRST_TIME = '06:00', LAST_TIME = '23:00';
/** `7시`, `오후 6시 30분`, `18:30` or `밤 10시` as `HH:MM`; undefined when it is no time of day a run may start at. */
export function normalizeTime(text: string): string | undefined {
  const match = /^(오전|아침|낮|오후|저녁|밤)?(\d{1,2})(?::(\d{2})|시(?:(\d{1,2})분|(반))?)$/u.exec(text.replace(/\s+/gu, ''));
  // `밤 12시` and `오전 12시` are midnight, when no run may start.
  if (!match || (match[2] === '12' && ['오전', '아침', '저녁', '밤'].includes(match[1] ?? ''))) return undefined;
  const given = Number(match[2]), minute = match[5] ? 30 : Number(match[3] ?? match[4] ?? 0);
  const later = match[1] !== undefined && !['오전', '아침'].includes(match[1]) && given < 12;
  const time = `${String(given + (later ? 12 : 0)).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  return minute < 60 && time >= FIRST_TIME && time <= LAST_TIME ? time : undefined;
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

/** As long as the longest of the usual names, which is what the title has room for. */
const MAX_NAME = 6;
/** Another name for the title of the images; `없음` or a blank brings the usual one back. */
export function normalizeName(text: string): string | undefined {
  const name = text.replace(/\s+/gu, ' ').trim();
  if (!name || name === '없음') return '';
  return [...name].length <= MAX_NAME && PLACE.test(name) ? name : undefined;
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

  /** The places, hours and meals of `source` over those of `base`. */
  const readInfo = (source: Json, base: InfoSettings, prefix: string): InfoSettings => {
    const info = structuredClone(infoOf(base));
    const thousandWon = branch(source, 'thousandWon', `${prefix}thousandWon`);
    info.thousandWon.restaurant = read(thousandWon, 'restaurant', `${prefix}thousandWon`, info.thousandWon.restaurant, oneOf<Restaurant>(...SETTINGS_RESTAURANTS));
    info.thousandWon.vacation = read(thousandWon, 'vacation', `${prefix}thousandWon`, info.thousandWon.vacation, flag);
    const restaurants = branch(source, 'restaurants', `${prefix}restaurants`);
    for (const key of SETTINGS_RESTAURANTS) {
      const path = `${prefix}restaurants.${key}`, target = info.restaurants[key];
      const source = branch(restaurants, key, path);
      target.name = read(source, 'name', path, target.name, value => typeof value === 'string' ? normalizeName(value) : undefined);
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
      for (const kind of ['vacationClosed', 'closed'] as const) {
        const closed = branch(source, kind, `${path}.${kind}`);
        for (const cell of Object.keys(target[kind])) target[kind][cell] = read(closed, cell, `${path}.${kind}`, target[kind][cell]!, flag);
      }
    }
    return info;
  };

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
  const time = (value: unknown) => typeof value === 'string' && normalizeTime(value) === value ? value : undefined;
  settings.posting.storyTime = read(posting, 'storyTime', 'posting', settings.posting.storyTime, time, true);
  settings.posting.weeklyTime = read(posting, 'weeklyTime', 'posting', settings.posting.weeklyTime, time, true);
  settings.posting.storyMenu = read(posting, 'storyMenu', 'posting', settings.posting.storyMenu, oneOf('auto', 'today', 'tomorrow'), true);
  settings.posting.timesSetAt = read(posting, 'timesSetAt', 'posting', '', value => typeof value === 'string' && (value === '' || Number.isFinite(Date.parse(value))) ? value : undefined);
  settings.posting.resumeOn = read(posting, 'resumeOn', 'posting', '', value => value === '' || isDate(value) ? value : undefined, true);
  settings.posting.pausedOn = read(posting, 'pausedOn', 'posting', '', value => typeof value === 'string' && /^(\d{4}-\d{2}-\d{2})?$/.test(value) ? value : undefined);

  const display = branch(stored, 'display', 'display');
  for (const key of ['place', 'hours', 'thousandWon', 'changedDots', 'completion'] as const) {
    settings.display[key] = read(display, key, 'display', settings.display[key], flag);
  }
  Object.assign(settings, readInfo(stored, settings, ''));

  const art = branch(stored, 'art', 'art');
  settings.art.food = read(art, 'food', 'art', settings.art.food, oneOf('generate', 'library', 'off'));
  settings.art.sides = read(art, 'sides', 'art', settings.art.sides, value => ([0, 1, 2] as const).find(count => count === value));
  settings.art.mascot = read(art, 'mascot', 'art', settings.art.mascot, flag);
  settings.art.model = read(art, 'model', 'art', settings.art.model, value => typeof value === 'string' && isModelId(value) ? value : undefined);
  settings.art.monthlyBudget = read<number | null>(art, 'monthlyBudget', 'art', settings.art.monthlyBudget,
    value => value === null || (typeof value === 'number' && value >= 0 && value <= MAX_MONTHLY_BUDGET) ? value : undefined);
  for (const role of ['reader', 'judge'] as const) settings.art[role] = read(art, role, 'art', settings.art[role], value => typeof value === 'string' && isReaderId(value) ? value : undefined);
  for (const [name, rule] of Object.entries(branch(art, 'dishes', 'art.dishes')).slice(0, MAX_DISH_RULES)) {
    if (normalizeDish(name) === name && isDishRule(rule)) settings.art.dishes[name] = rule; else warnings.push(`art.dishes.${name}`);
  }
  const caption = branch(stored, 'caption', 'caption'), tags = branch(caption, 'tags', 'caption.tags');
  settings.caption.note = read(caption, 'note', 'caption', settings.caption.note, value => typeof value === 'string' ? normalizeNote(value) : undefined);
  for (const key of SETTINGS_RESTAURANTS) settings.caption.tags[key] = read(tags, key, 'caption.tags', settings.caption.tags[key], value => typeof value === 'string' ? normalizeTags(value) : undefined);
  settings.notify = read(stored, 'notify', 'settings', settings.notify, oneOf('off', 'failures', 'all'));
  const muted = branch(stored, 'muted', 'muted');
  for (const topic of TOPICS) settings.muted[topic] = read(muted, topic, 'muted', settings.muted[topic], flag);
  settings.restartMissed = read(stored, 'restartMissed', 'settings', settings.restartMissed, flag);

  if (stored.dated !== undefined && !Array.isArray(stored.dated)) warnings.push('dated');
  for (const [index, entry] of (Array.isArray(stored.dated) ? stored.dated as unknown[] : []).entries()) {
    const { from, until = '' } = isObject(entry) ? entry : {};
    if (!isObject(entry) || !isDate(from) || !(until === '' || (isDate(until) && until >= from)) || settings.dated.some(known => known.from === from)) { warnings.push(`dated.${index}`); continue; }
    settings.dated = withDated(settings, from, readInfo(entry, settingsOn(settings, from), `dated.${from}.`), until).dated;
  }
  return { settings, warnings };
}

/** What of `value` is not as in `base`, as deep as both are objects; undefined when nothing is. */
function difference(value: unknown, base: unknown): unknown {
  if (!isObject(value)) return value === base ? undefined : value;
  // Hours of its own where the default follows the weekday: every meal is kept, even a blank one.
  if (!isObject(base)) return value;
  const entries = Object.entries(value).flatMap(([key, child]) => {
    const changed = difference(child, base[key]);
    return changed === undefined ? [] : [[key, changed] as const];
  });
  return entries.length ? Object.fromEntries(entries) : undefined;
}

/** Only what differs from the defaults, so the stored JSON stays short enough to edit by hand on GitHub. */
export function serializeSettings({ dated, ...settings }: Settings): string {
  return JSON.stringify({ ...difference(settings, DEFAULT_SETTINGS) as Json | undefined,
    ...(dated.length ? { dated: dated.map(({ from, until, change }) => ({ from, ...(until ? { until } : {}), ...change })) } : {}) });
}
/** The cells the restaurant does not serve on a day; `vacation` tells whether that day is one. */
export const closedCells = (settings: Settings, restaurant: Restaurant, date: string, vacation: boolean): Record<string, boolean> => {
  const { closed, vacationClosed } = settingsOn(settings, date).restaurants[restaurant];
  return Object.fromEntries(Object.keys(closed).map(cell => [cell, closed[cell]! || (vacation && vacationClosed[cell]!)]));
};
