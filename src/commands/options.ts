import { parseArgs } from 'node:util';
import { seoulDate, validateDate, weeklyRange } from '../domain/dates.js';
import { resolveManualStoryMode } from '../services/story/modes.js';
import { WEEKLY_KINDS, type WeeklyKind } from '../domain/weekly.js';
import { artMode } from '../domain/art.js';

export function parseCliOptions(args: string[]) {
  const [command, ...options] = args;
  if (command !== 'story' && command !== 'feed') throw new Error('실행 명령: story 또는 feed');
  const { values } = parseArgs({ args: options, options: {
    restaurant: { type: 'string', default: 'all' },
    date: { type: 'string' }, preview: { type: 'boolean', default: false },
    meal: { type: 'string' }, week: { type: 'string' }, force: { type: 'boolean', default: false }, manual: { type: 'boolean', default: false },
    unlock: { type: 'boolean', default: false },
    art: { type: 'string' },
  } });
  const restaurant = values.restaurant;
  // Which day a scheduled run is about depends on the operator's settings, which are read later.
  const dueDate = command === 'story' && values.date === 'auto';
  const date = dueDate ? seoulDate() : validateDate(values.date || seoulDate());
  if (command === 'feed') {
    if (!['all', ...WEEKLY_KINDS].includes(restaurant)) throw new Error('feed restaurant: all / badaro / snack / teacher / dormitory');
    if (values.meal !== undefined) throw new Error('--meal은 story 전용입니다.');
    if (values.art !== undefined) throw new Error('--art는 story 전용입니다.');
    if (values.date && values.week) throw new Error('--date와 --week는 하나만 지정하세요.');
    if (values.unlock && (restaurant === 'all' || !values.week || values.preview)) throw new Error('--unlock은 --restaurant와 --week로 고른 한 게시물을 실제로 올릴 때만 씁니다.');
    return { command, restaurant: restaurant as WeeklyKind | 'all', 
      // Without a week the run picks its own: by the operator's posting day, or today's for a named restaurant.
      ...(values.date || values.week ? { range: weeklyRange(date, values.week) } : {}), preview: values.preview, force: values.force, manual: values.manual, ...(values.unlock ? { unlock: true } : {}) } as const;
  }
  if (!['all', 'dormitory', 'badaro', 'snack', 'teacher'].includes(restaurant)) throw new Error('story restaurant: all / dormitory / badaro / snack / teacher');
  if (values.week !== undefined) throw new Error('--week는 feed 전용입니다.');
  if (values.unlock) throw new Error('--unlock은 feed 전용입니다.');
  const meal = values.meal ?? 'full';
  if (!['breakfast', 'lunch', 'dinner', 'full'].includes(meal)) throw new Error('meal: breakfast / lunch / dinner / full');
  if (restaurant === 'all' && meal !== 'full') throw new Error('--meal은 --restaurant로 식당을 지정한 뒤 사용하세요.');
  const mode = restaurant === 'all' ? 'today_full_batch' : resolveManualStoryMode('today', restaurant, meal);
  return { command, mode, baseDate: date, ...(dueDate ? { dueDate } : {}), preview: values.preview, force: values.force, manual: values.manual,
    ...(values.art === undefined ? {} : { art: artMode(values.art, 'cache') }),
  } as const;
}
