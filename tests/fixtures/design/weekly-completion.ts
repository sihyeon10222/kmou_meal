import { prepareWeekly } from '../../../src/services/weekly/snapshot.js';
import { weeklyRange } from '../../../src/domain/dates.js';
import type { WeeklyData, WeeklyKind } from '../../../src/domain/weekly.js';
import { designKinds, weeklyDesignData } from './weekly-design.js';

export interface CompletionDesignCase { id: string; label: string; data: WeeklyData }
const names = { dormitory: '기숙사', badaro: '승선생활관', snack: '학식', teacher: '교직원식당' };
const range = weeklyRange('2026-10-29');
const today = '2026-10-29';

function base(kind: WeeklyKind): WeeklyData {
  const data = weeklyDesignData(kind);
  data.week = range.week;
  data.monday = range.monday;
  data.pages[0]!.days.forEach((day, index) => { day.date = range.dates[index]!; });
  return data;
}

/** These are design samples, never a school response or a publishing request. */
export function weeklyCompletionDesignCases(): CompletionDesignCase[] {
  const cases: CompletionDesignCase[] = [];
  const scenarios = ['initial-complete', 'initial-incomplete', 'partial-repost', 'complete-repost', 'past-empty', 'closure', 'whitespace', 'force-complete', 'force-incomplete', 'legacy-complete', 'legacy-incomplete', 'empty'] as const;
  const labels = ['최초 · 완성', '최초 · 미완성', '추가 재게시 · 아직 미완성', '추가 재게시 · 최종 완성', '과거 빈칸 유지 · 미완성', '휴무·미운영 등록 · 완성', '공백뿐인 칸 · 미완성', '변경 없는 강제 재게시 · 완성', '변경 없는 강제 재게시 · 미완성', '비교 원본 없는 강제 재게시 · 완성', '비교 원본 없는 강제 재게시 · 미완성', '전체 빈 식단 · 디자인 전용'];
  for (const kind of designKinds) for (const [index, scenario] of scenarios.entries()) {
    const data = base(kind);
    const page = data.pages[0]!;
    if (['initial-incomplete', 'partial-repost', 'force-incomplete', 'legacy-incomplete'].includes(scenario)) page.days.at(-1)!.sections.at(-1)!.items = [];
    if (scenario === 'past-empty') page.days[0]!.sections[0]!.items = [];
    if (scenario === 'whitespace') page.days[0]!.sections[0]!.items = [' ', '\t'];
    if (scenario === 'closure') page.days[2]!.sections.forEach(section => { section.items = ['*학교 행사로 미운영']; });
    if (scenario === 'empty') page.days.forEach(day => day.sections.forEach(section => { section.items = []; }));
    const previous = structuredClone(data.pages);
    const replacement = ['partial-repost', 'complete-repost', 'past-empty'].includes(scenario) || scenario.startsWith('force-') || scenario.startsWith('legacy-');
    if (['partial-repost', 'complete-repost', 'past-empty'].includes(scenario)) {
      previous[0]!.days.at(-1)!.sections[1]!.items = [];
      previous[0]!.days[3]!.sections.at(-1)!.items[0] = '업데이트 전 메뉴';
    }
    const prepared = scenario === 'empty' ? data : prepareWeekly(data, scenario.startsWith('legacy-') ? undefined : previous, today, replacement);
    cases.push({ id: `${kind}-${scenario}`, label: `${names[kind]} · ${labels[index]}`, data: prepared });
  }
  return cases;
}
