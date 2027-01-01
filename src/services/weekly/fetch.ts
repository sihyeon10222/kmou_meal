import { createResidenceMenuFetcher } from '../../clients/kmou/residence.js';
import { fetchCoopDailyMenu } from '../../clients/kmou/coop.js';
import { coopSections, mealSections, type MenuSection } from '../../domain/menu.js';
import { weeklyCaption } from './caption.js';
import { coversDay, editSections, type MenuEdits } from '../../domain/menu-edits.js';
import { isPanorama, type WeeklyKind, type WeeklyRange, type WeeklyData, type WeeklyPage } from '../../domain/weekly.js';

export function createWeeklyFetcher(deps = {
  dormitory: createResidenceMenuFetcher('dorm'), badaro: createResidenceMenuFetcher('badaro'), coop: fetchCoopDailyMenu,
}, edits?: MenuEdits) {
  /** One school page holds a day of both the snack corner and the staff restaurant, so the two feeds share its response. */
  const coop = new Map<string, ReturnType<typeof fetchCoopDailyMenu>>();
  const coopMenu = (date: string) => {
    let pending = coop.get(date);
    if (!pending) {
      pending = deps.coop(date).catch(error => { coop.delete(date); throw error; });
      coop.set(date, pending);
    }
    return pending;
  };
  const daySections = async (kind: WeeklyKind, date: string): Promise<MenuSection[]> => {
    // A day the operator typed whole does not depend on the school's site.
    if (coversDay(edits, kind, date)) return isPanorama(kind) ? mealSections(null) : coopSections({ date, snackCorner: { western: [], ramen: [], snack: [], setMeal: [] }, staffRestaurant: { breakfast: [], lunch: [], dinner: [] } }, kind);
    if (isPanorama(kind)) return mealSections(await deps[kind](date));
    return coopSections(await coopMenu(date), kind);
  };
  return async (kind: WeeklyKind, range: WeeklyRange): Promise<WeeklyData> => {
    const days: WeeklyPage['days'] = [];
    for (const date of range.dates.slice(0, isPanorama(kind) ? 7 : 5)) {
      const { sections, edited } = editSections(await daySections(kind, date), edits, kind, date);
      days.push({ date, sections, ...(edited.length ? { edited } : {}) });
    }
    return { kind, week: range.week, monday: range.monday, pages: [{ kind, days }], caption: weeklyCaption(kind) };
  };
}
