import { addDays, validateDate } from './dates.js';

/** Public holidays by date (YYYY-MM-DD), named as the Google Korean holiday calendar names them. */
export type Holidays = ReadonlyMap<string, string>;

const lunarFormat = new Intl.DateTimeFormat('ko-KR-u-ca-dangi', { timeZone: 'UTC', month: 'numeric', day: 'numeric' });

/** The solar date of a lunar month/day in a solar year. A leap month formats as "윤N", so it never matches. */
function lunarDate(year: number, month: number, day: number): string {
  for (let date = `${year}-01-01`; date.startsWith(String(year)); date = addDays(date, 1)) {
    const parts = lunarFormat.formatToParts(new Date(`${date}T00:00:00Z`));
    if (parts.find(part => part.type === 'month')?.value === String(month)
      && parts.find(part => part.type === 'day')?.value === String(day)) return date;
  }
  throw new Error(`${year}년 음력 ${month}/${day}을 찾을 수 없습니다.`);
}

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/**
 * The statutory holidays of a year, computed offline. The holiday calendar misses some (2021-02-11, 2024-09-16,
 * substitute days of later years), so both are combined; this alone stands in when the calendar cannot be read.
 * Election days and one-off holidays cannot be computed. Substitute holidays: Seollal and Chuseok move on a
 * Sunday or another holiday, the others (except New Year's Day and Memorial Day; Buddha's Birthday and
 * Christmas since 2023) on a weekend or another holiday, to the next weekday that is not a holiday. Two
 * holidays on one date earn one substitute day.
 */
export function computedHolidays(year: number): Map<string, string> {
  const fixed = (monthDay: string) => `${year}-${monthDay}`;
  const seollal = lunarDate(year, 1, 1);
  const chuseok = lunarDate(year, 8, 15);
  const events: { name: string; dates: string[]; substitute: 'none' | 'sunday' | 'weekend' }[] = [
    { name: '새해첫날', dates: [fixed('01-01')], substitute: 'none' },
    { name: '설날', dates: [addDays(seollal, -1), seollal, addDays(seollal, 1)], substitute: 'sunday' },
    { name: '삼일절', dates: [fixed('03-01')], substitute: 'weekend' },
    ...(year >= 2026 ? [{ name: '노동절', dates: [fixed('05-01')], substitute: 'weekend' as const }] : []),
    { name: '어린이날', dates: [fixed('05-05')], substitute: 'weekend' },
    { name: '부처님오신날', dates: [lunarDate(year, 4, 8)], substitute: year >= 2023 ? 'weekend' : 'none' },
    { name: '현충일', dates: [fixed('06-06')], substitute: 'none' },
    ...(year >= 2026 ? [{ name: '제헌절', dates: [fixed('07-17')], substitute: 'weekend' as const }] : []),
    { name: '광복절', dates: [fixed('08-15')], substitute: 'weekend' },
    { name: '추석', dates: [addDays(chuseok, -1), chuseok, addDays(chuseok, 1)], substitute: 'sunday' },
    { name: '개천절', dates: [fixed('10-03')], substitute: 'weekend' },
    { name: '한글날', dates: [fixed('10-09')], substitute: 'weekend' },
    { name: '크리스마스', dates: [fixed('12-25')], substitute: year >= 2023 ? 'weekend' : 'none' },
  ];
  const holidays = new Map<string, string>();
  const count = new Map<string, number>();
  for (const event of events) for (const date of event.dates) {
    if (!holidays.has(date)) holidays.set(date, event.name);
    count.set(date, (count.get(date) ?? 0) + 1);
  }
  const covered = new Set<string>();
  for (const event of [...events].sort((a, b) => a.dates[0]!.localeCompare(b.dates[0]!))) {
    if (event.substitute === 'none') continue;
    const needs = event.dates.some(date => (count.get(date)! > 1 && !covered.has(date))
      || (event.substitute === 'sunday' ? weekday(date) === 0 : weekday(date) === 0 || weekday(date) === 6));
    if (!needs) continue;
    for (const date of event.dates) if (count.get(date)! > 1) covered.add(date);
    let date = addDays(event.dates.at(-1)!, 1);
    while (weekday(date) === 0 || weekday(date) === 6 || holidays.has(date)) date = addDays(date, 1);
    holidays.set(date, `쉬는 날 ${event.name}`);
  }
  return holidays;
}

/** Computed holidays of the years the dates fall in. */
export function computedHolidaysFor(dates: readonly string[]): Map<string, string> {
  const years = new Set(dates.map(date => Number(validateDate(date).slice(0, 4))));
  return new Map([...years].flatMap(year => [...computedHolidays(year)]));
}
