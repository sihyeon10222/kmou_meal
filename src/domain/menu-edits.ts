import { addDays, mondayOf, parseDay, validateDate } from './dates.js';
import type { MenuSection } from './menu.js';
import { RESTAURANT_NAMES } from './restaurants.js';
import type { Restaurant } from './story.js';

/**
 * Menus the operator typed in the Telegram bot: a cell the school got wrong, or whole days while its site cannot be
 * read. They live in an Actions variable of their own, apart from the settings, and only for the weeks still shown.
 */
export const EDITS_VARIABLE = 'KMOU_MENUS';
/** By date, restaurant and cell. An empty list is a cell the operator left blank on purpose. */
export type MenuEdits = Record<string, Partial<Record<Restaurant, Record<string, string[]>>>>;
export interface CellPlace { restaurant: Restaurant; date: string; cell: string }

const MEAL_CELLS = { breakfast: '아침', lunch: '점심', dinner: '저녁' } as const;
const CORNER_CELLS = { western: '양식코너', 'set-meal': '정식', ramen: '라면코너', snack: '분식코너' } as const;
/** The cells of a restaurant's day and what the operator calls them. */
export const cellsOf = (restaurant: Restaurant): Readonly<Record<string, string>> => restaurant === 'snack' ? CORNER_CELLS : MEAL_CELLS;
const RESTAURANTS = Object.keys(RESTAURANT_NAMES) as Restaurant[];

const MAX_LINES = 20, MAX_LINE = 40;
/** GitHub keeps 48 KB in a variable. */
const MAX_STORED = 40_000;

