import type { Button, Screen } from '../clients/telegram/client.js';
import { addDays, parseDay } from '../domain/dates.js';
import { testButton } from '../domain/post-request.js';
import { RESTAURANT_NAMES } from '../domain/restaurants.js';
import { dayLabel } from '../domain/schedule.js';
import { normalizeHours, normalizeName, normalizePlace, SETTINGS_RESTAURANTS, settingsOn, withDated, type HourMeal, type InfoSettings, type MealHours, type Settings } from '../domain/settings.js';
import type { Restaurant } from '../domain/story.js';
import { asMonth, dayCalendar, monthOf } from './calendar.js';
import type { Step } from './step.js';

/**
 * The screens for what the school changes: places, hours, meals that are not served, who sells the 1,000-won breakfast.
 * The same buttons edit it for now or, with a day at their end (`c:won:snack@2027-01-04`), for that day's menus and
 * the ones after, since the school announces such changes ahead.
 */
type Day = 'weekday' | 'weekend' | 'vacation';
const DAYS: Readonly<Record<Day, string>> = { weekday: '평일', weekend: '주말·공휴일', vacation: '방학' };
const MEALS: Readonly<Record<HourMeal, string>> = { breakfast: '아침', lunch: '점심', dinner: '저녁' };
const WON = '천원의 아침밥';
/** The snack bar opens once a day, and before that only for the 1,000-won breakfast. */
const mealsOf = (restaurant: Restaurant): [HourMeal, string][] =>
  restaurant === 'snack' ? [['lunch', '운영 시간'], ['breakfast', WON]] : Object.entries(MEALS) as [HourMeal, string][];
/** What a restaurant can leave out: the snack bar its corners, the others their meals. */
const CELLS: Readonly<Record<string, string>> = { ...MEALS, western: '양식코너', 'set-meal': '정식', ramen: '라면코너', snack: '분식코너' };
type Rest = 'no' | 'vacation' | 'always';
const RESTS: Readonly<Record<Rest, string>> = { no: '운영', vacation: '방학만 쉼', always: '늘 쉼' };

const asRestaurant = (value: string | undefined) => SETTINGS_RESTAURANTS.find(restaurant => restaurant === value);
const asDay = (value: string | undefined) => (Object.keys(DAYS) as Day[]).find(day => day === value);
const restOf = ({ restaurants }: InfoSettings, restaurant: Restaurant, cell: string): Rest => restaurants[restaurant].closed[cell] ? 'always' : restaurants[restaurant].vacationClosed[cell] ? 'vacation' : 'no';
const restText = (info: InfoSettings, restaurant: Restaurant) =>
  Object.keys(info.restaurants[restaurant].closed).flatMap(cell => { const rest = restOf(info, restaurant, cell); return rest === 'no' ? [] : [`${CELLS[cell]}${rest === 'vacation' ? '(방학)' : ''}`]; }).join(', ') || '없음';
const hoursText = (hours: MealHours, restaurant: Restaurant) => {
  const meals = mealsOf(restaurant).filter(([meal]) => hours[meal]);
  return meals.length ? meals.map(([meal, label]) => restaurant === 'snack' && meal === 'lunch' ? hours[meal] : `${label} ${hours[meal]}`).join(', ') : '표시 안 함';
};

/** A setting that differs from another state of the settings, as the operator would say it. */
export interface Change<T> { name: string; now: string; base: string; revert: (settings: T) => void }
export const differs = <S, T>(settings: S, base: S) => (name: string, at: (from: S) => T, say: (value: T) => string, set: (to: S, value: T) => void): Change<S>[] =>
  at(settings) === at(base) ? [] : [{ name, now: say(at(settings)), base: say(at(base)), revert: to => set(to, at(base)) }];
