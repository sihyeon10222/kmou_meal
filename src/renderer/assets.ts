import { readFile } from 'node:fs/promises';
import { TEMPLATES_ROOT, assetUrl } from '../config/paths.js';

/** Reads a template file by its path under `src/templates/`. */
export function readTemplate(path: string): Promise<string> {
  return readFile(new URL(path, TEMPLATES_ROOT), 'utf8');
}

// Fonts are embedded as data URLs so rendering never needs network access.
// Each file is encoded once per process; a failed read is retried on the next call.
const encoded = new Map<string, Promise<string>>();
function encodedAsset(path: string): Promise<string> {
  let result = encoded.get(path);
  if (!result) {
    result = readFile(assetUrl(path)).then(bytes => bytes.toString('base64'))
      .catch(error => { encoded.delete(path); throw error; });
    encoded.set(path, result);
  }
  return result;
}

/** `font` goes into every page; `fallbackFont` only into one whose characters need it (`pageFontCss`). */
export interface FontCss { font: string; fallbackFont: string }

let fontCss: Promise<FontCss> | undefined;
export function loadFontCss(): Promise<FontCss> {
  return fontCss ??= Promise.all([
    encodedAsset('fonts/NPSfontRegular.woff2'), encodedAsset('fonts/NPSfontBold.woff2'),
    encodedAsset('fonts/PretendardVariable.woff2'), encodedAsset('fonts/NPSfontExtraBold.woff2'),
  ]).then(([regular, bold, fallback, title]) => ({ font: `
      @font-face { font-family: Meal; src: url(data:font/woff2;base64,${regular}) format('woff2'); font-weight: 100 500; font-display: block; }
      @font-face { font-family: Meal; src: url(data:font/woff2;base64,${bold}) format('woff2'); font-weight: 600 900; font-display: block; }
      @font-face { font-family: MealTitle; src: url(data:font/woff2;base64,${title}) format('woff2'); font-weight: 800; font-display: block; }
    `, fallbackFont: `
      @font-face { font-family: MealFallback; src: url(data:font/woff2;base64,${fallback}) format('woff2'); font-weight: 100 900; font-display: block; }
    ` })).catch(error => { fontCss = undefined; throw error; });
}
