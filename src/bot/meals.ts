import type { Button, Screen } from '../clients/telegram/client.js';
import { addDays } from '../domain/dates.js';
import { cellsOf, coversDay, editRange, readMenuBlock, readMenuLines, withCell, type CellPlace, type MenuEdits } from '../domain/menu-edits.js';
import type { MenuSection } from '../domain/menu.js';
import { serving, testButton } from '../domain/post-request.js';
import { RESTAURANT_NAMES } from '../domain/restaurants.js';
import { dayLabel } from '../domain/schedule.js';
import { SETTINGS_RESTAURANTS } from '../domain/settings.js';
import type { Restaurant } from '../domain/story.js';
import { OLD_BUTTON, type Question } from './step.js';

/**
 * The screens that change what is served: a cell the school got wrong, or whole days while its site cannot be read.
 * `f:` buttons carry the restaurant and the day, and the questions name their cell, so nothing is remembered in between.
 */
export interface MealStep { edits?: MenuEdits; ask?: Question; screen?: Screen; note?: string; alert?: boolean }
/** Reads the school's menu of a day; undefined when it cannot be read now. */
export type ReadSchool = (restaurant: Restaurant, date: string) => Promise<readonly MenuSection[] | undefined>;
export interface MealState { edits: MenuEdits; today: string; school: ReadSchool }

const asRestaurant = (name: string | undefined) => SETTINGS_RESTAURANTS.find(restaurant => restaurant === name);
const daysOf = (restaurant: Restaurant, today: string) => {
  const [from] = editRange(today);
  return Array.from({ length: 14 }, (_, index) => addDays(from, index)).filter(date => serving({ feed: 'story', date }).includes(restaurant));
};
const typed = (edits: MenuEdits, restaurant: Restaurant, date: string) => Object.keys(edits[date]?.[restaurant] ?? {});
const grid = (buttons: Button[], width: number) => Array.from({ length: Math.ceil(buttons.length / width) }, (_, row) => buttons.slice(row * width, (row + 1) * width));

