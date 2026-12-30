import type { MenuSection } from './menu.js';
import type { Holidays } from './holidays.js';

/** Days the school closes its restaurants although they are not public holidays, by MM-DD. */
const SCHOOL_CLOSURES: Readonly<Record<string, string>> = { '11-05': '개교기념일' };

/** A cell that says the restaurant is closed or has no menu, rather than naming food. */
export const CLOSURE_NOTICE = /(등록된\s*식단\s*없음|메뉴\s*없음|미운영|미제공|운영\s*안\s*함|제공(?:되|하)지\s*않|휴무|휴일|휴관|휴업|(?:식단|식사)\s*없음|^\s*없음\s*$|급식\s*(?:이\s*)?없|미급식|연휴)/u;

/** Announcements the school writes among the dishes: opening hours, how to order, what to do before the meal. */
const ANNOUNCEMENT = /(운영|영업|중단|지참하|신청하|선착순|예약|이용|죄송|안내|금일|입사|퇴사|방학|공휴일|기념일|손\s*씻기|손\s*소독)|\d{1,2}\s*(?::\s*\d{2}|시)\s*~|~\s*\d{1,2}\s*(?::\s*\d{2}|시)/u;
/**
 * What takes the place of a meal, often written as its name alone: `적도제`, `해대인의 밤`, `[승선실습사전교육]`. No menu
 * line since 2008 holds one of these words. The AI judges the other names (`FoodAi.isFood`).
 */
const EVENT = /(행사|이벤트|축제|축전|적도제|대동제|한마당|오픈하우스|박람회|대회|교육|연수|의\s*밤|파티|나눔|배부|시식|체험|캠프|특강|훈련|견학|간담회|발표회|설명회|음악회|(?:졸업|입학|수여)식|푸드\s*트럭|커피차)/u;
/** No dish is a sentence, whatever food it speaks of: `떡볶이 소진 시 쫄면으로 대체하여 제공합니다.` */
const SENTENCE = /(니다|세요|십시오|까지)[^\p{L}\p{N}]*$/u;
/** Whole lines that name only the day, and what the school leaves behind when it tries the form out. */
const BARE_WORD = /^\P{L}*(추\s*석|설\s*날|test)\P{L}*$/iu;

/** A menu line that is a notice rather than a dish, so it is never drawn as food. */
export function isNoticeLine(item: string): boolean {
  return [CLOSURE_NOTICE, ANNOUNCEMENT, EVENT, SENTENCE, BARE_WORD].some(notice => notice.test(item));
}

/** Whether any line names a dish. Notices such as `방학` and fillers such as `-` do not. */
export function hasFood(sections: readonly Pick<MenuSection, 'items'>[]): boolean {
  return sections.some(section => section.items.some(item => /\p{L}/u.test(item) && !isNoticeLine(item)));
}

/** Longest notice shown as written: two short lines of a weekly cell. */
const MAX_NOTICE = 14;
const closureWord = (notice: string) => /(휴무|휴일|휴관|휴업|연휴)/u.test(notice) ? '휴무' : '미운영';

/** A notice written in place of a menu, without the marks and dates around it. A long closure keeps only what it means. */
function shortNotice(items: readonly string[]): string {
  const lines = items.map(item => item.replace(/[（(][^()（）]*\d[^()（）]*[)）]/gu, '').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N})）]+$/gu, '').replace(/\s+/gu, ' '));
  const text = [...new Set(lines)].filter(Boolean).join(' ');
  return [...text].length > MAX_NOTICE && CLOSURE_NOTICE.test(text) ? closureWord(text) : text;
}

export interface CellLine { text: string; /** Its place among the cell's items. */ index: number; notice: boolean }
/**
 * What an image shows for one cell. `notice` replaces the menu when the school wrote no dish at all (`미운영`,
 * `단체 예약으로 미운영`); beside dishes a notice stays a line of its own. Fillers without a letter, such as `-`, are
 * dropped, so a cell holding nothing else is a blank one.
 */
