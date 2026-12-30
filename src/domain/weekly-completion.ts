import { addDays, validateDate } from './dates.js';
import { isPanorama, type WeeklyPage } from './weekly.js';

/** A full calendar week includes elapsed meals, explicitly registered closures, holiday closures and cells that are not served. */
export function isWeeklyPageComplete(page: WeeklyPage, monday?: string): boolean {
  const first = page.days[0]?.date;
  if (!first) return false;
  const start = monday ?? addDays(first, 1 - (new Date(`${validateDate(first)}T12:00:00Z`).getUTCDay() || 7));
  const keys = page.kind === 'snack' ? ['western', 'ramen', 'snack', 'set-meal'] : ['breakfast', 'lunch', 'dinner'];
  const count = isPanorama(page.kind) ? 7 : 5;
  if (page.days.length !== count) return false;
  return Array.from({ length: count }, (_, index) => addDays(start, index)).every(date => {
    const days = page.days.filter(day => day.date === date);
    return days.length === 1 && (days[0]!.closure !== undefined || keys.every(key => {
      const sections = days[0]!.sections.filter(section => section.key === key);
      return sections.length === 1 && (sections[0]!.items.some(item => item.trim()) || days[0]!.unserved?.[key] !== undefined);
    }));
  });
}
