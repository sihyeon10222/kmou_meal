import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { clip, MAX_TEXT, type Attachment, type Button, type TelegramClient } from '../clients/telegram/client.js';
import { addDays, seoulDate, shortDate, weekdayName, weeklyRange } from '../domain/dates.js';
import { toWon, wonText } from '../domain/drawing-cost.js';
import { datedName, parsePostRequest, postButton, serving, targetName, testButton, type PostRequest, type PostTarget } from '../domain/post-request.js';
import type { Upkeep } from '../domain/publishing.js';
import { weekLabel } from '../domain/schedule.js';
import { RESTAURANT_NAMES } from '../domain/restaurants.js';
import { ALREADY_UP, asOf, heldBy, REST_DAY, type Settings } from '../domain/settings.js';
import type { Restaurant } from '../domain/story.js';
import type { PainterSummary } from './story/food-painter.js';
import type { RunResult } from './story/run.js';
import type { WeeklyResult } from './weekly/run.js';

/** The `.run.json` a Story or weekly run leaves in `output/`. `notices` are what its checks newly found, `opens` where the bot settles them, `gemini` what its pictures cost. */
export type RunRecord = { preview: boolean } & ({ baseDate: string; results: RunResult[]; notices?: string[]; opens?: NonNullable<Upkeep['opens']>[]; gemini?: PainterSummary } | { weeks: string[]; results: WeeklyResult[] });
const isWeekly = (record: RunRecord): record is Extract<RunRecord, { weeks: unknown }> => 'weeks' in record;

/** The newest record of the directory; undefined when the run failed before it could write one. */
export async function latestRun(directory = 'output'): Promise<RunRecord | undefined> {
  const names = await readdir(directory).catch(() => []);
  const files = await Promise.all(names.filter(name => name.endsWith('.run.json')).map(async name => ({ name, at: (await stat(join(directory, name))).mtimeMs })));
  const newest = files.sort((a, b) => b.at - a.at)[0];
  return newest && JSON.parse(await readFile(join(directory, newest.name), 'utf8')) as RunRecord;
}

const SCREENS: Readonly<Record<NonNullable<Upkeep['opens']>, string>> = { model: '그림 모델 바꾸기', info: '식당 정보 바꾸기', reader: '메뉴 읽는 AI 바꾸기', meals: '식단 고치기', secrets: '열쇠 바꾸는 방법', health: '점검과 수리' };
const storyName = (result: RunResult) => RESTAURANT_NAMES[result.mode.split('_')[1] as Restaurant] ?? result.mode;
const day = (date: string) => `${shortDate(date)}(${weekdayName(date)})`;
const mondayOfWeek = (week: string) => weeklyRange(undefined, week).monday;
/** One line per outcome that occurred, so a normal run reads in a glance. */
const lines = (entries: readonly (readonly [string, readonly string[]])[]) => entries.flatMap(([label, names]) => names.length ? [`${label}: ${names.join(', ')}`] : []);

/** One failed browser start fills a whole message with its log; the run's page has the rest. */
const brief = (error: string | undefined) => clip((error ?? '원인 미상').split('\n')[0]!.trim(), 300);
/** What the run paid for new pictures; nothing on the usual day without one. */
function paid({ images, drawn, month, budget }: PainterSummary): string[] {
  if (!images) return [];
  return [`새로 그린 그림: ${drawn.map(dish => `${dish.name} ${wonText(toWon(dish.usd))}`).join(', ')}`,
    ...(month ? [`이번 달 그림 비용(계산값): ${month.images}장 ${wonText(toWon(month.usd))} / 월 예산 ${wonText(toWon(budget))}`] : [])];
}

const resting = (held: string | undefined) => held === REST_DAY;
/** Leads to the bot's confirmation. One failure names its restaurant; for more, all are asked for and the posted ones are skipped. */
const retry = (target: PostTarget, failed: readonly Restaurant[]): Button[][] => failed.length
  ? [[{ text: `📤 ${targetName(target)} 다시 올리기`, data: postButton({ ...target, restaurant: failed.length === 1 ? failed[0]! : 'all' }) }]] : [];

