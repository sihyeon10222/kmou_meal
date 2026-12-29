import { hasFood, isNoticeLine } from './closure.js';
import type { Holidays } from './holidays.js';
import type { MenuSection } from './menu.js';
import { inTerm, type Term } from './semester.js';
import type { HourMeal, Settings } from './settings.js';
import type { Restaurant } from './story.js';

export const THOUSAND_WON_BREAKFAST = '천원의 아침밥';

/** What extends one meal label. */
export interface SectionInfo { hours?: string; note?: string }
/**
 * Rendering-only text about the restaurant. `place` and `hours` hold for the whole image and stand under its title;
 * `sections` extends single meal labels, by section key. Like a closure it is derived for each image and never
 * stored with the menus, so editing it cannot look like a menu change.
 */
export interface RestaurantInfo {
  place?: string;
  /** Set for the snack bar only: its corners open together, so no single label may carry their hours. */
  hours?: string;
  sections: Partial<Record<string, SectionInfo>>;
}

interface InfoDay { date: string; sections: readonly MenuSection[]; closure?: string }
/** `terms` empty or missing: the semesters are unknown, so no day counts as vacation. */
export interface InfoCalendar { holidays: Holidays; terms?: readonly Term[] }

const HOUR_KEYS: Readonly<Record<string, HourMeal>> = { breakfast: 'breakfast', lunch: 'lunch', dinner: 'dinner' };

const isVacation = (date: string, { terms }: InfoCalendar) => !!terms?.length && !inTerm(date, terms);
const isWeekend = (date: string) => [0, 6].includes(new Date(`${date}T12:00:00Z`).getUTCDay());
const isRestDay = (date: string, { holidays }: InfoCalendar) => isWeekend(date) || holidays.has(date);
/** A notice with a time of day, such as `행사로 인해 12:30까지 운영됩니다`: that day's usual hours would contradict it. */
const announcesHours = (sections: readonly MenuSection[]) =>
  sections.some(section => section.items.some(item => isNoticeLine(item) && /\d{1,2}\s*(?::\s*\d{2}|시)/u.test(item)));

function hoursOn(restaurant: Restaurant, meal: HourMeal, date: string, settings: Settings, calendar: InfoCalendar): string {
  const { weekday, weekend, vacation } = settings.restaurants[restaurant].hours;
  if (vacation && isVacation(date, calendar)) return vacation[meal];
  return (isRestDay(date, calendar) ? weekend : weekday)[meal];
}

/**
 * The hours of one label over its days with food, or an empty string. A week has one label for all its days, so
 * weekdays that disagree (a week the semester ends in) show nothing, and other hours on weekends and holidays are
 * spelled out with the days they belong to.
 */
function hoursFor(restaurant: Restaurant, meal: HourMeal, dates: readonly string[], settings: Settings, calendar: InfoCalendar): string {
  const distinct = (rest: boolean) => [...new Set(dates.filter(date => isRestDay(date, calendar) === rest)
    .map(date => hoursOn(restaurant, meal, date, settings, calendar)))];
  const weekdays = distinct(false), restDays = distinct(true);
  if (!weekdays.length) return restDays.length === 1 ? restDays[0]! : '';
  if (weekdays.length > 1 || !weekdays[0]) return '';
  if (!restDays.length || (restDays.length === 1 && restDays[0] === weekdays[0])) return weekdays[0];
  if (restDays.length > 1 || !restDays[0]) return `${weekdays[0]} (평일)`;
  const rest = dates.filter(date => isRestDay(date, calendar));
  return `${weekdays[0]} (${rest.every(isWeekend) ? '주말' : rest.some(isWeekend) ? '주말·공휴일' : '공휴일'} ${restDays[0]})`;
}

/**
 * The place, hours and 1,000-won breakfast shown on one restaurant's image: a Story passes its one day, a weekly
 * table its days. Hours and the breakfast note appear only where a dish is served; a day of closure shows nothing.
 */
export function restaurantInfo(restaurant: Restaurant, days: readonly InfoDay[], settings: Settings, calendar: InfoCalendar): RestaurantInfo | undefined {
  const open = days.filter(day => day.closure === undefined);
  if (!open.length) return undefined;
  const cells = (day: InfoDay, key: string) => day.sections.filter(section => section.key === key);
  const served = (key: string) => open.filter(day => hasFood(cells(day, key)));
  const datesOf = (days: readonly InfoDay[]) => days.map(day => day.date);
  const sections: RestaurantInfo['sections'] = {};
  let shared = '';
  if (settings.display.hours) {
    if (restaurant === 'snack') {
      const dates = datesOf(open.filter(day => hasFood(day.sections) && !announcesHours(day.sections)));
      if (dates.length) shared = hoursFor(restaurant, 'lunch', dates, settings, calendar);
    } else for (const { key } of open[0]!.sections) {
      const meal = HOUR_KEYS[key], dates = datesOf(served(key).filter(day => !announcesHours(cells(day, key))));
      const hours = meal && dates.length ? hoursFor(restaurant, meal, dates, settings, calendar) : '';
      if (hours) sections[key] = { hours };
    }
  }
  if (settings.display.thousandWon && settings.thousandWon.restaurant === restaurant) {
    // Sold on weekdays only, and one weekly note speaks for every breakfast of the week.
    const breakfasts = datesOf(served('breakfast')), weekdays = breakfasts.filter(date => !isRestDay(date, calendar));
    if (weekdays.length && weekdays.every(date => settings.thousandWon.vacation || !isVacation(date, calendar))) {
      sections.breakfast = { ...sections.breakfast, note: weekdays.length < breakfasts.length ? `${THOUSAND_WON_BREAKFAST} (평일)` : THOUSAND_WON_BREAKFAST };
    }
  }
  const place = settings.display.place ? settings.restaurants[restaurant].place : '';
  if (!place && !shared && !Object.keys(sections).length) return undefined;
  return { ...(place ? { place } : {}), ...(shared ? { hours: shared } : {}), sections };
}
