/**
 * What the operator decided about the picture of one dish, by its name: `hide` shows none, `food` says that an unknown
 * name is food, `main` puts it before every other dish of its meal, `as:<name>` shows the picture of another dish.
 */
export type DishRule = 'hide' | 'food' | 'main' | `as:${string}`;
export type DishRules = Readonly<Record<string, string>>;
export const MAX_DISH_NAME = 30, MAX_DISH_RULES = 200;

/** Spaces and symbols say nothing about which dish it is. */
export const dishKey = (text: string): string => text.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
/** A name as typed, trimmed; undefined when it cannot be one. */
export function normalizeDish(text: string): string | undefined {
  const name = text.normalize('NFC').replace(/\s+/gu, ' ').trim();
  return dishKey(name) && [...name].length <= MAX_DISH_NAME && !/[\p{Cc}:=]/u.test(name) ? name : undefined;
}
export const isDishRule = (value: unknown): value is DishRule =>
  value === 'hide' || value === 'food' || value === 'main' || (typeof value === 'string' && value.startsWith('as:') && normalizeDish(value.slice(3)) === value.slice(3));

const SEPARATORS = /[&*+/]|,(?![^(]*\))/u;
/** The lines pictures are chosen from, and which of them the operator named the main dish or food. */
export interface RuledMenu { items: string[]; main: string[]; food: string[] }
/** Applies the rules to a meal. A rule may name a whole line or one dish of it (`제육볶음&쌈채소`); what it hides or replaces is that dish only. */
export function applyDishRules(items: readonly string[], rules: DishRules): RuledMenu {
  const byKey = new Map(Object.entries(rules).map(([name, rule]) => [dishKey(name), rule]));
  const menu: RuledMenu = { items: [], main: [], food: [] };
  for (const item of items) {
    const whole = byKey.get(dishKey(item)), parts = item.split(SEPARATORS);
    const found = whole ? [whole] : parts.map(part => byKey.get(dishKey(part)) ?? byKey.get(dishKey(part.split('(')[0]!)));
    if (!found.some(rule => rule)) { menu.items.push(item); continue; }
    const shown = (whole ? [item] : parts).flatMap((part, index) => { const rule = found[index]; return rule === 'hide' ? [] : rule?.startsWith('as:') ? [rule.slice(3)] : [part.trim()]; }).join('&');
    if (!shown) continue;
    // Nothing of the line was taken out or replaced: it stays as the school wrote it.
    const text = found.some(rule => rule === 'hide' || rule?.startsWith('as:')) ? shown : item;
    menu.items.push(text);
    if (found.includes('main')) menu.main.push(text);
    if (found.some(rule => rule && rule !== 'hide')) menu.food.push(text);
  }
  return menu;
}
