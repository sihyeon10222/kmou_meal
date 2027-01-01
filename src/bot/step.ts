import type { Screen } from '../clients/telegram/client.js';
import { serializeSettings, type Settings } from '../domain/settings.js';

/** What a button or an answer leads to: settings to save, a question to ask, a screen to show. */
export interface Step { save?: Settings; ask?: Question; screen?: Screen; note?: string; alert?: boolean }
export interface Question { text: string; placeholder: string }

/** Short enough for a button: an old message's button then does nothing to settings that changed since. */
export const fingerprint = (settings: Settings) => [...serializeSettings(settings)].reduce((hash, letter) => Math.imul(hash ^ letter.codePointAt(0)!, 16_777_619) >>> 0, 2_166_136_261).toString(36);
export const OLD_BUTTON = '오래된 버튼입니다. 다시 골라 주세요.';
