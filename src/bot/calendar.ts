import type { Button } from '../clients/telegram/client.js';
import { addDays, mondayOf } from '../domain/dates.js';
import { weekLabel } from '../domain/schedule.js';

/** What a calendar offers and where its buttons lead: `pick` a day or a Monday, `open` another month (`2026-12`). */
export interface Calendar { month: string; today: string; from: string; to: string; selected?: string; pick: (date: string) => string; open: (month: string) => string }

export const monthOf = (date: string) => date.slice(0, 7);
/** Reads the month a button carries, kept inside the range, so an old button still opens a calendar. */
export const asMonth = (text: string | undefined, { from, to, today }: Pick<Calendar, 'from' | 'to' | 'today'>): string => {
  if (!text || !/^\d{4}-(0[1-9]|1[0-2])$/.test(text)) return monthOf(today);
  return text < monthOf(from) ? monthOf(from) : text > monthOf(to) ? monthOf(to) : text;
};
const shift = (month: string, by: number) => monthOf(addDays(`${month}-15`, by * 30));
const lastDay = (month: string) => addDays(`${shift(month, 1)}-01`, -1);

/** Every button of a calendar does something Telegram accepts: one without a day of its own shows the same month again. */
function heading({ month, from, to, open }: Calendar): Button[] {
  const [year, number] = month.split('-'), arrow = (text: string, by: number): Button => {
    const next = shift(month, by), there = next >= monthOf(from) && next <= monthOf(to);
    return { text: there ? text : ' ', data: open(there ? next : month) };
  };
  return [arrow('◀', -1), { text: `${year}년 ${Number(number)}월`, data: open(month) }, arrow('▶', 1)];
}

export function dayCalendar(calendar: Calendar): Button[][] {
  const { month, today, from, to, selected, pick, open } = calendar, blank = (text = ' '): Button => ({ text, data: open(month) });
  const weeks: Button[][] = [];
  for (let monday = mondayOf(`${month}-01`); monday <= lastDay(month); monday = addDays(monday, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, index) => {
      const date = addDays(monday, index), day = String(Number(date.slice(8)));
      if (monthOf(date) !== month) return blank();
      return date < from || date > to ? blank('·') : { text: date === selected ? `✓${day}` : date === today ? '오늘' : day, data: pick(date) };
    }));
  }
  return [heading(calendar), ['월', '화', '수', '목', '금', '토', '일'].map(blank), ...weeks];
}

/** The weeks with a day in the month, by their Mondays. */
export function weekCalendar(calendar: Calendar): Button[][] {
  const { month, today, from, to, pick } = calendar, weeks: Button[] = [];
  for (let monday = mondayOf(`${month}-01`); monday <= lastDay(month); monday = addDays(monday, 7)) {
    if (addDays(monday, 6) >= from && monday <= to) weeks.push({ text: `${weekLabel(monday)}${monday === mondayOf(today) ? ' (이번 주)' : ''}`, data: pick(monday) });
  }
  return [heading(calendar), ...weeks.map(week => [week])];
}
