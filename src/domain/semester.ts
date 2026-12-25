import { addDays, validateDate } from './dates.js';

/** A semester day range, both ends included. `end` is the day before the vacation starts. */
export interface Term { start: string; end: string }
export type SemesterSource = 'official' | 'estimated';
export interface SemesterTerms { year: number; terms: [Term, Term]; source: SemesterSource }

/** One row of the school's academic calendar, without a year: the page lists one academic year. */
export interface CalendarEvent { month: number; day: number; title: string }
export interface AcademicCalendar { year: number; events: CalendarEvent[] }

const TERM_WEEKS = 16;
const iso = (year: number, month: number, day: number) =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const weekday = (date: string) => new Date(`${validateDate(date)}T12:00:00Z`).getUTCDay();
const isWeekday = (date: string) => weekday(date) !== 0 && weekday(date) !== 6;
const daysBetween = (from: string, to: string) =>
  (Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000;

function firstWeekday(date: string, holidays: readonly string[] = []): string {
  let day = date;
  while (!isWeekday(day) || holidays.includes(day)) day = addDays(day, 1);
  return day;
}

/**
 * The school's pattern, used when its calendar page cannot be read: semesters start on the first
 * weekday from March 2 and September 1 and last 16 weeks. When March 1 falls on a weekend, the next
 * Monday is a substitute holiday. 2025-1, 2026-1 and 2026-2 match the published calendars.
 */
export function estimatedTerms(year: number): [Term, Term] {
  const marchFirst = iso(year, 3, 1);
  const substitute = weekday(marchFirst) === 6 ? addDays(marchFirst, 2) : weekday(marchFirst) === 0 ? addDays(marchFirst, 1) : undefined;
  const term = (start: string): Term => ({ start, end: addDays(start, TERM_WEEKS * 7 - 1) });
  return [term(firstWeekday(iso(year, 3, 2), substitute ? [substitute] : [])), term(firstWeekday(iso(year, 9, 1)))];
}

const EVENTS = { spring: '제1학기개강', summer: '여름방학시작', fall: '제2학기개강', winter: '겨울방학시작' } as const;

/**
 * Reads both semesters from the published calendar. Returns undefined unless all four dates are
 * present and plausible, so a changed or garbled page falls back to the estimate.
 */
export function termsFromCalendar(calendar: AcademicCalendar): [Term, Term] | undefined {
  const { year } = calendar;
  if (!Number.isInteger(year) || year < 2000 || year > 2999) return undefined;
  const find = (title: string) => {
    const matches = calendar.events.filter(event => event.title.replace(/\s+/g, '') === title);
    if (matches.length !== 1) return undefined;
    const { month, day } = matches[0]!;
    try { return validateDate(iso(year, month, day)); } catch { return undefined; }
  };
  /** `from` and `to` bound the opening day as MM-DD. */
  const term = (startTitle: string, endTitle: string, from: string, to: string): Term | undefined => {
    const start = find(startTitle);
    const vacation = find(endTitle);
    if (!start || !vacation) return undefined;
    const opening = start.slice(5);
    const length = daysBetween(start, vacation);
    if (opening < from || opening > to || length < 12 * 7 || length > 18 * 7) return undefined;
    return { start, end: addDays(vacation, -1) };
  };
  const spring = term(EVENTS.spring, EVENTS.summer, '02-20', '03-15');
  const fall = term(EVENTS.fall, EVENTS.winter, '08-20', '09-15');
  return spring && fall ? [spring, fall] : undefined;
}

/** The semesters of the date's year: the school's own calendar when it covers that year. */
export function termsFor(date: string, official?: AcademicCalendar): SemesterTerms {
  const year = Number(validateDate(date).slice(0, 4));
  const terms = official?.year === year ? termsFromCalendar(official) : undefined;
  return terms ? { year, terms, source: 'official' } : { year, terms: estimatedTerms(year), source: 'estimated' };
}

export function inTerm(date: string, terms: readonly Term[]): boolean {
  validateDate(date);
  return terms.some(term => term.start <= date && date <= term.end);
}

/**
 * A weekly feed is posted, or replaced, when any of its weekdays is a semester day and that semester still
 * has days left after `today`. The vacation days of the first and last weeks then read `방학 휴무`, or show
 * the menus of restaurants that stay open. Without the second condition the last week kept being replaced
 * during the vacation, whenever a restaurant that stays open added a menu.
 */
export function weekInTerm(dates: readonly string[], terms: readonly Term[], today: string): boolean {
  validateDate(today);
  return terms.some(term => today < term.end && dates.some(date => isWeekday(date) && inTerm(date, [term])));
}

export function describeTerms({ terms, source }: SemesterTerms): string {
  const range = (term: Term) => `${term.start}~${term.end}`;
  return `학기 ${terms.map(range).join(', ')} (${source === 'official' ? '학사일정' : '추정: 3/2·9/1 이후 첫 평일 개강, 16주'})`;
}
