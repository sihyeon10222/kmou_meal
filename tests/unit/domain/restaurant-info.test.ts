import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays } from '../../../src/domain/dates.js';
import { mealSections, type MenuSection } from '../../../src/domain/menu.js';
import { restaurantInfo, unservedNotices } from '../../../src/domain/restaurant-info.js';
import { DEFAULT_SETTINGS, withDated } from '../../../src/domain/settings.js';

const terms = [{ start: '2026-03-02', end: '2026-06-21' }, { start: '2026-09-01', end: '2026-12-21' }];
const calendar = { holidays: new Map([['2026-10-09', '한글날']]), terms };
const full = mealSections({ breakfast: ['닭곰탕'], lunch: ['제육볶음'], dinner: ['적어구이'] });
const day = (date: string, sections: MenuSection[] = full, closure?: string) => ({ date, sections, ...(closure ? { closure } : {}) });
const snack = (western: string[], set: string[] = []): MenuSection[] => [
  { key: 'western', label: '양식코너', items: western }, { key: 'set-meal', label: '정식', items: set },
  { key: 'ramen', label: '라면코너', items: [] }, { key: 'snack', label: '분식코너', items: [] },
];
const edited = (change: (settings: typeof DEFAULT_SETTINGS) => void) => { const settings = structuredClone(DEFAULT_SETTINGS); change(settings); return settings; };
const week = (monday: string, length: number, sections = full) => Array.from({ length }, (_, index) => day(addDays(monday, index), sections));

test('a semester weekday shows the place, the hours of each meal served and the 1,000-won breakfast', () => {
  assert.deepEqual(restaurantInfo('teacher', [day('2026-12-10')], DEFAULT_SETTINGS, calendar), { place: '어울림관 5층', sections: {
    breakfast: { hours: '08:00~10:00', note: '천원의 아침밥' }, lunch: { hours: '11:30~13:30' }, dinner: { hours: '17:00~18:30' },
  } });
});

test('hours and the note need a dish: blank meals and school notices show none, a closed day shows nothing at all', () => {
  const partial = mealSections({ breakfast: [], lunch: ['제육볶음'], dinner: ['미운영'] });
  assert.deepEqual(restaurantInfo('teacher', [day('2026-12-10', partial)], DEFAULT_SETTINGS, calendar), { place: '어울림관 5층', sections: { lunch: { hours: '11:30~13:30' } } });
  assert.equal(restaurantInfo('teacher', [day('2026-10-09', mealSections(null), '한글날 휴무')], DEFAULT_SETTINGS, calendar), undefined);
});

test('weekends, holidays and vacations use their own hours, and blank ones are hidden', () => {
  const hours = (date: string, restaurant: 'dormitory' | 'teacher' = 'dormitory', settings = DEFAULT_SETTINGS) => restaurantInfo(restaurant, [day(date)], settings, calendar)?.sections.lunch?.hours;
  assert.equal(hours('2026-12-10'), '11:40~13:30');
  assert.equal(hours('2026-12-12'), '12:00~13:00', 'Saturday');
  assert.equal(hours('2026-10-09'), '12:00~13:00', 'a public holiday');
  assert.equal(hours('2026-12-30'), '12:00~13:00', 'vacation');
  assert.equal(hours('2026-12-30', 'dormitory', edited(settings => { settings.restaurants.dormitory.hours.vacation!.lunch = ''; })), undefined, 'a blank vacation hour does not fall back to the weekday one');
  assert.equal(hours('2026-12-30', 'teacher'), '11:30~13:30', 'the staff restaurant keeps its hours');
  assert.equal(restaurantInfo('dormitory', [day('2026-12-30')], DEFAULT_SETTINGS, { holidays: new Map() })?.sections.lunch?.hours, '11:40~13:30', 'unknown semesters are not a vacation');
});

test('the snack bar opens once for all its corners, so its hours belong to the restaurant and not to a label', () => {
  assert.deepEqual(restaurantInfo('snack', [day('2026-12-30', snack([], ['카레덮밥']))], DEFAULT_SETTINGS, calendar), { place: '어울림관 3층', hours: '11:00~14:00', sections: {} });
  assert.deepEqual(restaurantInfo('snack', [day('2026-12-30', snack([]))], DEFAULT_SETTINGS, calendar), { place: '어울림관 3층', sections: {} });
});

