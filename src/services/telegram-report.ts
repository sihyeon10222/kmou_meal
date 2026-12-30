import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { clip, MAX_TEXT, type Attachment, type Button, type TelegramClient } from '../clients/telegram/client.js';
import { shortDate, weekdayName, weeklyRange } from '../domain/dates.js';
import { toWon, wonText } from '../domain/drawing-cost.js';
import { postButton, targetName, type PostTarget } from '../domain/post-request.js';
import type { Upkeep } from '../domain/publishing.js';
import { RESTAURANT_NAMES } from '../domain/restaurants.js';
import { ALREADY_UP, REST_DAY, type Settings } from '../domain/settings.js';
import type { Restaurant } from '../domain/story.js';
import type { PainterSummary } from './story/food-painter.js';
import type { RunResult } from './story/run.js';
import type { WeeklyResult } from './weekly/run.js';

/** The `.run.json` a Story or weekly run leaves in `output/`. `notices` are what its checks newly found, `opens` where the bot settles one, `gemini` what its pictures cost. */
export type RunRecord = { preview: boolean } & ({ baseDate: string; results: RunResult[]; notices?: string[]; opens?: Upkeep['opens']; gemini?: PainterSummary } | { weeks: string[]; results: WeeklyResult[] });
const isWeekly = (record: RunRecord): record is Extract<RunRecord, { weeks: unknown }> => 'weeks' in record;

/** The newest record of the directory; undefined when the run failed before it could write one. */
export async function latestRun(directory = 'output'): Promise<RunRecord | undefined> {
  const names = await readdir(directory).catch(() => []);
  const files = await Promise.all(names.filter(name => name.endsWith('.run.json')).map(async name => ({ name, at: (await stat(join(directory, name))).mtimeMs })));
  const newest = files.sort((a, b) => b.at - a.at)[0];
  return newest && JSON.parse(await readFile(join(directory, newest.name), 'utf8')) as RunRecord;
}

