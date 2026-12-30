/**
 * What the bundled NPS fonts cover in all three weights: ASCII, Hangul syllables and letters, and the two
 * middle dots. Kept to whole ranges a menu really uses; anything else brings the fallback font along.
 */
const COVERED = /^[\t\n\r\x20-\x7E\u00B7\u3131-\u318E\uAC00-\uD7A3]*$/u;

/**
 * The 2,780 of 11,172 Hangul syllables the NPS fonts draw, one bit each from U+AC00, lowest bit first. The fonts
 * map the others to an empty glyph, so the browser takes them for drawn and never tries the fallback font.
 */
const DRAWN = 'kw//PhmwAxMBKBARIACTBX8+EbADl4G7EhGgAZOVazJRsAcRBTIwEbACEQErMHm4DhMBMBAAgAETASsQETAAk4erGgEAApMFe3RRsCOTATtwMAAAEQAAcBGwKxMAKRARgCMBAAAwHbAuEwEwMAEAAxEBIxAAAAATgesQEQADEwETEBEwAAEBEDBVuCIRAAAwEbADlwf7OhmwA5MBKxAAAACbDzs8GbBDkwEzEQEAAhMHKx4RIAEBABAwEbACEwErMDmwIgEAEBAAAAARAQMwGDACkwfrHBGQApMFa3X5uK8TAXsQAQACAAAAcNmwyhMBOxARAAMRAAAwWbEqEQEAEACAAREBOxAAAACTBSsQAAABAQAiEBGgAxEBITD5sAIRAQAwGbBPlwE7OBGwAwAAABABEAITDTs4EbADAQAQAAAAABMBKzARAIABABAQAQAAAAAAMJGYAgEAABAAAAARATMQAAAAkwlrGBEwABMBKzAZsMeTATs1AaACEQAAMB2wgxMBOzAZsAMRAAowGbACEwAgEAAAAREBKxARoAITASsQAQABEQAAMBGQAhMBKzARsOYRAAAwEbBD0xf7PhmwLxMBIQAAAAATBXs4GbALkwG4EAEAAJsHKxABAAMBABAQEbACEQEKcHmwohEBOhAAAAAVAQoQEZACEwErEAEgApMFu/L5uCuXATsyAbACAAAAMFmwp5MBOzARsCsRAABw+bACEQA4EAAAARMBExABEACTBzs2ESARAQIAMBEgAhEBKzAxsAIDASAwWbAPkwc7eBGwAxMAAQAAAACTAzkQAQACEwA7AAAAABMBKwAAAAAAAAAQAAAAAwAgMDGwAgAAAAAAAAABAAAQAAACEQEjAAAAABMBK7B5sGOTATswEbBCEwEh8NmwQ5MBOzIRsAMTASNwWbAiEwEgEBGQAREBOzARsEKTAasWAAABEwEhMBGwAhMBKTA5tAIDAAAwObhLmwEzOBEwAwMAIAAAAAATBTM0ERAAEQAgEAEAAJcFIzARAAkBABAQETABAQAgMBEwAgEAERABEAARAAAQAAACE4ULEBEQABsBuzD/uHMTATswkbCjEQEyMH/w1xMBO3DR8OORATtw+bkKE0E7MQGwAxMBOzARsAKTB68wEbADEwErMBGwAxMBq3CZ9P4RATswebh30wV7MBGwA1MBIRARIACXD3swEbACEwU7EAAAABMF6zgRoEIRADAwEbACEwAgMHGwAgEAEBAAAAATAQswERACEwUrEAAAAJMF+zadsAcTATsQARACAQAAMBGwAwEBIBAAAAEAAAAwGbAOEwEQEAAAAREBgzAEAAITASsQAAADAQAIEAAAAAEAIDAAkAIAAAAwGbDGUwH7MBGwA1EBIQAAAAATATswEbAGEQAyEAEAAhMBKzgRIAIBAAAQEbACAQABMBGwAgEAEDARAAARASswERACEwMrEAAAAJMHezEZsAITATsxAQASAAAAMBmwIxMBOxMRsAMBAAAwGbACEwEpEAAAAgEBABABAAATASswERACEQEgMBGwAhEBATAVMBIBAAAwEbADkwM7MBGwAwEAIBAAAAATDTswEbBCEQEYEAEAAJMBKxQBAAABAAAQCYACAQAgMFGwAgEAEBAAgAATASMQERACkwUrEhEwABMBK3BbsDOTATswAAAgAAAAMBGwQxMBKzARMAMRAQowEbAiAwAgAAAAABEAABARoACTBSsQAAACAAAAEBGQABEBKRARsAIBACAwEbADEzErORmwixEAKBAAAAEThSs7EbCDEwE7EBEgABMhKzIRoAMTACgwEaACEQEqMDG7AhEBITARAAITASswEZAC0yMrEhEwAhMBOwg=';
const drawnBits = Uint8Array.from(atob(DRAWN), char => char.charCodeAt(0));
const isDrawn = (syllable: string) => {
  const index = syllable.charCodeAt(0) - 0xAC00;
  return (drawnBits[index >> 3]! >> (index & 7) & 1) === 1;
};

/** The syllables of the page that the NPS fonts leave blank, such as the `릘` of a misspelled `꿀호떡브릘레`. */
export function blankSyllables(html: string): string[] {
  return [...new Set(html.match(/[\uAC00-\uD7A3]/gu) ?? [])].filter(syllable => !isDrawn(syllable));
}

/** Sharpens the blurred edge of a `.blank` syllable again, which leaves its corners round. `design.css` applies it. */
const ROUND_CORNERS = '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="round-corners" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB"><feComponentTransfer><feFuncA type="linear" slope="4" intercept="-1.5"/></feComponentTransfer></filter></svg>';

/**
 * Marks the blank syllables in the text of the page, so that the square-cut letters of the fallback font get the
 * rounded stroke ends of their neighbours. Tags and their attributes stay as they are.
 */
export function markBlankSyllables(html: string): string {
  if (!blankSyllables(html).length) return html;
  return html.replace(/<[^>]*>|[\uAC00-\uD7A3]/gu, match =>
    match.length > 1 || isDrawn(match) ? match : `<span class="blank">${match}</span>`) + ROUND_CORNERS;
}

/**
 * The `@font-face` rules a page needs. Pretendard weighs more than the other fonts together and is read
 * again by every page, so only a page with a character the NPS fonts do not draw embeds it. Every other
 * page renders identically without it. `MealGap` comes first in the font stack and holds only the page's
 * blank syllables, which the fallback at the end of the stack would never be asked for. It is a little larger
 * and never lighter than the menu text around it, because Pretendard draws smaller and thinner than the NPS fonts.
 */
export function pageFontCss(html: string, { font, fallbackFont }: { font: string; fallbackFont: string }): string {
  const blanks = blankSyllables(html);
  if (!blanks.length) return COVERED.test(html) ? font : font + fallbackFont;
  const range = blanks.map(syllable => `U+${syllable.charCodeAt(0).toString(16).toUpperCase()}`).join(', ');
  return font + fallbackFont + fallbackFont
    .replace('font-family: MealFallback;', `font-family: MealGap; unicode-range: ${range}; size-adjust: 110%;`)
    .replace('font-weight: 100 900;', 'font-weight: 520 900;');
}
