import { DEFAULT_CAPTION, type CaptionSettings } from '../../domain/caption.js';
import { shortDate, weekdayName } from '../../domain/dates.js';
import { EMPTY_MENU_NOTICE, UNREGISTERED_MENU_NOTICE } from '../../domain/menu.js';
import type { WeeklyKind } from '../../domain/weekly.js';

export function weeklyCaption(kind: WeeklyKind, updatedOn?: string, vacation = false, replaces = true, { note, tags }: CaptionSettings = DEFAULT_CAPTION): string {
  const intro = updatedOn ? `${shortDate(updatedOn)} (${weekdayName(updatedOn)})에 학교 측의 식단 업데이트로 인해 재업로드된 식단표입니다.` : '';
  const blankDays = vacation ? `방학 중 식단표입니다. 식단이 없는 날은 '${EMPTY_MENU_NOTICE}'으로 표시됩니다.`
    : `학교 측에서 아직 식단을 올리지 않은 날은 '${UNREGISTERED_MENU_NOTICE}'으로 표시됩니다.`;
  const delayNotice = !replaces ? blankDays : `${blankDays} ${vacation ? '식단이 새로 올라오면' : '식단이 올라오면'} 식단표를 다시 올립니다.`;
  return [intro, delayNotice, note, tags[kind]].filter(Boolean).join('\n\n');
}