export function mealsScreen({ edits, today }: Pick<MealState, 'edits' | 'today'>): Screen {
  const changed = Object.keys(edits).filter(date => date >= editRange(today)[0]).sort().flatMap(date => SETTINGS_RESTAURANTS.flatMap(restaurant => typed(edits, restaurant, date).length ? [{ date, restaurant }] : []));
  return {
    text: ['식단 고치기', '학교가 올린 식단이 틀렸거나 비어 있을 때 직접 고칩니다. 여기에 적은 칸은 학교 식단 대신 올라갑니다. 학교 사이트를 읽지 못하는 날에도 하루치를 모두 적어 두면 그대로 올라갑니다.',
      changed.length ? `직접 적은 날\n${changed.map(({ date, restaurant }) => `- ${dayLabel(date)} ${RESTAURANT_NAMES[restaurant]}: ${typed(edits, restaurant, date).map(cell => cellsOf(restaurant)[cell]).join(', ')}`).join('\n')}` : '지금은 모두 학교 식단입니다.',
      '식당을 고르세요. 지난주에 적은 것은 저절로 지워집니다.'].join('\n\n'),
    buttons: [...grid(SETTINGS_RESTAURANTS.map(restaurant => ({ text: RESTAURANT_NAMES[restaurant], data: `f:${restaurant}` })), 2), [{ text: '← 처음으로', data: 'm:home' }]],
  };
}
function daysScreen(restaurant: Restaurant, { edits, today }: MealState): Screen {
  return {
    text: `${RESTAURANT_NAMES[restaurant]} 식단\n\n어느 날을 고칠까요? ✏️ 표시는 직접 적은 날입니다.\n\n여러 날을 한 번에 넣으려면 '한꺼번에 입력'을 누르세요.`,
    buttons: [...grid(daysOf(restaurant, today).map(date => ({ text: `${typed(edits, restaurant, date).length ? '✏️ ' : ''}${date === today ? '오늘 ' : ''}${dayLabel(date)}`, data: `f:${restaurant}:${date}` })), 3),
      [{ text: '📋 한꺼번에 입력', data: `e:menus.${restaurant}` }], [{ text: '← 식단 고치기', data: 'm:meals' }]],
  };
}
async function dayScreen(restaurant: Restaurant, date: string, { edits, school }: MealState): Promise<Screen> {
  const cells = edits[date]?.[restaurant] ?? {}, own = coversDay(edits, restaurant, date), sections = own ? [] : await school(restaurant, date).catch(() => undefined);
  const shown = Object.entries(cellsOf(restaurant)).map(([cell, name]) => {
    const lines = cells[cell] ?? sections?.find(({ key }) => key === cell)?.items;
    return `${cells[cell] ? '✏️ ' : ''}${name}\n${lines ? lines.join('\n') || '(비어 있음)' : '(읽지 못함)'}`;
  });
  return {
    text: [`${RESTAURANT_NAMES[restaurant]} ${dayLabel(date)} 식단`, ...shown,
      ...(sections ? [] : ['학교 사이트를 지금 읽지 못했습니다. 올릴 때도 그러면 이 식당은 올라가지 않습니다. 아는 칸을 모두 적고 아래의 이 내용만 쓰기를 누르면 학교 사이트 없이 올라갑니다.']),
      own ? '직접 적은 내용만 씁니다. 학교 사이트는 읽지 않습니다.' : '✏️가 없는 칸은 학교 식단을 그대로 씁니다.',
      "이미 올린 이미지는 저절로 바뀌지 않습니다. 고친 뒤 '지금 올리기'에서 '다시 올리기'를 고르세요."].join('\n\n'),
    buttons: [...Object.entries(cellsOf(restaurant)).map(([cell, name]): Button[] => [{ text: `${name} 고치기`, data: `e:menu.${restaurant}.${cell}@${date}` },
      ...(cells[cell] ? [{ text: '↩️ 학교 식단으로', data: `f:${restaurant}:${date}:undo:${cell}` }] : [])]),
      [{ text: '📋 한꺼번에 입력', data: `e:menus.${restaurant}@${date}` }, own ? { text: '↩️ 모두 학교 식단으로', data: `f:${restaurant}:${date}:clear` } : { text: '이 내용만 쓰기', data: `f:${restaurant}:${date}:only` }],
      [{ text: '테스트 이미지', data: testButton({ feed: 'story', date, restaurant }) }, { text: '📤 지금 올리기', data: 'm:post' }], [{ text: `← ${RESTAURANT_NAMES[restaurant]}`, data: `f:${restaurant}` }]],
  };
}

const MAX_QUOTED = 1_500;
async function cellQuestion({ restaurant, date, cell }: CellPlace, { edits, school }: MealState): Promise<Question> {
  const name = cellsOf(restaurant)[cell]!, now = (edits[date]?.[restaurant]?.[cell] ?? (await school(restaurant, date).catch(() => undefined))?.find(({ key }) => key === cell)?.items ?? []).join('\n');
  return { text: [`${RESTAURANT_NAMES[restaurant]} ${dayLabel(date)} ${name}의 메뉴를 한 줄에 하나씩 답장으로 보내 주세요. 보낸 내용이 이 칸 전체가 됩니다.`, '비우려면: 없음', ...(now ? [`지금:\n${now.slice(0, MAX_QUOTED)}`] : []), `#menu.${restaurant}.${cell}@${date}`].join('\n\n'), placeholder: '쌀밥' };
}
function blockQuestion(restaurant: Restaurant, date: string | undefined): Question {
  const [first, second] = Object.values(cellsOf(restaurant)) as [string, string], day = date ? '' : '1/5 ';
  return { text: [`${RESTAURANT_NAMES[restaurant]}${date ? ` ${dayLabel(date)}` : ''} 식단을 한꺼번에 답장으로 보내 주세요.`, `칸마다 첫 줄에 ${date ? '칸 이름을' : '날짜와 칸 이름을'} 적고, 그 아래에 메뉴를 한 줄에 하나씩 적습니다. 적지 않은 칸은 그대로 둡니다.`,
    `예:\n${day}${first}\n쌀밥\n미역국\n${day}${second}\n없음`, `칸 이름: ${Object.values(cellsOf(restaurant)).join(', ')}`, `#menus.${restaurant}${date ? `@${date}` : ''}`].join('\n\n'), placeholder: `${day}${first}` };
}

