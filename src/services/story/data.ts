import { coopSections, mealSections, type DailyMenu, type CoopDailyMenu } from '../../domain/menu.js';
import type { StoryRenderData, StoryRequest } from '../../domain/story.js';

export function dormitoryStory(request: StoryRequest, menu: DailyMenu | null): StoryRenderData {
  return { request, sections: mealSections(menu).filter(section => request.scope === 'full' || section.key === request.scope) };
}

/** The snack bar's Story reads in another order than the school's page. */
const STORY_CORNERS = ['western', 'set-meal', 'ramen', 'snack'];

export function coopStory(request: StoryRequest, menu: CoopDailyMenu): StoryRenderData {
  const sections = coopSections(menu, request.restaurant === 'snack' ? 'snack' : 'teacher');
  return { request, sections: request.restaurant === 'snack' ? STORY_CORNERS.map(key => sections.find(section => section.key === key)!)
    : sections.filter(section => request.scope === 'full' || section.key === request.scope) };
}
