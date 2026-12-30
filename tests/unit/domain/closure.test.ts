import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cellLines, dayClosure, isNoticeLine, servesFood, shortHolidayName } from '../../../src/domain/closure.js';

const holidays = new Map([
  ['2023-10-03', '개천절'], ['2024-04-10', '국회의원선거일'], ['2026-05-05', '어린이날'], ['2026-09-24', '추석 연휴'],
  ['2026-10-05', '쉬는 날 개천절'], ['2026-10-09', '한글날'], ['2026-12-25', '크리스마스'],
]);
const day = (cells: Record<string, string[]>) => Object.entries(cells).map(([key, items]) => ({ key, items }));
const staff = (breakfast: string[], lunch: string[] = [], dinner: string[] = []) => day({ breakfast, lunch, dinner });

test('a holiday the school left blank, spelled across cells or marked closed reads as that holiday\'s closure', () => {
  // Real school responses.
  assert.equal(dayClosure('2023-10-03', day({ western: ['개'], 'set-meal': [], ramen: ['천'], snack: ['절'] }), holidays), '개천절 휴무');
  assert.equal(dayClosure('2026-05-05', staff(['미'], ['운'], ['영']), holidays), '어린이날 휴무');
  assert.equal(dayClosure('2024-04-10', day({ western: ['22대'], ramen: ['국회'], snack: ['의원'], 'set-meal': ['선거'] }), holidays), '선거일 휴무');
  assert.equal(dayClosure('2026-09-24', staff(['* 추석연휴 미운영']), holidays), '추석 연휴 휴무');
  assert.equal(dayClosure('2026-10-05', day({ western: ['*대체공휴일 미운영'], ramen: [], snack: [], 'set-meal': [] }), holidays), '대체공휴일 휴무');
  assert.equal(dayClosure('2026-10-09', staff([]), holidays), '한글날 휴무');
  assert.equal(dayClosure('2026-12-25', staff([]), holidays), '성탄절 휴무');
  assert.equal(dayClosure('2026-11-05', staff([]), holidays), '개교기념일 휴무', 'the school anniversary is a closure too');
  assert.equal(dayClosure('2023-01-22', staff(['설연휴-급식없음'], ['설연휴-급식없음'], ['설연휴-급식없음']), new Map([['2023-01-22', '설날']])), '설 연휴 휴무');
  assert.equal(dayClosure('2026-09-24', staff(['추석연휴(9/24~27)'], ['추석연휴(9/24~27)'], ['추석연휴(9/24~27)']), holidays), '추석 연휴 휴무');
});

test('a holiday whose only line names the day reads as closed, not as a dish', () => {
  const snack = (western: string) => day({ western: [western], ramen: [], snack: [], 'set-meal': [] });
  assert.equal(dayClosure('2026-09-24', snack('추석'), holidays), '추석 연휴 휴무');
  assert.equal(dayClosure('2021-08-16', snack('임시공휴일'), new Map([['2021-08-16', '쉬는 날 광복절']])), '대체공휴일 휴무');
  assert.equal(dayClosure('2021-10-11', snack('대체공휴일'), new Map([['2021-10-11', '쉬는 날 한글날']])), '대체공휴일 휴무');
  assert.equal(dayClosure('2021-11-05', snack('개교기념일'), holidays), '개교기념일 휴무');
  assert.equal(dayClosure('2026-09-24', staff(['추석'], ['송편', '갈비찜']), holidays), undefined, 'a holiday menu beside the name is still a menu');
});

test('a restaurant serves food only when some line of an open day names a dish', () => {
  // Real school responses of vacation days.
  assert.equal(servesFood('2026-12-22', staff(['버터롤빵', '우유'], ['방학'], ['방학']), holidays), true, 'the last breakfast');
  assert.equal(servesFood('2026-07-21', staff(['* 7/21(화)에는 조식, 중식, 석식이 모두 제공되지 않습니다.']), holidays), false);
  assert.equal(servesFood('2025-02-27', staff([], ['-'], ['-']), holidays), false);
  assert.equal(servesFood('2026-07-20', staff(['미'], ['운'], ['영']), holidays), false);
  assert.equal(servesFood('2026-12-25', day({ western: ['미'], ramen: ['운'], snack: ['영'], 'set-meal': [] }), holidays), false);
  assert.equal(servesFood('2026-07-22', staff(['시래기국'], ['비빔밥', '콩나물국'], ['미운영']), holidays), true);
  assert.equal(servesFood('2026-12-25', staff([], ['매운갈비찜'], ['카레라이스']), holidays), true, 'open on a holiday');
  for (const blank of [staff([]), staff(['방학'], ['방학'], ['방학']), staff(['방'], ['학']), staff(['미운영'], ['미운영'], ['미운영'])]) {
    assert.equal(servesFood('2026-12-28', blank, holidays), false);
  }
});

