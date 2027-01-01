import { CORNERS, type CoopDailyMenu, type Corner, type MenuNote } from '../../domain/menu.js';
import { validateDate } from '../../domain/dates.js';
import { attribute, childElements, elementsBelow, parseHtml, textOf } from '../../utils/html.js';

/** Reads the coop's page without fetching it, so the Telegram bot can use it too. */
export const COOP_URL = 'https://www.kmou.ac.kr/coop/dv/dietView/selectDietDateView.do?mi=1189';
export const coopForm = (date: string) => new URLSearchParams({ sys_id: 'coop', sch_date: validateDate(date).replaceAll('-', '/'), gbn: '', streFileNm: '' });

type Element = ReturnType<typeof elementsBelow>[number];
type Meal = keyof CoopDailyMenu['staffRestaurant'];
const MEALS: readonly { key: Meal; named: RegExp }[] = [{ key: 'breakfast', named: /조식|아침/u }, { key: 'lunch', named: /중식|점심/u }, { key: 'dinner', named: /석식|저녁/u }];
const CORNER_WORDS: Readonly<Record<Corner, RegExp>> = { western: /양식/u, ramen: /라면/u, snack: /분식/u, setMeal: /정식/u };
/** The longest corner name the label of an image holds. */
const MAX_LABEL = 6;
const headsOf = (table: Element) => elementsBelow(table, 'th').map(th => textOf(th).replace(/\s+/gu, ''));

/** The lines of each column, by its place in the head of the table. */
function columns(table: Element, count: number): { cells: string[][]; doubled: boolean } {
  const bodies = childElements(table, 'tbody');
  if (bodies.length !== 1) throw new Error('학식 HTML 구조 오류: 메뉴 본문을 식별할 수 없습니다.');
  const allRows = childElements(bodies[0]!, 'tr').map(row => childElements(row, 'td'));
  const dateRows = allRows.filter(cells =>
    cells.length === 1 && attribute(cells[0]!, 'colspan') === String(count)
      && /^\s*\d{4}년\s*\d{1,2}월\s*\d{1,2}일(?:\s*[월화수목금토일]요일)?\s*$/.test(textOf(cells[0]!)));
  const rows = allRows.filter(cells =>
    cells.length > 0 && cells.length % count === 0 && cells.every(cell => !attribute(cell, 'colspan') && !attribute(cell, 'rowspan')));
  if (allRows.length !== dateRows.length + rows.length || dateRows.length > 1) {
    throw new Error('학식 HTML 구조 오류: 예상하지 못한 메뉴 행/열입니다.');
  }
  // The page lists <td> cells without <tr>, so trailing empty rows merge into one row
  // of a multiple of the column count. Split by column count and drop all-empty groups.
  const chunks = rows.flatMap(cells => Array.from({ length: cells.length / count }, (_, i) => cells.slice(i * count, (i + 1) * count).map(linesOf)))
    .filter(cells => cells.some(lines => lines.length));
  // Now and then, mostly on the last day of a month, the school enters a day twice. As with the residences' menus the
  // later row counts, cell by cell, since it may fill in only one of them.
  const cells = Array.from({ length: count }, (_, index) => chunks.findLast(chunk => chunk[index]!.length)?.[index] ?? []);
  const doubled = cells.some((lines, index) => chunks.some(chunk => chunk[index]!.length && chunk[index]!.join('\n') !== lines.join('\n')));
  return { cells, doubled };
}
const linesOf = (cell: Element): string[] => textOf(cell, '\n').split(/\r\n|\r|\n/)
  .map(line => line.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim())
  // Hide price-only lines and won prices appended to dish names.
  .map(line => line.replace(/\s*[（(]?\s*(?:₩\s*)?\d[\d,]*\s*원\s*[)）]?/g, '').trim())
  .filter(line => !!line && !/^(?:₩\s*)?\d[\d,]*(?:\s*원)?$/.test(line));

const only = (tables: Element[], name: string): Element => {
  if (tables.length !== 1) throw new Error(`학식 HTML 구조 오류: ${name} 테이블을 식별할 수 없습니다.`);
  return tables[0]!;
};

/**
 * A corner is known by a word of its name. The school may rename one: the column left over then is the corner left
 * over, and the images show the new name. A corner more than the images have places for is only reported.
 */
