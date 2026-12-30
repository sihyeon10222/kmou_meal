import { escapeHtml } from './escape-html.js';
import type { RestaurantInfo, SectionInfo } from '../../domain/restaurant-info.js';

const PIN = '<svg class="pin" viewBox="0 0 16 20" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M8 0a8 8 0 0 0-8 8c0 5.4 8 12 8 12s8-6.6 8-12a8 8 0 0 0-8-8Zm0 11a3 3 0 1 1 0-6 3 3 0 0 1 0 6Z"/></svg>';

/** Text of its own inside a pill, so a layout can centre it without moving the pill or its icon. */
export const pillText = (text: string) => `<span class="pill-text">${escapeHtml(text)}</span>`;

/**
 * A meal label with what extends it: the serving hours grow the pill and a note follows as a chip. The layout
 * removes what does not fit, the note first. `label` is the plain label element and is returned untouched when
 * there is nothing to add.
 */
export function extendedLabel(label: string, info: SectionInfo | undefined): string {
  if (!info?.hours && !info?.note) return label;
  const hours = info.hours ? `<span class="meal-hours">${escapeHtml(info.hours)}</span>` : '';
  const note = info.note ? `<span class="meal-chip meal-note">${pillText(info.note)}</span>` : '';
  return `<span class="meal-pill">${label}${hours}</span>${note}`;
}

/** The line under the title with what holds for the whole restaurant, and `status` markup after it, or nothing. The layout narrows a line that is too long, then leaves out the note's hours and at last the note. */
export function restaurantLine(info: RestaurantInfo | undefined, status = ''): string {
  if (!info?.hours && !info?.place && !info?.note && !status) return '';
  const place = info?.place ? `<span class="meal-chip meal-place">${PIN}${pillText(info.place)}</span>` : '';
  const hours = info?.hours ? `<span class="meal-chip">${pillText(info.hours)}</span>` : '';
  const note = info?.note ? `<span class="meal-chip meal-note">${pillText(info.note)}${info.noteHours ? `<span class="note-hours">${pillText(info.noteHours)}</span>` : ''}</span>` : '';
  return `<div class="restaurant-info">${place}${hours}${note}${status}</div>`;
}
