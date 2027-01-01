export interface DailyMenu {
  date: string;
  breakfast: string[];
  lunch: string[];
  dinner: string[];
}

export interface CoopDailyMenu {
  date: string;
  snackCorner: { western: string[]; ramen: string[]; snack: string[]; setMeal: string[] };
  staffRestaurant: { breakfast: string[]; lunch: string[]; dinner: string[] };
  /** What the school calls a corner now, where that is not the name the images use by default. */
  corners?: Partial<Record<Corner, string>>;
  /** Why one of the page's two tables could not be read. The other restaurant still has its menu. */
  unread?: { snackCorner?: string; staffRestaurant?: string };
  /** What the operator should look at although the menu could be read. */
  notes?: MenuNote[];
}
export type Corner = keyof CoopDailyMenu['snackCorner'];
/** `key` names the matter for good, so it is told once. */
export interface MenuNote { key: string; text: string }

export interface MenuSection { key: string; label: string; items: string[] }

/** The snack bar's corners in the order of the school's page, by the key their cells have everywhere else. */
export const CORNERS: readonly { corner: Corner; key: string; label: string }[] = [
  { corner: 'western', key: 'western', label: '양식코너' }, { corner: 'ramen', key: 'ramen', label: '라면코너' },
  { corner: 'snack', key: 'snack', label: '분식코너' }, { corner: 'setMeal', key: 'set-meal', label: '정식' },
];
/** The sections of one of the two restaurants on the coop's page; an error when its table could not be read. */
export function coopSections(menu: CoopDailyMenu, restaurant: 'snack' | 'teacher'): MenuSection[] {
  const trouble = menu.unread?.[restaurant === 'snack' ? 'snackCorner' : 'staffRestaurant'];
  if (trouble) throw new Error(trouble);
  return restaurant === 'teacher' ? mealSections(menu.staffRestaurant)
    : CORNERS.map(({ corner, key, label }) => ({ key, label: menu.corners?.[corner] ?? label, items: menu.snackCorner[corner] }));
}

/** A blank cell beside other registered meals of the same day, or any blank cell of a vacation day. */
export const EMPTY_MENU_NOTICE = '등록된 식단 없음';
/** Every meal of the day is blank: the school has not entered that day yet, so say so instead of implying no service. */
export const UNREGISTERED_MENU_NOTICE = '학교 업데이트 전';
/** A blank cell the operator knows is not served, so no reader waits for its menu. */
export const UNSERVED_MENU_NOTICE = '미운영';

/**
 * The notice for the blank cells of one restaurant's day. On a vacation day a blank menu may mean a closed
 * restaurant as well as a late one, so it never promises an update.
 */
export function emptyMenuNotice(sections: Pick<MenuSection, 'items'>[], vacation = false): string {
  return vacation || sections.some(section => section.items.some(item => item.trim())) ? EMPTY_MENU_NOTICE : UNREGISTERED_MENU_NOTICE;
}

/** Breakfast, lunch and dinner sections in display order; a missing menu yields empty sections. */
export function mealSections(menu: Pick<DailyMenu, 'breakfast' | 'lunch' | 'dinner'> | null | undefined): MenuSection[] {
  return [
    { key: 'breakfast', label: 'Breakfast', items: menu?.breakfast ?? [] },
    { key: 'lunch', label: 'Lunch', items: menu?.lunch ?? [] },
    { key: 'dinner', label: 'Dinner', items: menu?.dinner ?? [] },
  ];
}