/** `없음` or `-` leaves the cell blank. Undefined when the text is no menu: nothing in it, or more than a cell can show. */
export function readMenuLines(text: string): string[] | undefined {
  const lines = text.split(/\r\n|\r|\n/u).map(line => line.replace(/\p{Cc}/gu, ' ').replace(/\s+/gu, ' ').trim()).filter(Boolean);
  if (lines.length === 1 && /^(없음|-)$/u.test(lines[0]!)) return [];
  return lines.length && lines.length <= MAX_LINES && lines.every(line => [...line].length <= MAX_LINE) ? lines : undefined;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isDate = (text: string) => { try { return validateDate(text) === text; } catch { return false; } };
/** Never throws: what cannot be read is left out, and then the school's own menu is posted. `broken` says so. */
export function parseMenuEdits(text: string | undefined): { edits: MenuEdits; broken: boolean } {
  const edits: MenuEdits = {};
  if (!text?.trim()) return { edits, broken: false };
  let stored: unknown, broken = false;
  try { stored = JSON.parse(text); } catch { return { edits, broken: true }; }
  if (!isObject(stored)) return { edits, broken: true };
  for (const [date, day] of Object.entries(stored)) for (const restaurant of RESTAURANTS) {
    if (!isDate(date) || !isObject(day)) { broken = true; break; }
    const cells = day[restaurant];
    if (cells === undefined) continue;
    for (const [cell, lines] of Object.entries(isObject(cells) ? cells : {})) {
      if (!(cell in cellsOf(restaurant)) || !Array.isArray(lines) || !lines.every(line => typeof line === 'string')) { broken = true; continue; }
      ((edits[date] ??= {})[restaurant] ??= {})[cell] = lines as string[];
    }
  }
  return { edits, broken };
}

/** What is kept: the week before the current one is still redrawn by nobody, so older days go. An error when it no longer fits. */
export function serializeMenuEdits(edits: MenuEdits, today: string): string {
  const first = mondayOf(today), text = JSON.stringify(Object.fromEntries(Object.entries(edits).filter(([date]) => date >= first).sort(([a], [b]) => a.localeCompare(b))));
  if (new TextEncoder().encode(text).length > MAX_STORED) throw new Error('직접 입력한 식단이 너무 많아 저장하지 못했습니다. 필요 없는 날의 입력을 먼저 지워 주세요.');
  return text;
}

/** The edits with one cell changed; undefined `lines` gives the cell back to the school. */
export function withCell(edits: MenuEdits, { restaurant, date, cell }: CellPlace, lines: string[] | undefined): MenuEdits {
  const changed = structuredClone(edits), cells = { ...changed[date]?.[restaurant] };
  if (lines) cells[cell] = lines; else delete cells[cell];
  const day = { ...changed[date], [restaurant]: cells };
  if (!Object.keys(cells).length) delete day[restaurant];
  changed[date] = day;
  if (!Object.keys(day).length) delete changed[date];
  return changed;
}

/** Whether every cell of the day was typed: then the school's site is not even asked, so its failure cannot matter. */
export const coversDay = (edits: MenuEdits | undefined, restaurant: Restaurant, date: string): boolean => {
  const cells = edits?.[date]?.[restaurant];
  return !!cells && Object.keys(cellsOf(restaurant)).every(cell => cells[cell] !== undefined);
};
/** The sections with the operator's cells in place of the school's, and the keys of those cells. */
export function editSections(sections: readonly MenuSection[], edits: MenuEdits | undefined, restaurant: Restaurant, date: string): { sections: MenuSection[]; edited: string[] } {
  const cells = edits?.[date]?.[restaurant] ?? {};
  return { sections: sections.map(section => cells[section.key] ? { ...section, items: [...cells[section.key]!] } : section),
    edited: sections.flatMap(({ key }) => cells[key] ? [key] : []) };
}

/** The days a menu may be typed for: this week and the next, the only ones that are posted. */
export const editRange = (today: string): [from: string, to: string] => [mondayOf(today), addDays(mondayOf(today), 13)];

/**
 * Several cells in one message: a line that names a day and a cell (`1/5 점심`), then that cell's menu. Without a day
 * the one before counts. `problem` says what to write differently; nothing is taken from a message with one.
 */
export function readMenuBlock(text: string, restaurant: Restaurant, today: string, day?: string): { entries: { place: CellPlace; lines: string[] }[] } | { problem: string } {
  const names = Object.entries(cellsOf(restaurant)), [from, to] = editRange(today);
  const entries: { place: CellPlace; lines: string[] }[] = [];
  let date = day, current: string[] | undefined, place: CellPlace | undefined, problem: string | undefined;
  const close = () => {
    if (!place || !current) return;
    const lines = readMenuLines(current.join('\n'));
    if (lines) entries.push({ place, lines });
    else problem ??= `${place.date.slice(5).replace('-', '/')} ${cellsOf(restaurant)[place.cell]}의 메뉴를 읽지 못했습니다. 한 칸에 ${MAX_LINES}줄, 한 줄에 ${MAX_LINE}자까지 적을 수 있고, 비우려면 '없음'이라고 적습니다.`;
  };
  for (const raw of text.split(/\r\n|\r|\n/u)) {
    const line = raw.trim();
    const match = /^(?:(\S*\d\S*|오늘|내일|모레)\s+)?(\S+?)\s*:?$/u.exec(line.replace(/월\s+(?=\d)/u, '월').replace(/\([월화수목금토일]\)/u, '')), cell = match && names.find(([, name]) => name === match[2] || (match[1] && name === `${match[2]}코너`))?.[0];
    // `라면` alone is a dish of the ramen corner: a corner goes by its short name only beside a day.
    if (!match || !cell) { if (line && !current) return { problem: `첫 줄에 '1/5 ${names[0]![1]}'처럼 날짜와 칸 이름을 적어 주세요.` }; current?.push(line); continue; }
    close();
    if (match[1]) {
      const found = parseDay(match[1], today, from, to);
      if (!found) return { problem: `'${match[1]}'은 이번 주와 다음 주의 날짜가 아닙니다.` };
      date = found;
    }
    if (!date) return { problem: `첫 줄에 '1/5 ${names[0]![1]}'처럼 날짜도 적어 주세요.` };
    place = { restaurant, date, cell }; current = [];
  }
  close();
  return problem ? { problem } : entries.length ? { entries } : { problem: '읽은 식단이 없습니다.' };
}
