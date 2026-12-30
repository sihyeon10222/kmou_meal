import { escapeHtml } from '../common/escape-html.js';
import { markBlankSyllables, pageFontCss } from '../common/fallback-font.js';
import { extendedLabel, pillText, restaurantLine } from '../common/meal-label.js';
import { waveSvg } from '../common/wave.js';
import { englishWeekday, shortDate } from '../../domain/dates.js';
import { RESTAURANT_NAMES } from '../../domain/restaurants.js';
import { isPanorama, type WeeklyData, type WeeklyPage } from '../../domain/weekly.js';
import { isWeeklyPageComplete } from '../../domain/weekly-completion.js';
import { cellLines } from '../../domain/closure.js';
import { emptyMenuNotice, UNSERVED_MENU_NOTICE } from '../../domain/menu.js';

export interface WeeklyTemplateAssets { css: string; font: string; fallbackFont: string; design: string }

const dish = (text: string) => {
  const parts = [''];
  // The dish's last character gets its own box: a change dot hangs from it and must never wrap away.
  const end = (char: string) => `<span class="menu-end">${escapeHtml(char)}</span>`;
  let left = [...text].length;
  // Keep bracketed notes intact until layout measures minimum-size overflow;
  // only a top-level separator (+ * & /) offers an optional break before that fallback.
  for (const token of text.split(/(\([^()]*\)|\[[^\[\]]*\]|\{[^{}]*\})/u)) {
    if (/^(\([^()]*\)|\[[^\[\]]*\]|\{[^{}]*\})$/u.test(token)) {
      const chars = [...token];
      left -= chars.length;
      parts[parts.length - 1] += `<span class="no-break">${left ? escapeHtml(token) : escapeHtml(chars.slice(0, -1).join('')) + end(chars.at(-1)!)}</span>`;
    } else {
      for (const char of token) {
        if ('+*&/'.includes(char) && parts.at(-1)) parts.push('');
        parts[parts.length - 1] += --left ? escapeHtml(char) : end(char);
      }
    }
  }
  return parts.map(part => `<span class="menu-part">${part}</span>`).join('<wbr>');
};
const itemsHtml = (items: string[], blank: string, changed: number[] = []) => {
  const { lines, notice } = cellLines(items);
  if (!lines.length) return `<p class="empty">${escapeHtml(notice ?? blank)}</p>`;
  return lines.map(line => line.notice ? `<p class="notice">${escapeHtml(line.text)}</p>`
    : `<p${changed.includes(line.index) ? ' class="changed-menu"' : ''}>${dish(line.text)}</p>`).join('');
};
const CAUTION = '<svg viewBox="0 0 36 36" aria-hidden="true"><path d="M18 5.5 32 30H4Z" fill="currentColor" stroke="currentColor" stroke-width="6" stroke-linejoin="round"/><path d="M18 13v8.5" fill="none" stroke="#0e2a5c" stroke-width="3.8" stroke-linecap="round"/><circle cx="18" cy="27.3" r="2.3" fill="#0e2a5c"/></svg>';
const CHECK = '<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="18" fill="currentColor"/><path d="m10 18 5.5 5.5L26 12.5" fill="none" stroke="#fff" stroke-width="3.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
/**
 * How far the table is: `Pending` while meals are missing, `Complete`, or the day a repost completed it. It stands
 * under the title because Instagram draws `1/2` and the album icon over the top right of a post with several images.
 */
function statusHtml(complete: boolean, updatedOn?: string): string {
  if (!complete) return `<span class="meal-chip status pending">${CAUTION}${pillText('Pending')}</span>`;
  return `<span class="meal-chip status complete">${CHECK}${pillText(updatedOn ? `Updated ${shortDate(updatedOn)}` : 'Complete')}</span>`;
}

/** `complete` also colours the change dots; `showStatus` false leaves out only the status under the title. */
export function buildWeeklyHtml(data: WeeklyPage, assets: WeeklyTemplateAssets, updatedOn?: string, menuChanges?: WeeklyData['menuChanges'], complete = isWeeklyPageComplete(data), showStatus = true): string {
  const panorama = isPanorama(data.kind);
  const title = RESTAURANT_NAMES[data.kind];
  const days = data.days.map((day, index) => {
    const weekdayIndex = new Date(`${day.date}T12:00:00Z`).getUTCDay();
    const weekday = englishWeekday(day.date);
    return `<article class="day${weekdayIndex === 0 || weekdayIndex === 6 ? ' weekend' : ''}"><div class="day-title"><span class="weekday">${weekday}</span></div>${day.sections.map(section => {
      const changed = updatedOn ? menuChanges?.find(change => change.kind === data.kind && change.date === day.date && change.section === section.key)?.indexes : undefined;
      return `<section class="cell ${escapeHtml(section.key)}" aria-label="${escapeHtml(section.label)}">${index === 0 ? `<h2>${extendedLabel(`<span class="meal-label">${pillText(section.label)}</span>`, data.info?.sections[section.key])}</h2>` : ''}<div class="menu">${day.closure !== undefined ? itemsHtml([], day.closure) : itemsHtml(section.items, day.unserved?.includes(section.key) ? UNSERVED_MENU_NOTICE : emptyMenuNotice(day.sections, day.vacation), changed)}</div></section>`;
    }).join('')}</article>`;
  }).join('');
  const body = markBlankSyllables(`<main class="sheet ${data.kind} ${panorama ? 'panorama' : ''}" data-complete="${complete}" style="width:${panorama ? 2160 : 1080}px;--days:${data.days.length};--rows:${data.days[0]!.sections.length}"><div class="meal-surfaces" aria-hidden="true">${data.days[0]!.sections.map(section => `<div class="meal-surface ${escapeHtml(section.key)}">${waveSvg()}</div>`).join('')}</div><header><div class="heading-row"><h1>${title}</h1><div class="range">${shortDate(data.days[0]!.date)} ~ ${shortDate(data.days.at(-1)!.date)}</div></div></header>${restaurantLine(data.info, showStatus ? statusHtml(complete, updatedOn) : '')}<div class="calendar">${days}</div></main>`);
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><style>${pageFontCss(body, assets)} ${assets.design}\n${assets.css}</style><body>${body}</body></html>`;
}
