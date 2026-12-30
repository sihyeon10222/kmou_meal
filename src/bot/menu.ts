import type { Button, Screen } from '../clients/telegram/client.js';
import { addDays, seoulDate } from '../domain/dates.js';
import { AUTO_RELOAD, parseWon, picturesFor, toUsd, toWon, wonText, type CreditReading } from '../domain/drawing-cost.js';
import { picturePrice } from '../domain/picture-model.js';
import { RESTAURANT_NAMES } from '../domain/restaurants.js';
import { automaticWeek, dayLabel, nextRun, nextWeeklyPost, normalizeResumeDate, postedWeek, weekLabel, type Run } from '../domain/schedule.js';
import { DEFAULT_SETTINGS, MAX_MONTHLY_BUDGET, serializeSettings, SETTINGS_RESTAURANTS, type Feed, type HourMeal, type MealHours, type Settings, type Weekday } from '../domain/settings.js';
import type { Restaurant } from '../domain/story.js';
import { modelScreen, priceText, type ModelList } from './model.js';

/**
 * The bot's screens and what their buttons mean. A button carries the value it sets (`s:story:0`), never "toggle",
 * so pressing it twice, or an old message's button, cannot flip a setting back.
 */
type Day = 'weekday' | 'weekend' | 'vacation';
export const DAYS: Readonly<Record<Day, string>> = { weekday: '평일', weekend: '주말·공휴일', vacation: '방학' };
export const MEALS: Readonly<Record<HourMeal, string>> = { breakfast: '아침', lunch: '점심', dinner: '저녁' };
/** The snack bar opens once a day. */
export const mealsOf = (restaurant: Restaurant): [HourMeal, string][] =>
  restaurant === 'snack' ? [['lunch', '운영 시간']] : Object.entries(MEALS) as [HourMeal, string][];

/** What `vacationClosed` names: the snack bar rests by corner, the others by meal. */
const CELLS: Readonly<Record<string, string>> = { ...MEALS, western: '양식코너', 'set-meal': '정식', ramen: '라면코너', snack: '분식코너' };

const WEEK: readonly (readonly [Weekday, string])[] = [['mon', '월'], ['tue', '화'], ['wed', '수'], ['thu', '목'], ['fri', '금'], ['sat', '토'], ['sun', '일']];
const dayName = (day: Weekday) => WEEK.find(([key]) => key === day)![1];

/** `screen` is the one shown again after a press. `about` says in the list of changes what the label belongs to. */
interface Switch { screen: string; label: string; about?: string; get: (settings: Settings) => boolean; set: (settings: Settings, on: boolean) => void }
const plain = (screen: Switch['screen'], label: string, at: (settings: Settings) => Record<string, unknown>, key: string, about?: string): Switch =>
  ({ screen, label, ...(about ? { about } : {}), get: settings => at(settings)[key] === true, set: (settings, on) => { at(settings)[key] = on; } });
/** One stored value per restaurant holds both feeds, so switching one keeps the other as it is. */
const posted = (restaurant: Restaurant, feed: Feed): Switch => ({
  screen: 'feeds', label: `${RESTAURANT_NAMES[restaurant]} ${feed === 'story' ? 'Story' : '주간'}`,
  get: ({ posting: { restaurants } }) => restaurants[restaurant] === true || restaurants[restaurant] === feed,
  set: ({ posting: { restaurants } }, on) => {
    const other = feed === 'story' ? 'weekly' : 'story', kept = restaurants[restaurant] === true || restaurants[restaurant] === other;
    restaurants[restaurant] = on ? kept || feed : kept && other;
  },
});
const posting = (settings: Settings) => settings.posting as unknown as Record<string, unknown>;
const display = (settings: Settings) => settings.display as unknown as Record<string, unknown>;

export const SWITCHES: Readonly<Record<string, Switch>> = {
  enabled: plain('home', '자동 게시', posting, 'enabled'),
  story: plain('posting', 'Story', posting, 'story'),
  weekly: plain('posting', '주간 피드', posting, 'weekly'),
  ...Object.fromEntries(SETTINGS_RESTAURANTS.flatMap(restaurant => [[`rs-${restaurant}`, posted(restaurant, 'story')], [`rw-${restaurant}`, posted(restaurant, 'weekly')]])),
  ...Object.fromEntries(WEEK.map(([day, label]) => [`ds-${day}`, plain('days', label, settings => settings.posting.storyDays, day, 'Story 요일')])),
  vacation: plain('posting', '방학 게시', posting, 'vacation'),
  replace: plain('posting', '새 메뉴가 생기면 주간 다시 올리기', posting, 'replaceWeekly'),
  place: plain('display', '식당 위치', display, 'place'),
  hours: plain('display', '배식 시간', display, 'hours'),
  won: plain('display', '천원의 아침밥', display, 'thousandWon'),
  wonvac: plain('display', '천원의 아침밥 방학에도', settings => settings.thousandWon as unknown as Record<string, unknown>, 'vacation'),
  dots: plain('display', '주간 변경 메뉴 점', display, 'changedDots'),
  done: plain('display', '주간 완성·미완성 표시', display, 'completion'),
  mascot: plain('art', '해양이', settings => settings.art as unknown as Record<string, unknown>, 'mascot'),
  ...Object.fromEntries(SETTINGS_RESTAURANTS.flatMap(restaurant => Object.keys(DEFAULT_SETTINGS.restaurants[restaurant].vacationClosed).map(cell => [`x-${restaurant}-${cell}`,
    plain(`r:${restaurant}:closed`, `${CELLS[cell]} 미운영`, settings => settings.restaurants[restaurant].vacationClosed, cell, `${RESTAURANT_NAMES[restaurant]} 방학`)]))),
};

