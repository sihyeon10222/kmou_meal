import type { StoryArtLayout } from './art-placement.js';

/** Runs inside Chromium; keep helpers self-contained for page.evaluate. */
export function measureStoryArt(): StoryArtLayout {
  const rect = (r: DOMRect) => ({ x: r.left, y: r.top, width: r.width, height: r.height });
  // The header's title, date and restaurant line, not its page-wide box: the corner right of them is free for 해양이.
  const obstacles = [...document.querySelectorAll('header h1, header .date, .restaurant-info, .meal-heading')]
    .map(element => rect(element.getBoundingClientRect()));
  const context = document.createElement('canvas').getContext('2d')!;
  for (const menu of document.querySelectorAll('.menu')) {
    const walker = document.createTreeWalker(menu, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      // The painted letters only: a line box adds empty space above and below them, a quarter of the font size in all.
      const style = getComputedStyle(node.parentElement!);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const ink = context.measureText(node.textContent);
      const above = ink.fontBoundingBoxAscent - ink.actualBoundingBoxAscent, below = ink.fontBoundingBoxDescent - ink.actualBoundingBoxDescent;
      for (const r of range.getClientRects()) obstacles.push({ x: r.left, y: r.top + above, width: r.width, height: r.height - above - below });
    }
  }
  const meals: StoryArtLayout['meals'] = {};
  for (const key of ['breakfast', 'lunch', 'dinner', 'western', 'set-meal', 'ramen', 'snack'] as const) {
    const element = document.querySelector(`.meal.${key}`);
    if (element) meals[key] = rect(element.getBoundingClientRect());
  }
  return { width: 1080, height: 1920, meals, obstacles };
}
