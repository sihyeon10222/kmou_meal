import { fetchAcademicCalendar } from '../clients/kmou/academic-calendar.js';
import { describeTerms, inTerm, termsFor, weekInTerm, type AcademicCalendar } from '../domain/semester.js';
import type { WeeklyRange } from '../domain/weekly.js';
import { safeError } from '../utils/safe-error.js';

/** Whether a real run may publish, and the semester dates behind that answer for the summary. */
export interface SemesterVerdict { inTerm: boolean; note: string }

/**
 * One read of the calendar page for a whole run: the semester check and the closure judgement both need it.
 * A failed read is not kept, so the second of them still tries again.
 */
export function sharedAcademicCalendar(fetchCalendar = fetchAcademicCalendar): typeof fetchAcademicCalendar {
  let calendar: ReturnType<typeof fetchAcademicCalendar> | undefined;
  return () => calendar ??= fetchCalendar().catch((error: unknown) => { calendar = undefined; throw error; });
}

/** Never rejects: an unreadable calendar page falls back to the estimated semesters. */
async function semesterTerms(date: string, fetchCalendar: () => Promise<AcademicCalendar | undefined>) {
  let calendar: AcademicCalendar | undefined;
  try {
    calendar = await fetchCalendar();
  } catch (error) {
    console.warn(`학사일정을 읽지 못해 학기를 추정합니다: ${safeError(error)}`);
  }
  return termsFor(date, calendar);
}

export async function storySemester(date: string, fetchCalendar = fetchAcademicCalendar): Promise<SemesterVerdict> {
  const semester = await semesterTerms(date, fetchCalendar);
  return { inTerm: inTerm(date, semester.terms), note: describeTerms(semester) };
}

/** `today` is the day of the run: once the semester is over, its last week is not touched again. */
export async function weeklySemester(range: WeeklyRange, today: string, fetchCalendar = fetchAcademicCalendar): Promise<SemesterVerdict> {
  // A week starting in late December is judged by the year most of its days belong to.
  const semester = await semesterTerms(range.dates[3]!, fetchCalendar);
  return { inTerm: weekInTerm(range.dates, semester.terms, today), note: describeTerms(semester) };
}
