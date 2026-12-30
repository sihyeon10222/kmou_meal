import type { Button, Screen } from '../clients/telegram/client.js';
import { mondayOf, parseDay } from '../domain/dates.js';
import { datedName, parseTestRequest, postTargets, serving, testButton, testRange, type PostTarget } from '../domain/post-request.js';
import { RESTAURANT_NAMES } from '../domain/restaurants.js';
import { SETTINGS_RESTAURANTS, type Feed } from '../domain/settings.js';
import type { Restaurant } from '../domain/story.js';
import { asMonth, dayCalendar, monthOf, weekCalendar } from './calendar.js';

/** The screens that ask for test images. Their buttons carry the day itself, so an old message never draws another one. */
export const TEST_FIELD = 'test';
export const HOME: Button = { text: '← 처음으로', data: 'm:home' };
const BACK: Button = { text: '← 테스트 이미지', data: 'm:test' };

export const testScreen = (today: string): Screen => ({
  text: '테스트 이미지\n\n지금 설정과 학교 식단으로 그려 원본 파일로 보냅니다. Instagram에는 올라가지 않고 돈도 들지 않습니다.',
  buttons: [...postTargets(today).map(({ when, target }): Button[] => [{ text: `${when} ${datedName(target, today)}`, data: testButton(target) }]),
    [{ text: '📅 다른 날짜 Story', data: `t:cal:story:${monthOf(today)}` }], [{ text: '📅 다른 주 식단표', data: `t:cal:weekly:${monthOf(today)}` }], [HOME]],
});

function calendarScreen(feed: Feed, given: string | undefined, today: string): Screen {
  const [from, to] = testRange(today), month = asMonth(given, { from, to, today });
  const calendar = { month, today, from, to, pick: (date: string) => testButton({ feed, date }), open: (next: string) => `t:cal:${feed}:${next}` };
  return {
    text: feed === 'story' ? '어느 날의 식단으로 Story를 그릴까요?\n\n지난 날짜도 고를 수 있습니다. 학교가 아직 식단을 올리지 않은 날은 빈 식단으로 나옵니다.'
      : '어느 주의 식단표를 그릴까요?\n\n지난 주도 고를 수 있습니다. 학교가 아직 식단을 올리지 않은 날은 빈칸으로 나옵니다.',
    buttons: [...(feed === 'story' ? dayCalendar(calendar) : weekCalendar(calendar)), [{ text: '날짜 직접 입력', data: `e:${TEST_FIELD}.${feed}` }], [BACK]],
  };
}

export function restaurantScreen(target: PostTarget, today: string): Screen {
  const names = serving(target).map((restaurant): Button => ({ text: RESTAURANT_NAMES[restaurant], data: testButton({ ...target, restaurant }) }));
  const closed = names.length < SETTINGS_RESTAURANTS.length;
  return {
    text: `${datedName(target, today)} 테스트\n\n어느 식당을 그릴까요?${closed ? ' 주말에는 기숙사와 승선생활관만 있습니다.' : ''}`,
    buttons: [[{ text: closed ? '두 식당 모두' : '네 식당 모두', data: testButton({ ...target, restaurant: 'all' }) }], names.slice(0, 2), names.slice(2), [BACK]].filter(row => row.length),
  };
}

/** A `t:` button: the next screen, or the images it finally asks for. */
export function pressTest(data: string, today: string): { screen: Screen; note?: string } | { request: PostTarget & { restaurant: Restaurant | 'all' } } {
  const calendar = /^t:cal:(story|weekly)(?::(.*))?$/.exec(data);
  if (calendar) return { screen: calendarScreen(calendar[1] as Feed, calendar[2], today) };
  const parsed = parseTestRequest(data.slice(2), today);
  if (!parsed) return { screen: testScreen(today), note: '오래된 버튼입니다. 다시 골라 주세요.' };
  const { restaurant, ...target } = parsed;
  return restaurant ? { request: { ...target, restaurant } } : { screen: restaurantScreen(target, today) };
}

export const asTestField = (code: string | undefined): Feed | undefined => code === `${TEST_FIELD}.story` ? 'story' : code === `${TEST_FIELD}.weekly` ? 'weekly' : undefined;
export const testQuestion = (feed: Feed): { text: string; placeholder: string } => ({
  text: `${feed === 'story' ? 'Story로 그릴 식단의 날짜를' : '식단표로 그릴 주에 있는 아무 날짜나'} 답장으로 보내 주세요.\n예: 1/5, 2026-10-15, 내일\n연도를 빼면 오늘과 가장 가까운 날짜로 봅니다.\n\n#${TEST_FIELD}.${feed}`, placeholder: '1/5',
});
/** The typed day's target; undefined when it cannot be read or is out of range. */
export function readTest(feed: Feed, text: string, today: string): PostTarget | undefined {
  const date = parseDay(text, today, ...testRange(today));
  return date === undefined ? undefined : { feed, date: feed === 'story' ? date : mondayOf(date) };
}
