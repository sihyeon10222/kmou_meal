import type { CronJobs } from '../clients/cron-job/schedule.js';
import type { GitHubActions, WorkflowRun } from '../clients/github/actions.js';
import type { DrawnFood } from '../clients/supabase/drawn-foods.js';
import type { Button, Screen, TelegramClient } from '../clients/telegram/client.js';
import { isoWeek, seoulDate, weekdayName, weeklyRange } from '../domain/dates.js';
import { CREDIT_VARIABLE, creditLeft, monthsSince, parseCredit, parseReload, toUsd, wonText, type CreditReading } from '../domain/drawing-cost.js';
import { EDITS_VARIABLE, parseMenuEdits, serializeMenuEdits } from '../domain/menu-edits.js';
import { RESTAURANT_NAMES } from '../domain/restaurants.js';
import { normalizeModel } from '../domain/picture-model.js';
import { datedName, parsePostRequest, postButton, serving, targetName, type PostRequest } from '../domain/post-request.js';
import { dayLabel, lastDue, normalizeResumeDate, runTime, seoulTime, targetsOn, timeLabel } from '../domain/schedule.js';
import { DEFAULT_READERS } from '../domain/reader-model.js';
import { asOf, BUDGET_VARIABLE, DEFAULT_SETTINGS, drawingBudget, normalizeTime, parseSettings, serializeSettings, type Feed, type Settings } from '../domain/settings.js';
import type { Restaurant } from '../domain/story.js';
import { confirmedAt, cronScreen, healthScreen, helpScreen, revertScreen, secretsScreen } from './care.js';
import { answerDishes, isDishField, pressDishes, type DishStep, type FindPicture } from './dishes.js';
import { answerInfo, pressInfo } from './info.js';
import { answerMeals, isMealField, mealsScreen, pressMeals, type MealState, type MealStep, type ReadSchool } from './meals.js';
import { amountQuestion, applyButton, asAmountField, nextRunsText, readAmount, RELOAD_FIELD, reloadQuestion, restoreDefaults, RESUME_FIELD, resumeQuestion, revertOne, screen, type Spending } from './menu.js';
import { chosenModel, confirmScreen, MODEL_FIELD, modelQuestion, priceText, type ModelList } from './model.js';
import { confirmed, drawnScreen, pictureButtons, pictureCaption, redrawScreen } from './pictures.js';
import { pickScreen, postedRestaurants, pressPost } from './post.js';
import { asTestField, pressTest, readTest, restaurantScreen, testQuestion, testScreen } from './preview.js';
import { answerReader, isReaderField, readerQuestion, readersScreen, type ReaderCatalog } from './readers.js';
import { pressUnlock, statusScreen, type PostRecords } from './status.js';
import { OLD_BUTTON, type Step } from './step.js';
import { answerText, isTextField, textQuestion } from './texts.js';
import { asTimeField, dueLabel, leftOut, timeQuestion, withTime } from './times.js';

const VARIABLE = 'KMOU_SETTINGS';
const PREVIEW_WORKFLOW = 'preview.yml', PICTURE_WORKFLOW = 'redraw.yml', CHECK_WORKFLOW = 'check.yml', CI_WORKFLOW = 'ci.yml';
const WORKFLOWS = [['daily.yml', 'Story'], ['weekly.yml', '주간 식단표'], [PREVIEW_WORKFLOW, '테스트'], [PICTURE_WORKFLOW, '그림'], [CHECK_WORKFLOW, '전체 점검'], [CI_WORKFLOW, '코드 검사']] as const;
/** What daily.yml and weekly.yml add to the name of a run that posts nothing, and of one the operator started here. */
const PREVIEW_MARK = '(미리보기)', MANUAL_MARK = '(직접)';
/** The workflows cron-job.org starts. They share one queue on GitHub, where a third run pushes the waiting one out. */
const PUBLISHING: Readonly<Record<Feed, string>> = { story: 'daily.yml', weekly: 'weekly.yml' };
const FEEDS = ['weekly', 'story'] as const satisfies readonly Feed[];
/** What a scheduled run is started with, here as at cron-job.org. */
const SCHEDULED: Readonly<Record<Feed, Record<string, string>>> = { story: { preview: 'false' }, weekly: { restaurant: 'all', preview: 'false', force: 'false' } };
/** A run counts for its time from this long before it: the clocks differ a little. */
const EARLY_MS = 30 * 60_000;
/** Asked by the database's own clock, with a secret that can do nothing else. */
const WATCH_HEADER = 'X-Kmou-Watch';

export interface BotOptions {
  telegram: Pick<TelegramClient, 'send' | 'ask' | 'edit' | 'answer' | 'sendPhoto'>;
  github: Pick<GitHubActions, 'readVariable' | 'writeVariable' | 'dispatch' | 'runs'>;
  /** Telegram repeats it in a header of every webhook call. */
  webhookSecret: string;
  /** The only Telegram user the bot answers. */
  owner: number;
  repo: string;
  /** What a month's pictures cost; without it the picture screen says that it does not know. */
  spend?: (month: string) => Promise<{ usd: number; images: number }>;
  /** The models that draw pictures and their prices, as Google's pages have them now. */
  models?: () => Promise<ModelList>;
  /** What the public records say about the posts. */
  records?: PostRecords;
  /** The pictures Gemini drew, and where Telegram finds one. */
  pictures?: { list: () => Promise<DrawnFood[]>; url: (id: string) => string };
  /** Moves the daily runs; without its key the times are shown but cannot be changed. */
  cron?: Pick<CronJobs, 'setDaily' | 'daily'> & { /** Puts the whole job back, with a token that works. */ restore: (workflow: string, title: string, time: string, inputs: Record<string, string>) => Promise<void> };
  /** The school's menu of a day, shown before the operator changes it. */
  school?: ReadSchool;
  /** Cloudflare's catalog of the models that read dishes. */
  readers?: ReaderCatalog;
  /** The pictures that are part of the code. */
  findPicture?: FindPicture;
  /** Lets the nightly check of the schedule in, and only that. Unset, there is no such check. */
  watchSecret?: string;
  now?: () => Date;
  sleep?: (ms: number) => Promise<unknown>;
}