test('one weekly label speaks for all its days', () => {
  const lunch = (days: ReturnType<typeof week>, settings = DEFAULT_SETTINGS) => restaurantInfo('dormitory', days, settings, calendar)?.sections;
  assert.equal(lunch(week('2026-12-07', 7))?.lunch?.hours, '11:40~13:30 (주말 12:00~13:00)');
  assert.equal(lunch(week('2026-12-07', 7))?.breakfast?.hours, '08:00~09:00', 'equal weekend hours are not repeated');
  assert.equal(lunch(week('2026-12-07', 5))?.lunch?.hours, '11:40~13:30');
  assert.deepEqual(lunch(week('2026-12-21', 7)), {}, 'the semester ends inside the week: no single answer');
  assert.equal(lunch(week('2026-10-05', 7))?.lunch?.hours, '11:40~13:30 (주말·공휴일 12:00~13:00)', 'Friday the 9th is a holiday the residence serves on');
  assert.equal(lunch(week('2026-10-05', 5))?.lunch?.hours, '11:40~13:30 (공휴일 12:00~13:00)');
  const weekdaysOnly = edited(settings => { settings.restaurants.dormitory.hours.weekend.lunch = ''; });
  assert.equal(lunch(week('2026-12-07', 7), weekdaysOnly)?.lunch?.hours, '11:40~13:30 (평일)', 'unknown weekend hours are not implied');
});

test('a day whose menu announces other hours does not show the usual ones', () => {
  const event = '*9/10(목) 중식은 취업박람회 행사로 인해 12:30까지 운영됩니다.';
  const menu = mealSections({ breakfast: ['닭곰탕'], lunch: ['제육볶음', event], dinner: ['적어구이'] });
  assert.deepEqual(restaurantInfo('teacher', [day('2026-09-10', menu)], DEFAULT_SETTINGS, calendar)?.sections,
    { breakfast: { hours: '08:00~10:00', note: '천원의 아침밥' }, dinner: { hours: '17:00~18:30' } });
  assert.equal(restaurantInfo('snack', [day('2026-09-10', snack(['돈까스'], [event]))], DEFAULT_SETTINGS, calendar)?.hours, undefined, 'the corners open and close together');
  const days = week('2026-09-07', 5).map(item => item.date === '2026-09-10' ? day(item.date, menu) : item);
  assert.equal(restaurantInfo('teacher', days, DEFAULT_SETTINGS, calendar)?.sections.lunch?.hours, '11:30~13:30', 'the other days of the week keep theirs');
});

test('승선생활관 shows its weekday routine, and no hours where its rules give none', () => {
  const hours = (date: string) => restaurantInfo('badaro', [day(date)], DEFAULT_SETTINGS, calendar)?.sections;
  assert.deepEqual(hours('2026-12-10'), { breakfast: { hours: '07:40~09:00' }, lunch: { hours: '11:50~13:00' }, dinner: { hours: '17:30~19:00' } });
  assert.deepEqual(hours('2026-12-12'), {}, 'Saturday');
  assert.deepEqual(hours('2026-12-30'), {}, 'vacation');
  assert.equal(restaurantInfo('badaro', week('2026-12-07', 7), DEFAULT_SETTINGS, calendar)?.sections.lunch?.hours, '11:50~13:00 (평일)');
});

test('the weekly 1,000-won note never covers a day without it', () => {
  const note = (restaurant: 'teacher' | 'dormitory', days: ReturnType<typeof week>, vacation = true) =>
    restaurantInfo(restaurant, days, edited(({ thousandWon }) => { thousandWon.restaurant = restaurant; thousandWon.vacation = vacation; }), calendar)?.sections.breakfast?.note;
  assert.equal(note('teacher', week('2026-12-07', 5)), '천원의 아침밥');
  assert.equal(note('dormitory', week('2026-12-07', 7)), '천원의 아침밥 (평일)');
  assert.equal(note('teacher', week('2026-12-21', 5), false), undefined, 'only Monday is still in the semester');
  assert.equal(note('dormitory', [day('2026-12-12')]), undefined, 'a Saturday');
});

