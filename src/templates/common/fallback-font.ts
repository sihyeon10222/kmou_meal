/**
 * What the bundled NPS fonts draw themselves in all three weights: ASCII, Hangul syllables and letters, and
 * the two middle dots. Kept to whole ranges a menu really uses; anything else brings the fallback font along.
 */
const COVERED = /^[\t\n\r\x20-\x7E\u00B7\u3131-\u318E\uAC00-\uD7A3]*$/u;

/**
 * Pretendard weighs more than the other fonts together and is read again by every page, so only a page
 * with a character outside the NPS fonts embeds it. Every other page renders identically without it.
 */
export function needsFallbackFont(html: string): boolean {
  return !COVERED.test(html);
}
