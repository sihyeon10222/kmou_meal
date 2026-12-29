import { createResidenceMenuFetcher } from '../../clients/kmou/residence.js';
import { fetchCoopDailyMenu } from '../../clients/kmou/coop.js';
import { mealSections, type MenuSection } from '../../domain/menu.js';
import { weeklyCaption } from './caption.js';
import { isPanorama, type WeeklyKind, type WeeklyRange, type WeeklyData, type WeeklyPage } from '../../domain/weekly.js';

export function createWeeklyFetcher(deps = {
  dormitory: createResidenceMenuFetcher('dorm'), badaro: createResidenceMenuFetcher('badaro'), coop: fetchCoopDailyMenu,
}) {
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
    if (isPanorama(kind)) return mealSections(await deps[kind](date));
    const menu = await coopMenu(date);
    if (kind === 'teacher') return mealSections(menu.staffRestaurant);
    return [
      { key: 'western', label: '양식코너', items: menu.snackCorner.western },
      { key: 'ramen', label: '라면코너', items: menu.snackCorner.ramen },
      { key: 'snack', label: '분식코너', items: menu.snackCorner.snack },
      { key: 'set-meal', label: '정식', items: menu.snackCorner.setMeal },
    ];
  };
  return async (kind: WeeklyKind, range: WeeklyRange): Promise<WeeklyData> => {
    const days: WeeklyPage['days'] = [];
    for (const date of range.dates.slice(0, isPanorama(kind) ? 7 : 5)) days.push({ date, sections: await daySections(kind, date) });
    return { kind, week: range.week, monday: range.monday, pages: [{ kind, days }], caption: weeklyCaption(kind) };
  };
}