export function infoChanges<S extends InfoSettings>(settings: S, base: S): Change<S>[] {
  const text = differs<S, string>(settings, base);
  return [
    ...text(`${WON} 식당`, from => from.thousandWon.restaurant, value => RESTAURANT_NAMES[value as Restaurant], (to, value) => { to.thousandWon.restaurant = value as Restaurant; }),
    ...text(`${WON} 방학에도`, from => String(from.thousandWon.vacation), value => value === 'true' ? '켬' : '끔', (to, value) => { to.thousandWon.vacation = value === 'true'; }),
    ...SETTINGS_RESTAURANTS.flatMap(restaurant => { const name = RESTAURANT_NAMES[restaurant]; return [
      ...text(`${name} 이미지 제목`, from => from.restaurants[restaurant].name, value => value || name, (to, value) => { to.restaurants[restaurant].name = value; }),
      ...text(`${name} 위치`, from => from.restaurants[restaurant].place, value => value || '표시 안 함', (to, value) => { to.restaurants[restaurant].place = value; }),
      ...(Object.entries(DAYS) as [Day, string][]).flatMap(([day, label]) => {
        // Meal by meal, unless the vacation has hours of its own in only one of the two states.
        if (settings.restaurants[restaurant].hours[day] && base.restaurants[restaurant].hours[day]) return mealsOf(restaurant).flatMap(([meal, part]) =>
          text(`${name} ${label} ${part}${part === '운영 시간' ? '' : ' 시간'}`, from => from.restaurants[restaurant].hours[day]![meal], value => value || '표시 안 함', (to, value) => { to.restaurants[restaurant].hours[day]![meal] = value; }));
        return text(`${name} ${label} 시간`, from => { const hours = from.restaurants[restaurant].hours[day]; return hours ? hoursText(hours, restaurant) : '평소와 같음'; },
          value => value, to => { Object.assign(to.restaurants[restaurant].hours, { [day]: structuredClone(base.restaurants[restaurant].hours[day]) }); });
      }),
      ...Object.keys(base.restaurants[restaurant].closed).flatMap(cell => text(`${name} ${CELLS[cell]}`, from => restOf(from, restaurant, cell), value => RESTS[value as Rest], (to, value) => rest(to, restaurant, cell, value as Rest))),
    ]; }),
  ];
}
function rest(info: InfoSettings, restaurant: Restaurant, cell: string, value: Rest): void {
  info.restaurants[restaurant].closed[cell] = value === 'always';
  info.restaurants[restaurant].vacationClosed[cell] = value === 'vacation';
}

const entryOf = (settings: Settings, from: string) => settings.dated.find(entry => entry.from === from);
/** What an announced change does, against the day as it would be without it. */
const datedLines = (settings: Settings, from: string) =>
  infoChanges(settingsOn(settings, from), settingsOn({ ...settings, dated: settings.dated.filter(entry => entry.from !== from) }, from)).map(({ name, now, base }) => `${name}: ${base} → ${now}`);
export const datedName = ({ from, until }: { from: string; until: string }) => `${dayLabel(from)}${until ? `~${dayLabel(until)}` : '부터'}`;

/** What an edit is about: now, or the menus from a day on. `view` is the state it changes. */
interface Scope { settings: Settings; view: Settings; from?: string; today: string }
const on = (data: string, { from }: Scope) => from ? `${data}@${from}` : data;
const scopeLine = ({ from, settings }: Scope) => { const until = from && entryOf(settings, from)?.until; return from ? [`📅 ${until ? `${datedName({ from, until })} 식단에` : `${dayLabel(from)} 식단부터`} 적용`, ''] : []; };
const APPLIES = '바꾸면 바로 저장됩니다.';
const grid = (buttons: Button[]) => [buttons.slice(0, 2), buttons.slice(2)];

function infoScreen(scope: Scope): Screen {
  const { settings, from } = scope, back: Button[] = [{ text: '← 처음으로', data: 'm:home' }];
  const parts = [...grid(SETTINGS_RESTAURANTS.map(key => ({ text: RESTAURANT_NAMES[key], data: on(`m:r:${key}`, scope) }))), [{ text: WON, data: on('m:won', scope) }]];
  if (!from) return {
    text: ['식당 정보', '위치, 배식 시간, 쉬는 끼니, 천원의 아침밥을 고칩니다. 바로 적용됩니다.', "학교가 '1월 4일부터'처럼 날짜를 정해 알린 변경은 '날짜를 정해 바꾸기'로 미리 넣어 두세요. 그 전 식단은 지금 정보로, 그날 식단부터는 새 정보로 나옵니다.",
      ...(settings.dated.length ? [`예약한 변경\n${settings.dated.map(entry => `- ${datedName(entry)}\n${datedLines(settings, entry.from).map(line => `   ${line}`).join('\n')}`).join('\n')}`] : [])].join('\n\n'),
    buttons: [...parts, ...settings.dated.map((entry): Button[] => [{ text: `📅 ${datedName(entry)} 변경 고치기`, data: `m:info@${entry.from}` }]),
      [{ text: '📅 날짜를 정해 바꾸기', data: 'm:when' }], [{ text: '테스트 이미지로 보기', data: 'm:test' }], back],
  };
  const entry = entryOf(settings, from), lines = datedLines(settings, from);
  return {
    text: [`📅 ${datedName(entry ?? { from, until: '' })} 바뀌는 식당 정보`, lines.length ? lines.map(line => `- ${line}`).join('\n') : '아직 바꾼 것이 없습니다. 아래에서 바꿀 것을 고르세요.',
      `${dayLabel(from)} 식단부터 이 정보로 나옵니다. 그 전 식단은 바뀌지 않습니다.`].join('\n\n'),
    buttons: [...parts, ...(entry ? [[{ text: `끝나는 날: ${entry.until ? dayLabel(entry.until) : '없음'}`, data: on('m:end', scope) }, { text: `${dayLabel(from)} 테스트 이미지`, data: testButton({ feed: 'story', date: from }) }], [{ text: '이 변경 취소', data: on('x:dated', scope) }]] : []),
      [{ text: '← 식당 정보', data: 'm:info' }]],
  };
}

