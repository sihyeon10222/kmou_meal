import { mealSections, type DailyMenu, type CoopDailyMenu } from '../../domain/menu.js';
import type { StoryRenderData, StoryRequest } from '../../domain/story.js';

export function dormitoryStory(request: StoryRequest, menu: DailyMenu | null): StoryRenderData {
  return { request, sections: mealSections(menu).filter(section => request.scope === 'full' || section.key === request.scope) };
}

export function coopStory(request: StoryRequest, menu: CoopDailyMenu): StoryRenderData {
  if (request.restaurant === 'snack') {
    const { western, ramen, snack, setMeal } = menu.snackCorner;
    return { request, sections: [
      { key: 'western', label: '양식코너', items: western },
      { key: 'set-meal', label: '정식', items: setMeal },
      { key: 'ramen', label: '라면코너', items: ramen },
      { key: 'snack', label: '분식코너', items: snack },
    ] };
  }
  return { request, sections: mealSections(menu.staffRestaurant).filter(section => request.scope === 'full' || section.key === request.scope) };
}