const FOOD: Record<Settings['art']['food'], string> = { generate: '새로 그리기', library: '보관함만', off: '끄기' };
const SIDES: Record<Settings['art']['sides'], string> = { 0: '사이드 없음', 1: '1개까지', 2: '2개까지' };
const NOTIFY: Record<Settings['notify'], string> = { off: '끄기', failures: '문제만', all: '모두' };
/** Monthly budgets offered as buttons, in won; any other amount is typed. */
export const BUDGETS = [1_500, 3_000, 5_000, 10_000];
const MIN_BUDGET = 100, MAX_BUDGET = toWon(MAX_MONTHLY_BUDGET), MAX_CREDIT = 5_000_000;

/**
 * The month's drawing budget and what it has paid for so far, in USD, the prepaid credit in won, and the models with
 * their prices. A part is missing when it could not be read; `credit` is null until the operator tells the balance once.
 */
export interface Spending { list?: ModelList | undefined; budget?: number; spent?: { usd: number; images: number }; credit?: { left: number; reading: CreditReading } | null }
const UNREAD = '확인하지 못했습니다';
const about = (won: number, { art }: Settings, { list }: Spending) => `약 ${picturesFor(won, picturePrice(art.model, list?.models).usd)}장`;
const budgetText = ({ budget }: Spending) => budget === undefined ? UNREAD : wonText(toWon(budget));
function spentText({ budget, spent }: Spending): string {
  if (!spent) return `이번 달 쓴 돈: ${UNREAD}`;
  const left = budget === undefined ? '' : `, 남은 예산 ${wonText(Math.max(0, toWon(budget) - toWon(spent.usd)))}`;
  return `이번 달 쓴 돈: ${wonText(toWon(spent.usd))} (${spent.images}장, 부가세 포함)${left}`;
}
function creditText(settings: Settings, spending: Spending): { line: string; note?: string } {
  const { credit } = spending;
  if (credit === undefined) return { line: `API 잔고: ${UNREAD}` };
  if (credit === null) return { line: 'API 잔고: 아직 모릅니다', note: "AI Studio에 보이는 잔고를 '잔고 맞추기'로 한 번 알려 주시면, 그 뒤로는 그린 만큼 빼서 보여 드립니다." };
  const { left, reading } = credit;
  return { line: `API 잔고: 약 ${wonText(left)} (${about(left, settings, spending)})`,
    note: `잔고는 ${dayLabel(reading.on)}에 확인한 ${wonText(reading.won)}에서 그 뒤에 그린 그림값을 뺀 계산값입니다. ${wonText(AUTO_RELOAD.below)} 아래로 내려가면 AI Studio가 ${wonText(AUTO_RELOAD.add)}을 자동 충전합니다. 실제와 다르면 '잔고 맞추기'로 고칩니다.` };
}
/** Google shows the prepaid credit, and lets the project's own monthly limit be changed, only on these pages. */
const CREDIT_PAGE = 'https://aistudio.google.com/billing', LIMIT_PAGE = 'https://aistudio.google.com/spend';

function artScreen(settings: Settings, spending: Spending): Screen {
  const { line, note } = creditText(settings, spending), { model } = settings.art;
  return {
    text: ['그림\n\n새로 그리기는 보관함에 없는 음식만 Gemini로 그립니다.',
      '사이드는 메인 메뉴 옆에 함께 놓는 다음 순위 메뉴입니다. 보관함 그림만 써서 돈이 들지 않습니다. 학식은 정식과 분식에만 두 메뉴를 같은 크기로 놓습니다.',
      `그림 모델: ${model} (${priceText(model, spending.list)})\n${line}\n월 예산: ${budgetText(spending)}\n${spentText(spending)}`, ...(note ? [note] : []), APPLIES].join('\n\n'),
    buttons: [choice('food', settings.art.food, FOOD), choice('sides', settings.art.sides, SIDES), [toggle('mascot', settings)], [{ text: '그림 모델 바꾸기', data: 'm:model' }, { text: '월 예산 바꾸기', data: 'm:budget' }],
      [{ text: '잔고 맞추기', data: `e:${CREDIT_FIELD}` }, { text: 'AI Studio 잔고 보기', url: CREDIT_PAGE }], back],
  };
}
/** Says what the amount means before it offers any: a bare price on a button reads like something to buy. */
function budgetScreen(settings: Settings, spending: Spending): Screen {
  const now = spending.budget === undefined ? undefined : toWon(spending.budget);
  const offer = (won: number): Button => ({ text: `${won === now ? '🔘' : '⚪️'} ${wonText(won)} (${about(won, settings, spending)})`, data: `c:limit:${won}` });
  return {
    text: ['월 예산', '한 달 동안 새 그림을 그리는 데 쓸 수 있는 최대 금액입니다. 누른다고 결제되거나 충전되지 않습니다. 다 쓰면 다음 달까지 새 메뉴는 그림 없이 나갑니다.',
      `지금 월 예산: ${budgetText(spending)}${now === undefined ? '' : ` (${about(now, settings, spending)})`}\n${spentText(spending)}`,
      'AI Studio에도 월 지출 한도(부가세 제외)가 따로 있어, 둘 중 낮은 쪽에서 멈춥니다. 예산을 그보다 크게 잡으려면 AI Studio 한도도 올려야 합니다.', APPLIES].join('\n\n'),
    buttons: [BUDGETS.slice(0, 2).map(offer), BUDGETS.slice(2).map(offer), [{ text: '금액 직접 입력', data: `e:${BUDGET_FIELD}` }, { text: 'AI Studio 한도 보기', url: LIMIT_PAGE }],
      [{ text: '← 그림', data: 'm:art' }]],
  };
}