test('notices among the dishes are told apart from food', () => {
  const notices = ['라면코너에서 이용해주세요.', '방학기간 백반 대신 덮밥코너로 운영됩니다.', '★11:30 ~ 선착순 300명', '★ 11시 ~ 12시',
    '이용에 불편을 드려 죄송합니다 ★', '*학생증 지참하여 분식코너에서 직접주문*', '급식 없음', '8/1~8/28 까지 급식이 없습니다.', '추석연휴(9/24~27)',
    '임시공휴일', '개교기념일', '휴일', '방학', '* 7/21(화)에는 조식, 중식, 석식이 모두 제공되지 않습니다.', '*9/10(목) 중식은 취업박람회 행사로 인해 12:30까지 운영됩니다.',
    // Food words inside a sentence, and events that take the place of a meal.
    '★단체행사로 인해 금일 돈가스 영업은 12시50분 부터 시작됩니다★', '※ 떡볶이 소진 시 쫄면으로 대체하여 제공합니다.', '덮밥은 일시적으로 2층 학생식당에서 판매합니다',
    '★영양밥에 대추씨 꼭 제거하고 드세요★', '★ 식사 전 손씻기! 손소독! ★', '25일 석식부터 29일 석식까지', '적도제', '적도제 행사', '해대인의 밤', '해대인의밤 행사',
    '[승선실습사전교육]', '♡오픈하우스♡', '개척한마당', '치맥파티', '간식배부', '커피차', '학위수여식', '식사없음(퇴사)', '없음', '미급식', '추 석', '-추  석-', 'test'];
  for (const notice of notices) assert.equal(isNoticeLine(notice), true, notice);
  for (const dish of ['묵은지참치덮밥', '오복지참기름무침', '왕새우튀김우동 무료제공★', '새해떡국', '부대찌개라면+공깃밥', '1/2 반반치킨',
    '맛밤', '방토카프레제', '스팸마요컵밥(한정판매)', '추석송편', '설날떡국', '[분식DAY]']) assert.equal(isNoticeLine(dish), false, dish);
});

test('a cell without a dish shows its notice in place of a menu, short enough for two lines', () => {
  // Texts the school wrote in 2024-2026.
  const shown = (...items: string[]) => cellLines(items).notice;
  assert.equal(shown('미운영'), '미운영');
  assert.equal(shown('방학'), '방학');
  assert.equal(shown('* 단체 예약으로 미운영'), '단체 예약으로 미운영');
  assert.equal(shown('생협체육대회로 미운영'), '생협체육대회로 미운영');
  assert.equal(shown('추석연휴(9/24~27)'), '추석연휴');
  assert.equal(shown('8/1~8/28 까지 급식이 없습니다.'), '미운영', 'a long closure keeps what it means');
  assert.equal(shown('시설 공사로 인해 이번 주 내내 휴무합니다.'), '휴무');
  assert.equal(shown('미운영', '미운영'), '미운영', 'said once');
  assert.equal(shown('방학기간 백반 대신 덮밥코너로 운영됩니다.', '라면코너에서 이용해주세요.'), '방학기간 백반 대신 덮밥코너로 운영됩니다 라면코너에서 이용해주세요', 'an announcement loses nothing');
  for (const blank of [[], [' '], ['-'], ['0']]) assert.deepEqual(cellLines(blank), { lines: [] }, 'a filler is a blank cell');
});