/**
 * `problem`: something was not posted, or may not have been. `attention`: all is posted, but the operator has something to
 * do. `news`: nothing to do, but worth knowing: money spent, or a new name taken for something other than food.
 */
interface Outcome { title: string; body: string[]; problem: boolean; attention: boolean; news: boolean; buttons: Button[][] }

function outcome(record: RunRecord): Outcome {
  if (isWeekly(record)) {
    const { results, weeks } = record;
    const outcomes = (week: string) => {
      const own = results.filter(result => result.week === week);
      const names = (status: WeeklyResult['status'], keep = (result: WeeklyResult) => !result.held) => own.filter(result => result.status === status && keep(result)).map(result => RESTAURANT_NAMES[result.kind]);
      const closed = (result: WeeklyResult) => !!result.vacation && !result.mediaId;
      return [...(weeks.length > 1 ? [`\n${weekLabel(mondayOfWeek(week))}`] : []),
        ...lines([['새로 올림', names('published')], ['다시 올림', names('replaced')], ['바뀐 것 없음', names('skipped', result => !result.held && !closed(result))], ['방학에 식단 없음', names('skipped', closed)],
          [REST_DAY, names('skipped', ({ held }) => resting(held))], ['꺼 둠', names('skipped', ({ held }) => !!held && !resting(held))]]),
        ...own.flatMap(result => result.status === 'failed' ? [`실패: ${RESTAURANT_NAMES[result.kind]} (${brief(result.error)})`] : [])];
    };
    // The new post is up, so the run succeeded; only the operator can still remove the one it replaced.
    const left = results.filter(result => result.status === 'replaced' && !result.replacedDeleted).map(result => RESTAURANT_NAMES[result.kind]);
    return {
      title: `주간 식단표 ${weeks.map(week => weekLabel(mondayOfWeek(week))).join(', ')}`,
      body: [...(left.length ? [`예전 게시물이 지워지지 않았습니다: ${left.join(', ')}. Instagram에 같은 주 게시물이 두 개 있으면 오래된 것을 지워 주세요.`] : []), ...weeks.flatMap(outcomes)],
      problem: results.some(result => result.status === 'failed'), attention: left.length > 0, news: false,
      // A post nobody could confirm is locked, and no retry gets past that: the status screen takes the lock away.
      buttons: [...weeks.flatMap(week => retry({ feed: 'weekly', date: mondayOfWeek(week) }, results.filter(result => result.week === week && result.status === 'failed').map(result => result.kind))),
        ...(results.some(result => result.status === 'failed') ? [[{ text: '게시 현황 보기', data: 'm:posts' }]] : [])],
    };
  }
  const { results, notices = [], opens = [], gemini } = record;
  const failed = results.filter(result => result.status === 'failed');
  // No Story was due that day, so nothing is missing yet and every result carries the same error.
  const accounts = failed.find(result => result.stage === 'health'), unposted = failed.filter(result => result.stage !== 'health');
  const names = (keep: (result: RunResult) => boolean) => results.filter(keep).map(storyName);
  const notFood = [...new Set(results.flatMap(({ art }) => (art?.notFood ?? []).flatMap(({ items }) => items)))];
  return {
    title: `Story ${results[0] ? day(results[0].targetDate) : day(record.baseDate)}`,
    body: [...lines([['게시', names(result => result.status === 'published' && !result.emptyMenu)], ['식단 없이 게시', names(result => result.status === 'published' && !!result.emptyMenu)], ['방학에 식단 없음', names(result => !!result.vacation && result.status === 'skipped')],
      ['이미 올라가 있음', names(result => result.held === ALREADY_UP)],
      [REST_DAY, names(result => resting(result.held))], ['꺼 둠', names(result => !!result.held && !resting(result.held) && result.held !== ALREADY_UP)], ['주말 쉼', names(result => result.status === 'skipped' && !result.held && !result.vacation)]]),
    ...(accounts ? [`올릴 식단은 없었지만 계정 점검에 실패했습니다: ${brief(accounts.error)}`, '다음 게시 전에 토큰이나 저장소를 고쳐야 합니다.'] : []),
    ...results.flatMap(result => unposted.includes(result) ? [`실패: ${storyName(result)} (${result.stage ?? '-'}: ${brief(result.error)})`]
      : result.warning ? [`확인 필요: ${storyName(result)} (${brief(result.warning)})`] : []),
    // Unlike the weekly feed, no later run makes up for a missing Story.
    ...(unposted.length && !record.preview ? ['아래 버튼으로 다시 올릴 수 있습니다. 게시 단계(publish)에서 실패했으면 이미 올라갔는지 계정부터 확인하세요.'] : []),
    ...(results.some(result => result.edited && result.status === 'published') ? [`직접 입력한 식단 사용: ${names(result => !!result.edited && result.status === 'published').join(', ')}`] : []),
    ...(gemini ? paid(gemini) : []),
    ...(notFood.length ? [`음식이 아니라고 보고 그림을 넣지 않은 이름: ${notFood.join(', ')}`] : []),
    // Written for GitHub, whose code and bold marks Telegram would show as they are.
    ...notices.map(notice => `\n${notice.replace(/`|\*\*/g, '')}`)],
    problem: failed.length > 0 || results.some(result => result.warning), attention: notices.length > 0, news: !!gemini?.images || notFood.length > 0,
    // The credit itself stays off this run's public log, so the bot works it out when asked.
    buttons: [...(unposted[0] ? retry({ feed: 'story', date: unposted[0].targetDate }, unposted.map(result => result.mode.split('_')[1] as Restaurant)) : []),
      ...(unposted.some(result => result.stage === 'fetch') ? [[{ text: '식단 직접 입력', data: 'm:meals' }]] : []), ...(accounts ? [[{ text: SCREENS.secrets, data: 'm:secrets' }]] : []),
      ...(notFood.length ? [[{ text: '음식이 맞는 이름 알려 주기', data: 'e:dish.food' }]] : []),
      ...(gemini?.images || gemini?.stopped ? [[{ text: '그림 비용과 잔고 보기', data: 'm:art' }]] : []), ...opens.map(screen => [{ text: SCREENS[screen], data: `m:${screen}` }])],
  };
}

export interface ReportContext { settings: Settings; jobFailed: boolean; url?: string; /** The settings were unreadable, so a preview used the defaults. */ defaults?: boolean; /** Why a run ended before it could write a record. */ reason?: string; /** Where the bot helps with that. */ help?: Button[][]; /** The operator started the run in the bot and waits for its result. */ manual?: boolean }

/**
 * What to say about a real run, or undefined when the operator does not want to hear of it. `failures` covers all
 * that needs doing, money spent and names taken for no food; what needs nothing done arrives without a sound. A run the operator asked for is
 * always answered.
 */
export function runMessage(record: RunRecord | undefined, { settings, jobFailed, url, reason, help = [], manual = false }: ReportContext): { text: string; silent: boolean; buttons: Button[][] } | undefined {
  const result = record && outcome(record), problem = jobFailed || !result || result.problem, act = problem || result.attention;
  if (!manual && (settings.notify === 'off' || (settings.notify === 'failures' && !act && !result.news))) return undefined;
  const title = result?.title ?? (reason ? '게시 실행이 아무것도 올리지 못했습니다.' : '게시 실행이 결과를 남기지 못하고 끝났습니다.');
  const link = act && url ? `\n\n${url}` : '';
  return { silent: !act && !manual, buttons: result?.buttons ?? help, text: clip([`${problem ? '❌' : act ? '⚠️' : '✅'} ${title}`, ...(result?.body ?? (reason ? [reason] : [])),
    // Such as a GitHub notice that could not be left: the results alone would not explain the mark.
    ...(jobFailed && result && !result.problem ? ['게시 뒤의 정리 단계가 오류로 끝났습니다. 실행 기록을 확인하세요.'] : []),
  ].join('\n'), MAX_TEXT - link.length) + link };
}

const attachment = async (path: string, name: string): Promise<Attachment> => ({ name, bytes: new Uint8Array(await readFile(path)) });

/** The images of a preview run and what to say below them, or only the reason why there are none. */
export async function previewMessage(record: RunRecord | undefined, { settings: stored, url, defaults }: ReportContext, today: string): Promise<{ files: Attachment[]; text: string; buttons: Button[][] }> {
  const settings = asOf(stored, today);
  if (!record) return { files: [], text: ['❌ 테스트 이미지를 만들지 못했습니다.', ...(url ? ['', url] : [])].join('\n'), buttons: [[{ text: '← 테스트 이미지', data: 'm:test' }]] };
  const weekly = isWeekly(record), { results } = record;
  const target: PostTarget = weekly ? { feed: 'weekly', date: mondayOfWeek(record.weeks[0]!) } : { feed: 'story', date: record.results[0]?.targetDate ?? record.baseDate };
  const restaurantOf = (result: RunResult | WeeklyResult) => 'kind' in result ? result.kind : result.mode.split('_')[1] as Restaurant;
  const request: PostRequest = { ...target, restaurant: results.length === 1 ? restaurantOf(results[0]!) : 'all' };
  const files = weekly
    ? record.results.flatMap(result => (result.images ?? []).map((path, index, all) => ({ path, name: `${target.date}~${addDays(target.date, 6).slice(5)} ${RESTAURANT_NAMES[result.kind]}${all.length > 1 ? ` ${index + 1}` : ''}.jpg` })))
    : record.results.flatMap(result => result.imagePath ? [{ path: result.imagePath, name: `${result.targetDate} ${storyName(result)}.jpg` }] : []);
  const failed = outcome(record).body.filter(line => line.startsWith('실패'));
  // What an image cannot show: that the scheduled run would never post it. A day that is over is not posted anyway.
  const ahead = (weekly ? addDays(target.date, 6) : target.date) >= today;
  const left = ahead && !defaults ? results.filter(result => result.status === 'preview').flatMap(result => {
    const why = result.unposted ? '방학에 식단 없음' : heldBy(settings, target.feed, restaurantOf(result), true, weekly ? undefined : target.date);
    return why && settings.posting.enabled ? [`${RESTAURANT_NAMES[restaurantOf(result)]}(${why})`] : [];
  }) : [];
  const captions = weekly ? [...new Set(record.results.flatMap(result => result.caption?.split(/\n+#/u)[0] ?? []))] : [];
  const closed = !weekly && serving(target).length < results.length ? ['학식과 교직원식당은 주말에 쉽니다.'] : [];
  const text = [`테스트 이미지: ${datedName(target, today)}`, ...closed, ...failed, ...(files.length ? [] : ['만든 이미지가 없습니다.']),
    ...(defaults ? ['저장된 설정을 읽지 못해 기본값으로 만들었습니다.'] : []),
    ...(left.length ? ['', `실제로는 저절로 올라가지 않는 식당: ${left.join(', ')}`] : []),
    ...(ahead && !settings.posting.enabled ? ['', '자동 게시를 꺼 두어 저절로 올라가지 않습니다.'] : []),
    ...(captions.length ? ['', '게시글 문구', ...captions] : []),
    ...(ahead && files.length ? ['', weekly ? '이미 올린 주의 변경 점과 다시 올린 날짜는 여기에 나오지 않습니다.' : '보관함에 없는 음식은 그림이 빠질 수 있습니다. 게시할 때는 설정에 따라 새로 그립니다.'] : []),
    ...(failed.length && url ? ['', url] : [])].join('\n');
  const postable = files.length > 0 && parsePostRequest(`${target.feed}:${target.date}`, today);
  return {
    text, buttons: [...(postable ? [[{ text: '📤 지금 올리기', data: postButton(request) }]] : []),
      [{ text: '🔄 다시 만들기', data: testButton(request) }, { text: '다른 테스트', data: 'm:test' }], [{ text: '← 처음으로', data: 'm:home' }]],
    files: await Promise.all(files.map(file => attachment(file.path, file.name))),
  };
}

/** Sends the report of the run that just ended. */
export async function reportRun(telegram: Pick<TelegramClient, 'send' | 'sendFiles'>, chat: number, record: RunRecord | undefined, preview: boolean, context: ReportContext, today = seoulDate()): Promise<void> {
  if (preview) {
    const { files, text, buttons } = await previewMessage(record, context, today);
    if (files.length) await telegram.sendFiles(chat, files);
    return telegram.send(chat, text, buttons);
  }
  const message = runMessage(record, context);
  if (message) await telegram.send(chat, message.text, message.buttons, message.silent);
}
