import { escapeHtml } from '../common/escape-html.js';
import { markBlankSyllables, pageFontCss } from '../common/fallback-font.js';
import { extendedLabel, restaurantLine } from '../common/meal-label.js';
import { waveSvg } from '../common/wave.js';
import { englishWeekday, shortDate } from '../../domain/dates.js';
import { RESTAURANT_NAMES } from '../../domain/restaurants.js';
import { cellLines } from '../../domain/closure.js';
import { emptyMenuNotice, UNSERVED_MENU_NOTICE, type MenuSection } from '../../domain/menu.js';
import type { StoryRenderData } from '../../domain/story.js';

export interface StoryTemplateAssets { template: string; css: string; font: string; fallbackFont: string }

function sectionHtml(section: MenuSection, notice: string, label: (plain: string) => string): string {
  // Keep each menu name intact; only additions starting with '+' may move to a new line.
  const dishHtml = (item: string) => item.split(/(?=\+)/u)
    .map(part => `<span class="dish-part">${escapeHtml(part)}</span>`).join('<wbr>');
  const cell = cellLines(section.items);
  const items = cell.lines.length
    ? cell.lines.map(line => line.notice ? `<p class="dish notice">${escapeHtml(line.text)}</p>` : `<p class="dish">${dishHtml(line.text)}</p>`).join('')
    : `<p class="dish empty">${escapeHtml(cell.notice ?? notice)}</p>`;
  return `<section class="meal ${escapeHtml(section.key)}" aria-label="${escapeHtml(section.label)}">${waveSvg()}<div class="meal-heading">${label(`<h2 class="meal-label">${escapeHtml(section.label)}</h2>`)}</div><div class="menu">${items}</div></section>`;
}

export function buildStoryHtml(data: StoryRenderData, assets: StoryTemplateAssets, layout: string): string {
  const { request, sections, closure, unserved, info } = data;
  const text: Record<string, string> = {
    CLASSES: `${request.restaurant === 'badaro' ? 'badaro dormitory' : request.restaurant} ${request.scope}`,
    DATE: escapeHtml(`${shortDate(request.targetDate)}(${englishWeekday(request.targetDate)})`),
    TITLE: RESTAURANT_NAMES[request.restaurant],
    INFO: restaurantLine(info),
    SECTIONS: markBlankSyllables(sections.map(section => {
      const label = (plain: string) => extendedLabel(plain, info?.sections[section.key]);
      return closure !== undefined ? sectionHtml({ ...section, items: [] }, closure, label)
        : sectionHtml(section, unserved?.includes(section.key) ? UNSERVED_MENU_NOTICE : emptyMenuNotice(sections), label);
    }).join('')),
  };
  const replacements: Record<string, string> = {
    ...text,
    FONT: pageFontCss(Object.values(text).join(''), assets),
    CSS: `${assets.css}\n${layout}`,
  };
  return assets.template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => replacements[key] ?? '');
}