const WHEN_FIELD = 'when';
const whenRange = (today: string): [string, string] => [addDays(today, 1), addDays(today, 365)];
function whenScreen(given: string | undefined, today: string): Screen {
  const [from, to] = whenRange(today), month = asMonth(given ?? monthOf(addDays(today, 7)), { from, to, today });
  return { text: '언제 식단부터 바뀌나요?\n\n학교가 알린 첫날을 고르세요.', buttons: [...dayCalendar({ month, today, from, to, pick: date => `m:info@${date}`, open: next => `m:when:${next}` }),
    [{ text: '날짜 직접 입력', data: `e:${WHEN_FIELD}` }], [{ text: '← 식당 정보', data: 'm:info' }]] };
}
const whenQuestion = { text: `바뀌는 첫날을 답장으로 보내 주세요.\n예: 1/4\n\n#${WHEN_FIELD}`, placeholder: '1/4' };
function endScreen(scope: Scope, given: string | undefined): Screen {
  const from = scope.from!, to = addDays(from, 365), until = entryOf(scope.settings, from)?.until ?? '';
  const month = asMonth(given ?? monthOf(until || from), { from, to, today: from });
  return {
    text: [...scopeLine(scope), '언제 식단까지인가요?\n\n마지막 날을 고르면 다음 날 식단부터 저절로 원래대로 돌아갑니다.'].join('\n'),
    buttons: [[{ text: `${until ? '⚪️' : '🔘'} 끝나는 날 없음`, data: on('c:end:none', scope) }],
      ...dayCalendar({ month, today: scope.today, from, to, ...(until ? { selected: until } : {}), pick: date => on(`c:end:${date}`, scope), open: next => on(`m:end:${next}`, scope) }), [{ text: '← 이 변경', data: on('m:info', scope) }]],
  };
}

function wonScreen(scope: Scope): Screen {
  const { thousandWon: { restaurant, vacation }, restaurants } = scope.view, hours = restaurants[restaurant].hours.weekday.breakfast;
  return {
    text: [...scopeLine(scope), WON, '', `파는 식당: ${RESTAURANT_NAMES[restaurant]}`, `평일 시간: ${hours || '표시 안 함'}`, '',
      restaurant === 'snack' ? '학식은 아침 메뉴가 따로 없어, 식당 이름 아래에 천원의 아침밥과 시간을 보여 줍니다.' : '아침 식단이 있는 평일에 아침 라벨 옆에 보여 줍니다.', APPLIES].join('\n'),
    buttons: [...grid(SETTINGS_RESTAURANTS.map(key => ({ text: `${key === restaurant ? '🔘' : '⚪️'} ${RESTAURANT_NAMES[key]}`, data: on(`c:won:${key}`, scope) }))),
      [{ text: `${vacation ? '✅' : '⬜️'} 방학에도 표시`, data: on(`c:wonvac:${vacation ? 0 : 1}`, scope) }, { text: '시간 고치기', data: on(`e:${restaurant}:weekday:breakfast`, scope) }],
      [{ text: '← 식당 정보', data: on('m:info', scope) }]],
  };
}
/** The staff restaurant and the snack bar are one kitchen, so its breakfast moves as a whole; the others only gain or lose the price. */
function moveBreakfast(info: InfoSettings, to: Restaurant): string | undefined {
  const { restaurants, thousandWon } = info, from = thousandWon.restaurant;
  thousandWon.restaurant = to;
  if (to === 'snack' && from !== to) restaurants.snack.hours.weekday.breakfast ||= restaurants[from].hours.weekday.breakfast;
  if (from === to || ![from, to].every(key => key === 'teacher' || key === 'snack')) return undefined;
  rest(info, 'teacher', 'breakfast', to === 'snack' ? 'always' : 'no');
  return to === 'snack' ? "교직원식당 아침도 함께 '늘 쉼'으로 바꿨습니다. 빈칸에는 '학식에서 운영'이 나옵니다. 교직원식당도 아침을 계속하면 교직원식당 → 쉬는 끼니에서 '운영'으로 바꾸세요."
    : "교직원식당 아침도 함께 '운영'으로 바꿨습니다.";
}

