import { escapeHtml } from '../common/escape-html.js';
import { needsFallbackFont } from '../common/fallback-font.js';
import { waveSvg } from '../common/wave.js';
import { englishWeekday, shortDate, weekdayName } from '../../domain/dates.js';
import { RESTAURANT_NAMES } from '../../domain/restaurants.js';
import type { WeeklyCompletion, WeeklyData, WeeklyPage } from '../../domain/weekly.js';
import { isWeeklyPageComplete } from '../../domain/weekly-completion.js';
import { emptyMenuNotice } from '../../domain/menu.js';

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
const itemsHtml = (items: string[], notice: string, changed: number[] = []) => {
  const visible = items.map((item, index) => ({ item, index })).filter(({ item }) => item.trim());
  return visible.length ? visible.map(({ item, index }) => `<p${changed.includes(index) ? ' class="changed-menu"' : ''}>${dish(item)}</p>`).join('') : `<p class="empty">${escapeHtml(notice)}</p>`;
};
export function buildWeeklyHtml(data: WeeklyPage, assets: WeeklyTemplateAssets, updatedOn?: string, menuChanges?: WeeklyData['menuChanges'], updatedKinds?: WeeklyData['updatedKinds'], completion?: WeeklyCompletion): string {
  const panorama = data.kind === 'dormitory' || data.kind === 'badaro';
  const title = RESTAURANT_NAMES[data.kind];
  const complete = completion?.[data.kind] ?? isWeeklyPageComplete(data);
  const combinedKinds = !panorama ? (['snack', 'teacher'] as const).filter(kind => updatedKinds?.includes(kind)) : [];
  const state = (kind: 'snack' | 'teacher') => completion?.[kind] ?? (kind === data.kind && complete);
  const name = (kind: 'snack' | 'teacher') => RESTAURANT_NAMES[kind];
  const status = (done: boolean) => `식단표 ${done ? '완성됨' : '업데이트됨'}`;
  const noticeComplete = combinedKinds.length ? combinedKinds.every(state) : complete;
  const fragment = (names: string, done: boolean) => `<span class="notice-status" data-complete="${done}">${escapeHtml(`${names}${names ? ' ' : ''}${status(done)}`)}</span>`;
  const notice = !combinedKinds.length ? fragment('', complete)
    : combinedKinds.every(kind => state(kind) === noticeComplete) ? fragment(combinedKinds.map(name).join('&'), noticeComplete)
    : combinedKinds.map(kind => fragment(name(kind), state(kind))).join(' · ');
  const check = complete ? '<svg class="completion-check" viewBox="0 0 36 36" role="img" aria-label="식단표 완성"><circle cx="18" cy="18" r="18" fill="currentColor"/><path d="m10 18 5.5 5.5L26 12.5" fill="none" stroke="#fff" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '';
  const days = data.days.map((day, index) => {
    const weekdayIndex = new Date(`${day.date}T12:00:00Z`).getUTCDay();
    const weekday = englishWeekday(day.date);
    return `<article class="day${weekdayIndex === 0 || weekdayIndex === 6 ? ' weekend' : ''}"><div class="day-title"><span class="weekday">${weekday}</span></div>${day.sections.map(section => {
      const changed = updatedOn ? menuChanges?.find(change => change.kind === data.kind && change.date === day.date && change.section === section.key)?.indexes : undefined;
      return `<section class="cell ${escapeHtml(section.key)}" aria-label="${escapeHtml(section.label)}">${index === 0 ? `<h2><span class="meal-label">${escapeHtml(section.label)}</span></h2>` : ''}<div class="menu">${day.closure !== undefined ? itemsHtml([], day.closure) : itemsHtml(section.items, emptyMenuNotice(day.sections), changed)}</div></section>`;
    }).join('')}</article>`;
  }).join('');
  const body = `<main class="sheet ${data.kind} ${panorama ? 'panorama' : ''}" data-complete="${complete}" style="width:${panorama ? 2160 : 1080}px;--days:${data.days.length};--rows:${data.days[0]!.sections.length}"><div class="meal-surfaces" aria-hidden="true">${data.days[0]!.sections.map(section => `<div class="meal-surface ${escapeHtml(section.key)}">${waveSvg()}</div>`).join('')}</div><header><div class="heading-row"><h1>${title}</h1><div class="date-group"><div class="range">${shortDate(data.days[0]!.date)} ~ ${shortDate(data.days.at(-1)!.date)}</div>${check}</div></div>${updatedOn ? `<div class="update-notice" data-complete="${noticeComplete}">${shortDate(updatedOn)}(${weekdayName(updatedOn)})에 ${notice}</div>` : ''}</header><div class="calendar">${days}</div></main>`;
  const font = needsFallbackFont(body) ? assets.font + assets.fallbackFont : assets.font;
  return `<!doctype html><html lang="ko"><meta charset="utf-8"><style>${font} ${assets.design}\n${assets.css}</style><body>${body}</body></html>`;
}
