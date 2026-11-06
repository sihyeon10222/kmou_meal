import { prepareWeekly } from '../../src/backend/features/weekly/snapshot.js';
import { weeklyRange } from '../../src/shared/dates.js';
import type { WeeklyData, WeeklyPageKind } from '../../src/shared/contracts/weekly.js';
import { designKinds, weeklyDesignData } from './weekly-design.js';

export interface CompletionDesignCase { id: string; label: string; data: WeeklyData }
const names = { dormitory: '기숙사', badaro: '승선생활관', snack: '학식', teacher: '교직원식당' };
const range = weeklyRange('2026-10-29');
const today = '2026-10-29';

function base(kinds: WeeklyPageKind[]): WeeklyData {
  const data = weeklyDesignData(kinds[0]!);
  data.week = range.week;
  data.monday = range.monday;
  data.pages = kinds.map(kind => weeklyDesignData(kind).pages[0]!);
  data.pages.forEach(page => page.days.forEach((day, index) => { day.date = range.dates[index]!; }));
  return data;
}

/** These are design samples, never a school response or a publishing request. */
export function weeklyCompletionDesignCases(): CompletionDesignCase[] {
  const cases: CompletionDesignCase[] = [];
  const scenarios = ['initial-complete', 'initial-incomplete', 'partial-repost', 'complete-repost', 'past-empty', 'closure', 'whitespace', 'force-complete', 'force-incomplete', 'legacy-complete', 'legacy-incomplete', 'empty'] as const;
  const labels = ['최초 · 완성', '최초 · 미완성', '추가 재게시 · 아직 미완성', '추가 재게시 · 최종 완성', '과거 빈칸 유지 · 미완성', '휴무·미운영 등록 · 완성', '공백뿐인 칸 · 미완성', '변경 없는 강제 재게시 · 완성', '변경 없는 강제 재게시 · 미완성', '비교 원본 없는 강제 재게시 · 완성', '비교 원본 없는 강제 재게시 · 미완성', '전체 빈 식단 · 디자인 전용'];
  for (const kind of designKinds) for (const [index, scenario] of scenarios.entries()) {
    const data = base([kind]);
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
    const prepared = scenario === 'empty' ? data : prepareWeekly(data, scenario.startsWith('legacy-') ? undefined : previous, today, replacement)!;
    cases.push({ id: `${kind}-${scenario}`, label: `${names[kind]} · ${labels[index]}`, data: prepared });
  }
  const changedGroups: ('snack' | 'teacher')[][] = [[], ['snack'], ['teacher'], ['snack', 'teacher']];
  for (const snackComplete of [true, false]) for (const teacherComplete of [true, false]) {
    const state = `${snackComplete ? 'snack-full' : 'snack-partial'}-${teacherComplete ? 'teacher-full' : 'teacher-partial'}`;
    const stateLabel = `학식 ${snackComplete ? '완성' : '미완성'} · 교직원식당 ${teacherComplete ? '완성' : '미완성'}`;
    const data = base(['snack', 'teacher']);
    data.pages.forEach(page => {
      if (!(page.kind === 'snack' ? snackComplete : teacherComplete)) page.days[0]!.sections[0]!.items = [];
    });
    for (const changed of changedGroups) {
      const previous = structuredClone(data.pages);
      previous.filter(page => changed.includes(page.kind as 'snack' | 'teacher')).forEach(page => {
        page.days.at(-1)!.sections[1]!.items = [];
        page.days[3]!.sections.at(-1)!.items[0] = '업데이트 전 메뉴';
      });
      const prepared = prepareWeekly(data, previous, today, changed.length > 0)!;
      cases.push({ id: `combined-${state}-${changed.join('-') || 'initial'}`, label: `통합 · ${changed.length ? `${changed.map(kind => names[kind]).join('&')} 변경` : '최초'} · ${stateLabel}`, data: prepared });
    }
    for (const legacy of [false, true]) {
      cases.push({ id: `combined-${state}-${legacy ? 'legacy' : 'force'}`, label: `통합 · ${legacy ? '비교 원본 없는' : '변경 없는'} 강제 재게시 · ${stateLabel}`, data: prepareWeekly(data, legacy ? undefined : data.pages, today, true)! });
    }
  }
  return cases;
}