function restaurantScreen(restaurant: Restaurant, scope: Scope): Screen {
  const { name, place, hours } = scope.view.restaurants[restaurant];
  return {
    text: [...scopeLine(scope), RESTAURANT_NAMES[restaurant], '', ...(name ? [`이미지 제목: ${name}`] : []), `위치: ${place || '표시 안 함'}`, `평일: ${hoursText(hours.weekday, restaurant)}`,
      `주말·공휴일: ${hoursText(hours.weekend, restaurant)}`, `방학: ${hours.vacation ? hoursText(hours.vacation, restaurant) : '평소와 같음'}`,
      `쉬는 끼니: ${restText(scope.view, restaurant)}`, '', '고칠 것을 누르세요.'].join('\n'),
    buttons: [
      [{ text: '위치', data: on(`e:${restaurant}:place`, scope) }, { text: '이미지 제목', data: on(`e:${restaurant}:name`, scope) }, { text: '쉬는 끼니', data: on(`m:r:${restaurant}:closed`, scope) }],
      (Object.entries(DAYS) as [Day, string][]).map(([day, label]) => ({ text: `${label} 시간`, data: on(`m:r:${restaurant}:${day}`, scope) })),
      [{ text: '← 식당 정보', data: on('m:info', scope) }],
    ],
  };
}
function hoursScreen(restaurant: Restaurant, day: Day, scope: Scope): Screen {
  const hours = scope.view.restaurants[restaurant].hours[day], own = hours ? 'own' : 'same';
  return {
    text: [...scopeLine(scope), `${RESTAURANT_NAMES[restaurant]} ${DAYS[day]} 시간\n\n${hours ? '고칠 것을 누르세요. 음식이 있는 끼니에만 표시됩니다.' : '방학에도 평소 시간을 그대로 씁니다.'}`].join('\n'),
    buttons: [
      ...(hours ? mealsOf(restaurant).map(([meal, label]): Button[] => [{ text: `${label}: ${hours[meal] || '표시 안 함'}`, data: on(`e:${restaurant}:${day}:${meal}`, scope) }]) : []),
      ...(day === 'vacation' ? [([['same', '평소와 같게'], ['own', '방학 시간 따로']] as const).map(([value, label]) => ({ text: `${value === own ? '🔘' : '⚪️'} ${label}`, data: on(`c:vac-${restaurant}:${value}`, scope) }))] : []),
      [{ text: `← ${RESTAURANT_NAMES[restaurant]}`, data: on(`m:r:${restaurant}`, scope) }],
    ],
  };
}
function closedScreen(restaurant: Restaurant, scope: Scope): Screen {
  const name = RESTAURANT_NAMES[restaurant], part = restaurant === 'snack' ? '코너' : '끼니';
  return {
    text: [...scopeLine(scope), `${name} 쉬는 ${part}\n\n쉬는 ${part}의 빈칸은 '등록된 식단 없음' 대신 '미운영'으로 나오고, 그 칸 때문에 주간 식단표가 Pending으로 남지 않습니다. 학교가 메뉴를 올리면 쉰다고 해 두어도 메뉴가 나옵니다.\n\n${APPLIES} 이미 올린 주간 게시물은 바뀌지 않습니다.`].join('\n'),
    buttons: [...Object.keys(scope.view.restaurants[restaurant].closed).map(cell => { const now = restOf(scope.view, restaurant, cell);
      return (Object.entries(RESTS) as [Rest, string][]).map(([value, label]) => ({ text: `${value === now ? '🔘' : '⚪️'} ${value === 'no' ? `${CELLS[cell]} ` : ''}${label}`, data: on(`c:shut-${restaurant}-${cell}:${value}`, scope) })); }),
      [{ text: `← ${name}`, data: on(`m:r:${restaurant}`, scope) }]],
  };
}

