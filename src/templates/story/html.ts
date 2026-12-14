import { escapeHtml } from '../common/escape-html.js';
import { waveSvg } from '../common/wave.js';
import { englishWeekday, shortDate } from '../../domain/dates.js';
import { RESTAURANT_NAMES } from '../../domain/restaurants.js';
import { emptyMenuNotice, type MenuSection } from '../../domain/menu.js';
import type { StoryRenderData } from '../../domain/story.js';

export interface StoryTemplateAssets { template: string; css: string; font: string }

function sectionHtml(section: MenuSection, notice: string): string {
  // Keep each menu name intact; only additions starting with '+' may move to a new line.
  const dishHtml = (item: string) => item.split(/(?=\+)/u)
    .map(part => `<span class="dish-part">${escapeHtml(part)}</span>`).join('<wbr>');
  const items = section.items.length
    ? section.items.map(item => `<p class="dish">${dishHtml(item)}</p>`).join('')
    : `<p class="dish empty">${escapeHtml(notice)}</p>`;
  return `<section class="meal ${escapeHtml(section.key)}" aria-label="${escapeHtml(section.label)}">${waveSvg()}<div class="meal-heading"><h2 class="meal-label">${escapeHtml(section.label)}</h2></div><div class="menu">${items}</div></section>`;
}

export function buildStoryHtml(data: StoryRenderData, assets: StoryTemplateAssets, layout: string): string {
  const { request, sections, closure } = data;
  const replacements: Record<string, string> = {
    FONT: assets.font,
    CSS: `${assets.css}\n${layout}`,
    CLASSES: `${request.restaurant === 'badaro' ? 'badaro dormitory' : request.restaurant} ${request.scope}`,
    DATE: escapeHtml(`${shortDate(request.targetDate)}(${englishWeekday(request.targetDate)})`),
    TITLE: RESTAURANT_NAMES[request.restaurant],
    SECTIONS: sections.map(section => closure !== undefined ? sectionHtml({ ...section, items: [] }, closure)
      : sectionHtml(section, emptyMenuNotice(sections))).join(''),
  };
  return assets.template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => replacements[key] ?? '');
}