const back: Button[] = [{ text: '← 처음으로', data: 'm:home' }];
const APPLIES = '바꾸면 바로 저장되고 다음 실행부터 적용됩니다.';
const toggle = (key: string, settings: Settings): Button => {
  const item = SWITCHES[key]!, on = item.get(settings);
  return { text: `${on ? '✅' : '⬜️'} ${item.label}`, data: `s:${key}:${on ? 0 : 1}` };
};
const choice = <T extends string | number>(key: string, current: T, options: Record<T, string>): Button[] =>
  (Object.entries(options) as [string, string][]).map(([value, label]) => ({ text: `${value === String(current) ? '🔘' : '⚪️'} ${label}`, data: `c:${key}:${value}` }));

/** Days since the pause began, counted in Korea; undefined when it was switched off by hand without a date. */
const pausedDays = ({ posting: { pausedOn } }: Settings, today: string) =>
  pausedOn && pausedOn <= today ? Math.round((Date.parse(today) - Date.parse(pausedOn)) / 86_400_000) : undefined;

const hoursText = (hours: MealHours, restaurant: Restaurant) => {
  const meals = mealsOf(restaurant).filter(([meal]) => hours[meal]);
  return meals.length ? meals.map(([meal, label]) => restaurant === 'snack' ? hours[meal] : `${label} ${hours[meal]}`).join(', ') : '표시 안 함';
};

const mark = (on: boolean) => on ? '켜짐' : '꺼짐';
function pausedText(settings: Settings, today: string): string {
  const days = pausedDays(settings, today), { resumeOn } = settings.posting;
  return `자동 게시: 꺼짐${days === undefined ? '' : ` (${days === 0 ? '오늘부터' : `${days}일째`})`}. ${resumeOn ? `${dayLabel(resumeOn)}부터 저절로 다시 올립니다.` : '아무것도 올라가지 않습니다.'}`;
}
/** What the settings leave out of every scheduled run: a whole restaurant, or one of its feeds. */
const offRestaurants = ({ posting: { restaurants } }: Settings) => SETTINGS_RESTAURANTS.flatMap(restaurant => {
  const on = restaurants[restaurant], name = RESTAURANT_NAMES[restaurant];
  return on === true ? [] : [on ? `${name} ${on === 'story' ? '주간' : 'Story'}` : name];
});
/** The next run as the settings have it. A vacation is read from the school at the run, so the bot cannot tell. */
const weekText = (run: Run | undefined) => run ? `${dayLabel(run.date)} 오후 6시, ${run.targets.map(weekLabel).join('과 ')} 식단` : '없음';
const storyText = (settings: Settings, now: Date) => {
  const next = nextRun(settings, 'story', now);
  return next ? `${dayLabel(next.date)} 밤 10시, ${dayLabel(next.targets[0]!)} 식단` : '없음';
};
/** When the next week goes out and, on another day, when the posted one is looked at again. */
export function weeklyText(settings: Settings, now: Date): string[] {
  const post = nextWeeklyPost(settings, now), check = nextRun(settings, 'weekly', now);
  return [`다음 주간 게시: ${weekText(post)}`, ...(check && check.date !== post?.date ? [`다음 식단 확인: ${weekText(check)}`] : [])];
}
const WEEK_NAMES = { this: '이번 주', next: '다음 주' } as const;

export function homeScreen(settings: Settings, now: Date): Screen {
  const { posting, art } = settings, off = offRestaurants(settings);
  return {
    text: ['KMOU 식단 관리', '',
      posting.enabled ? '자동 게시: 켜짐' : pausedText(settings, seoulDate(now)),
      `Story ${mark(posting.story)}, 주간 피드 ${mark(posting.weekly)}, 방학 게시 ${mark(posting.vacation)}`,
      ...(off.length ? [`꺼 둔 식당: ${off.join(', ')}`] : []),
      `음식 그림: ${FOOD[art.food]}${art.food === 'off' ? '' : `, 사이드 ${art.sides ? SIDES[art.sides] : '꺼짐'}`}, 해양이 ${mark(art.mascot)}`, '',
      `다음 Story: ${storyText(settings, now)}`, ...weeklyText(settings, now)].join('\n'),
    buttons: [
      // What decides over posts stands apart from the settings, and each of these is asked once more before it acts.
      [posting.enabled ? { text: '⏸ 자동 게시 끄기', data: 'm:off' } : { text: '▶️ 자동 게시 켜기', data: 'm:resume' }, { text: '📤 지금 올리기', data: 'm:post' }],
      ...(posting.enabled ? [] : [[{ text: '다시 켤 날', data: 'm:pause' }]]),
      [{ text: '게시', data: 'm:posting' }, { text: '표시', data: 'm:display' }],
      [{ text: '그림', data: 'm:art' }, { text: '식당 정보', data: 'm:info' }],
      [{ text: '테스트 이미지', data: 'm:test' }, { text: '최근 실행', data: 'm:runs' }],
      [{ text: '주간 게시물', data: 'm:posts' }, { text: '알림', data: 'm:notify' }],
      [{ text: '바꾼 설정', data: 'm:changes' }],
    ],
  };
}

