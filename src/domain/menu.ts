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

/** A blank cell beside other registered meals of the same day. */
export const EMPTY_MENU_NOTICE = '등록된 식단 없음';
/** Every meal of the day is blank: the school has not entered that day yet, so say so instead of implying no service. */
export const UNREGISTERED_MENU_NOTICE = '학교 업데이트 전';

/** The notice for the blank cells of one restaurant's day. */
export function emptyMenuNotice(sections: Pick<MenuSection, 'items'>[]): string {
  return sections.some(section => section.items.some(item => item.trim())) ? EMPTY_MENU_NOTICE : UNREGISTERED_MENU_NOTICE;
}

/** Breakfast, lunch and dinner sections in display order; a missing menu yields empty sections. */
export function mealSections(menu: Pick<DailyMenu, 'breakfast' | 'lunch' | 'dinner'> | null | undefined): MenuSection[] {
  return [
    { key: 'breakfast', label: 'Breakfast', items: menu?.breakfast ?? [] },
    { key: 'lunch', label: 'Lunch', items: menu?.lunch ?? [] },
    { key: 'dinner', label: 'Dinner', items: menu?.dinner ?? [] },
  ];
}