interface User { id: number }
interface Message { message_id: number; from?: User; chat: { id: number; type: string }; text?: string; photo?: unknown; reply_to_message?: { from?: User & { is_bot?: boolean }; text?: string } }
interface Update { message?: Message; callback_query?: { id: string; from: User; message?: Message; data?: string } }

/** Compares in constant time, so the answer's timing tells nothing about the secret. */
function sameSecret(given: string | null, expected: string): boolean {
  const encoder = new TextEncoder(), left = encoder.encode(given ?? ''), right = encoder.encode(expected);
  let difference = left.length ^ right.length;
  for (let index = 0; index < right.length; index++) difference |= (left[index] ?? 0) ^ right[index]!;
  return expected.length > 0 && difference === 0;
}

const describe = (error: unknown) => error instanceof Error ? error.message : '알 수 없는 오류';
/** Settings that cannot be read must not be overwritten: the operator restores them on purpose. */
class BrokenSettings extends Error {}

/** The webhook: `POST` for Telegram's updates, `GET` for the Daily run's check of the bot and its token and, with its own secret, the check of the schedule. */
export function createBot({ telegram, github, webhookSecret, owner, repo, spend, models, records, pictures, cron, school, readers, findPicture, watchSecret = '', now = () => new Date(), sleep = ms => new Promise(resolve => { setTimeout(resolve, ms); }) }: BotOptions): (request: Request) => Promise<Response> {
  const today = () => seoulDate(now());

  const readSettings = async (): Promise<Settings> => {
    const stored = await github.readVariable(VARIABLE);
    try { return asOf(parseSettings(stored).settings, today()); } catch (error) { throw new BrokenSettings(describe(error)); }
  };
  /** Saves the settings. A time that differs from `before` is moved at cron-job.org first, and back again when anything after it fails. */
  async function save(settings: Settings, before = settings): Promise<void> {
    const moved = FEEDS.filter(feed => runTime(settings, feed) !== runTime(before, feed));
    if (moved.length && !cron) throw new Error('cron-job.org의 API 키가 없어 올리는 시각을 바꿀 수 없습니다.');
    if (moved.length) settings.posting.timesSetAt = now().toISOString();
    const started: Feed[] = [];
    try {
      for (const feed of moved) { started.push(feed); await cron!.setDaily(PUBLISHING[feed], runTime(settings, feed)); }
      await github.writeVariable(VARIABLE, serializeSettings(settings));
    } catch (error) {
      for (const feed of started) await cron!.setDaily(PUBLISHING[feed], runTime(before, feed)).catch(() => undefined);
      throw error;
    }
  }

  const mealState = async (): Promise<MealState> => ({ edits: parseMenuEdits(await github.readVariable(EDITS_VARIABLE)).edits, today: today(), school: async (restaurant, date) => school?.(restaurant, date) });
  async function followMeals(chat: number, { edits, ask: next, ...rest }: MealStep): Promise<{ screen?: Screen; note?: string; alert?: boolean }> {
    if (edits) await github.writeVariable(EDITS_VARIABLE, serializeMenuEdits(edits, today()));
    if (next) return ask(chat, next);
    return { ...rest, ...(edits && !rest.note ? { note: '저장했습니다' } : {}) };
  }
  /** What cron-job.org has for both runs. */
  async function schedules(): Promise<Parameters<typeof healthScreen>[1]> {
    if (!cron) return undefined;
    const read = (feed: Feed) => cron.daily(PUBLISHING[feed]).then(time => ({ time }), (error: unknown) => ({ trouble: describe(error) }));
    // One after the other: cron-job.org takes only a few requests a second.
    const weekly = await read('weekly'), story = await read('story');
    return { weekly, story };
  }

  /** The prepaid credit, worked out from the last balance the operator told; null before the first one. */
  async function credit(): Promise<NonNullable<Spending['credit']> | null> {
    const reading = parseCredit(await github.readVariable(CREDIT_VARIABLE));
    if (!reading) return null;
    if (!spend) throw new Error('그림 비용을 읽을 저장소가 없습니다.');
    const months = await Promise.all(monthsSince(reading, today()).map(month => spend(month)));
    return { left: creditLeft(reading, months.map(({ usd }) => usd)), reading };
  }
  const modelList = async (): Promise<ModelList | undefined> => models?.().catch(() => undefined);
  const monthlyBudget = async (settings: Settings): Promise<number | undefined> =>
    settings.art.monthlyBudget ?? github.readVariable(BUDGET_VARIABLE).then(value => drawingBudget(settings, value), () => undefined);
  /** A figure that cannot be read says so on its line; the switches beside it still work. */
  async function spending(settings: Settings): Promise<Spending> {
    const [list, budget, spent, left] = await Promise.all([
      modelList(),
      monthlyBudget(settings),
      spend?.(today().slice(0, 7)).catch(() => undefined),
      credit().catch(() => undefined),
    ]);
    return { list, ...(budget === undefined ? {} : { budget }), ...(spent ? { spent } : {}), ...(left === undefined ? {} : { credit: left }) };
  }
  const show = async (name: string, settings: Settings): Promise<Screen> => screen(name, settings, now(),
    name === 'art' || name === 'budget' ? await spending(settings) : name === 'model' ? { list: await modelList() } : undefined, cron !== undefined);

  /** The question before another model is saved, or why the name will not do. */
  async function askModel(name: string, settings: Settings): Promise<{ id: string; screen: Screen } | { refused: string }> {
    const [list, budget] = await Promise.all([modelList(), monthlyBudget(settings)]), id = normalizeModel(name);
    const chosen = id === undefined ? { refused: '모델명은 영문, 숫자, 하이픈(-), 점(.)으로 적어 주세요.' } : chosenModel(id, list);
    if ('refused' in chosen) return chosen;
    if (chosen.id === settings.art.model) return { refused: `지금 쓰는 모델입니다: ${chosen.id}` };
    return { id: chosen.id, screen: confirmScreen(chosen.id, settings.art.model, list, budget) };
  }

  /**
   * Every other check rides on a run, so none of them notices that runs stopped starting: cron-job.org is down or its
   * GitHub token was refused. Says nothing when all of today's began, whatever became of them: a failed run reports
   * itself. One that GitHub never got to start, or cancelled, may not have, and running it again could post twice.
   */
  async function watchSchedule(): Promise<{ ok: boolean; missing: string[] }> {
    const date = today();
    // Settings that cannot be read do not mute it.
    const settings = await readSettings().catch(() => undefined);
    const tell = async (text: string, buttons: Button[][] = []) => { if (settings?.notify !== 'off') await telegram.send(owner, text, buttons); };
    const known = settings ?? DEFAULT_SETTINGS, due = FEEDS.map(feed => ({ feed, file: PUBLISHING[feed], name: dueLabel(known, feed, now()), ...lastDue(known, feed, now()) }));
    let runs: WorkflowRun[][];
    try {
      runs = await Promise.all(due.map(async ({ file, at }) => (await github.runs(file, 20)).filter(run =>
        Date.parse(run.createdAt) >= at.getTime() - EARLY_MS && !run.title.includes(PREVIEW_MARK) && !run.title.includes(MANUAL_MARK))));
    } catch (error) {
      // The Daily run reports a refused token too, so a night that cannot be checked is worth one message a week.
      if (weekdayName(date) === '일') await tell(`❌ 예약된 실행이 시작됐는지 확인하지 못했습니다: ${describe(error)}`);
      return { ok: false, missing: [] };
    }
    const began = ({ status, conclusion }: WorkflowRun) => status === 'in_progress' || (status === 'completed' && conclusion !== 'cancelled' && conclusion !== 'startup_failure');
    // Before its time was moved there was no run to wait for.
    const expected = ({ at }: { at: Date }) => !known.posting.timesSetAt || at.getTime() >= Date.parse(known.posting.timesSetAt);
    const late = due.map((run, index) => ({ ...run, last: runs[index]![0], fine: !expected(run) || runs[index]!.some(began) })).filter(({ fine }) => !fine);
    const missing = late.filter(({ last }) => !last), stuck = late.filter(({ last }) => last);
    if (late.length) {
      const paused = settings?.posting.enabled === false;
      // A run that would have posted nothing that day is worth knowing about, but not worth starting by hand.
      const lost = missing.flatMap(({ feed, date: day }) => (settings ? targetsOn(settings, feed, day) : []).map(target => ({ feed, date: target }))).filter(target => parsePostRequest(`${target.feed}:${target.date}`, date));
      // Only today's: a day later the run would look at other menus than the one that was missed.
      const again = settings?.restartMissed && !paused ? missing.filter(run => run.date === date) : [], restarted: string[] = [];
      for (const { feed, file, name } of again) await github.dispatch(file, SCHEDULED[feed]).then(() => restarted.push(name), () => undefined);
      if (restarted.length) {
        await tell(`⚠️ 예약된 실행이 시작되지 않아 봇이 대신 시작했습니다: ${restarted.join(', ')}\n\n결과는 따로 알려 드립니다. 내일도 그러면 예약이 고장 난 것이니 아래에서 예약을 다시 맞춰 주세요.`, [[{ text: '🔧 예약 다시 맞추기', data: 'm:cron' }], [{ text: '최근 실행', data: 'm:runs' }]]);
        if (restarted.length === late.length) return { ok: false, missing: late.map(({ file }) => file) };
      }
      await tell(['❌ 예약된 실행이 돌지 않았습니다.', '',
        ...missing.map(({ name }) => `- ${name}: 실행 기록이 없습니다`), ...stuck.map(({ name, last }) => `- ${name}: ${last!.status === 'completed' ? '취소됐습니다' : '아직 대기 중입니다'}`), '',
        ...(missing.length ? ['cron-job.org의 예약이 꺼졌거나 거기에 넣은 GitHub 토큰이 거절됐을 수 있습니다. 내일도 그러면 예약 다시 맞추기를 눌러 주세요.'] : []),
        ...(stuck.length ? ['취소되거나 대기 중인 실행은 기록과 계정을 먼저 확인하세요. 일부가 이미 올라갔을 수 있습니다.'] : []),
        ...(paused ? ['자동 게시를 꺼 둔 상태라 빠진 게시물은 없습니다.']
          : lost.length ? ['아래 버튼으로 지금 올릴 수 있습니다. 이미 올라간 식당은 건너뜁니다.']
          : !settings ? ['저장된 설정도 읽지 못하고 있습니다. /menu에서 먼저 고치세요.']
          : missing.length ? ['설정에서 쉬는 날이라 빠진 게시물은 없습니다.'] : [])].join('\n'),
      [...lost.map((target): Button[] => [{ text: `📤 ${targetName(target)} 올리기`, data: postButton({ ...target, restaurant: 'all' }) }]),
        ...stuck.map(({ name, last }): Button[] => [{ text: `${name} 기록 보기`, url: last!.url }]),
        ...(missing.length && cron ? [[{ text: '🔧 예약 다시 맞추기', data: 'm:cron' }]] : []), ...(settings && !settings.restartMissed && !paused && lost.length ? [[{ text: '다음부터 저절로 시작하게 하기', data: 's:restart:1' }]] : [])]);
    }
    return { ok: !late.length, missing: late.map(({ file }) => file) };
  }

  const brokenScreen = (error: BrokenSettings): Screen => ({
    text: `저장된 설정을 읽지 못했습니다: ${error.message}\n\n고칠 때까지 게시 실행은 아무것도 올리지 않고 실패합니다. GitHub 변수 ${VARIABLE}에서 직접 고치거나, 모든 설정을 기본값으로 되돌릴 수 있습니다. 되돌리면 자동 게시는 꺼진 채로 시작합니다.`,
    buttons: [[{ text: '기본값으로 되돌리기', data: 'x:reset' }], [{ text: 'GitHub에서 고치기', url: `https://github.com/${repo}/settings/variables/actions` }]],
  });

  const publishingRuns = async () => (await Promise.all(FEEDS.map(feed => github.runs(PUBLISHING[feed], 10)))).flat();
  const status = (settings: Settings) => statusScreen(settings, now(), records, async () => (await publishingRuns()).some(run => run.status !== 'completed'), nextRunsText(settings, now()));

  /** What a run was about, from the date and the restaurant the workflows put at the end of its name. */
  function about(title: string): string {
    const found = / (\d{4}-(?:\d{2}-\d{2}|W\d{2})) ([a-z]+)$/.exec(title);
    if (!found) return '';
    const week = found[1]!.includes('W'), target = { feed: week ? 'weekly' : 'story', date: week ? weeklyRange(undefined, found[1]).monday : found[1]! } as const;
    return ` ${datedName(target, today())}, ${RESTAURANT_NAMES[found[2] as Restaurant] ?? '모두'}`;
  }
  async function runsScreen(): Promise<Screen> {
    const lists = await Promise.all(WORKFLOWS.map(async ([file, label]) => (await github.runs(file, 4)).map(run => ({ ...run, label: run.title.includes(PREVIEW_MARK) ? `${label} 미리보기` : run.title.includes(MANUAL_MARK) ? `${label} 직접` : label }))));
    const runs = lists.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 10);
    const state = ({ status, conclusion }: WorkflowRun) => status !== 'completed' ? '⏳ 실행 중' : conclusion === 'success' ? '✅ 성공' : conclusion === 'cancelled' ? '⚪️ 취소' : '❌ 실패';
    const line = (run: typeof runs[number], index: number) => {
      const at = new Date(run.createdAt), what = about(run.title);
      return `${index + 1}. ${dayLabel(seoulDate(at))} ${seoulTime(at)} ${state(run)} ${run.label}${what && `:${what}`}`;
    };
    const links = runs.map((run, index): Button => ({ text: String(index + 1), url: run.url }));
    return {
      text: runs.length ? `최근 실행\n\n${runs.map(line).join('\n')}\n\n번호를 누르면 GitHub 기록이 열립니다.` : '최근 실행이 없습니다.',
      buttons: [links.slice(0, 5), links.slice(5), [{ text: '새로 고침', data: 'm:runs' }, { text: '← 처음으로', data: 'm:home' }]].filter(row => row.length),
    };
  }

  async function requestTest({ feed, date, restaurant }: PostRequest): Promise<Screen> {
    await github.dispatch(PREVIEW_WORKFLOW, feed === 'story' ? { kind: feed, restaurant, date } : { kind: feed, restaurant, week: isoWeek(date) });
    const names = restaurant === 'all' ? serving({ feed, date }) : [restaurant];
    return {
      text: `테스트 이미지를 요청했습니다: ${datedName({ feed, date }, today())}\n${names.map(name => RESTAURANT_NAMES[name]).join(', ')}\n\n몇 분 안에 여기로 보냅니다. 오지 않으면 최근 실행을 확인하세요.`,
      buttons: [[{ text: '하나 더 만들기', data: 'm:test' }, { text: '최근 실행', data: 'm:runs' }], [{ text: '← 처음으로', data: 'm:home' }]],
    };
  }

  const busyScreen = (run: WorkflowRun, text: string, back: Button): Screen => ({ text, buttons: [[{ text: '진행 상황 보기', url: run.url }], [back]] });
  /**
   * Starts the run that posts. It waits until GitHub lists the run: Telegram delivers presses one at a time, so a
   * second tap finds it and does not start another.
   */
  async function postNow(request: PostRequest, extra: { force?: boolean; unlock?: boolean }, settings: Settings): Promise<Screen> {
    const before = await publishingRuns(), running = before.find(run => run.status !== 'completed');
    if (running) return busyScreen(running, '지금 다른 게시 실행이 돌고 있습니다. 방금 올리기를 눌렀다면 그대로 두세요. 아니면 끝난 뒤에 다시 올려 주세요.', { text: '← 지금 올리기', data: 'm:post' });
    const { feed, date, restaurant } = request;
    await github.dispatch(PUBLISHING[feed], {
      restaurant, ...(feed === 'story' ? { date } : { week: isoWeek(date) }), preview: 'false', force: String(extra.force ?? false), manual: 'true', ...(extra.unlock ? { unlock: 'true' } : {}),
    });
    let started: WorkflowRun | undefined;
    for (let attempt = 0; attempt < 8 && !started; attempt++) {
      await sleep(1_000);
      started = (await publishingRuns().catch(() => [])).find(run => !before.some(old => old.url === run.url));
    }
    return {
      text: `올리기를 시작했습니다: ${targetName(request)}\n${postedRestaurants(request, settings).map(name => RESTAURANT_NAMES[name]).join(', ')}\n\n몇 분 안에 결과를 여기로 보냅니다.`,
      buttons: [...(started ? [[{ text: '진행 상황 보기', url: started.url }]] : []), [{ text: '게시 현황', data: 'm:posts' }, { text: '← 처음으로', data: 'm:home' }]],
    };
  }

  /** `d:show:`, `d:ask:`, `d:go:` and `d:undo:` with a picture's id. Undefined for one that is not used any more, or an old confirmation. */
  async function pressPicture(chat: number, data: string, settings: Settings): Promise<Screen | 'shown' | undefined> {
    const [, step, id, shown] = data.split(':'), food = (await pictures?.list())?.find(entry => entry.id === id);
    if (!food) return undefined;
    if (step === 'show') { await telegram.sendPhoto(chat, pictures!.url(food.id), pictureCaption(food), pictureButtons(food.id)); return 'shown'; }
    const { model } = settings.art;
    if (step === 'ask') return redrawScreen(food, model, priceText(model, await modelList()), now());
    if (step !== 'undo' && !(step === 'go' && confirmed(shown, now()))) return undefined;
    // A nightly run may be reading or drawing pictures, and a second tap must not pay twice.
    const running = [...await publishingRuns(), ...await github.runs(PICTURE_WORKFLOW, 5)].find(run => run.status !== 'completed');
    if (running) return busyScreen(running, '지금 다른 실행이 돌고 있습니다. 끝난 뒤에 다시 눌러 주세요.', { text: '← 새로 그린 그림', data: 'm:drawn' });
    const known = new Set((await github.runs(PICTURE_WORKFLOW, 5)).map(run => run.url));
    await github.dispatch(PICTURE_WORKFLOW, { action: step === 'go' ? 'redraw' : 'undo', id: food.id });
    for (let attempt = 0; attempt < 8; attempt++) {
      await sleep(1_000);
      if ((await github.runs(PICTURE_WORKFLOW, 5).catch(() => [])).some(run => !known.has(run.url))) break;
    }
    return { text: `${food.name}: ${step === 'go' ? '새 그림을 그리고 있습니다' : '이전 그림으로 바꾸고 있습니다'}. 몇 분 안에 여기로 보냅니다.`, buttons: [[{ text: '최근 실행', data: 'm:runs' }, { text: '← 새로 그린 그림', data: 'm:drawn' }]] };
  }

  const ask = async (chat: number, { text, placeholder }: { text: string; placeholder: string }) => { await telegram.ask(chat, text, placeholder); return {}; };
  const lostRuns = (before: Settings, after: Settings) => FEEDS.map(feed => leftOut(before, after, feed, now())).find(text => text !== undefined);
  async function follow(chat: number, { save: changed, ask: next, screen: shown, note, alert, photo }: Step & Pick<DishStep, 'photo'>, settings: Settings): Promise<{ screen?: Screen; note?: string; alert?: boolean }> {
    if (changed) await save(changed, settings);
    // A picture Telegram cannot fetch must not hide that the setting was saved.
    if (photo) await telegram.sendPhoto(chat, photo.url, photo.caption).catch(() => undefined);
    if (next) return ask(chat, next);
    return { ...(shown ? { screen: shown } : {}), ...(note ? { note } : changed ? { note: '저장했습니다' } : {}), ...(alert ? { alert } : {}) };
  }
  /** The screen a button leads to, after doing what it asks. Undefined for one that only starts a question. */
  async function press(chat: number, data: string): Promise<{ screen?: Screen; note?: string; alert?: boolean }> {
    if (data === 'm:runs') return { screen: await runsScreen() };
    if (data === 'x:reset') {
      // Only what is broken is replaced: an old message still carries this button after the settings were repaired.
      const readable = await readSettings().catch((error: unknown) => { if (error instanceof BrokenSettings) return undefined; throw error; });
      if (readable) return { screen: screen('home', readable, now()) };
      const settings = parseSettings(undefined).settings;
      settings.posting.enabled = false;
      settings.posting.pausedOn = today();
      if (cron) {
        // Nobody can read any more which times the broken settings had.
        settings.posting.timesSetAt = now().toISOString();
        try { for (const feed of FEEDS) await cron.setDaily(PUBLISHING[feed], runTime(settings, feed)); }
        catch (error) { await telegram.send(chat, `⚠️ 올리는 시각을 기본값으로 맞추지 못했습니다: ${describe(error)}\n\ncron-job.org에서 예약 시각을 확인하세요.`); }
      }
      await save(settings);
      return { screen: screen('home', settings, now()), note: '기본값으로 되돌렸습니다' };
    }
    // Test images need no settings of the bot's: a run draws with the defaults when they cannot be read.
    if (data === 'm:test') return { screen: testScreen(today()) };
    if (data.startsWith('t:')) {
      const next = pressTest(data, today());
      return 'request' in next ? { screen: await requestTest(next.request), note: '요청했습니다' } : { screen: next.screen, ...(next.note ? { note: next.note, alert: true } : {}) };
    }
    const code = data.startsWith('e:') ? data.slice(2) : undefined, testField = asTestField(code);
    if (testField) return ask(chat, testQuestion(testField));
    if (data === 'm:secrets') return { screen: secretsScreen(repo) };
    if (data === 'm:revert') return { screen: revertScreen(repo) };
    if (data === 'm:help') return { screen: helpScreen(repo) };
    if (data === 'v:check' || data === 'v:ci') {
      await github.dispatch(data === 'v:ci' ? CI_WORKFLOW : CHECK_WORKFLOW, {});
      const text = data === 'v:ci' ? '코드 검사를 다시 시작했습니다. 3분쯤 뒤 최근 실행에서 코드 검사가 성공으로 나오면 지금 올리기로 올려 주세요.' : '전체 점검을 시작했습니다. 2~3분 뒤 결과를 여기로 보냅니다.';
      return { screen: { text, buttons: [[{ text: '최근 실행', data: 'm:runs' }, { text: '← 점검과 수리', data: 'm:health' }]] } };
    }
    if (data === 'm:meals') return { screen: mealsScreen(await mealState()) };
    if (data.startsWith('f:') || isMealField(code)) return followMeals(chat, await pressMeals(data, await mealState()));
    const settings = await readSettings();
    if (data === 'm:health') return { screen: healthScreen(settings, await schedules()) };
    if (data === 'm:cron' && cron) return { screen: cronScreen(settings, now()) };
    if (data.startsWith('v:cron:') && cron) {
      if (!confirmedAt(data.slice(7), now())) return { screen: cronScreen(settings, now()), note: OLD_BUTTON, alert: true };
      for (const feed of FEEDS) { await cron.restore(PUBLISHING[feed], feed === 'story' ? 'KMOU Story' : 'KMOU 주간 피드', runTime(settings, feed), SCHEDULED[feed]); await sleep(1_000); }
      return { screen: healthScreen(settings, await schedules()), note: '예약을 다시 맞췄습니다' };
    }
    if (data === 'm:readers') return { screen: await readersScreen(settings, readers) };
    if (data === 'c:ai:default') {
      Object.assign(settings.art, DEFAULT_READERS);
      await save(settings);
      return { screen: await readersScreen(settings, readers), note: '처음 모델로 되돌렸습니다' };
    }
    if (isReaderField(code)) return ask(chat, readerQuestion(code, settings));
    if (isTextField(code)) return ask(chat, textQuestion(code, settings));
    if (data.startsWith('g:') || isDishField(code)) return follow(chat, pressDishes(data, settings), settings);
    if (code === RELOAD_FIELD) return ask(chat, reloadQuestion);
    if (data === 'm:posts') return { screen: await status(settings) };
    if (data.startsWith('l:')) {
      const next = pressUnlock(data, now());
      if (!next) return { screen: await status(settings), note: OLD_BUTTON, alert: true };
      if ('screen' in next) return { screen: next.screen };
      const { monday, restaurant } = next.unlock;
      return { screen: await postNow({ feed: 'weekly', date: monday, restaurant }, { unlock: true }, settings) };
    }
    if (data === 'm:drawn') return { screen: drawnScreen(await pictures?.list().catch(() => undefined)) };
    if (data.startsWith('d:')) {
      const next = await pressPicture(chat, data, settings);
      if (next === 'shown') return {};
      return next ? { screen: next } : { screen: drawnScreen(await pictures?.list().catch(() => undefined)), note: OLD_BUTTON, alert: true };
    }
    if (data === 'm:post') return { screen: pickScreen(now()) };
    if (data.startsWith('n:')) {
      const next = pressPost(data, settings, now());
      return 'request' in next ? { screen: await postNow(next.request, { force: next.force }, settings) } : { screen: next.screen, ...(next.note ? { note: next.note, alert: true } : {}) };
    }
    if (data.startsWith('x:defaults:')) {
      const restored = restoreDefaults(settings, data.slice('x:defaults:'.length));
      if (!restored) return { screen: screen('changes', settings, now()), note: '그 사이 설정이 바뀌었습니다. 다시 확인해 주세요.', alert: true };
      await save(restored, settings);
      return { screen: screen('changes', restored, now()), note: '기본값으로 되돌렸습니다' };
    }
    if (data.startsWith('x:one:')) {
      const [index = '', mark = ''] = data.slice('x:one:'.length).split(':'), reverted = revertOne(settings, index, mark);
      if (!reverted) return { screen: screen('changes', settings, now()), note: '그 사이 설정이 바뀌었습니다. 다시 확인해 주세요.', alert: true };
      await save(reverted.settings, settings);
      return { screen: screen('changes', reverted.settings, now()), note: `기본값으로 되돌렸습니다: ${reverted.name}` };
    }
    if (data === `e:${RESUME_FIELD}` && !settings.posting.enabled) return ask(chat, resumeQuestion(settings));
    const timeField = data.startsWith('e:') ? asTimeField(data.slice(2)) : undefined;
    if (timeField && cron) return ask(chat, timeQuestion(timeField, settings));
    const model = /^([cx]):model:(.+)$/.exec(data);
    if (model) {
      // Asked again before saving: an old message may offer what Google has taken off its list since.
      const asked = await askModel(model[2]!, settings);
      if ('refused' in asked) return { screen: await show('model', settings), note: asked.refused, alert: true };
      if (model[1] === 'c') return { screen: asked.screen };
      settings.art.model = asked.id;
      await save(settings);
      return { screen: await show('art', settings), note: '저장했습니다' };
    }
    if (data === `e:${MODEL_FIELD}`) return ask(chat, modelQuestion(settings.art.model));
    const amount = data.startsWith('e:') ? asAmountField(data.slice(2)) : undefined;
    if (amount) return ask(chat, amountQuestion(amount));
    const info = pressInfo(data, settings, today());
    if (info) return follow(chat, info, settings);
    const applied = applyButton(data, settings, now());
    if (applied?.refused) return { screen: await show(applied.screen, applied.settings), note: applied.refused, alert: true };
    if (applied) {
      await save(applied.settings, settings);
      const lost = lostRuns(settings, applied.settings);
      return { screen: await show(applied.screen, applied.settings), note: lost ?? '저장했습니다', alert: lost !== undefined };
    }
    return { screen: await show(data.startsWith('m:') ? data.slice(2) : 'home', settings) };
  }

  /** An answer to one of the bot's questions, or anything else, which opens the menu. */
  async function read(message: Message): Promise<void> {
    const chat = message.chat.id, asked = message.reply_to_message;
    const code = asked?.from?.is_bot ? /#([a-z.-]+(?:@\d{4}-\d{2}-\d{2})?)$/.exec(asked.text?.trim() ?? '')?.[1] : undefined;
    const text = message.text ?? '';
    const reply = (shown: Screen) => telegram.send(chat, shown.text, shown.buttons);
    const testField = asTestField(code);
    if (testField && !text.startsWith('/')) {
      const target = readTest(testField, text, today());
      if (target) return reply(restaurantScreen(target, today()));
      const { text: again, placeholder } = testQuestion(testField);
      return telegram.ask(chat, `날짜를 읽지 못했거나 고를 수 없는 날짜입니다.\n\n${again}`, placeholder);
    }
    // The commands behind Telegram's own menu button.
    const command = /^\/([a-z]+)/.exec(text)?.[1];
    if (command === 'test') return reply(testScreen(today()));
    if (command === 'runs') return reply(await runsScreen());
    if (command === 'help') return reply(helpScreen(repo));
    if (command === 'meals') return reply(mealsScreen(await mealState()));
    const answered = ({ screen: shown, note }: { screen?: Screen; note?: string }) => shown ? telegram.send(chat, `${note ? `${note}\n\n` : ''}${shown.text}`, shown.buttons) : undefined;
    if (isMealField(code) && !text.startsWith('/')) return answered(await followMeals(chat, await answerMeals(code, text, await mealState())));
    const settings = await readSettings();
    if (command === 'post') return reply(pickScreen(now()));
    if (command === 'status') return reply(await status(settings));
    if (code !== undefined && !text.startsWith('/')) {
      if (isDishField(code)) return answered(await follow(chat, await answerDishes(code, text, settings, findPicture), settings));
      if (isTextField(code)) return answered(await follow(chat, answerText(code, text, settings), settings));
      if (isReaderField(code)) return answered(await follow(chat, await answerReader(code, text, settings, readers), settings));
      if (code === RELOAD_FIELD) {
        const reload = parseReload(text), reading = parseCredit(await github.readVariable(CREDIT_VARIABLE));
        if (!reload) return telegram.ask(chat, `금액을 읽지 못했습니다.\n\n${reloadQuestion.text}`, reloadQuestion.placeholder);
        if (!reading) return answered({ screen: await show('art', settings), note: '먼저 잔고 맞추기로 잔고를 알려 주세요.' });
        await github.writeVariable(CREDIT_VARIABLE, JSON.stringify({ ...reading, reload } satisfies CreditReading));
        return answered({ screen: await show('art', settings), note: '저장했습니다' });
      }
    }
    const timeField = asTimeField(code);
    if (timeField && cron && !text.startsWith('/')) {
      const time = normalizeTime(text);
      if (!time) {
        const { text: again, placeholder } = timeQuestion(timeField, settings);
        return telegram.ask(chat, `시각을 읽지 못했거나 고를 수 없는 시각입니다.\n\n${again}`, placeholder);
      }
      const changed = withTime(settings, timeField, time, now());
      await save(changed, settings);
      const { text: shown, buttons } = await show(`time:${timeField}`, changed), lost = lostRuns(settings, changed);
      return telegram.send(chat, `저장했습니다: ${timeLabel(time)}${lost ? `\n⚠️ ${lost}` : ''}\n\n${shown}`, buttons);
    }
    if (code === RESUME_FIELD && settings.posting.enabled) {
      const { text: menu, buttons } = screen('home', settings, now());
      return telegram.send(chat, `자동 게시가 이미 켜져 있어 날짜를 저장하지 않았습니다.\n\n${menu}`, buttons);
    }
    if (code === RESUME_FIELD && !text.startsWith('/')) {
      const date = normalizeResumeDate(text, today());
      if (!date) {
        const { text: again, placeholder } = resumeQuestion(settings);
        return telegram.ask(chat, `날짜는 1/5처럼 적어 주세요.\n\n${again}`, placeholder);
      }
      settings.posting.resumeOn = date;
      await save(settings);
      const { text: shown, buttons } = screen('pause', settings, now());
      return telegram.send(chat, `저장했습니다: ${dayLabel(date)}\n\n${shown}`, buttons);
    }
    if (code === MODEL_FIELD && !text.startsWith('/')) {
      const asked = await askModel(text, settings);
      if ('screen' in asked) return telegram.send(chat, asked.screen.text, asked.screen.buttons);
      const { text: again, placeholder } = modelQuestion(settings.art.model);
      return telegram.ask(chat, `${asked.refused}\n\n${again}`, placeholder);
    }
    const amount = asAmountField(code);
    if (amount && !text.startsWith('/')) {
      const won = readAmount(amount, text);
      if (won === undefined) {
        const { text: again, placeholder } = amountQuestion(amount);
        return telegram.ask(chat, `금액을 읽지 못했습니다.\n\n${again}`, placeholder);
      }
      if (amount === 'budget') {
        settings.art.monthlyBudget = toUsd(won);
        await save(settings);
      } else {
        const month = await spend?.(today().slice(0, 7)).catch(() => undefined);
        // Without the month's figure, what was drawn before this balance would be taken off it a second time.
        if (!month) return telegram.send(chat, '이번 달 그림 비용을 읽지 못해 잔고를 저장하지 않았습니다. 잠시 뒤 다시 보내 주세요.', [[{ text: '잔고 맞추기', data: 'e:credit' }, { text: '← 그림', data: 'm:art' }]]);
        const known = parseCredit(await github.readVariable(CREDIT_VARIABLE).catch(() => undefined));
        await github.writeVariable(CREDIT_VARIABLE, JSON.stringify({ won, on: today(), usd: month.usd, ...(known?.reload ? { reload: known.reload } : {}) } satisfies CreditReading));
      }
      const { text: shown, buttons } = await show(amount === 'budget' ? 'budget' : 'art', settings);
      return telegram.send(chat, `저장했습니다: ${wonText(won)}\n\n${shown}`, buttons);
    }
    const info = code !== undefined && !text.startsWith('/') ? answerInfo(code, message.text, settings, today()) : undefined;
    if (!info) {
      const { text: menu, buttons } = screen('home', settings, now());
      return telegram.send(chat, menu, buttons);
    }
    await answered(await follow(chat, info, settings));
  }

  async function handle({ message, callback_query: callback }: Update): Promise<void> {
    const from = callback?.from ?? message?.from, chat = (callback?.message ?? message)?.chat;
    // Strangers get no answer at all, not even that this is a bot of someone else's.
    if (!chat || from?.id !== owner || chat.type !== 'private' || chat.id !== owner) return;
    try {
      if (!callback) return await read(message!);
      const { screen: next, note, alert } = await press(chat.id, callback.data ?? '');
      // Until it is answered the button keeps spinning, and a late answer is refused: neither may undo the work.
      await telegram.answer(callback.id, note, alert).catch(() => undefined);
      // A picture's caption cannot turn into a screen, so what follows it is a message of its own.
      if (next && callback.message!.photo) await telegram.send(chat.id, next.text, next.buttons);
      else if (next) await telegram.edit(chat.id, callback.message!.message_id, next);
    } catch (error) {
      if (callback) await telegram.answer(callback.id).catch(() => undefined);
      const { text, buttons } = error instanceof BrokenSettings ? brokenScreen(error) : { text: describe(error), buttons: [] };
      await telegram.send(chat.id, text, buttons);
    }
  }

  return async request => {
    const watching = request.headers.get(WATCH_HEADER);
    if (watching !== null) return sameSecret(watching, watchSecret) && request.method === 'GET' ? Response.json(await watchSchedule()) : new Response(null, { status: 401 });
    if (!sameSecret(request.headers.get('X-Telegram-Bot-Api-Secret-Token'), webhookSecret)) return new Response(null, { status: 401 });
    if (request.method === 'GET') {
      try {
        await github.readVariable(VARIABLE);
        await github.runs(PREVIEW_WORKFLOW, 1);
        return Response.json({ ok: true });
      } catch (error) { return Response.json({ ok: false, error: describe(error) }); }
    }
    try { await handle(await request.json() as Update); }
    // Telegram repeats an update that was not answered with 200, and with it whatever the button did.
    catch (error) { console.error(describe(error)); }
    return new Response(null, { status: 200 });
  };
}