const offScreen: Screen = {
  text: '자동 게시를 끌까요?\n\n끄면 Story와 주간 피드가 더 올라가지 않습니다. 다시 켤 날은 끈 다음 고를 수 있습니다.',
  buttons: [[{ text: '⏸ 끄기', data: 's:enabled:0' }, { text: '취소', data: 'm:home' }]],
};

/** Shown right after switching off, which has already happened: only the end of the pause is still open. */
function pauseScreen(settings: Settings, today: string): Screen {
  const { resumeOn } = settings.posting, dates = [3, 7, 14].map(days => addDays(today, days));
  const day = (date: string): Button => ({ text: `${date === resumeOn ? '🔘' : '⚪️'} ${dayLabel(date)}`, data: `c:resume:${date}` });
  return {
    text: `${pausedText(settings, today)}\n\n언제 다시 켤까요? 날짜를 고르면 그날 오후 6시와 밤 10시 실행부터 저절로 다시 올립니다. 쉬는 동안의 Story는 나중에 올라가지 않습니다.`,
    buttons: [
      [{ text: `${resumeOn ? '⚪️' : '🔘'} 직접 켤 때까지`, data: 'c:resume:none' }],
      dates.map(day), ...(resumeOn && !dates.includes(resumeOn) ? [[day(resumeOn)]] : []),
      [{ text: '다른 날짜', data: 'e:resume' }, { text: '▶️ 지금 켜기', data: 'm:resume' }],
      back,
    ],
  };
}

/** What the operator should expect of a week the day would not have picked by itself. */
function weekNote({ posting: { weeklyDay, weeklyWeek } }: Settings): string[] {
  if (weeklyWeek === 'auto') return [];
  if (weeklyWeek === 'next') return ['한 주 가까이 먼저 올리므로 빈칸이 많을 수 있습니다. 식단이 채워지면 다시 올립니다.'];
  return [{ fri: '금요일 저녁에는 이번 주 학식과 교직원식당 식단이 모두 지난 뒤입니다.', sat: '토요일 저녁에는 이번 주 식단이 일요일만 남습니다.', sun: '일요일 저녁에는 이번 주 식단이 모두 지난 뒤입니다.' }[weeklyDay as string] ?? '목요일 저녁에는 이번 주 식단이 얼마 남지 않습니다.'];
}
function weekdayScreen(settings: Settings, now: Date): Screen {
  const { weeklyDay, replaceWeekly } = settings.posting, week = postedWeek(settings), automatic = automaticWeek(weeklyDay);
  const days = WEEK.map(([day, label]): Button => ({ text: `${day === weeklyDay ? '🔘' : '⚪️'} ${label}`, data: `c:weekday:${day}` }));
  return {
    text: [`주간 게시: ${dayName(weeklyDay)}요일 오후 6시에 ${WEEK_NAMES[week]} 식단`,
      '요일을 고르면 올라가는 식단이 자동으로 맞춰집니다. 월~수요일은 이번 주, 목~일요일은 다음 주입니다. 다르게 올리려면 그 아래에서 직접 고르세요.', ...weekNote(settings),
      replaceWeekly ? '그 뒤로 그 주 토요일까지 매일 오후 6시에 확인합니다. 아직 안 올라간 식당은 올리고, 비어 있던 식단이 채워진 식당은 다시 올립니다.'
        : '새 메뉴가 생기면 다시 올리기를 꺼 두어, 한 번 올린 식단표는 바뀌지 않습니다. 아직 안 올라간 식당만 다음 날 오후 6시에 올립니다.',
      weeklyText(settings, now).join('\n'), APPLIES].join('\n\n'),
    buttons: [days.slice(0, 4), days.slice(4),
      (['this', 'next'] as const).map(choice => ({ text: `${choice === week ? '🔘' : '⚪️'} ${WEEK_NAMES[choice]} 식단${choice === automatic ? ' (자동)' : ''}`, data: `c:week:${choice}` })),
      [{ text: '← 게시', data: 'm:posting' }]],
  };
}
const daysScreen = (settings: Settings, now: Date): Screen => ({
  text: ['Story로 올릴 식단의 요일', '어느 요일의 식단을 올릴지 고릅니다. 식단은 하루 전 밤 10시에 올라가므로, 월요일을 끄면 일요일 밤에는 올라가지 않습니다.',
    '토요일과 일요일 식단은 기숙사와 승선생활관만 있습니다.', `다음 Story: ${storyText(settings, now)}`, APPLIES].join('\n\n'),
  buttons: [...[WEEK.slice(0, 4), WEEK.slice(4)].map(row => row.map(([day]) => toggle(`ds-${day}`, settings))), [{ text: '← 게시', data: 'm:posting' }]],
});

