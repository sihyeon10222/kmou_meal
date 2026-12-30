import type { Button, Screen } from '../clients/telegram/client.js';
import { addDays, seoulDate } from '../domain/dates.js';
import { parsePostRequest, postButton, postTargets, serving, targetName, testButton, type PostRequest, type PostTarget } from '../domain/post-request.js';
import { RESTAURANT_NAMES } from '../domain/restaurants.js';
import { dayLabel, runTime, seoulTime, timeLabel } from '../domain/schedule.js';
import { switchedOff, type Settings } from '../domain/settings.js';
import type { Restaurant } from '../domain/story.js';

/** The screens that end in a post on Instagram. Nothing is posted before the last one, and its buttons expire. */
const VALID_MINUTES = 10;
const minute = (now: Date) => Math.floor(now.getTime() / 60_000);
const back: Button[] = [{ text: '← 처음으로', data: 'm:home' }];

/** Whom the request is about. A restaurant that is switched off is posted only when it is named. */
export const postedRestaurants = (request: PostRequest, settings: Settings): Restaurant[] =>
  request.restaurant === 'all' ? serving(request).filter(restaurant => !switchedOff(settings, request.feed, restaurant)) : [request.restaurant];

export const pickScreen = (now: Date): Screen => ({
  text: '지금 올리기\n\nInstagram에 올릴 것을 고르세요. 마지막 확인을 누르기 전에는 올라가지 않습니다.',
  buttons: [...postTargets(seoulDate(now)).map(({ when, target }): Button[] => [{ text: `${when} ${targetName(target)}`, data: `n:${target.feed}:${target.date}` }]), back],
});

const restaurantScreen = (target: PostTarget): Screen => {
  const names = serving(target).map((restaurant): Button => ({ text: RESTAURANT_NAMES[restaurant], data: postButton({ ...target, restaurant }) }));
  return {
    text: `${targetName(target)}\n\n어느 식당을 올릴까요?`,
    buttons: [[{ text: '모두', data: postButton({ ...target, restaurant: 'all' }) }], names.slice(0, 2), names.slice(2), [{ text: '← 지금 올리기', data: 'm:post' }]].filter(row => row.length),
  };
};

type How = 'new' | 'again';
const about = (request: PostRequest, settings: Settings) =>
  `${targetName(request)}\n${postedRestaurants(request, settings).map(restaurant => RESTAURANT_NAMES[restaurant]).join(', ')}`;
const cancel: Button[] = [{ text: '취소', data: 'm:post' }];

/** Dinner is over by then: a Story that is gone earlier was not there for the whole day of its menu. */
const DAY_OVER = '19:00';
/** Instagram takes a Story down after 24 hours, and the scheduled run leaves a day alone that is up already. */
function goneBefore({ feed, date }: PostTarget, settings: Settings, now: Date): string[] {
  const time = seoulTime(now);
  if (feed !== 'story' || date !== addDays(seoulDate(now), 1) || time >= DAY_OVER) return [];
  const hour = timeLabel(`${time.slice(0, 2)}:00`);
  return [`Story는 24시간 뒤에 사라집니다. 지금 올리면 ${dayLabel(date)} ${hour}쯤 사라져 그 뒤 끼니에는 보이지 않습니다. ${timeLabel(runTime(settings, 'story'))} 예약 실행은 이미 올라간 식당을 다시 올리지 않습니다.`];
}

function howScreen(request: PostRequest, settings: Settings, now: Date): Screen {
  const { feed, date, restaurant } = request;
  if (!postedRestaurants(request, settings).length) return { text: `${targetName(request)}\n\n이날 올릴 식당을 모두 꺼 두었습니다. 식당을 하나씩 고르면 꺼 둔 식당도 올릴 수 있습니다.`, buttons: [cancel] };
  const ask = (how: How) => `n:ask:${feed}:${date}:${restaurant}:${how}`;
  return {
    text: ['어떻게 올릴까요?', about(request, settings),
      `올리기: 이미 올라간 식당은 건너뜁니다.${feed === 'weekly' ? ' 비어 있던 식단이 채워진 식당은 다시 올립니다.' : ''}\n다시 올리기: 이미 올라갔어도 새로 올립니다.`,
      '방학에 식단이 없는 식당은 올리지 않습니다.', ...goneBefore(request, settings, now), ...(settings.posting.enabled ? [] : ['자동 게시는 꺼져 있지만 이번 것은 올라갑니다.'])].join('\n\n'),
    buttons: [[{ text: '올리기', data: ask('new') }, { text: '다시 올리기', data: ask('again') }],
      [{ text: '먼저 테스트 이미지로 보기', data: testButton(request) }], cancel],
  };
}

/** The only screen with a button that posts. It says nothing else, so it is not pressed for another reason. */
function confirmScreen(request: PostRequest, how: How, settings: Settings, now: Date): Screen {
  const { feed, date, restaurant } = request;
  const again = how === 'new' ? [] : [feed === 'story' ? '이미 올라간 Story가 있으면 두 개가 됩니다.' : '이미 올라간 게시물이 있으면 새로 올린 뒤 지웁니다. 되돌릴 수 없습니다.'];
  return {
    text: ['⚠️ 정말 올릴까요?', about(request, settings), ...goneBefore(request, settings, now), ['누르면 바로 Instagram에 올라가고, 봇에서 취소할 수 없습니다.', ...again].join('\n')].join('\n\n'),
    buttons: [[{ text: '📤 네, 지금 올립니다', data: `n:go:${feed}:${date}:${restaurant}:${how}:${minute(now).toString(36)}` }], cancel],
  };
}

/** A `n:` button: the next screen, or the request it finally confirms. */
export function pressPost(data: string, settings: Settings, now: Date): { screen: Screen; note?: string } | { request: PostRequest; force: boolean } {
  // `n:ask:` leads to the confirmation, `n:go:` with the minute it was shown is the confirmation itself.
  const today = seoulDate(now), step = /^n:(?:ask|go):(.+):(new|again)(?::([0-9a-z]+))?$/.exec(data), go = data.startsWith('n:go:');
  const parsed = parsePostRequest(step ? step[1]! : data.slice(2), today), how = step?.[2] as How | undefined;
  const age = minute(now) - Number.parseInt(step?.[3] ?? '', 36);
  // An old message must not post anything when it is pressed by accident.
  if (!parsed || (go && !(age >= 0 && age < VALID_MINUTES))) return { screen: pickScreen(now), note: '오래된 버튼입니다. 다시 골라 주세요.' };
  const { restaurant, ...target } = parsed;
  if (!restaurant) return { screen: restaurantScreen(target) };
  const request = { ...target, restaurant };
  if (go) return { request, force: how === 'again' };
  return { screen: how && postedRestaurants(request, settings).length ? confirmScreen(request, how, settings, now) : howScreen(request, settings, now) };
}
