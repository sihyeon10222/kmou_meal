import type { WeeklyRange } from './weekly.js';

const seoulDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** A Date is an instant; this returns the calendar date of that instant in Korea. */
export function seoulDate(date: Date = new Date()): string {
  if (!Number.isFinite(date.getTime())) throw new Error('유효하지 않은 날짜입니다.');
  const parts = seoulDateFormatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function validateDate(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('날짜는 YYYY-MM-DD 형식이어야 합니다.');
  }
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error('존재하지 않는 날짜입니다.');
  }
  return date;
}

export function addDays(date: string, days: number): string {
  const value = new Date(`${validateDate(date)}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
export function isoWeek(date: string): string {
  const value = new Date(`${validateDate(date)}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + 4 - (value.getUTCDay() || 7));
  const year = value.getUTCFullYear();
  const start = new Date(`${year}-01-01T12:00:00Z`);
  const week = Math.ceil(((value.getTime() - start.getTime()) / 86400000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}
/** The Monday of the calendar week a day is in; a Sunday is its last day. */
export function mondayOf(date: string): string {
  return addDays(date, 1 - (new Date(`${validateDate(date)}T12:00:00Z`).getUTCDay() || 7));
}
const DAY_WORDS: Readonly<Record<string, number>> = { 그저께: -2, 어제: -1, 오늘: 0, 내일: 1, 모레: 2 };
/**
 * A day as a person types it: `1/5`, `1월 5일`, `2027-01-05` or `내일`. Without a year it is the one closest to today.
 * Undefined when it is no day, or not one from `from` to `to`.
 */
export function parseDay(text: string, today: string, from: string, to: string): string | undefined {
  const compact = text.replace(/\s+/gu, ''), days = Object.hasOwn(DAY_WORDS, compact) ? DAY_WORDS[compact] : undefined;
  const match = /^(?:(\d{4})[-./년])?(\d{1,2})[-./월](\d{1,2})[.일]?$/u.exec(compact);
  if (days === undefined && !match) return undefined;
  const on = (year: number) => {
    try { return validateDate(`${year}-${match![2]!.padStart(2, '0')}-${match![3]!.padStart(2, '0')}`); } catch { return undefined; }
  };
  const year = Number(today.slice(0, 4)), distance = (date: string) => Math.abs(Date.parse(date) - Date.parse(today));
  return (days !== undefined ? [addDays(today, days)] : match![1] ? [on(Number(match![1]))] : [year - 1, year, year + 1].map(on))
    .filter(date => date !== undefined && date >= from && date <= to).sort((a, b) => distance(a!) - distance(b!))[0];
}
/** Monday–Saturday use their calendar week; Sunday uses the following week. Explicit YYYY-Www overrides it. */
export function weeklyRange(baseDate = seoulDate(), targetWeek?: string): WeeklyRange {
  validateDate(baseDate);
  let monday: string;
  if (targetWeek) {
    const match = /^(\d{4})-W(\d{2})$/.exec(targetWeek);
    if (!match) throw new Error('대상 주차는 YYYY-Www 형식이어야 합니다.');
    const jan4 = `${match[1]}-01-04`;
    const weekday = new Date(`${jan4}T12:00:00Z`).getUTCDay() || 7;
    monday = addDays(jan4, 1 - weekday + (Number(match[2]) - 1) * 7);
    if (isoWeek(monday) !== targetWeek) throw new Error('존재하지 않는 ISO 주차입니다.');
  } else {
    // A Sunday counts with the day after it.
    monday = mondayOf(addDays(baseDate, 1));
  }
  return { monday, week: isoWeek(monday), dates: Array.from({ length: 7 }, (_, index) => addDays(monday, index)) };
}

/** `2027년 3월 15일` */
export function koreanDate(date: string): string {
  const [year, month, day] = validateDate(date).split('-').map(Number);
  return `${year}년 ${month}월 ${day}일`;
}

export function shortDate(date: string): string {
  validateDate(date);
  return `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
}
/** Three-letter English weekday, e.g. `Mon`, as printed on Story and feed images. */
export function englishWeekday(date: string): string {
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${validateDate(date)}T12:00:00Z`).getUTCDay()]!;
}
export function weekdayName(date: string): string {
  return ['일', '월', '화', '수', '목', '금', '토'][new Date(`${validateDate(date)}T12:00:00Z`).getUTCDay()]!;
}