/** Every setting that differs from its default, as the operator would say it. A pause is a state, not a changed setting. */
function changes(settings: Settings): string[] {
  const base = DEFAULT_SETTINGS, differs = <T>(at: (from: Settings) => T, line: (value: T) => string) => at(settings) === at(base) ? [] : [line(at(settings))];
  return [
    ...Object.entries(SWITCHES).flatMap(([key, item]) => key === 'enabled' ? [] : differs(item.get, on => `${item.about ? `${item.about} ` : ''}${item.label}: ${on ? '켬' : '끔'}`)),
    ...differs(from => from.posting.weeklyDay, value => `주간 게시 요일: ${dayName(value)}`),
    ...differs(from => from.posting.weeklyWeek, value => `주간 게시 식단: ${value === 'auto' ? '자동' : WEEK_NAMES[value]}`),
    ...differs(from => from.thousandWon.restaurant, value => `천원의 아침밥 식당: ${RESTAURANT_NAMES[value]}`),
    ...differs(from => from.art.food, value => `음식 그림: ${FOOD[value]}`), ...differs(from => from.art.sides, value => `사이드 그림: ${SIDES[value]}`), ...differs(from => from.art.model, value => `그림 모델: ${value}`),
    ...differs(from => from.art.monthlyBudget, value => `그림 월 예산: ${value === null ? '-' : wonText(toWon(value))}`),
    ...differs(from => from.notify, value => `알림: ${NOTIFY[value]}`),
    ...SETTINGS_RESTAURANTS.flatMap(restaurant => [
      ...differs(from => from.restaurants[restaurant].place, value => `${RESTAURANT_NAMES[restaurant]} 위치: ${value || '표시 안 함'}`),
      ...(Object.entries(DAYS) as [Day, string][]).flatMap(([day, label]) => differs(from => {
        const hours = from.restaurants[restaurant].hours[day];
        return hours ? hoursText(hours, restaurant) : '평소와 같음';
      }, value => `${RESTAURANT_NAMES[restaurant]} ${label} 시간: ${value}`)),
    ]),
  ];
}
/** Short enough for a button: an old message's reset then does nothing to settings that changed since. */
const fingerprint = (settings: Settings) => [...serializeSettings(settings)].reduce((hash, letter) => Math.imul(hash ^ letter.codePointAt(0)!, 16_777_619) >>> 0, 2_166_136_261).toString(36);
function changesScreen(settings: Settings): Screen {
  const changed = changes(settings);
  return {
    text: changed.length ? `기본값에서 바꾼 설정\n\n${changed.map(line => `- ${line}`).join('\n')}` : '바꾼 설정이 없습니다. 모두 기본값입니다.',
    buttons: [...(changed.length ? [[{ text: '모두 기본값으로', data: 'm:defaults' }]] : []), back],
  };
}
const defaultsScreen = (settings: Settings): Screen => ({
  text: `바꾼 설정 ${changes(settings).length}개를 모두 기본값으로 되돌릴까요?\n\n직접 적은 시간과 위치도 지워지고, 꺼 둔 식당과 요일은 다시 올라갑니다. 자동 게시는 지금처럼 ${settings.posting.enabled ? '켜져' : '꺼져'} 있습니다.`,
  buttons: [[{ text: '되돌리기', data: `x:defaults:${fingerprint(settings)}` }, { text: '취소', data: 'm:changes' }]],
});
/** The defaults with the pause kept as it is; undefined when the button was made for other settings. */
export function restoreDefaults(settings: Settings, given: string): Settings | undefined {
  if (given !== fingerprint(settings)) return undefined;
  const restored = structuredClone(DEFAULT_SETTINGS), { enabled, pausedOn, resumeOn } = settings.posting;
  Object.assign(restored.posting, { enabled, pausedOn, resumeOn });
  return restored;
}

const resumeScreen: Screen = {
  text: ['자동 게시를 켤까요?', '',
    '- Story는 다음 밤 10시 실행부터 다음 날 식단이 올라갑니다. 꺼 둔 동안의 날짜는 올라가지 않습니다.',
    '- 주간 피드는 고른 요일의 다음 오후 6시 실행이 새로 확인합니다. 아직 안 올린 식당은 올라가고, 새 메뉴가 생긴 식당은 다시 올린 뒤 예전 게시물을 지웁니다.'].join('\n'),
  buttons: [[{ text: '▶️ 켜기', data: 's:enabled:1' }, { text: '취소', data: 'm:home' }]],
};

