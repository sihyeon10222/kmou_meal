import { seoulDate } from '../domain/dates.js';
import { asOf, DEFAULT_SETTINGS, parseSettings, type Settings } from '../domain/settings.js';
import { safeError } from '../utils/safe-error.js';

/**
 * The operator's settings from the `KMOU_SETTINGS` Actions variable, read once per run so a change made meanwhile
 * waits for the next one. A real run stops on settings it cannot read, because posting may have been switched off;
 * a preview posts nothing and goes on with the defaults.
 */
export function loadSettings(preview: boolean, env: NodeJS.ProcessEnv = process.env, today = seoulDate()): Settings {
  try {
    const { settings, warnings } = parseSettings(env.KMOU_SETTINGS);
    if (warnings.length) console.warn(`KMOU_SETTINGS에서 잘못된 값을 기본값으로 대신했습니다: ${warnings.join(', ')}`);
    return asOf(settings, today);
  } catch (error) {
    if (!preview) throw error;
    console.warn(`설정을 읽지 못해 기본값으로 미리보기를 만듭니다: ${safeError(error)}`);
    return structuredClone(DEFAULT_SETTINGS);
  }
}
