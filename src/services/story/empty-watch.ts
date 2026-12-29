import { addDays } from '../../domain/dates.js';
import { dayClosure, servesFood } from '../../domain/closure.js';
import { inTerm } from '../../domain/semester.js';
import type { Restaurant, StoryMode, StoryRequest } from '../../domain/story.js';
import { ALREADY_UP } from '../../domain/settings.js';
import { safeError } from '../../utils/safe-error.js';
import type { HolidayLookup } from '../holidays.js';
import { resolveStoryRequest } from './modes.js';
import { storyData, type Menu, type RunDependencies, type RunResult } from './run.js';

/** Blank days in a row, the target included, before a restaurant's blank menu is reported. */
export const EMPTY_STREAK_DAYS = 3;
const LOOKBACK_DAYS = 14;

/**
 * A restaurant whose menu has been blank on consecutive days the school was expected to post one, or `all`
 * of them during a vacation, when a single blank restaurant is simply closed.
 */
export interface EmptyStreak { restaurant: Restaurant | 'all'; title: string; dates: string[] }
const RESTAURANT_COUNT = 4;

type Fetchers = Pick<RunDependencies, 'fetchDormitory' | 'fetchBadaro' | 'fetchCoop'>;

const isWeekday = (date: string) => ![0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay());

/**
 * The `count` days before the target on which a menu was expected: weekdays of the semesters, or of the
 * vacations with `vacation`, that are not holidays. Undefined when the target itself is not such a day or
 * the semester or vacation is too young to tell.
 */
export function expectedMenuDays(target: string, lookup: HolidayLookup, count: number, vacation = false): string[] | undefined {
  const { terms } = lookup;
  if (!terms?.length) return undefined;
  // A blank day that dayClosure explains is a holiday, not a missing menu.
  const expected = (date: string) => isWeekday(date) && inTerm(date, terms) !== vacation && dayClosure(date, [], lookup.holidays) === undefined;
  if (!expected(target)) return undefined;
  const days: string[] = [];
  for (let date = addDays(target, -1), back = 0; days.length < count && back < LOOKBACK_DAYS; date = addDays(date, -1), back++) {
    if (expected(date)) days.push(date);
  }
  return days.length === count ? days.reverse() : undefined;
}

/**
 * A blank menu is normal the evening before the school posts it, and that Story says so. A menu that
 * stays blank for days is not: either the school stopped posting, or its response changed in a way
 * that still parses and reads as "no menu", which no failure would ever report. Earlier days keep
 * their menus on the school site, so they are fetched again to tell the two apart from "not yet".
 * During a vacation restaurants without a menu are skipped, so only all of them staying blank is reported.
 * Never rejects; a day that cannot be fetched ends the check for that restaurant.
 */
export async function emptyMenuStreaks(results: readonly RunResult[], lookup: HolidayLookup | undefined, deps: Fetchers): Promise<EmptyStreak[]> {
  if (!lookup) return [];
  const fetched = new Map<string, Promise<Menu>>();
  const menu = (request: StoryRequest): Promise<Menu> => {
    const source = request.restaurant === 'snack' || request.restaurant === 'teacher' ? 'coop' : request.restaurant;
    const key = `${source}:${request.targetDate}`;
    let pending = fetched.get(key);
    if (!pending) {
      pending = source === 'dormitory' ? deps.fetchDormitory(request.targetDate)
        : source === 'badaro' ? deps.fetchBadaro(request.targetDate) : deps.fetchCoop(request.targetDate);
      fetched.set(key, pending);
    }
    return pending;
  };
  const streaks: EmptyStreak[] = [];
  for (const result of results) {
    if (result.status !== 'published' || !result.emptyMenu) continue;
    const mode = result.mode.replace(/^tomorrow_/, 'today_') as StoryMode;
    const target = resolveStoryRequest(mode, result.targetDate);
    // A single-meal Story can be blank while the rest of the day has a menu.
    if (target.scope !== 'full' || streaks.some(streak => streak.restaurant === target.restaurant)) continue;
    const earlier = expectedMenuDays(result.targetDate, lookup, EMPTY_STREAK_DAYS - 1);
    if (!earlier) continue;
    try {
      let blank = true;
      for (const date of earlier) {
        const request = resolveStoryRequest(mode, date);
        if (storyData(request, await menu(request)).sections.some(section => section.items.some(item => item.trim()))) { blank = false; break; }
      }
      if (blank) streaks.push({ restaurant: target.restaurant, title: target.title, dates: [...earlier, result.targetDate] });
    } catch (error) {
      console.warn(`${target.title}: 이전 날짜 식단을 확인하지 못해 빈 식단 연속 여부를 판단하지 않습니다: ${safeError(error)}`);
    }
  }
  const vacation = await blankVacation(results, lookup, menu);
  if (vacation) streaks.push(vacation);
  return streaks;
}

/** Every restaurant closed for days on end is possible in a vacation, but it is also what a changed response looks like. */
async function blankVacation(results: readonly RunResult[], lookup: HolidayLookup, menu: (request: StoryRequest) => Promise<Menu>): Promise<EmptyStreak | undefined> {
  const requests = (date: string, among = results) => among.map(result => resolveStoryRequest(result.mode.replace(/^tomorrow_/, 'today_') as StoryMode, date));
  const target = results[0]?.targetDate;
  // One that is up already had a menu: in a vacation nothing else is posted.
  if (results.some(result => result.held === ALREADY_UP)) return undefined;
  // A restaurant the operator switched off was never asked for its menu, so the others decide.
  const watched = results.filter(result => !result.held);
  if (!target || !watched.length || !watched.every(result => result.vacation)
    || new Set(requests(target).filter(request => request.scope === 'full').map(request => request.restaurant)).size !== RESTAURANT_COUNT) return undefined;
  const earlier = expectedMenuDays(target, lookup, EMPTY_STREAK_DAYS - 1, true);
  if (!earlier) return undefined;
  try {
    for (const date of earlier) for (const request of requests(date, watched)) {
      if (servesFood(date, storyData(request, await menu(request)).sections, lookup.holidays)) return undefined;
    }
    return { restaurant: 'all', title: watched.length === results.length ? '네 식당 모두' : '켜 둔 식당 모두', dates: [...earlier, target] };
  } catch (error) {
    console.warn(`이전 날짜 식단을 확인하지 못해 방학 중 빈 식단 연속 여부를 판단하지 않습니다: ${safeError(error)}`);
    return undefined;
  }
}
