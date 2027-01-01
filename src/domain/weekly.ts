import type { MenuSection } from './menu.js';
import type { RestaurantInfo } from './restaurant-info.js';

/**
 * One feed post per restaurant, in posting order. The profile shows the newest post first, so this is the reverse of
 * the order readers see there: 기숙사, 승선생활관, 학식, 교직원식당, the order of the Stories.
 */
export const WEEKLY_KINDS = ['teacher', 'snack', 'badaro', 'dormitory'] as const;
export type WeeklyKind = typeof WEEKLY_KINDS[number];
/** The residences serve all seven days, so their table is a double-width panorama posted as two images; the others are one Monday–Friday image. */
export const isPanorama = (kind: WeeklyKind): kind is 'badaro' | 'dormitory' => kind === 'badaro' || kind === 'dormitory';
export interface WeeklyRange { monday: string; dates: string[]; week: string }
export interface WeeklyData {
  kind: WeeklyKind;
  week: string;
  monday: string;
  caption: string;
  /** A week without a semester weekday: posted only when the restaurant has a menu, and the caption says so. */
  vacation?: true;
  updatedOn?: string;
  /** Rendering-only differences from the last successful post; not stored in menu snapshots. */
  menuChanges?: { kind: WeeklyKind; date: string; section: string; indexes: number[] }[];
  /** Rendering-only: false leaves out the status under the title, and the change dots read as in an incomplete table. */
  completion?: false;
  /** Always the restaurant's one page; a list because success records store menus in this shape. */
  pages: WeeklyPage[];
}
export interface WeeklyPage {
  kind: WeeklyKind;
  /**
   * `closure`, `vacation` (a day outside the semesters), `unserved` (the keys of blank cells the restaurant does
   * not serve that day) and `edited` (the keys of cells the operator typed) are rendering-only, like `menuChanges`: derived from the date and the settings, and never
   * stored in menu snapshots.
   */
  days: { date: string; sections: MenuSection[]; closure?: string; vacation?: true; unserved?: Record<string, string>; edited?: string[] }[];
  /** Rendering-only as well: the place, serving hours and notes under the title and beside the meal labels. */
  info?: RestaurantInfo;
  /** Rendering-only: the operator's own name for the restaurant. */
  title?: string;
}

export interface WeeklyImages { images: string[]; master?: string }