function infoView(name: string, scope: Scope): Screen | undefined {
  const [kind, target, day] = name.split(':'), restaurant = asRestaurant(target);
  if (kind === 'info') return infoScreen(scope);
  if (kind === 'won') return wonScreen(scope);
  if (kind === 'when' && !scope.from) return whenScreen(target, scope.today);
  if (kind === 'end' && scope.from && entryOf(scope.settings, scope.from)) return endScreen(scope, target);
  if (kind !== 'r' || !restaurant) return undefined;
  return day === 'closed' ? closedScreen(restaurant, scope) : asDay(day) ? hoursScreen(restaurant, asDay(day)!, scope) : restaurantScreen(restaurant, scope);
}

/** A place or an hour the operator types. The field's code, with its day, travels in the question, so no state is kept between them. */
interface Field { restaurant: Restaurant; title?: true; day?: Day; meal?: HourMeal }
function parseField(code: string): Field | undefined {
  const [name, day, meal, ...others] = code.split(/[:.]/), restaurant = asRestaurant(name);
  if (!restaurant || others.length) return undefined;
  if (day === 'place' && meal === undefined) return { restaurant };
  if (day === 'name' && meal === undefined) return { restaurant, title: true };
  const known = mealsOf(restaurant).find(([key]) => key === meal);
  return asDay(day) && known ? { restaurant, day: asDay(day)!, meal: known[0] } : undefined;
}
function question({ restaurant, title, day, meal }: Field, scope: Scope): { text: string; placeholder: string } {
  const name = RESTAURANT_NAMES[restaurant], { name: own, place, hours } = scope.view.restaurants[restaurant];
  if (title) return { text: [...scopeLine(scope), `이미지 맨 위에 나오는 ${name}의 이름을 답장으로 보내 주세요. 6자까지입니다. 봇의 버튼과 알림에는 계속 ${name}(으)로 나옵니다.\n처음 이름으로: 없음\n지금: ${own || name}\n\n#${on(`${restaurant}.name`, scope)}`].join('\n'), placeholder: name };
  const known = mealsOf(restaurant).find(([key]) => key === meal)?.[1];
  const label = day && meal ? `${name} ${DAYS[day]} ${known}${known === '운영 시간' ? '' : ' 시간'}` : `${name} 위치`;
  const now = day && meal ? hours[day]?.[meal] ?? '' : place, placeholder = day ? '11:30~13:30' : '어울림관 5층';
  return { text: [...scopeLine(scope), `새 값을 답장으로 보내 주세요: ${label}\n예: ${placeholder}\n숨기려면: 없음\n지금: ${now || '표시 안 함'}\n\n#${on(day && meal ? `${restaurant}.${day}.${meal}` : `${restaurant}.place`, scope)}`].join('\n'), placeholder };
}

function scopeOf(settings: Settings, from: string | undefined, today: string): Scope | undefined {
  if (!from) return { settings, view: settings, today };
  // A day that has come is changed for now, unless its change is still kept for the week it began in.
  if (parseDay(from, today, ...whenRange(today)) !== from && !entryOf(settings, from)) return undefined;
  return { settings, view: settingsOn(settings, from), from, today };
}
const split = (text: string) => { const [plain = '', from, ...others] = text.split('@'); return others.length ? { plain: '' } : { plain, ...(from === undefined ? {} : { from }) }; };
/** Saves what was changed in the view and shows a screen of the new state. */
function saved(scope: Scope, edited: Settings, name: string, until?: string): Step {
  const { from, today } = scope, settings = from ? withDated(scope.settings, from, edited, until) : edited;
  return { save: settings, screen: infoView(name, scopeOf(settings, from, today)!)! };
}

