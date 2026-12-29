import type { AcademicCalendar, CalendarEvent } from '../../domain/semester.js';
import { childElements, elementsBelow, parseHtml, textOf } from '../../utils/html.js';
import { fetchMenuText } from './transport.js';

const CALENDAR_URL = 'https://www.kmou.ac.kr/onestop/cm/cntnts/cntntsView.do?mi=74&cntntsId=1755';

/**
 * Reads the 일정|내용 tables of the school's academic calendar page. Returns undefined when the page
 * no longer has them, so callers fall back to the estimated semesters.
 */
export function parseAcademicCalendar(html: string): AcademicCalendar | undefined {
  const events: CalendarEvent[] = [];
  let firstYear: number | undefined;
  const tables = elementsBelow(parseHtml(html), 'table').filter(table => elementsBelow(table, 'th').map(th => textOf(th).replace(/\s+/g, '')).join('|') === '일정|내용');
  // A table inside another one that matches as well holds the same rows.
  for (const row of new Set(tables.flatMap(table => elementsBelow(table, 'tr')))) {
    const cells = childElements(row, 'td').map(cell => textOf(cell));
    if (cells.length !== 2) continue;
    // A range such as "12. 24.(목) ~ ’27. 1. 14.(목)" starts on its first date.
    const when = cells[0]!.split('~')[0]!.trim();
    const match = /^(?:[‘’'`]?(\d{2})\.\s*)?(\d{1,2})\.\s*(\d{1,2})\./.exec(when);
    if (!match) continue;
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    if (match[1] && firstYear === undefined) firstYear = 2000 + Number(match[1]);
    events.push({ month, day, title: cells[1]!.replace(/\s+/g, ' ').trim() });
  }
  // The page covers one academic year, which opens with its entrance ceremony.
  const ceremonies = events.flatMap(event => /^(\d{4})학년도 입학식$/.exec(event.title)?.[1] ?? []).map(Number);
  const year = firstYear ?? (ceremonies.length ? Math.min(...ceremonies) : undefined);
  return year === undefined || !events.length ? undefined : { year, events };
}

/** The page answers HTTP 404 with its normal body, so the status alone says nothing. */
export async function fetchAcademicCalendar(): Promise<AcademicCalendar | undefined> {
  const html = await fetchMenuText(CALENDAR_URL, { headers: { Accept: 'text/html' } }, 'KMOU 학사일정 조회',
    { attempts: 3, acceptStatus: [404] });
  return parseAcademicCalendar(html);
}