const TESTS: readonly (readonly [string, string])[] = [
  ['Story 내일', 't:story:1'], ['Story 오늘', 't:story:0'], ['주간 이번 주', 't:weekly:0'], ['주간 다음 주', 't:weekly:1'],
];
/** `t:story:1` picks what to draw; the restaurant is asked next (`t:story:1:teacher`). */
export const testScreen = (target?: string): Screen => target === undefined ? {
  text: '테스트 이미지를 만듭니다. Instagram에는 올라가지 않습니다.\n\n지금 설정과 학교 식단으로 그려 원본 파일로 보냅니다.',
  buttons: [...[TESTS.slice(0, 2), TESTS.slice(2)].map(row => row.map(([text, data]): Button => ({ text, data }))), back],
} : {
  text: `${TESTS.find(([, data]) => data === `t:${target}`)![0]}: 어느 식당을 그릴까요?`,
  buttons: [
    [{ text: '네 식당 모두', data: `t:${target}:all` }],
    ...[SETTINGS_RESTAURANTS.slice(0, 2), SETTINGS_RESTAURANTS.slice(2)].map(row => row.map(restaurant => ({ text: RESTAURANT_NAMES[restaurant], data: `t:${target}:${restaurant}` }))),
    [{ text: '← 테스트 이미지', data: 'm:test' }],
  ],
};
export const isTest = (target: string) => TESTS.some(([, data]) => data === `t:${target}`);

function restaurantScreen(restaurant: Restaurant, settings: Settings): Screen {
  const { place, hours, vacationClosed } = settings.restaurants[restaurant];
  const closed = Object.keys(vacationClosed).filter(cell => vacationClosed[cell]).map(cell => CELLS[cell]);
  return {
    text: [RESTAURANT_NAMES[restaurant], '', `위치: ${place || '표시 안 함'}`, `평일: ${hoursText(hours.weekday, restaurant)}`,
      `주말·공휴일: ${hoursText(hours.weekend, restaurant)}`, `방학: ${hours.vacation ? hoursText(hours.vacation, restaurant) : '평소와 같음'}`,
      `방학 미운영: ${closed.join(', ') || '없음'}`, '', '고칠 것을 누르세요.'].join('\n'),
    buttons: [
      [{ text: '위치', data: `e:${restaurant}:place` }],
      (Object.entries(DAYS) as [Day, string][]).map(([day, label]) => ({ text: `${label} 시간`, data: `m:r:${restaurant}:${day}` })),
      [{ text: '방학 미운영', data: `m:r:${restaurant}:closed` }],
      [{ text: '← 식당 정보', data: 'm:info' }],
    ],
  };
}

function hoursScreen(restaurant: Restaurant, day: Day, settings: Settings): Screen {
  const hours = settings.restaurants[restaurant].hours[day];
  const rows: Button[][] = hours ? mealsOf(restaurant).map(([meal, label]) => [{ text: `${label}: ${hours[meal] || '표시 안 함'}`, data: `e:${restaurant}:${day}:${meal}` }]) : [];
  return {
    text: `${RESTAURANT_NAMES[restaurant]} ${DAYS[day]} 시간\n\n${hours ? '고칠 끼니를 누르세요. 음식이 있는 끼니에만 표시됩니다.' : '방학에도 평소 시간을 그대로 씁니다.'}`,
    buttons: [
      ...rows,
      ...(day === 'vacation' ? [choice(`vac-${restaurant}`, hours ? 'own' : 'same', { same: '평소와 같게', own: '방학 시간 따로' })] : []),
      [{ text: `← ${RESTAURANT_NAMES[restaurant]}`, data: `m:r:${restaurant}` }],
    ],
  };
}

function closedScreen(restaurant: Restaurant, settings: Settings): Screen {
  const name = RESTAURANT_NAMES[restaurant], part = restaurant === 'snack' ? '코너' : '끼니';
  return {
    text: `${name} 방학 미운영\n\n방학에 쉬는 ${part}를 켜 두면 빈칸이 '등록된 식단 없음' 대신 '미운영'으로 나오고, 그 칸 때문에 주간 식단표가 Pending으로 남지 않습니다. 학교가 메뉴를 올리면 켜 두어도 메뉴가 나옵니다.\n\n${APPLIES} 이미 올린 주간 게시물은 바뀌지 않습니다.`,
    buttons: [...Object.keys(settings.restaurants[restaurant].vacationClosed).map(cell => [toggle(`x-${restaurant}-${cell}`, settings)]),
      [{ text: `← ${name}`, data: `m:r:${restaurant}` }]],
  };
}

const asRestaurant = (value: string | undefined) => SETTINGS_RESTAURANTS.find(restaurant => restaurant === value);
const asDay = (value: string | undefined) => (Object.keys(DAYS) as Day[]).find(day => day === value);

