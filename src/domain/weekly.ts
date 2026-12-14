import type { MenuSection } from './menu.js';

export const WEEKLY_KINDS = ['badaro', 'combined', 'dormitory'] as const;
export type WeeklyKind = typeof WEEKLY_KINDS[number];
export type WeeklyPageKind = 'snack' | 'teacher' | 'badaro' | 'dormitory';
/** Derived display state; never written into menu snapshots. */
export type WeeklyCompletion = Partial<Record<WeeklyPageKind, boolean>>;
export interface WeeklyRange { monday: string; dates: string[]; week: string }
export interface WeeklyData {
  kind: WeeklyKind;
  week: string;
  monday: string;
  caption: string;
  updatedOn?: string;
  /** Rendering-only restaurant differences from the last successful post. */
  updatedKinds?: WeeklyPageKind[];
  /** Rendering-only differences from the last successful post; not stored in menu snapshots. */
  menuChanges?: { kind: WeeklyPageKind; date: string; section: string; indexes: number[] }[];
  pages: WeeklyPage[];
}
export interface WeeklyPage {
  kind: WeeklyPageKind;
  /** `closure` is rendering-only, like `menuChanges`: derived from the date and never stored in menu snapshots. */
  days: { date: string; sections: MenuSection[]; closure?: string }[];
}

export interface WeeklyImages { images: string[]; master?: string }