export function cellLines(items: readonly string[]): { lines: CellLine[]; notice?: string } {
  const lines = items.map((item, index) => ({ text: item.trim(), index, notice: isNoticeLine(item) })).filter(line => /\p{L}/u.test(line.text));
  if (!lines.length || lines.some(line => !line.notice)) return { lines };
  return { lines: [], notice: shortNotice(lines.map(line => line.text)) };
}

/** The blank cells of a vacation day that the operator marked as not served. A cell the school wrote in shows what it wrote. */
export function unservedCells(sections: readonly Pick<MenuSection, 'key' | 'items'>[], vacationClosed: Readonly<Record<string, boolean>>): string[] {
  return sections.flatMap(({ key, items }) => {
    const { lines, notice } = cellLines(items);
    return vacationClosed[key] && !lines.length && !notice ? [key] : [];
  });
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

const CLOSED_WORDS = /(휴무|미운영|휴일|연휴|휴관|휴업|방학|연수|입사|퇴사)/u;
/** One notice for every meal of the day, such as `조식, 중식, 석식이 모두 제공되지 않습니다`, written in a single cell. */
const WHOLE_DAY = /(모두|전체|하루|종일|조식.*중식.*석식)/u;
const HOLIDAY_WORDS = /(휴무|미운영|휴일|연휴|휴관|휴업|공휴|대체|선거|추석|설날|신정|기념일)/u;

/** Fixed cell order, so letters spelled one per cell read the same in Stories and weekly pages. */
const CELL_ORDER = ['western', 'ramen', 'snack', 'set-meal', 'breakfast', 'lunch', 'dinner'];

/** The text of a notice the school spelled across cells, one short piece per cell (`개|천|절`, `미|운|영`). */
function spelledAcross(sections: readonly Pick<MenuSection, 'key' | 'items'>[]): string | undefined {
  const filled = sections.map(section => ({ key: section.key, items: section.items.map(item => item.trim()).filter(Boolean) }))
    .filter(section => section.items.length);
  if (filled.length < 2 || !filled.every(section => section.items.length === 1 && [...section.items[0]!.replace(/\s+/gu, '')].length <= 4)) return undefined;
  // A cell that is a notice by itself closes only that cell: `미운영` beside `짜장면` is not one spelled notice.
  if (filled.some(section => CLOSED_WORDS.test(section.items[0]!))) return undefined;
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
 * the restaurant is open. On other days a closure notice spelled across cells is joined back into one notice,
 * and one that closes every meal speaks for the cells it left blank.
 */
export function dayClosure(date: string, sections: readonly Pick<MenuSection, 'key' | 'items'>[], holidays: Holidays): string | undefined {
  const items = sections.flatMap(section => section.items.map(item => item.trim()).filter(Boolean));
  const spelled = spelledAcross(sections);
  const holiday = holidays.get(date) ?? SCHOOL_CLOSURES[date.slice(5)];
  if (holiday) {
    // Short menu lines in every cell also look spelled, so the letters must say closure or name the day.
    const named = spelled !== undefined && (HOLIDAY_WORDS.test(spelled) || sharedLetters(spelled, holiday) >= 2);
    if (!items.length || named || items.every(item => CLOSURE_NOTICE.test(item) || namesHoliday(item, holiday))) return `${shortHolidayName(holiday)} 휴무`;
  }
  if (spelled && CLOSED_WORDS.test(spelled)) return [...spelled].length <= MAX_NAME + 3 ? spelled : '식당 휴무';
  const wholeDay = hasFood(sections) ? undefined : items.find(item => CLOSURE_NOTICE.test(item) && WHOLE_DAY.test(item));
  return wholeDay && closureWord(wholeDay);
}

/** Whether a restaurant is open that day, judged by its own menu: during a vacation only these days are posted. */
export function servesFood(date: string, sections: readonly Pick<MenuSection, 'key' | 'items'>[], holidays: Holidays): boolean {
  return dayClosure(date, sections, holidays) === undefined && hasFood(sections);
}