const storyName = (result: RunResult) => RESTAURANT_NAMES[result.mode.split('_')[1] as Restaurant] ?? result.mode;
const day = (date: string) => `${shortDate(date)}(${weekdayName(date)})`;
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
      return [...(weeks.length > 1 ? [`\n${week}`] : []),
        ...lines([['새로 올림', names('published')], ['다시 올림', names('replaced')], ['바뀐 것 없음', names('skipped', result => !result.held && !closed(result))], ['방학에 식단 없음', names('skipped', closed)],
          [REST_DAY, names('skipped', ({ held }) => resting(held))], ['꺼 둠', names('skipped', ({ held }) => !!held && !resting(held))]]),
        ...own.flatMap(result => result.status === 'failed' ? [`실패: ${RESTAURANT_NAMES[result.kind]} (${brief(result.error)})`] : [])];
    };
    // The new post is up, so the run succeeded; only the operator can still remove the one it replaced.
    const left = results.filter(result => result.status === 'replaced' && !result.replacedDeleted).map(result => RESTAURANT_NAMES[result.kind]);
    return {
      title: `주간 피드 ${weeks.join(', ')}`,
      body: [...(left.length ? [`예전 게시물이 지워지지 않았습니다: ${left.join(', ')}. Instagram에 같은 주 게시물이 두 개 있으면 오래된 것을 지워 주세요.`] : []), ...weeks.flatMap(outcomes)],
      problem: results.some(result => result.status === 'failed'), attention: left.length > 0, news: false,
      buttons: weeks.flatMap(week => retry({ feed: 'weekly', date: weeklyRange(undefined, week).monday }, results.filter(result => result.week === week && result.status === 'failed').map(result => result.kind))),
    };
  }
  const { results, notices = [], opens, gemini } = record;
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
    ...(gemini ? paid(gemini) : []),
    ...(notFood.length ? [`음식이 아니라고 보고 그림을 넣지 않은 이름: ${notFood.join(', ')}`] : []),
    // Written for GitHub, whose code and bold marks Telegram would show as they are.
    ...notices.map(notice => `\n${notice.replace(/`|\*\*/g, '')}`)],
    problem: failed.length > 0 || results.some(result => result.warning), attention: notices.length > 0, news: !!gemini?.images || notFood.length > 0,
    // The credit itself stays off this run's public log, so the bot works it out when asked.
    buttons: [...(unposted[0] ? retry({ feed: 'story', date: unposted[0].targetDate }, unposted.map(result => result.mode.split('_')[1] as Restaurant)) : []),
      ...(gemini?.images || gemini?.stopped ? [[{ text: '그림 비용과 잔고 보기', data: 'm:art' }]] : []), ...(opens ? [[{ text: '그림 모델 바꾸기', data: `m:${opens}` }]] : [])],
  };
}

export interface ReportContext { settings: Settings; jobFailed: boolean; url?: string; /** The settings were unreadable, so a preview used the defaults. */ defaults?: boolean; /** Why a run ended before it could write a record. */ reason?: string; /** The operator started the run in the bot and waits for its result. */ manual?: boolean }

/**
 * What to say about a real run, or undefined when the operator does not want to hear of it. `failures` covers all
 * that needs doing, money spent and names taken for no food; what needs nothing done arrives without a sound. A run the operator asked for is
 * always answered.
 */
export function runMessage(record: RunRecord | undefined, { settings, jobFailed, url, reason, manual = false }: ReportContext): { text: string; silent: boolean; buttons: Button[][] } | undefined {
  const result = record && outcome(record), problem = jobFailed || !result || result.problem, act = problem || result.attention;
  if (!manual && (settings.notify === 'off' || (settings.notify === 'failures' && !act && !result.news))) return undefined;
  const title = result?.title ?? (reason ? '게시 실행이 아무것도 올리지 못했습니다.' : '게시 실행이 결과를 남기지 못하고 끝났습니다.');
  const link = act && url ? `\n\n${url}` : '';
  return { silent: !act && !manual, buttons: result?.buttons ?? [], text: clip([`${problem ? '❌' : act ? '⚠️' : '✅'} ${title}`, ...(result?.body ?? (reason ? [reason] : [])),
    // Such as a GitHub notice that could not be left: the results alone would not explain the mark.
    ...(jobFailed && result && !result.problem ? ['게시 뒤의 정리 단계가 오류로 끝났습니다. 실행 기록을 확인하세요.'] : []),
  ].join('\n'), MAX_TEXT - link.length) + link };
}

const attachment = async (path: string, name: string): Promise<Attachment> => ({ name, bytes: new Uint8Array(await readFile(path)) });

/** The images of a preview run with a caption, or only the reason why there are none. */
export async function previewMessage(record: RunRecord | undefined, { url, defaults }: ReportContext): Promise<{ files: Attachment[]; text: string }> {
  if (!record) return { files: [], text: ['❌ 테스트 이미지를 만들지 못했습니다.', ...(url ? ['', url] : [])].join('\n') };
  const files = isWeekly(record)
    ? record.results.flatMap(result => (result.images ?? []).map((path, index, all) => ({ path, name: `${result.week} ${RESTAURANT_NAMES[result.kind]}${all.length > 1 ? ` ${index + 1}` : ''}.jpg` })))
    : record.results.flatMap(result => result.imagePath ? [{ path: result.imagePath, name: `${result.targetDate} ${storyName(result)}.jpg` }] : []);
  const { title, body } = outcome(record);
  const failed = body.filter(line => /^(실패|주말 쉼)/.test(line));
  const text = [`테스트 이미지: ${title}`, ...failed, ...(files.length ? [] : ['만든 이미지가 없습니다.']),
    ...(defaults ? ['저장된 설정을 읽지 못해 기본값으로 만들었습니다.'] : []), '',
    isWeekly(record) ? '이미 올린 주의 변경 점과 재게시 날짜는 여기에 나오지 않습니다.' : '보관함에 없는 음식은 그림이 빠질 수 있습니다. 게시할 때는 설정에 따라 새로 그립니다.',
    ...(failed.length && url ? [url] : [])].join('\n');
  return { files: await Promise.all(files.map(file => attachment(file.path, file.name))), text };
}

/** Sends the report of the run that just ended. */
export async function reportRun(telegram: Pick<TelegramClient, 'send' | 'sendFiles'>, chat: number, record: RunRecord | undefined, preview: boolean, context: ReportContext): Promise<void> {
  if (preview) {
    const { files, text } = await previewMessage(record, context);
    return files.length ? telegram.sendFiles(chat, files, text) : telegram.send(chat, text);
  }
  const message = runMessage(record, context);
  if (message) await telegram.send(chat, message.text, message.buttons, message.silent);
}
