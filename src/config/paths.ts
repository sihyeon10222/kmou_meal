/** Resolved from this module so `src/` (tsx) and `dist/` (build) share one layout, independent of cwd. */
const SOURCE_ROOT = new URL('../', import.meta.url);

/** HTML templates, stylesheets and browser-side layout scripts. */
export const TEMPLATES_ROOT = new URL('templates/', SOURCE_ROOT);

/** Bundled fonts and illustrations. */
export function assetUrl(path: string): URL {
  return new URL(`assets/${path}`, SOURCE_ROOT);
}