test('beside dishes a notice keeps its line and its place, and fillers are dropped', () => {
  assert.deepEqual(cellLines(['비빔밥', '-', '*학생증 지참하여 분식코너에서 직접주문*', '콩나물국']), { lines: [
    { text: '비빔밥', index: 0, notice: false }, { text: '*학생증 지참하여 분식코너에서 직접주문*', index: 2, notice: true }, { text: '콩나물국', index: 3, notice: false },
  ] });
});

test('one notice for every meal closes the whole day', () => {
  const all = '* 7/21(화)에는 조식, 중식, 석식이 모두 제공되지 않습니다.';
  assert.equal(dayClosure('2026-07-21', staff([all]), holidays), '미운영');
  assert.equal(dayClosure('2026-07-21', staff(['전체 휴무']), holidays), '휴무');
  assert.equal(dayClosure('2026-07-21', staff([all], ['비빔밥']), holidays), undefined, 'a dish means it is open');
  assert.equal(dayClosure('2026-07-21', staff(['미운영']), holidays), undefined, 'a notice for one meal leaves the others');
});

test('any real menu means the restaurant is open, and a blank ordinary day is not a closure', () => {
  assert.equal(dayClosure('2026-05-05', staff(['밥', '미역국'], ['카레']), holidays), undefined, 'a residence open on a holiday');
  assert.equal(dayClosure('2026-12-22', staff([]), holidays), undefined, 'the school has not entered it yet');
  assert.equal(dayClosure('2026-10-09', staff(['떡국'], ['비빔밥'], ['카레']), holidays), undefined, 'one short dish per meal is still a menu');
  assert.equal(dayClosure('2025-05-05', day({ western: ['어'], ramen: ['린'], snack: ['이'], 'set-meal': ['날'] }), new Map([['2025-05-05', '어린이날']])), '어린이날 휴무');
  assert.equal(dayClosure('2026-12-22', staff(['밥'], ['국'], ['김치']), holidays), undefined, 'short menu lines are not a spelled notice');
});

test('on an ordinary day only a closure notice spelled across cells is joined back', () => {
  assert.equal(dayClosure('2026-07-21', day({ western: [], ramen: ['미'], snack: ['운'], 'set-meal': ['영'] }), holidays), '미운영');
  assert.equal(dayClosure('2025-01-31', day({ western: ['미'], ramen: ['-'], snack: ['운'], 'set-meal': ['영'] }), holidays), '미운영', 'filler pieces are dropped');
  assert.equal(dayClosure('2024-07-05', day({ western: ['직'], ramen: ['원'], snack: ['연'], 'set-meal': ['수'] }), holidays), '직원연수');
  assert.equal(dayClosure('2019-06-22', staff(['퇴'], ['사'], ['일']), holidays), '퇴사일');
  assert.equal(dayClosure('2026-07-21', day({ western: ['생협 연수 휴무'], ramen: ['생협 연수 휴무'], snack: [], 'set-meal': [] }), holidays), undefined,
    'whole notices already read as written');
});

test('a corner closed by its own notice does not close the corners beside it', () => {
  const corners = day({ western: [], ramen: ['미운영'], snack: ['짜장면'], 'set-meal': [] });
  assert.equal(dayClosure('2026-07-21', corners, holidays), undefined, 'not `미운영짜장면`');
  assert.equal(servesFood('2026-07-21', corners, holidays), true);
  assert.equal(dayClosure('2026-12-25', staff(['미운영'], ['떡국'], ['카레']), holidays), undefined, 'open on a holiday except for breakfast');
  assert.equal(dayClosure('2026-12-25', staff(['미운영'], ['미운영'], []), holidays), '성탄절 휴무');
});

test('holiday names fit one weekly cell line', () => {
  const names = ['새해첫날', '설날', '설날 연휴', '쉬는 날 설날', '삼일절', '노동절', '어린이날', '부처님오신날', '석가탄신일 대체공휴일', '현충일', '제헌절',
    '광복절', '추석', '추석 연휴', '추석 (대체공휴일)', '개천절', '한글날', '크리스마스', '지방선거일', '대통령 선거', '국군의날', '아주 길고 새로운 기념 공휴일'];
  for (const name of names) assert.ok([...shortHolidayName(name)].length <= 5, name);
  assert.equal(shortHolidayName('부처님오신날'), '석가탄신일');
  assert.equal(shortHolidayName('아주 길고 새로운 기념 공휴일'), '공휴일');
});
