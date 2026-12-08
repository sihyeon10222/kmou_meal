import { prepareWeekly } from '../../../src/services/weekly/snapshot.js';
import { weeklyCaption } from '../../../src/services/weekly/caption.js';
import { weeklyRange } from '../../../src/domain/dates.js';
import type { WeeklyData, WeeklyPageKind } from '../../../src/domain/weekly.js';

export const designKinds = ['dormitory', 'badaro', 'snack', 'teacher'] as const;
export const designScenarios = ['normal', 'empty', 'partial', 'dense', 'long', 'repost', 'repost-long', 'one-long-day', 'two-size', 'three-size', 'near-size'] as const;
export type DesignScenario = typeof designScenarios[number];

// Representative design samples, not a live school menu.
const breakfasts = [
  ['우유or두유/시리얼', '셀프토스트&버터/딸기잼', '찐계란', '맛살샐러드', '포도'],
  ['밥/잡곡밥', '대파해장국', '동그랑땡전&케찹', '청포묵숙주무침', '더덕무침', '포기김치', '우유/시리얼'],
  ['백미밥', '소고기무국', '계란후라이', '도시락김', '배추김치'],
];
const lunches = [
  ['얼큰쇠고기버섯찌개', '케이준샐러드', '모듬묵&양념장', '오이부추무침', '밥/석박지'],
  ['유부계란볶음밥', '매운건새우무국', '등갈비바베큐', '누들밀떡볶이', '망고치즈샐러드', '깍두기', '제로콜라'],
  ['백미밥', '황태해장국', '닭볶음탕', '들기름쫄면', '도토리묵야채무침', '배추김치'],
];
const dinners = [
  ['건새우아욱국', '매콤돼지갈비찜', '마카로니샐러드', '건파래무침', '밥/김치'],
  ['밥/잡곡밥', '사골떡국', '우삼겹배추찜', '오징어&칠리소스', '상추파채무침', '포기김치', '오렌지/요구르트'],
  ['백미밥', '감자수제비', '언양식불고기', '두부조림', '열무나물', '배추김치'],
];

