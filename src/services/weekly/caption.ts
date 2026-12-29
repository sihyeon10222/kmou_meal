import { shortDate, weekdayName } from '../../domain/dates.js';
import { EMPTY_MENU_NOTICE, UNREGISTERED_MENU_NOTICE } from '../../domain/menu.js';
import type { WeeklyKind } from '../../domain/weekly.js';

const TAGS: Record<WeeklyKind, string> = { badaro: '해양대승선생활관', snack: '해양대학식', teacher: '해양대교직원식당', dormitory: '해양대기숙사' };

export function weeklyCaption(kind: WeeklyKind, updatedOn?: string, vacation = false, replaces = true): string {
  const intro = updatedOn ? `${shortDate(updatedOn)} (${weekdayName(updatedOn)})에 학교 측의 식단 업데이트로 인해 재업로드된 식단표입니다.` : undefined;
  const blankDays = vacation ? `방학 중 식단표입니다. 식단이 없는 날은 '${EMPTY_MENU_NOTICE}'으로 표시됩니다.`
    : `학교 측에서 아직 식단을 올리지 않은 날은 '${UNREGISTERED_MENU_NOTICE}'으로 표시됩니다.`;
  const delayNotice = !replaces ? blankDays : `${blankDays} ${vacation ? '식단이 새로 올라오면' : '식단이 올라오면'} 식단표를 다시 올립니다.`;
  const tags = `#해양대학교 #${TAGS[kind]}`;
  return intro ? `${intro}\n\n${delayNotice}\n\n${tags}` : `${delayNotice}\n\n${tags}`;
}