test('every piece can be switched off, and the breakfast can move or stop for the vacation', () => {
  const info = (settings: typeof DEFAULT_SETTINGS, date = '2026-12-30') => restaurantInfo('teacher', [day(date)], settings, calendar);
  assert.equal(info(edited(({ display }) => { display.place = display.hours = display.thousandWon = false; })), undefined);
  assert.deepEqual(info(edited(({ display }) => { display.place = display.hours = false; })), { sections: { breakfast: { note: '천원의 아침밥' } } });
  const semesterOnly = edited(({ thousandWon }) => { thousandWon.vacation = false; });
  assert.equal(info(semesterOnly)?.sections.breakfast?.note, undefined);
  assert.equal(info(semesterOnly, '2026-12-10')?.sections.breakfast?.note, '천원의 아침밥');
  assert.equal(info(edited(({ thousandWon }) => { thousandWon.restaurant = 'dormitory'; }))?.sections.breakfast?.note, undefined);
});

/** As the cooperative announced it on 2026-12-30: from January 4, breakfast is served at the snack bar. */
const moved = withDated(DEFAULT_SETTINGS, '2027-01-04', edited(({ thousandWon, restaurants }) => {
  thousandWon.restaurant = 'snack'; restaurants.snack.hours.weekday.breakfast = '08:00~10:00'; restaurants.teacher.closed.breakfast = true;
}));

test('an announced move holds for the menus of its day and after it, whenever the image is drawn', () => {
  const lunch = snack([], ['카레덮밥']);
  assert.deepEqual(restaurantInfo('snack', [day('2027-01-04', lunch)], moved, calendar), { place: '어울림관 3층', hours: '11:00~14:00', note: '천원의 아침밥', noteHours: '08:00~10:00', sections: {} });
  assert.deepEqual(restaurantInfo('snack', [day('2026-12-31', lunch)], moved, calendar), { place: '어울림관 3층', hours: '11:00~14:00', sections: {} });
  assert.equal(restaurantInfo('teacher', [day('2026-12-31')], moved, calendar)?.sections.breakfast?.note, '천원의 아침밥');
  assert.equal(restaurantInfo('snack', [day('2027-01-04', snack([]))], moved, calendar)?.note, undefined, 'not on a day without a menu');
  assert.equal(restaurantInfo('snack', week('2027-01-04', 5, lunch), moved, calendar)?.note, '천원의 아침밥');
  assert.equal(restaurantInfo('snack', week('2026-12-28', 5, lunch), moved, calendar)?.note, undefined);
  const midweek = withDated(DEFAULT_SETTINGS, '2027-01-06', edited(({ thousandWon }) => { thousandWon.restaurant = 'snack'; }));
  assert.equal(restaurantInfo('snack', week('2027-01-04', 5, lunch), midweek, calendar)?.note, undefined, 'one line cannot speak for Monday and Friday alike');
  const hidden = structuredClone(moved); hidden.display.hours = false;
  assert.deepEqual(restaurantInfo('snack', [day('2027-01-04', lunch)], hidden, calendar), { place: '어울림관 3층', note: '천원의 아침밥', sections: {} });
});

test('the breakfast that moved away says where to, blank or not', () => {
  const blank = mealSections({ breakfast: [], lunch: ['제육볶음'], dinner: [] }), notices = (date: string, settings = moved, sections = blank) => unservedNotices('teacher', date, sections, settings, calendar);
  assert.deepEqual(notices('2027-01-05'), { breakfast: '학식에서 운영' }, 'and the blank dinner is still waited for');
  assert.equal(notices('2026-12-31'), undefined);
  assert.equal(notices('2027-01-05', moved, full), undefined);
  assert.equal(restaurantInfo('teacher', [day('2027-01-05')], moved, calendar)?.sections.breakfast?.note, '학식에서 운영', 'a menu the school still enters here is served there');
  const closed = edited(({ restaurants }) => { restaurants.teacher.closed.breakfast = true; });
  assert.deepEqual(notices('2026-12-10', closed), { breakfast: '미운영' }, 'in a semester as well');
  const both = withDated(moved, '2027-01-04', edited(({ thousandWon }) => { thousandWon.restaurant = 'snack'; }));
  assert.deepEqual(restaurantInfo('teacher', [day('2027-01-05')], both, calendar)?.sections.breakfast, { hours: '08:00~10:00' }, 'the operator says that breakfast is served here as well');
  const plain = structuredClone(moved); plain.display.thousandWon = false;
  assert.deepEqual(notices('2027-01-05', plain), { breakfast: '미운영' });
});
