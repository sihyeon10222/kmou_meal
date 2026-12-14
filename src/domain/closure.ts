import type { MenuSection } from './menu.js';
import type { Holidays } from './holidays.js';
import { inTerm, type Term } from './semester.js';

/** Days the school closes its restaurants although they are not public holidays, by MM-DD. */
const SCHOOL_CLOSURES: Readonly<Record<string, string>> = { '11-05': '개교기념일' };

/** A cell that says the restaurant is closed or has no menu, rather than naming food. */
export const CLOSURE_NOTICE = /(등록된\s*식단\s*없음|메뉴\s*없음|미운영|미제공|운영\s*안\s*함|휴무|휴관|휴업|식단\s*없음|급식\s*(?:이\s*)?없|연휴)/u;

/** Announcements the school writes among the dishes: opening hours, events, how to order. */
const ANNOUNCEMENT = /(운영|중단|지참하|선착순|예약|이용|죄송|안내|방학|공휴일|기념일)|\d{1,2}\s*(?::\s*\d{2}|시)\s*~|~\s*\d{1,2}\s*(?::\s*\d{2}|시)/u;

/** A menu line that is a notice rather than a dish, so it is never drawn as food. */
export function isNoticeLine(item: string): boolean {
  return CLOSURE_NOTICE.test(item) || ANNOUNCEMENT.test(item);
}

const SHORT_NAMES: Readonly<Record<string, string>> = {
  새해첫날: '신정', 신정: '신정', 부처님오신날: '석가탄신일', 크리스마스: '성탄절', 기독탄신일: '성탄절',
};
const MAX_NAME = 5;

/**
 * A holiday name short enough for one line of a weekly cell: `학교 업데이트 전` is the widest notice
 * that fits, so a name keeps at most five characters before ` 휴무`.
 */
export function shortHolidayName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.startsWith('쉬는 날') || trimmed.includes('대체')) return '대체공휴일';
  if (trimmed.startsWith('설')) return '설 연휴';
  if (trimmed.startsWith('추석')) return '추석 연휴';
  if (trimmed.includes('선거')) return '선거일';
  const known = SHORT_NAMES[trimmed.replace(/\s+/gu, '')];
  if (known) return known;
  return [...trimmed].length <= MAX_NAME && /^[가-힣 ]+$/u.test(trimmed) ? trimmed : '공휴일';
}

const CLOSED_WORDS = /(휴무|미운영|휴일|연휴|휴관|휴업)/u;
const HOLIDAY_WORDS = /(휴무|미운영|휴일|연휴|휴관|휴업|공휴|대체|선거|추석|설날|신정|기념일)/u;
/** The label of a blank day outside the semesters, when the restaurants close for the vacation. */
export const VACATION_CLOSURE = '방학 휴무';

/** Fixed cell order, so letters spelled one per cell read the same in Stories and weekly pages. */
const CELL_ORDER = ['western', 'ramen', 'snack', 'set-meal', 'breakfast', 'lunch', 'dinner'];

/** The text of a notice the school spelled across cells, one short piece per cell (`개|천|절`, `미|운|영`). */
function spelledAcross(sections: readonly Pick<MenuSection, 'key' | 'items'>[]): string | undefined {
  const filled = sections.map(section => ({ key: section.key, items: section.items.map(item => item.trim()).filter(Boolean) }))
    .filter(section => section.items.length);
  if (filled.length < 2 || !filled.every(section => section.items.length === 1 && [...section.items[0]!.replace(/\s+/gu, '')].length <= 4)) return undefined;
  // Filler pieces such as `-` carry no letters of the notice.
  const text = filled.sort((a, b) => CELL_ORDER.indexOf(a.key) - CELL_ORDER.indexOf(b.key)).map(section => section.items[0]!).join('')
    .replace(/[^가-힣0-9A-Za-z]/gu, '');
  return text || undefined;
}

/** Hangul letters a piece of text shares with the holiday's name. */
const sharedLetters = (text: string, holiday: string) => [...new Set(text)].filter(char => /[가-힣]/u.test(char) && holiday.includes(char)).length;

/** A short line that only names the day, such as `추석`, `임시공휴일` or `개교기념일`, written in place of a menu. */
function namesHoliday(item: string, holiday: string): boolean {
  const letters = item.replace(/[^가-힣]/gu, '');
  return letters.length > 0 && letters.length <= 6 && (HOLIDAY_WORDS.test(letters) || sharedLetters(letters, holiday) >= 2);
}

/**
 * The notice that replaces a restaurant's whole day when it is closed, or undefined when the day shows
 * its cells as usual. On a holiday (or a school closure day) a blank day, a notice spelled across cells
 * or a day of closure notices and the holiday's name only is that holiday's closure: the school leaves
 * holidays blank, so they must not read as a menu the school has yet to enter. Any real menu line means
 * the restaurant is open. Outside the semesters (`terms`) a blank day is the vacation closure. On other
 * days only a closure notice spelled across cells is joined back into one notice.
 */
export function dayClosure(date: string, sections: readonly Pick<MenuSection, 'key' | 'items'>[], holidays: Holidays,
  terms?: readonly Term[]): string | undefined {
  const items = sections.flatMap(section => section.items.map(item => item.trim()).filter(Boolean));
  const spelled = spelledAcross(sections);
  const holiday = holidays.get(date) ?? SCHOOL_CLOSURES[date.slice(5)];
  if (holiday) {
    // Short menu lines in every cell also look spelled, so the letters must say closure or name the day.
    const named = spelled !== undefined && (HOLIDAY_WORDS.test(spelled) || sharedLetters(spelled, holiday) >= 2);
    if (!items.length || named || items.every(item => CLOSURE_NOTICE.test(item) || namesHoliday(item, holiday))) return `${shortHolidayName(holiday)} 휴무`;
  }
  if (spelled && CLOSED_WORDS.test(spelled)) return [...spelled].length <= MAX_NAME + 3 ? spelled : '식당 휴무';
  // Restaurants close for weeks between semesters and the school leaves those days blank.
  if (!items.length && terms?.length && !inTerm(date, terms)) return VACATION_CLOSURE;
  return undefined;
}
