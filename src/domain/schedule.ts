import { addDays, mondayOf, parseDay, seoulDate, shortDate, weekdayName } from './dates.js';
import { asOf, heldBy, SETTINGS_RESTAURANTS, weekdayOf, type Feed, type Settings, type Weekday } from './settings.js';
import type { Restaurant } from './story.js';
import { isPanorama } from './weekly.js';

/** When cron-job.org starts the run every day, in Korea. The bot keeps its schedule and this setting the same. */
export const runTime = ({ posting }: Settings, feed: Feed) => feed === 'story' ? posting.storyTime : posting.weeklyTime;
/** `밤 10시`, `오전 7시 30분`. */
export function timeLabel(time: string): string {
  const [hour, minute] = time.split(':').map(Number) as [number, number];
  const part = hour < 12 ? '오전' : hour === 12 ? '낮' : hour < 20 ? '오후' : '밤';
  return `${part} ${hour > 12 ? hour - 12 : hour}시${minute ? ` ${minute}분` : ''}`;
}
/** Whose menu a Story run at this time shows by itself: in the morning the day has not been served yet. */
export const automaticMenu = (time: string): 'today' | 'tomorrow' => time < '12:00' ? 'today' : 'tomorrow';
export const postedMenu = ({ posting: { storyTime, storyMenu } }: Settings) => storyMenu === 'auto' ? automaticMenu(storyTime) : storyMenu;
/** The day whose menu the scheduled Story run of a day shows. */
export const storyDayOn = (settings: Settings, date: string) => postedMenu(settings) === 'today' ? date : addDays(date, 1);
/** `22:05`, the time in Korea. */
export const seoulTime = (now: Date) => new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(11, 16);
const instant = (date: string, time: string) => new Date(`${date}T${time}:00+09:00`);

/** The longest pause that ends by itself; `1/5` typed on January 6 is a mistake, not a year. */
const MAX_PAUSE_DAYS = 200;

/** `1/5(화)`. */
export const dayLabel = (date: string) => `${shortDate(date)}(${weekdayName(date)})`;

/** `12/28~1/3`, the week that begins on this Monday. */
export const weekLabel = (monday: string) => `${shortDate(monday)}~${shortDate(addDays(monday, 6))}`;

const WEEKDAYS: readonly Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
/** The week a posting day means by itself: from Thursday on most of the week under way is over, so the next one. */
export const automaticWeek = (day: Weekday): 'this' | 'next' => WEEKDAYS.indexOf(day) < 3 ? 'this' : 'next';
/** The week whose menus go out on the posting day. */
export const postedWeek = ({ posting: { weeklyDay, weeklyWeek } }: Settings) => weeklyWeek === 'auto' ? automaticWeek(weeklyDay) : weeklyWeek;
/** The day the week of this Monday first goes out. */
export const postDay = (settings: Settings, monday: string) =>
  addDays(monday, WEEKDAYS.indexOf(settings.posting.weeklyDay) - (postedWeek(settings) === 'next' ? 7 : 0));
/** The last day of the restaurant's table: the residences serve weekends too. */
export const lastMenuDay = (restaurant: Restaurant, monday: string) => addDays(monday, isPanorama(restaurant) ? 6 : 4);

/**
 * The Mondays of the weeks a scheduled weekly run looks at: from its posting day until the day before its Sunday. On
 * the first of them the week is posted; on the others a restaurant that is still missing, or whose blanks were filled,
 * follows. The coming week goes last, so it is the newest on the profile. A Sunday looks at its own week only when the
 * operator chose to post it then.
 */
export function weeksOn(settings: Settings, date: string): string[] {
  const monday = mondayOf(date);
  return [monday, addDays(monday, 7)].filter(week => postDay(settings, week) === date || (postDay(settings, week) < date && date < addDays(week, 6)));
}

/** Whether a scheduled run after today can still replace the restaurant's post: only a later day's menu is a reason to. */
export function looksAgain(settings: Settings, restaurant: Restaurant, monday: string, today: string): boolean {
  const tomorrow = addDays(today, 1), first = postDay(settings, monday);
  return (first > tomorrow ? first : tomorrow) < lastMenuDay(restaurant, monday);
}

/** What the run of that evening may post: the menu's day for the Stories, the Mondays of its weeks for the weekly feed. In a vacation it still depends on the menus. */
export function targetsOn(settings: Settings, feed: Feed, date: string): string[] {
  const current = asOf(settings, date), posts = (restaurant: Restaurant, menuDay?: string) => !heldBy(current, feed, restaurant, true, menuDay);
  if (feed === 'weekly') return SETTINGS_RESTAURANTS.some(restaurant => posts(restaurant)) ? weeksOn(current, date) : [];
  const day = storyDayOn(current, date), weekend = ['sat', 'sun'].includes(weekdayOf(day));
  return SETTINGS_RESTAURANTS.some(restaurant => posts(restaurant, day) && (!weekend || isPanorama(restaurant))) ? [day] : [];
}

export interface Run { date: string; targets: string[] }
function firstRun(time: string, now: Date, targets: (date: string) => string[]): Run | undefined {
  const today = seoulDate(now), over = seoulTime(now) >= time;
  for (let ahead = over ? 1 : 0; ahead <= MAX_PAUSE_DAYS + 7; ahead++) {
    const date = addDays(today, ahead), found = targets(date);
    if (found.length) return { date, targets: found };
  }
  return undefined;
}
/** The next scheduled run that may post, and what. */
export const nextRun = (settings: Settings, feed: Feed, now: Date) => firstRun(runTime(settings, feed), now, date => targetsOn(settings, feed, date));
/** The next day a week goes out for the first time. */
export const nextWeeklyPost = (settings: Settings, now: Date) =>
  firstRun(runTime(settings, 'weekly'), now, date => targetsOn(settings, 'weekly', date).filter(monday => postDay(settings, monday) === date));

/** How long after its time a run must have shown up on GitHub. */
const START_MINUTES = 20;
/** The latest scheduled run that must have begun by now: its day, and the moment it was due. */
export function lastDue(settings: Settings, feed: Feed, now: Date): { date: string; at: Date } {
  const today = seoulDate(now), time = runTime(settings, feed);
  const date = instant(today, time).getTime() + START_MINUTES * 60_000 <= now.getTime() ? today : addDays(today, -1);
  return { date, at: instant(date, time) };
}

/** A typed day the pause may end on. From tomorrow on: an earlier day, such as an old message's button, would switch posting on at once. */
export const normalizeResumeDate = (text: string, today: string) => parseDay(text, today, ...resumeRange(today));
export const resumeRange = (today: string): [from: string, to: string] => [addDays(today, 1), addDays(today, MAX_PAUSE_DAYS)];
