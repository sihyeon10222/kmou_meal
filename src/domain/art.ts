/**
 * `library` shows only the pre-made pictures and calls no AI. `generate` also lets Cloudflare Workers AI
 * choose and draw a dish the library lacks; `cache` reuses what earlier `generate` runs saved.
 */
export type StoryArtMode = 'off' | 'library' | 'cache' | 'generate';

export function artMode(value: string | undefined, fallback: StoryArtMode): StoryArtMode {
  if (value === undefined || value === '') return fallback;
  if (value !== 'off' && value !== 'library' && value !== 'cache' && value !== 'generate') {
    throw new Error('Story art: off / library / cache / generate');
  }
  return value;
}
