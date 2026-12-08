import type { Page } from 'playwright';
import { measureStoryArt } from '../../templates/story/measure-art.js';
import type { StoryArtLayout } from '../../templates/story/art-placement.js';

export function measureStoryArtLayout(page: Page): Promise<StoryArtLayout> {
  return page.evaluate(measureStoryArt);
}
