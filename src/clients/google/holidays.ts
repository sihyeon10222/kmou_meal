import { fetchMenuText } from '../kmou/transport.js';

/** Google's public Korean holiday calendar: no key, and it gains election days and one-off holidays as they are declared. */
const HOLIDAY_CALENDAR_URL = 'https://calendar.google.com/calendar/ical/ko.south_korea%23holiday%40group.v.calendar.google.com/public/basic.ics';

/**
 * Public holidays from the calendar's iCalendar text, by date. Observances in the same calendar
 * (Parents' Day, Arbor Day...) carry a description other than `공휴일` and are left out.
 */
export function parseHolidayIcs(text: string): Map<string, string> {
  // Folded lines continue with a leading space or tab.
  const unfolded = text.replace(/\r?\n[ \t]/g, '');
  const holidays = new Map<string, string>();
  for (const event of unfolded.split('BEGIN:VEVENT').slice(1)) {
    const field = (name: string) => new RegExp(`^${name}(?:;[^:\\r\\n]*)?:(.*)$`, 'm').exec(event)?.[1]?.trim();
    const start = field('DTSTART');
    const summary = field('SUMMARY');
    const description = field('DESCRIPTION') ?? '';
    const date = /^(\d{4})(\d{2})(\d{2})$/.exec(start ?? '');
    if (!date || !summary || !description.startsWith('공휴일')) continue;
    holidays.set(`${date[1]}-${date[2]}-${date[3]}`, summary.replace(/\\(.)/g, '$1'));
  }
  return holidays;
}

export async function fetchHolidayCalendar(): Promise<Map<string, string>> {
  const text = await fetchMenuText(HOLIDAY_CALENDAR_URL, { headers: { Accept: 'text/calendar' } }, '공휴일 달력 조회', { attempts: 3 });
  const holidays = parseHolidayIcs(text);
  if (!holidays.size) throw new Error('공휴일 달력에 공휴일이 없습니다.');
  return holidays;
}
