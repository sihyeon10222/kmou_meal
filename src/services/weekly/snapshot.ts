import { createHash } from 'node:crypto';
import { weeklyCaption } from './caption.js';
import type { WeeklyData, WeeklyPage } from '../../domain/weekly.js';
import { dayClosure, hasFood, servesFood } from '../../domain/closure.js';
import type { Holidays } from '../../domain/holidays.js';
import { inTerm, type Term } from '../../domain/semester.js';
import { restaurantInfo, titleOn, unservedNotices, type InfoCalendar } from '../../domain/restaurant-info.js';
import type { Settings } from '../../domain/settings.js';

/** Readers cannot see whitespace differences, so menu comparisons ignore them. */
const normalizeItem = (item: string) => item.replace(/\s+/gu, ' ').trim();

/** Whether the restaurant serves food on some day of the week. In a vacation the closed ones stay blank for weeks. */
export function servesInWeek(data: WeeklyData, holidays: Holidays): boolean {
  return data.pages.some(page => page.days.some(day => servesFood(day.date, day.sections, holidays)));
}

/** Marks the closed days, the vacation days and the unserved cells for rendering; the menus themselves stay as fetched. */
export function withClosures(data: WeeklyData, holidays: Holidays, terms?: readonly Term[], settings?: Settings): WeeklyData {
  return { ...data, pages: data.pages.map(page => ({ ...page, days: page.days.map(({ closure: _closure, vacation: _vacation, unserved: _unserved, ...day }) => {
    const closure = dayClosure(day.date, day.sections, holidays);
    if (closure) return { ...day, closure };
    const unserved = settings && unservedNotices(page.kind, day.date, day.sections, settings, { holidays, ...(terms ? { terms } : {}) });
    return { ...day, ...(terms?.length && !inTerm(day.date, terms) ? { vacation: true as const } : {}), ...(unserved ? { unserved } : {}) };
  }) })) };
}

/** Adds the place, hours and notes under the title and beside the meal labels. Runs after `withClosures`, whose closed days show none. */
export function withInfo(data: WeeklyData, settings: Settings, calendar: InfoCalendar): WeeklyData {
  return { ...data, pages: data.pages.map(({ info: _info, ...page }) => {
    const info = restaurantInfo(page.kind, page.days, settings, calendar), title = titleOn(settings, page.kind, data.monday);
    return { ...page, ...(info ? { info } : {}), ...(title ? { title } : {}) };
  }) };
}

/** What a success record keeps of the posted pages: the menus only, without rendering state. */
export function menuSnapshot(pages: WeeklyPage[]): WeeklyPage[] {
  return pages.map(page => ({ kind: page.kind, days: page.days.map(day => ({ date: day.date, sections: structuredClone(day.sections) })) }));
}

/** Compare what readers see, ignoring whitespace-only changes in source text. */
export function weeklyMenuHash(data: WeeklyData): string {
  const visible = data.pages.map(page => ({
    kind: page.kind,
    days: page.days.map(day => ({
      date: day.date,
      sections: day.sections.map(section => ({
        key: section.key,
        items: section.items.map(normalizeItem).filter(Boolean),
      })),
    })),
  }));
  return createHash('sha256').update(JSON.stringify({ week: data.week, kind: data.kind, pages: visible })).digest('hex');
}

/**
 * Only an empty future meal becoming available warrants an automatic post. With `holidays`, given for a
 * vacation week, the addition must be food: a closed restaurant's `미운영` is no reason to post.
 */
export function hasFutureAddition(data: WeeklyData, previous: WeeklyPage[], today: string, holidays?: Holidays): boolean {
  return data.pages.some(page => page.days.some(day => day.date > today && day.sections.some(section => {
    const old = previous.find(p => p.kind === page.kind)?.days.find(d => d.date === day.date)
      ?.sections.find(s => s.key === section.key);
    if (holidays && !(hasFood([section]) && servesFood(day.date, day.sections, holidays))) return false;
    return section.items.some(item => item.trim()) && !old?.items.some(item => item.trim());
  })));
}

/** Retain registered past meals; only empty past cells may receive late menus. */
function preservePastMenus(pages: WeeklyPage[], previous: WeeklyPage[], today: string): void {
  for (const savedPage of previous) {
    const pastDays = savedPage.days.filter(day => day.date < today && day.sections.some(section => section.items.some(item => item.trim())));
    if (!pastDays.length) continue;
    const page = pages.find(candidate => candidate.kind === savedPage.kind);
    if (!page) continue;
    for (const savedDay of pastDays) {
      let day = page.days.find(candidate => candidate.date === savedDay.date);
      if (!day) {
        day = structuredClone(savedDay);
        page.days.push(day);
      }
      for (const savedSection of savedDay.sections) {
        // What the operator typed since corrects what was posted.
        if (!savedSection.items.some(item => item.trim()) || day.edited?.includes(savedSection.key)) continue;
        const section = day.sections.find(candidate => candidate.key === savedSection.key);
        if (section) section.items = structuredClone(savedSection.items);
        else day.sections.push(structuredClone(savedSection));
      }
    }
    page.days.sort((left, right) => left.date.localeCompare(right.date));
  }
}

/** Prepare the actual reposted week before comparing it with the last successful post. */
export function prepareWeekly(data: WeeklyData, previous: WeeklyPage[] | undefined, today: string, replacement: boolean): WeeklyData {
  const prepared = structuredClone(data);
  delete prepared.updatedOn;
  delete prepared.menuChanges;
  if (replacement) prepared.updatedOn = today;
  if (replacement && previous) {
    preservePastMenus(prepared.pages, previous, today);
    const changes: NonNullable<WeeklyData['menuChanges']> = [];
    for (const page of prepared.pages) for (const day of page.days) {
      for (const section of day.sections) {
        const old = previous.find(candidate => candidate.kind === page.kind)?.days.find(candidate => candidate.date === day.date)
          ?.sections.find(candidate => candidate.key === section.key);
        const remaining = new Map<string, number>();
        for (const item of old?.items ?? []) {
          const key = normalizeItem(item);
          remaining.set(key, (remaining.get(key) ?? 0) + 1);
        }
        const indexes: number[] = [];
        section.items.forEach((item, index) => {
          const key = normalizeItem(item);
          if (!key) return;
          const count = remaining.get(key) ?? 0;
          if (count) remaining.set(key, count - 1);
          else indexes.push(index);
        });
        if (indexes.length) changes.push({ kind: page.kind, date: day.date, section: section.key, indexes });
      }
    }
    if (changes.length) prepared.menuChanges = changes;
  }
  prepared.caption = weeklyCaption(prepared.kind, prepared.updatedOn, prepared.vacation);
  return prepared;
}