/** A button of these screens; undefined for any other. */
export function pressInfo(data: string, settings: Settings, today: string): Step | undefined {
  const { plain, from } = split(data), [kind, key = '', value = ''] = plain.split(':'), old = { screen: infoScreen({ settings, view: settings, today }), note: '오래된 버튼입니다. 다시 골라 주세요.', alert: true };
  const scope = scopeOf(settings, from, today);
  if (!scope) return old;
  if (kind === 'm') { const screen = infoView(plain.slice(2), scope); return screen ? { screen } : from ? old : undefined; }
  if (kind === 'e') {
    if (key === WHEN_FIELD && !from) return { ask: whenQuestion };
    const field = parseField(plain.slice(2));
    return field ? { ask: question(field, scope) } : from ? old : undefined;
  }
  if (plain === 'x:dated' && from) return { save: { ...settings, dated: settings.dated.filter(entry => entry.from !== from) }, screen: infoScreen({ settings: { ...settings, dated: settings.dated.filter(entry => entry.from !== from) }, view: settings, today }), note: '예약한 변경을 취소했습니다' };
  const edited = structuredClone(scope.view), restaurant = asRestaurant(value);
  if (kind === 'c' && key === 'won' && restaurant) {
    const also = moveBreakfast(edited, restaurant);
    return { ...saved(scope, edited, 'won'), ...(also ? { note: also, alert: true } : {}) };
  }
  if (kind === 'c' && key === 'wonvac' && (value === '0' || value === '1')) { edited.thousandWon.vacation = value === '1'; return saved(scope, edited, 'won'); }
  if (kind === 'c' && key === 'end' && from && entryOf(settings, from)) {
    const until = value === 'none' ? '' : parseDay(value, today, from, addDays(from, 365));
    return until === undefined ? old : saved(scope, edited, 'info', until);
  }
  const shut = /^shut-([a-z]+)-([a-z-]+)$/.exec(key), closing = asRestaurant(shut?.[1]);
  if (kind === 'c' && closing && shut![2]! in edited.restaurants[closing].closed && value in RESTS) { rest(edited, closing, shut![2]!, value as Rest); return saved(scope, edited, `r:${closing}:closed`); }
  const vacationer = asRestaurant(key.startsWith('vac-') ? key.slice(4) : undefined);
  if (kind === 'c' && vacationer && (value === 'same' || value === 'own')) {
    const { hours } = edited.restaurants[vacationer];
    // Separate hours start from the usual ones, so only what differs has to be typed.
    hours.vacation = value === 'same' ? null : hours.vacation ?? { ...hours.weekday };
    return saved(scope, edited, `r:${vacationer}:vacation`);
  }
  return from ? old : undefined;
}

/** An answer to a question of these screens; undefined for any other. `text` is undefined for a sticker or a photo. */
export function answerInfo(code: string, text: string | undefined, settings: Settings, today: string): Step | undefined {
  const { plain, from } = split(code);
  if (plain === WHEN_FIELD) {
    const date = parseDay(text ?? '', today, ...whenRange(today));
    return date ? { screen: infoScreen(scopeOf(settings, date, today)!) } : { ask: { ...whenQuestion, text: `날짜는 1/4처럼 적어 주세요. 내일부터 1년 안에서 고를 수 있습니다.\n\n${whenQuestion.text}` } };
  }
  const field = parseField(plain), scope = scopeOf(settings, from, today);
  if (!field) return undefined;
  if (!scope) return { screen: infoScreen({ settings, view: settings, today }), note: '이미 지난 날짜라 저장하지 않았습니다.' };
  const { restaurant, title, day, meal } = field;
  // A sticker or a photo has no text, which is not the same as asking to hide the value.
  const value = text === undefined ? undefined : day && meal ? normalizeHours(text) : title ? normalizeName(text) : normalizePlace(text);
  if (value === undefined) {
    const again = question(field, scope);
    return { ask: { ...again, text: `${day ? '시간은 11:30~13:30처럼 적어 주세요.' : title ? '이름은 한글·영문·숫자로 6자까지 적어 주세요.' : '위치는 한글·영문·숫자로 12자까지 적어 주세요.'}\n\n${again.text}` } };
  }
  const edited = structuredClone(scope.view), target = edited.restaurants[restaurant];
  if (day && meal) (target.hours[day] ??= { ...target.hours.weekday })[meal] = value;
  else if (title) target.name = value;
  else target.place = value;
  const won = meal === 'breakfast' && day === 'weekday' && edited.thousandWon.restaurant === restaurant && restaurant === 'snack';
  return { ...saved(scope, edited, won ? 'won' : day ? `r:${restaurant}:${day}` : `r:${restaurant}`), note: `저장했습니다: ${value || (title ? RESTAURANT_NAMES[restaurant] : '표시 안 함')}` };
}