/** `menu.dormitory.lunch@2027-01-05`, `menus.snack` or `menus.snack@2027-01-05`; undefined for anything else, or a day that is over. */
function asField(code: string, today: string): { restaurant: Restaurant; date?: string; cell?: string } | undefined {
  const match = /^(menu|menus)\.([a-z]+)(?:\.([a-z-]+))?(?:@(\d{4}-\d{2}-\d{2}))?$/.exec(code), restaurant = asRestaurant(match?.[2]), date = match?.[4];
  if (!match || !restaurant || (date && !daysOf(restaurant, today).includes(date))) return undefined;
  if (match[1] === 'menus') return match[3] ? undefined : { restaurant, ...(date ? { date } : {}) };
  return date && match[3] && match[3] in cellsOf(restaurant) ? { restaurant, date, cell: match[3] } : undefined;
}
export const isMealField = (code: string | undefined): code is string => !!code && /^menus?\./.test(code);
const old = (state: MealState): MealStep => ({ screen: mealsScreen(state), note: OLD_BUTTON, alert: true });

/** A `f:` button, or an `e:` button whose field is one of these. */
export async function pressMeals(data: string, state: MealState): Promise<MealStep> {
  if (data.startsWith('e:')) {
    const field = asField(data.slice(2), state.today);
    if (!field) return old(state);
    return { ask: field.cell ? await cellQuestion(field as CellPlace, state) : blockQuestion(field.restaurant, field.date) };
  }
  const [, name, date, action, cell] = data.split(':'), restaurant = asRestaurant(name);
  if (!restaurant || (date && !daysOf(restaurant, state.today).includes(date))) return old(state);
  if (!date) return { screen: daysScreen(restaurant, state) };
  if (!action) return { screen: await dayScreen(restaurant, date, state) };
  let edits = state.edits;
  for (const key of Object.keys(cellsOf(restaurant))) {
    if (action === 'clear' || (action === 'undo' && key === cell)) edits = withCell(edits, { restaurant, date, cell: key }, undefined);
    else if (action === 'only' && !edits[date]?.[restaurant]?.[key]) edits = withCell(edits, { restaurant, date, cell: key }, []);
  }
  return { edits, screen: await dayScreen(restaurant, date, { ...state, edits }) };
}

/** An answer to one of the questions; `text` is empty for a sticker or a photo. */
export async function answerMeals(code: string, text: string, state: MealState): Promise<MealStep> {
  const field = asField(code, state.today);
  if (!field) return { screen: mealsScreen(state), note: '이미 지난 날이라 저장하지 않았습니다.' };
  const { restaurant, date, cell } = field;
  if (cell && date) {
    const lines = readMenuLines(text);
    if (!lines) { const again = await cellQuestion({ restaurant, date, cell }, state); return { ask: { ...again, text: `메뉴를 읽지 못했습니다. 한 줄에 하나씩, 20줄까지 글자로 보내 주세요. 한 줄은 40자까지입니다.\n\n${again.text}` } }; }
    const edits = withCell(state.edits, { restaurant, date, cell }, lines);
    return { edits, screen: await dayScreen(restaurant, date, { ...state, edits }), note: `저장했습니다: ${cellsOf(restaurant)[cell]} ${lines.length ? `${lines.length}줄` : '비움'}` };
  }
  const read = readMenuBlock(text, restaurant, state.today, date), again = blockQuestion(restaurant, date);
  if ('problem' in read) return { ask: { ...again, text: `${read.problem} 아무것도 저장하지 않았습니다.\n\n${again.text}` } };
  const closed = read.entries.find(({ place }) => !daysOf(restaurant, state.today).includes(place.date));
  if (closed) return { ask: { ...again, text: `${dayLabel(closed.place.date)}에는 ${RESTAURANT_NAMES[restaurant]} 식단이 없습니다. 아무것도 저장하지 않았습니다.\n\n${again.text}` } };
  const edits = read.entries.reduce((all, { place, lines }) => withCell(all, place, lines), state.edits), next = { ...state, edits };
  return { edits, screen: date ? await dayScreen(restaurant, date, next) : daysScreen(restaurant, next),
    note: `저장했습니다: ${read.entries.map(({ place, lines }) => `${dayLabel(place.date)} ${cellsOf(restaurant)[place.cell]}${lines.length ? '' : '(비움)'}`).join(', ')}` };
}