/** The screen a `m:` button opens (`spending` is for the picture screens only); anything unknown, such as a button of an older bot, opens the first one. */
export function screen(name: string, settings: Settings, now: Date, spending: Spending = {}): Screen {
  const [kind, target, day] = name.split(':'), storyDays = WEEK.filter(([key]) => settings.posting.storyDays[key]).map(([, label]) => label);
  const restaurant = asRestaurant(target);
  if (kind === 'r' && restaurant && day === 'closed') return closedScreen(restaurant, settings);
  if (kind === 'r' && restaurant) return asDay(day) ? hoursScreen(restaurant, asDay(day)!, settings) : restaurantScreen(restaurant, settings);
  switch (name) {
    case 'resume': return settings.posting.enabled ? homeScreen(settings, now) : resumeScreen;
    case 'off': return settings.posting.enabled ? offScreen : homeScreen(settings, now);
    case 'pause': return settings.posting.enabled ? homeScreen(settings, now) : pauseScreen(settings, seoulDate(now));
    case 'weekday': return weekdayScreen(settings, now);
    case 'days': return daysScreen(settings, now);
    case 'changes': return changesScreen(settings);
    case 'defaults': return changes(settings).length ? defaultsScreen(settings) : changesScreen(settings);
    case 'test': return testScreen();
    case 'posting': return {
      text: `게시\n\n주간 게시 요일: ${dayName(settings.posting.weeklyDay)}요일 (${WEEK_NAMES[postedWeek(settings)]} 식단)\nStory로 올리는 식단 요일: ${storyDays.length === WEEK.length ? '매일' : storyDays.join(', ')}\n꺼 둔 식당: ${offRestaurants(settings).join(', ') || '없음'}\n\n누르면 켜고 끕니다. ${APPLIES}${settings.posting.enabled ? '' : '\n\n지금은 자동 게시 전체가 꺼져 있습니다.'}`,
      buttons: [[toggle('story', settings), toggle('weekly', settings)],
        [{ text: '주간 게시 요일', data: 'm:weekday' }, { text: 'Story 요일', data: 'm:days' }], [{ text: '식당별로 켜고 끄기', data: 'm:feeds' }],
        [toggle('vacation', settings)], [toggle('replace', settings)], back],
    };
    case 'feeds': return {
      text: `식당별 게시\n\n식당마다 Story와 주간 피드를 따로 켜고 끕니다. ${APPLIES}`,
      buttons: [...SETTINGS_RESTAURANTS.map(key => [toggle(`rs-${key}`, settings), toggle(`rw-${key}`, settings)]), [{ text: '← 게시', data: 'm:posting' }]],
    };
    case 'display': return {
      text: `이미지에 표시할 것\n\n누르면 켜고 끕니다. ${APPLIES}`,
      buttons: [[toggle('place', settings), toggle('hours', settings)], [toggle('won', settings)], [toggle('wonvac', settings)],
        [{ text: `천원의 아침밥 식당: ${RESTAURANT_NAMES[settings.thousandWon.restaurant]}`, data: 'm:won' }],
        [toggle('dots', settings), toggle('done', settings)], back],
    };
    case 'won': return {
      text: '천원의 아침밥을 파는 식당',
      buttons: [...SETTINGS_RESTAURANTS.filter(key => key !== 'snack').map(key => [{ text: `${settings.thousandWon.restaurant === key ? '🔘' : '⚪️'} ${RESTAURANT_NAMES[key]}`, data: `c:won:${key}` }]),
        [{ text: '← 표시', data: 'm:display' }]],
    };
    case 'art': return artScreen(settings, spending);
    case 'budget': return budgetScreen(settings, spending);
    case 'model': return modelScreen(settings.art.model, spending.list);
    case 'notify': return {
      text: '게시 실행이 끝나면 여기로 알림을 보냅니다.\n\n문제만: 실패했거나 직접 손볼 일이 생겼을 때 보냅니다. 돈을 내고 새 그림을 그린 날에는 소리 없이 비용을 알립니다.\n모두: 정상으로 끝난 실행도 소리 없이 알립니다.',
      buttons: [choice('notify', settings.notify, NOTIFY), back],
    };
    case 'info': return {
      text: '위치, 배식 시간, 방학 미운영을 고칠 식당을 고르세요.',
      buttons: [...[SETTINGS_RESTAURANTS.slice(0, 2), SETTINGS_RESTAURANTS.slice(2)].map(row => row.map(key => ({ text: RESTAURANT_NAMES[key], data: `m:r:${key}` }))), back],
    };
    default: return homeScreen(settings, now);
  }
}

/**
 * Applies a `s:` or `c:` button to a copy of the settings and names the screen to show next; undefined when unknown.
 * `refused` says why the settings stay as they are.
 */