function readCorners(tables: Element[], date: string): Pick<CoopDailyMenu, 'snackCorner' | 'corners' | 'notes'> {
  const known = (head: string) => CORNERS.find(({ corner }) => CORNER_WORDS[corner].test(head))?.corner;
  const table = only(tables.filter(candidate => new Set(headsOf(candidate).flatMap(head => known(head) ?? [])).size >= 2), CORNERS.map(({ label }) => label).join('|'));
  const heads = headsOf(table), { cells, doubled } = columns(table, heads.length);
  const places = new Map<Corner, number>();
  heads.forEach((head, index) => { const corner = known(head); if (corner && !places.has(corner)) places.set(corner, index); });
  const open = CORNERS.filter(({ corner }) => !places.has(corner)), left = heads.flatMap((_, index) => [...places.values()].includes(index) ? [] : [index]);
  for (const { corner } of open) if (left.length) places.set(corner, left.shift()!);
  const corners: NonNullable<CoopDailyMenu['corners']> = {};
  for (const { corner, label } of CORNERS) {
    const head = places.has(corner) ? heads[places.get(corner)!]!.replace(/[^\p{L}\p{N}]/gu, '') : label;
    if (head && head !== label) corners[corner] = [...head].slice(0, MAX_LABEL).join('');
  }
  const notes: MenuNote[] = [
    ...(doubled ? [{ key: `twice:${date}:snack`, text: `학교가 ${date} 학식 식단을 두 번 올려 나중 것을 썼습니다.` }] : []),
    ...left.map(index => ({ key: `corner:${heads[index]}`, text: `학식에 이미지에 넣을 자리가 없는 코너가 생겼습니다: ${heads[index]}` })),
  ];
  const lines = (corner: Corner) => cells[places.get(corner) ?? -1] ?? [];
  return { snackCorner: { western: lines('western'), ramen: lines('ramen'), snack: lines('snack'), setMeal: lines('setMeal') },
    ...(Object.keys(corners).length ? { corners } : {}), ...(notes.length ? { notes } : {}) };
}

function readMeals(tables: Element[], date: string): Pick<CoopDailyMenu, 'staffRestaurant' | 'notes'> {
  const meal = (head: string) => MEALS.find(({ named }) => named.test(head))?.key;
  const table = only(tables.filter(candidate => { const heads = headsOf(candidate); return heads.length >= 2 && heads.every(meal) && new Set(heads.map(meal)).size === heads.length; }), '조식|중식|석식');
  const heads = headsOf(table), { cells, doubled } = columns(table, heads.length);
  const lines = (key: Meal) => cells[heads.findIndex(head => meal(head) === key)] ?? [];
  return { staffRestaurant: { breakfast: lines('breakfast'), lunch: lines('lunch'), dinner: lines('dinner') },
    ...(doubled ? { notes: [{ key: `twice:${date}:teacher`, text: `학교가 ${date} 교직원식당 식단을 두 번 올려 나중 것을 썼습니다.` }] } : {}) };
}

/**
 * Both restaurants of the page. A table that changed beyond reading fails its own restaurant only (`unread`); a page
 * with neither, such as an error page, is an error.
 */
export function parseCoopMenu(html: string, date: string): CoopDailyMenu {
  validateDate(date);
  const page = parseHtml(html);
  const returnedDates = elementsBelow(page, 'input').filter(input => attribute(input, 'name') === 'sch_date');
  if (returnedDates.some(input => attribute(input, 'value') !== date.replaceAll('-', '/'))) {
    throw new Error(`학식 응답 날짜 오류: 요청한 ${date}의 응답이 아닙니다.`);
  }
  const tables = elementsBelow(page, 'table');
  const attempt = <T>(read: () => T): { value: T } | { trouble: string; error: unknown } => {
    try { return { value: read() }; } catch (error) { return { trouble: error instanceof Error ? error.message : '학식 HTML 구조 오류', error }; }
  };
  const corners = attempt(() => readCorners(tables, date)), meals = attempt(() => readMeals(tables, date));
  if ('trouble' in corners && 'trouble' in meals) throw corners.error;
  const notes = [...('value' in corners ? corners.value.notes ?? [] : []), ...('value' in meals ? meals.value.notes ?? [] : [])];
  return {
    date,
    ...('value' in corners ? corners.value : { snackCorner: { western: [], ramen: [], snack: [], setMeal: [] } }),
    staffRestaurant: 'value' in meals ? meals.value.staffRestaurant : { breakfast: [], lunch: [], dinner: [] },
    ...('trouble' in corners ? { unread: { snackCorner: corners.trouble } } : 'trouble' in meals ? { unread: { staffRestaurant: meals.trouble } } : {}),
    ...(notes.length ? { notes } : {}),
  };
}
