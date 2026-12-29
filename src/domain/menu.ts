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
}

export interface MenuSection { key: string; label: string; items: string[] }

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
