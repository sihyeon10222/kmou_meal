import type { Button, Screen } from '../clients/telegram/client.js';
import { addDays, isoWeek, mondayOf, seoulDate } from '../domain/dates.js';
import { postTargets, serving, targetName } from '../domain/post-request.js';
import { RESTAURANT_NAMES } from '../domain/restaurants.js';
import { dayLabel, lastDue, seoulTime, storyDayOn, weekLabel } from '../domain/schedule.js';
import { SETTINGS_RESTAURANTS, switchedOff, type Settings } from '../domain/settings.js';
import type { Restaurant } from '../domain/story.js';
import { WEEKLY_KINDS } from '../domain/weekly.js';

/** Reads the public records of what went up. */
export interface PostRecords {
  weekly: (week: string, restaurant: string) => Promise<{ publishedAt?: string; replaced: number; locked: boolean }>;
  /** When the day's Story went up last; undefined while it has not. */
  story: (date: string, restaurant: string) => Promise<string | undefined>;
}
const UNREAD = '확인하지 못했습니다';
const moment = (at: string) => { const date = new Date(at); return `${dayLabel(seoulDate(date))} ${seoulTime(date)}`; };

/** A locked week: a run is posting it now, or one could not tell whether its post went out and left it so that nothing posts twice. */
interface Locked { monday: string; restaurant: Restaurant }
const unlockButton = ({ monday, restaurant }: Locked): Button[] => [{ text: `🔓 ${RESTAURANT_NAMES[restaurant]} ${weekLabel(monday)} 멈춤 풀기`, data: `l:${monday}:${restaurant}` }];

/** The Stories of today and tomorrow and the posts of this week and the next. `running` is only asked when a week is locked. */
export async function statusScreen(settings: Settings, now: Date, records: PostRecords | undefined, running: () => Promise<boolean>, nextRuns: string[]): Promise<Screen> {
  const today = seoulDate(now), monday = mondayOf(today), locked: Locked[] = [];
  // No later run makes up for a Story its own run left out, unlike the weekly feed, which is looked at every day.
  const over = (date: string) => date <= storyDayOn(settings, lastDue(settings, 'story', now).date);
  const off = (feed: 'story' | 'weekly', restaurant: Restaurant, date?: string) => { const why = switchedOff(settings, feed, restaurant); return why ? `안 올림 (${why})` : date && over(date) ? '안 올림' : '아직 안 올림'; };
  const stories = await Promise.all(postTargets(today).filter(({ target }) => target.feed === 'story').map(async ({ when, target }) => [`${when} ${targetName(target)}`,
    ...await Promise.all(serving(target).map(async restaurant => {
      const at = await records?.story(target.date, restaurant).catch(() => UNREAD) ?? (records ? undefined : UNREAD);
      return `${RESTAURANT_NAMES[restaurant]}: ${at === undefined ? off('story', restaurant, target.date) : at === UNREAD ? UNREAD : `${moment(at)} 올림`}`;
    })), '']));
  const weeks = await Promise.all(([['이번 주', monday], ['다음 주', addDays(monday, 7)]] as const).map(async ([name, start]) => [`${name} ${weekLabel(start)} 주간 식단표`,
    ...await Promise.all(WEEKLY_KINDS.map(async kind => {
      const post = await records?.weekly(isoWeek(start), kind).catch(() => undefined);
      if (post?.locked) locked.push({ monday: start, restaurant: kind });
      return `${RESTAURANT_NAMES[kind]}: ${!post ? UNREAD : post.publishedAt ? `${moment(post.publishedAt)} ${post.replaced ? `다시 올림 (${post.replaced}번 교체)` : '올림'}` : off('weekly', kind)}${post?.locked ? ' ⚠️' : ''}`;
    })), '']));
  const busy = locked.length > 0 && await running();
  return {
    text: ['게시 현황', '', ...stories.flat(), ...weeks.flat(),
      ...(locked.length ? [busy ? '⚠️ 표시는 지금 올리는 중인 식당입니다. 끝난 뒤 새로 고침을 눌러 주세요.' : '⚠️ 표시한 식당은 지난번에 올라갔는지 확인하지 못해, 두 번 올라가지 않도록 멈춰 있습니다. 아래 버튼으로 풀 수 있습니다.', ''] : []),
      ...nextRuns, '방학에는 식단이 올라온 식당만 올립니다.'].join('\n'),
    buttons: [...(busy ? [] : locked.map(unlockButton)), [{ text: '📤 지금 올리기', data: 'm:post' }, { text: '새로 고침', data: 'm:posts' }], [{ text: '← 처음으로', data: 'm:home' }]],
  };
}

const VALID_MINUTES = 10;
const minute = (now: Date) => Math.floor(now.getTime() / 60_000);
/** A `l:` button: the question before a lock is taken away, or, with the minute the question was shown, the request itself. */
export function pressUnlock(data: string, now: Date): { screen: Screen } | { unlock: Locked } | undefined {
  const [, monday = '', name, shown, ...rest] = data.split(':'), restaurant = SETTINGS_RESTAURANTS.find(key => key === name), current = mondayOf(seoulDate(now));
  if (!restaurant || rest.length || ![current, addDays(current, 7)].includes(monday)) return undefined;
  if (shown !== undefined) {
    const age = minute(now) - Number.parseInt(shown, 36);
    return age >= 0 && age < VALID_MINUTES ? { unlock: { monday, restaurant } } : undefined;
  }
  return { screen: {
    text: [`🔓 ${RESTAURANT_NAMES[restaurant]} ${weekLabel(monday)} 식단표의 멈춤을 풀까요?`,
      '먼저 Instagram 프로필에서 이 식당의 이번 게시물이 올라가 있는지 확인해 주세요.',
      '- 없으면: 아래 버튼을 누르세요. 멈춤을 풀고 바로 다시 올립니다.\n- 이미 있으면: 그 게시물을 지운 뒤 누르세요. 그대로 두고 누르면 같은 게시물이 두 개가 됩니다.',
      '누르면 바로 Instagram에 올라가고, 봇에서 취소할 수 없습니다.'].join('\n\n'),
    buttons: [[{ text: '📤 확인했습니다, 풀고 올립니다', data: `l:${monday}:${restaurant}:${minute(now).toString(36)}` }], [{ text: '취소', data: 'm:posts' }]],
  } };
}