export function weeklyDesignData(pageKind: WeeklyPageKind, scenario: DesignScenario = 'normal'): WeeklyData {
  const range = weeklyRange('2026-10-08');
  const kind = pageKind === 'snack' || pageKind === 'teacher' ? 'combined' : pageKind;
  const dates = range.dates.slice(0, kind === 'combined' ? 5 : 7);
  const days = dates.map((date, index) => ({ date, sections: pageKind === 'snack' ? [
    { key: 'western', label: '양식코너', items: ['돈까스', '치킨치즈돈까스', '파채돈까스', '더블돈까스', '치킨치즈더블돈까스', '파채더블돈까스', '빅고구마치즈돈까스', '빅등심돈까스'] },
    { key: 'ramen', label: '라면코너', items: ['계란라면', '계란치즈라면', '부대찌개라면+공깃밥'] },
    { key: 'snack', label: '분식코너', items: [[ '메밀소바+유부초밥' ], [ '부대찌개라면+공깃밥' ], [ '치킨마요덮밥' ]][index % 3]!.slice() },
    { key: 'set-meal', label: '정식', items: lunches[index % 3]!.slice() },
  ] : [
    { key: 'breakfast', label: 'Breakfast', items: (pageKind === 'teacher' ? ['백미밥', '명란두부찌개', '계란말이', '배추김치'] : breakfasts[(index + (pageKind === 'badaro' ? 1 : 0)) % 3]!).slice() },
    { key: 'lunch', label: 'Lunch', items: lunches[index % 3]!.slice() },
    { key: 'dinner', label: 'Dinner', items: dinners[index % 3]!.slice() },
  ] }));
  if (scenario === 'empty') days.forEach(day => day.sections.forEach(section => { section.items = []; }));
  if (scenario === 'partial') days.forEach((day, index) => day.sections.forEach((section, row) => {
    if ((index + row) % 2 === 0) section.items = [];
  }));
  if (scenario === 'dense') {
    days.forEach(day => day.sections.forEach(section => { section.items = ['백미밥']; }));
    days[2]!.sections[1]!.items = Array.from({ length: pageKind === 'snack' ? 20 : 28 }, (_, index) => ['백미밥', '돼지불고기', '미역국', '배추김치'][index % 4]!);
  }
  if (scenario === 'long' || scenario === 'repost-long') {
    days[0]!.sections[0]!.items = ['바지락순두부찌개', '치킨치즈더블돈가스', '메밀소바+유부초밥', '부대찌개라면+공깃밥'];
    days[1]!.sections[1]!.items = ['구운버섯과채소를곁들인수제함박스테이크정식', '추석연휴(9/24~27)'];
  }
  if (scenario === 'one-long-day' || scenario === 'two-size' || scenario === 'three-size' || scenario === 'near-size') {
    // Short days can retain 30px; only the deliberately long days need reducing.
    const shortMenus = pageKind === 'snack'
      ? [['돈까스', '생선까스', '치킨까스'], ['계란라면', '치즈라면'], ['떡볶이', '만두'], ['백미밥', '미역국', '잡채', '배추김치']]
      : [['백미밥', '미역국', '계란말이', '배추김치'], ['백미밥', '돼지불고기', '잡채', '배추김치'], ['백미밥', '감자수제비', '두부조림', '배추김치']];
    days.forEach(day => day.sections.forEach((section, index) => { section.items = shortMenus[index]!.slice(); }));
    const panorama = kind !== 'combined';
    // Names that still fit one line between the 24px wrap floor and 30px shrink their day; anything
    // longer wraps instead. Three sizes need 24, 27 and 30px, so those names sit mid-way in their 1px band.
    const reduced = panorama ? '매콤한돼지고기김치찌개' : '매콤돼지갈비찜';
    const smallest = panorama ? '매콤돼지고기김치두루치기' : '등심돈까스정식A';
    const medium = panorama ? '수제함박스테이크정식A' : '김치찌개 2인분';
    days[0]!.sections[0]!.items[0] = scenario === 'near-size'
      ? panorama ? '매콤한치즈닭갈비덮밥' : '김치볶음밥&김'
      : scenario === 'three-size' ? smallest : reduced;
    if (scenario === 'two-size' || scenario === 'three-size') {
      days[1]!.sections[0]!.items[0] = scenario === 'two-size' ? reduced : medium;
      // A different meal row groups different weekdays independently.
      days[2]!.sections[1]!.items[0] = days[0]!.sections[0]!.items[0]!;
      days[3]!.sections[1]!.items[0] = days[1]!.sections[0]!.items[0]!;
    }
  }
  const updatedOn = scenario === 'repost' || scenario === 'repost-long' ? '2026-10-08' : undefined;
  const result: WeeklyData = { kind, week: range.week, monday: range.monday, pages: [{ kind: pageKind, days }],
    caption: weeklyCaption(kind, dates, pageKind, updatedOn), ...(updatedOn ? { updatedOn } : {}) };
  if (updatedOn) {
    const previous = structuredClone(result.pages);
    // A new future meal plus one edited future dish, alongside unchanged dishes.
    previous[0]!.days.at(-1)!.sections[1]!.items = [];
    previous[0]!.days[4]!.sections[0]!.items[0] = '업데이트 전 메뉴';
    previous[0]!.days.at(-1)!.sections.at(-1)!.items[0] = '업데이트 전 메뉴';
    if (scenario === 'repost-long') {
      // These elapsed cells receive late additions; registered past meals
      // would be preserved and remove the long-menu/dot wrapping examples.
      previous[0]!.days[0]!.sections[0]!.items = [];
      previous[0]!.days[1]!.sections[1]!.items = [];
    }
    return prepareWeekly(result, previous, '2026-10-08', true)!;
  }
  return result;
}

