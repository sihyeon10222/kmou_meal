import type { Restaurant } from './story.js';

/** What the operator adds to the text below a weekly post. */
export interface CaptionSettings { /** A paragraph after the standard one, or an empty string. */ note: string; /** The hashtags of each restaurant's post. */ tags: Record<Restaurant, string> }
export const DEFAULT_CAPTION: CaptionSettings = {
  note: '',
  tags: { dormitory: '#해양대학교 #해양대기숙사', badaro: '#해양대학교 #해양대승선생활관', snack: '#해양대학교 #해양대학식', teacher: '#해양대학교 #해양대교직원식당' },
};
const MAX_NOTE = 500, MAX_TAGS = 15, MAX_TAG_TEXT = 300;

/** `없음` clears it. Undefined when it is too long. */
export function normalizeNote(text: string): string | undefined {
  const note = text.replace(/\r\n?/gu, '\n').replace(/[^\P{Cc}\n]/gu, ' ').replace(/[ \t]+/gu, ' ').replace(/ ?\n ?/gu, '\n').replace(/\n{3,}/gu, '\n\n').trim();
  return note === '없음' ? '' : [...note].length <= MAX_NOTE ? note : undefined;
}
/** `해양대학교, 학식` or `#해양대학교 #학식` as hashtags; `없음` leaves them out. Undefined when one cannot be a hashtag. */
export function normalizeTags(text: string): string | undefined {
  if (text.trim() === '없음' || !text.trim()) return '';
  const tags = [...new Set(text.split(/[\s,#]+/u).filter(Boolean))];
  return tags.length && tags.length <= MAX_TAGS && tags.every(tag => /^[\p{L}\p{N}_]+$/u.test(tag) && /\p{L}/u.test(tag)) && tags.join(' #').length <= MAX_TAG_TEXT
    ? tags.map(tag => `#${tag}`).join(' ') : undefined;
}
