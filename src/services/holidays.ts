import { fetchHolidayCalendar } from '../clients/google/holidays.js';
import { fetchAcademicCalendar } from '../clients/kmou/academic-calendar.js';
import { computedHolidaysFor, type Holidays } from '../domain/holidays.js';
import { describeTerms, termsFor, type AcademicCalendar, type Term } from '../domain/semester.js';
import { safeError } from '../utils/safe-error.js';

/**
 * The days a run judges blank menus by: holidays, and the semesters outside which a restaurant without a
 * menu is closed rather than late. `semester` describes those semesters for the summary, and `note` tells
 * it when the holidays came from the offline computation.
 */
export interface HolidayLookup { holidays: Holidays; terms?: readonly Term[]; semester?: string; note?: string }

/**
 * Never rejects. The calendar is read once per run and combined with the computed holidays, since each
 * misses days the other has; the calendar's name wins on a shared date. When the calendar cannot be read,
 * the computed holidays stand in alone (without election days or one-off holidays) and the note says so.
 * The semesters come from the school's academic calendar, or its usual pattern when that page cannot be read.
 */
export async function holidaysFor(dates: readonly string[], fetchCalendar = fetchHolidayCalendar,
  fetchAcademic: () => Promise<AcademicCalendar | undefined> = fetchAcademicCalendar): Promise<HolidayLookup> {
  const computed = computedHolidaysFor(dates);
  const [calendar, academic] = await Promise.all([
    fetchCalendar().then(holidays => ({ holidays }), (error: unknown) => ({ error })),
    fetchAcademic().catch((error: unknown) => {
      console.warn(`학사일정을 읽지 못해 학기를 추정합니다: ${safeError(error)}`);
      return undefined;
    }),
  ]);
  // A week in late December reaches into the next year, which has semesters of its own.
  const years = [...new Set(dates.map(date => date.slice(0, 4)))];
  const semesters = years.map(year => termsFor(`${year}-01-01`, academic));
  const terms = semesters.flatMap(semester => semester.terms);
  const semester = semesters.map(describeTerms).join(' / ');
  if ('holidays' in calendar) return { holidays: new Map([...computed, ...calendar.holidays]), terms, semester };
  const note = `공휴일 달력을 읽지 못해 계산한 공휴일을 씁니다(선거일·임시공휴일 제외): ${safeError(calendar.error)}`;
  console.warn(note);
  return { holidays: computed, terms, semester, note };
}