export function applyButton(data: string, current: Settings, today: string): { settings: Settings; screen: string; refused?: string } | undefined {
  const [kind, key = '', value = ''] = data.split(':');
  const settings = structuredClone(current);
  if (kind === 's' && SWITCHES[key] && (value === '0' || value === '1')) {
    SWITCHES[key].set(settings, value === '1');
    if (key === 'enabled') {
      settings.posting.pausedOn = value === '1' ? '' : current.posting.enabled ? today : current.posting.pausedOn;
      if (value === '1') settings.posting.resumeOn = '';
      return { settings, screen: value === '1' ? 'home' : 'pause' };
    }
    if (key.startsWith('ds-') && !Object.values(settings.posting.storyDays).includes(true)) {
      return { settings: current, screen: 'days', refused: '요일을 하나는 남겨야 합니다. 모두 쉬려면 게시 화면에서 Story를 끄세요.' };
    }
    return { settings, screen: SWITCHES[key].screen };
  }
  if (kind !== 'c') return undefined;
  if (key === 'resume' && !settings.posting.enabled && (value === 'none' || normalizeResumeDate(value, today) === value)) {
    settings.posting.resumeOn = value === 'none' ? '' : value;
    return { settings, screen: 'pause' };
  }
  if (key === 'weekday' && WEEK.some(([day]) => day === value)) {
    // Another day brings its own week; a second press on the same one leaves a chosen week alone.
    if (settings.posting.weeklyDay !== value) settings.posting.weeklyWeek = 'auto';
    settings.posting.weeklyDay = value as Weekday;
    return { settings, screen: 'weekday' };
  }
  if (key === 'week' && (value === 'this' || value === 'next')) {
    settings.posting.weeklyWeek = value === automaticWeek(settings.posting.weeklyDay) ? 'auto' : value;
    return { settings, screen: 'weekday' };
  }
  if (key === 'food' && value in FOOD) { settings.art.food = value as Settings['art']['food']; return { settings, screen: 'art' }; }
  if (key === 'sides' && value in SIDES) { settings.art.sides = Number(value) as Settings['art']['sides']; return { settings, screen: 'art' }; }
  if (key === 'notify' && value in NOTIFY) { settings.notify = value as Settings['notify']; return { settings, screen: 'notify' }; }
  if (key === 'limit' && BUDGETS.some(won => String(won) === value)) { settings.art.monthlyBudget = toUsd(Number(value)); return { settings, screen: 'budget' }; }
  const restaurant = asRestaurant(key.startsWith('vac-') ? key.slice(4) : value);
  if (key === 'won' && restaurant) { settings.thousandWon.restaurant = restaurant; return { settings, screen: 'display' }; }
  if (key.startsWith('vac-') && restaurant && (value === 'same' || value === 'own')) {
    const { hours } = settings.restaurants[restaurant];
    // Separate hours start from the usual ones, so only what differs has to be typed.
    hours.vacation = value === 'same' ? null : hours.vacation ?? { ...hours.weekday };
    return { settings, screen: `r:${restaurant}:vacation` };
  }
  return undefined;
}

/** A place or an hour the operator types. The field's code travels in the question, so no state is kept between them. */
export interface Field { restaurant: Restaurant; day?: Day; meal?: HourMeal }
export function parseField(code: string): Field | undefined {
  const [name, day, meal, ...rest] = code.split(/[:.]/);
  const restaurant = asRestaurant(name);
  if (!restaurant || rest.length) return undefined;
  if (day === 'place' && meal === undefined) return { restaurant };
  const known = mealsOf(restaurant).find(([key]) => key === meal);
  return asDay(day) && known ? { restaurant, day: asDay(day)!, meal: known[0] } : undefined;
}
export const fieldCode = ({ restaurant, day, meal }: Field) => day && meal ? `#${restaurant}.${day}.${meal}` : `#${restaurant}.place`;

/** The questions that are not about a restaurant. */
export const RESUME_FIELD = 'resume', BUDGET_FIELD = 'budget', CREDIT_FIELD = 'credit';
export type AmountField = typeof BUDGET_FIELD | typeof CREDIT_FIELD;
export const asAmountField = (code: string | undefined): AmountField | undefined => code === BUDGET_FIELD || code === CREDIT_FIELD ? code : undefined;
const AMOUNTS: Readonly<Record<AmountField, { ask: string; from: number; to: number; placeholder: string }>> = {
  budget: { ask: '한 달 동안 새 그림을 그리는 데 쓸 최대 금액을 답장으로 보내 주세요.', from: MIN_BUDGET, to: MAX_BUDGET, placeholder: '4000' },
  credit: { ask: `AI Studio 결제 화면에 보이는 크레딧 잔액을 답장으로 보내 주세요.\n${CREDIT_PAGE}\n그림을 그린 직후에는 10분쯤 지나야 줄어든 금액이 보입니다.`, from: 0, to: MAX_CREDIT, placeholder: '6000' },
};
export function amountQuestion(field: AmountField): { text: string; placeholder: string } {
  const { ask, from, to, placeholder } = AMOUNTS[field];
  return { text: `${ask}\n${wonText(from)}부터 ${wonText(to)}까지, 숫자만 적어도 됩니다.\n\n#${field}`, placeholder };
}
/** The answer in won; undefined when it is no amount or out of range. */
export function readAmount(field: AmountField, text: string): number | undefined {
  const won = parseWon(text), { from, to } = AMOUNTS[field];
  return won !== undefined && won >= from && won <= to ? won : undefined;
}
export const resumeQuestion = (settings: Settings): { text: string; placeholder: string } => ({
  text: `자동 게시를 다시 켤 날짜를 답장으로 보내 주세요.\n예: 1/5\n내일부터 200일 안에서 고를 수 있습니다.\n지금: ${settings.posting.resumeOn ? dayLabel(settings.posting.resumeOn) : '직접 켤 때까지'}\n\n#${RESUME_FIELD}`, placeholder: '1/5',
});

export function question(field: Field, settings: Settings): { text: string; placeholder: string } {
  const { restaurant, day, meal } = field, name = RESTAURANT_NAMES[restaurant], { place, hours } = settings.restaurants[restaurant];
  const label = day && meal ? `${name} ${DAYS[day]} ${mealsOf(restaurant).find(([key]) => key === meal)![1]}${restaurant === 'snack' ? '' : ' 시간'}` : `${name} 위치`;
  const now = day && meal ? hours[day]?.[meal] ?? '' : place;
  const placeholder = day ? '11:30~13:30' : '어울림관 5층';
  return { text: `새 값을 답장으로 보내 주세요: ${label}\n예: ${placeholder}\n숨기려면: 없음\n지금: ${now || '표시 안 함'}\n\n${fieldCode(field)}`, placeholder };
}
