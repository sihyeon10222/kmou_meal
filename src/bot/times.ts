import type { Button, Screen } from '../clients/telegram/client.js';
import { seoulDate } from '../domain/dates.js';
import { targetName } from '../domain/post-request.js';
import { automaticMenu, lastDue, nextRun, postedMenu, runTime, timeLabel } from '../domain/schedule.js';
import { normalizeTime, type Feed, type Settings } from '../domain/settings.js';

/** The screens that move the daily runs. The bot changes the schedule at cron-job.org and the setting together. */
export const TIME_FIELD = 'time';
const OFFERED: Readonly<Record<Feed, readonly string[]>> = {
  story: ['07:00', '18:00', '20:00', '21:00', '22:00', '23:00'], weekly: ['08:00', '12:00', '17:00', '18:00', '19:00', '21:00'],
};
const NAMES: Readonly<Record<Feed, string>> = { story: 'Story', weekly: '주간 피드' };
const MENUS = { today: '그날', tomorrow: '다음 날' } as const;
export const asFeed = (text: string | undefined): Feed | undefined => text === 'story' || text === 'weekly' ? text : undefined;
const RANGE = '오전 6시부터 밤 11시까지 고를 수 있습니다.';
/** `nextRuns` is the menu's own line on what goes out next. */
export function timesScreen(settings: Settings, nextRuns: string[], movable: boolean, restart: Button): Screen {
  return {
    text: ['올리는 시각', `Story: 매일 ${timeLabel(runTime(settings, 'story'))}에 ${MENUS[postedMenu(settings)]} 식단\n주간 피드: 매일 ${timeLabel(runTime(settings, 'weekly'))}에 확인`,
      nextRuns.join('\n'), '빠진 실행 저절로 시작: 예약된 시각에 시작되지 않은 날, 밤 10시 30분에 봇이 대신 시작합니다. 끄면 알리기만 하고 버튼을 보냅니다.', movable ? '바꿀 것을 고르세요.' : 'cron-job.org의 API 키를 아직 넣지 않아 봇에서 바꿀 수 없습니다.'].join('\n\n'),
    buttons: [...(movable ? [[{ text: 'Story 시각', data: 'm:time:story' }, { text: '주간 피드 시각', data: 'm:time:weekly' }]] : []), [restart], [{ text: '← 게시', data: 'm:posting' }]],
  };
}

export function timeScreen(feed: Feed, settings: Settings, nextRuns: string[]): Screen {
  const now = runTime(settings, feed), offered = [...new Set([...OFFERED[feed], now])].sort();
  const choices = offered.map((time): Button => ({ text: `${time === now ? '🔘' : '⚪️'} ${timeLabel(time)}`, data: `c:${feed}time:${time.replace(':', '')}` }));
  const menu = postedMenu(settings), automatic = automaticMenu(now);
  return {
    text: [`${NAMES[feed]}: 매일 ${timeLabel(now)}`,
      feed === 'story' ? '시각을 고르면 올라가는 식단이 자동으로 맞춰집니다. 오전이면 그날, 낮 12시부터는 다음 날 식단입니다. 다르게 올리려면 그 아래에서 직접 고르세요.\n\n이른 시각에는 학교가 다음 날 식단을 아직 올리지 않았을 수 있습니다. 그러면 빈 식단으로 올라가거나, 방학에는 그 식당이 빠집니다.'
        : '고른 요일의 이 시각에 식단표를 올리고, 그 뒤로 매일 같은 시각에 새 메뉴를 확인합니다.',
      nextRuns.join('\n'), '바꾸면 cron-job.org의 예약도 바로 바뀝니다.'].join('\n\n'),
    buttons: [...Array.from({ length: Math.ceil(choices.length / 2) }, (_, row) => choices.slice(row * 2, row * 2 + 2)),
      ...(feed === 'story' ? [(['today', 'tomorrow'] as const).map((choice): Button => ({ text: `${choice === menu ? '🔘' : '⚪️'} ${MENUS[choice]} 식단${choice === automatic ? ' (자동)' : ''}`, data: `c:storymenu:${choice}` }))] : []),
      [{ text: '시각 직접 입력', data: `e:${TIME_FIELD}.${feed}` }], [{ text: '← 올리는 시각', data: 'm:times' }]],
  };
}

export const asTimeField = (code: string | undefined): Feed | undefined => code?.startsWith(`${TIME_FIELD}.`) ? asFeed(code.slice(TIME_FIELD.length + 1)) : undefined;
export const timeQuestion = (feed: Feed, settings: Settings): { text: string; placeholder: string } => ({
  text: `${NAMES[feed]}를 올릴 시각을 답장으로 보내 주세요.\n예: 21:30, 밤 9시 30분\n${RANGE}\n지금: ${timeLabel(runTime(settings, feed))}\n\n#${TIME_FIELD}.${feed}`, placeholder: '21:30',
});
/** `2130` of a button as `21:30`. */
export const buttonTime = (value: string) => /^\d{4}$/.test(value) ? normalizeTime(`${value.slice(0, 2)}:${value.slice(2)}`) : undefined;

/** The settings with another time; the menu's day follows it again. `timesSetAt` keeps the nightly check from missing a run that was never due. */
export function withTime(settings: Settings, feed: Feed, time: string, now: Date): Settings {
  const changed = structuredClone(settings);
  if (runTime(settings, feed) === time) return changed;
  if (feed === 'story') Object.assign(changed.posting, { storyTime: time, storyMenu: 'auto' }); else changed.posting.weeklyTime = time;
  changed.posting.timesSetAt = now.toISOString();
  return changed;
}

/** The menus the next run was about to post that no run posts after the change, such as tomorrow's when the runs move to the morning of the day after. */
export function leftOut(before: Settings, after: Settings, feed: Feed, now: Date): string | undefined {
  if (runTime(before, feed) === runTime(after, feed) && (feed === 'weekly' || postedMenu(before) === postedMenu(after))) return undefined;
  const coming = nextRun(after, feed, now)?.targets ?? [], lost = (nextRun(before, feed, now)?.targets ?? []).filter(date => !coming.includes(date));
  return lost.length ? `${lost.map(date => targetName({ feed, date })).join(', ')}는 예약 시각이 지나거나 바뀌어 저절로 올라가지 않습니다. 필요하면 '지금 올리기'로 올려 주세요.` : undefined;
}
export const dueLabel = (settings: Settings, feed: Feed, now: Date): string => {
  const { date } = lastDue(settings, feed, now);
  return `${date === seoulDate(now) ? '' : '어제 '}${timeLabel(runTime(settings, feed))} ${NAMES[feed]}`;
};
