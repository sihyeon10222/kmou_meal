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

/** Breakfast, lunch and dinner sections in display order; a missing menu yields empty sections. */
export function mealSections(menu: Pick<DailyMenu, 'breakfast' | 'lunch' | 'dinner'> | null | undefined): MenuSection[] {
  return [
    { key: 'breakfast', label: 'Breakfast', items: menu?.breakfast ?? [] },
    { key: 'lunch', label: 'Lunch', items: menu?.lunch ?? [] },
    { key: 'dinner', label: 'Dinner', items: menu?.dinner ?? [] },
  ];
}
