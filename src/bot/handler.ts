import type { GitHubActions, WorkflowRun } from '../clients/github/actions.js';
import type { Button, Screen, TelegramClient } from '../clients/telegram/client.js';
import { addDays, isoWeek, mondayOf, seoulDate, weekdayName } from '../domain/dates.js';
import { CREDIT_VARIABLE, creditLeft, monthsSince, parseCredit, toUsd, wonText, type CreditReading } from '../domain/drawing-cost.js';
import { RESTAURANT_NAMES } from '../domain/restaurants.js';
import { normalizeModel } from '../domain/picture-model.js';
import { postButton, targetName, type PostRequest } from '../domain/post-request.js';
import { dayLabel, normalizeResumeDate, targetsOn, weekLabel } from '../domain/schedule.js';
import { asOf, BUDGET_VARIABLE, drawingBudget, normalizeHours, normalizePlace, parseSettings, serializeSettings, type Settings } from '../domain/settings.js';
import type { Restaurant } from '../domain/story.js';
import { WEEKLY_KINDS } from '../domain/weekly.js';
import { amountQuestion, applyButton, asAmountField, fieldCode, isTest, parseField, question, readAmount, restoreDefaults, RESUME_FIELD, resumeQuestion, screen, testScreen, weeklyText, type Spending } from './menu.js';
import { chosenModel, confirmScreen, MODEL_FIELD, modelQuestion, type ModelList } from './model.js';
import { pickScreen, postedRestaurants, pressPost } from './post.js';

const VARIABLE = 'KMOU_SETTINGS';
const PREVIEW_WORKFLOW = 'preview.yml';
const WORKFLOWS = [['daily.yml', 'Story'], ['weekly.yml', '주간 피드'], [PREVIEW_WORKFLOW, '테스트']] as const;
/** What daily.yml and weekly.yml add to the name of a run that posts nothing, and of one the operator started here. */
const PREVIEW_MARK = '(미리보기)', MANUAL_MARK = '(직접)';
/** They share one queue on GitHub, where a third run pushes the waiting one out. */
const PUBLISHING = ['daily.yml', 'weekly.yml'] as const;
/** Asked by the database's own clock, with a secret that can do nothing else. */
const WATCH_HEADER = 'X-Kmou-Watch';
/** The runs cron-job.org starts, and from when on one counts as today's. */
const SCHEDULED = [
  { file: 'weekly.yml', feed: 'weekly', name: '오후 6시 주간 피드', since: '17:30' },
  { file: 'daily.yml', feed: 'story', name: '밤 10시 Story', since: '21:30' },
] as const;

export interface BotOptions {
  telegram: Pick<TelegramClient, 'send' | 'ask' | 'edit' | 'answer'>;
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
  /** What the public records say about one restaurant's week. */
  weeklyPost?: (week: string, restaurant: string) => Promise<{ publishedAt?: string; replaced: number; locked: boolean }>;
  /** Lets the nightly check of the schedule in, and only that. Unset, there is no such check. */
  watchSecret?: string;
  now?: () => Date;
  sleep?: (ms: number) => Promise<unknown>;
}

interface User { id: number }
interface Message { message_id: number; from?: User; chat: { id: number; type: string }; text?: string; reply_to_message?: { from?: User & { is_bot?: boolean }; text?: string } }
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
export function createBot({ telegram, github, webhookSecret, owner, repo, spend, models, weeklyPost, watchSecret = '', now = () => new Date(), sleep = ms => new Promise(resolve => { setTimeout(resolve, ms); }) }: BotOptions): (request: Request) => Promise<Response> {
  const today = () => seoulDate(now());

  const readSettings = async (): Promise<Settings> => {
    const stored = await github.readVariable(VARIABLE);
    try { return asOf(parseSettings(stored).settings, today()); } catch (error) { throw new BrokenSettings(describe(error)); }
  };
  const save = (settings: Settings) => github.writeVariable(VARIABLE, serializeSettings(settings));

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
    name === 'art' || name === 'budget' ? await spending(settings) : name === 'model' ? { list: await modelList() } : undefined);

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
    let runs: WorkflowRun[][];
    try {
      runs = await Promise.all(SCHEDULED.map(async ({ file, since }) => (await github.runs(file, 20)).filter(run =>
        Date.parse(run.createdAt) >= Date.parse(`${date}T${since}:00+09:00`) && !run.title.includes(PREVIEW_MARK) && !run.title.includes(MANUAL_MARK))));
    } catch (error) {
      // The Daily run reports a refused token too, so a night that cannot be checked is worth one message a week.
      if (weekdayName(date) === '일') await tell(`❌ 오늘 예약된 실행이 시작됐는지 확인하지 못했습니다: ${describe(error)}`);
      return { ok: false, missing: [] };
    }
    const began = ({ status, conclusion }: WorkflowRun) => status === 'in_progress' || (status === 'completed' && conclusion !== 'cancelled' && conclusion !== 'startup_failure');
    const late = SCHEDULED.map((run, index) => ({ ...run, last: runs[index]![0], fine: runs[index]!.some(began) })).filter(({ fine }) => !fine);
    const missing = late.filter(({ last }) => !last), stuck = late.filter(({ last }) => last);
    if (late.length) {
      const paused = settings?.posting.enabled === false;
      // A run that would have posted nothing that day is worth knowing about, but not worth starting by hand.
      const lost = missing.flatMap(({ feed }) => (settings ? targetsOn(settings, feed, date) : []).map(target => ({ feed, date: target })));
      await tell(['❌ 오늘 예약된 실행이 돌지 않았습니다.', '',
        ...missing.map(({ name }) => `- ${name}: 실행 기록이 없습니다`), ...stuck.map(({ name, last }) => `- ${name}: ${last!.status === 'completed' ? '취소됐습니다' : '아직 대기 중입니다'}`), '',
        ...(missing.length ? ['cron-job.org의 예약이 꺼졌거나 거기에 넣은 GitHub 토큰이 거절됐을 수 있습니다.'] : []),
        ...(stuck.length ? ['취소되거나 대기 중인 실행은 기록과 계정을 먼저 확인하세요. 일부가 이미 올라갔을 수 있습니다.'] : []),
        ...(paused ? ['자동 게시를 꺼 둔 상태라 빠진 게시물은 없습니다.']
          : lost.length ? ['아래 버튼으로 지금 올릴 수 있습니다. 이미 올라간 식당은 건너뜁니다.']
          : !settings ? ['저장된 설정도 읽지 못하고 있습니다. /menu에서 먼저 고치세요.']
          : missing.length ? ['설정에서 쉬는 날이라 빠진 게시물은 없습니다.'] : [])].join('\n'),
      [...lost.map((target): Button[] => [{ text: `📤 ${targetName(target)} 올리기`, data: postButton({ ...target, restaurant: 'all' }) }]),
        ...stuck.map(({ name, last }): Button[] => [{ text: `${name} 기록 보기`, url: last!.url }])]);
    }
    return { ok: !late.length, missing: late.map(({ file }) => file) };
  }

  const brokenScreen = (error: BrokenSettings): Screen => ({
    text: `저장된 설정을 읽지 못했습니다: ${error.message}\n\n고칠 때까지 게시 실행은 아무것도 올리지 않고 실패합니다. GitHub 변수 ${VARIABLE}에서 직접 고치거나, 모든 설정을 기본값으로 되돌릴 수 있습니다. 되돌리면 자동 게시는 꺼진 채로 시작합니다.`,
    buttons: [[{ text: '기본값으로 되돌리기', data: 'x:reset' }], [{ text: 'GitHub에서 고치기', url: `https://github.com/${repo}/settings/variables/actions` }]],
  });

  const clock = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  /** This week and the next, as their records have them. */
  async function postsScreen(settings: Settings): Promise<Screen> {
    const monday = mondayOf(today());
    const lines = (week: string) => Promise.all(WEEKLY_KINDS.map(async kind => {
      const post = await weeklyPost?.(week, kind).catch(() => undefined), at = post?.publishedAt && new Date(post.publishedAt);
      const state = !post ? '확인하지 못했습니다' : at ? `${dayLabel(seoulDate(at))} ${clock.format(at)} ${post.replaced ? `다시 올림 (${post.replaced}번 교체)` : '올림'}` : '아직 안 올림';
      return `${RESTAURANT_NAMES[kind]}: ${state}${post?.locked ? '\n⚠️ 게시 중이거나, 지난 게시 결과를 확인하지 못해 멈춰 있습니다. 최근 실행을 확인하세요.' : ''}`;
    }));
    const weeks = await Promise.all(([['이번 주', monday], ['다음 주', addDays(monday, 7)]] as const).map(async ([name, start]) => [`${name} ${weekLabel(start)}`, ...await lines(isoWeek(start)), '']));
    return {
      text: ['주간 게시물', '', ...weeks.flat(), ...weeklyText(settings, now()), '방학에는 식단이 올라온 식당만 게시합니다.'].join('\n'),
      buttons: [[{ text: '새로 고침', data: 'm:posts' }, { text: '← 처음으로', data: 'm:home' }]],
    };
  }

  async function runsScreen(): Promise<Screen> {
    const lists = await Promise.all(WORKFLOWS.map(async ([file, label]) => (await github.runs(file, 3)).map(run => ({ ...run, label: run.title.includes(PREVIEW_MARK) ? `${label} 미리보기` : run.title.includes(MANUAL_MARK) ? `${label} 직접` : label }))));
    const runs = lists.flat().sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 8);
    const state = ({ status, conclusion }: WorkflowRun) => status !== 'completed' ? '⏳ 실행 중' : conclusion === 'success' ? '✅ 성공' : conclusion === 'cancelled' ? '⚪️ 취소' : '❌ 실패';
    const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    return {
      text: runs.length ? '최근 실행입니다. 누르면 GitHub 기록이 열립니다.' : '최근 실행이 없습니다.',
      buttons: [...runs.map((run): Button[] => [{ text: `${state(run)} ${run.label} ${time.format(new Date(run.createdAt))}`, url: run.url }]),
        [{ text: '새로 고침', data: 'm:runs' }, { text: '← 처음으로', data: 'm:home' }]],
    };
  }

  /** `story:1:teacher` or `weekly:0:all`. The dates are fixed here, so a run that waits past midnight still draws the asked day. */
  async function requestTest(target: string, restaurant: string): Promise<Screen> {
    const [kind, offset] = target.split(':') as ['story' | 'weekly', '0' | '1'];
    const date = addDays(today(), Number(offset));
    const week = isoWeek(addDays(mondayOf(today()), 7 * Number(offset)));
    await github.dispatch(PREVIEW_WORKFLOW, kind === 'story' ? { kind, restaurant, date } : { kind, restaurant, week });
    const name = restaurant === 'all' ? '네 식당' : RESTAURANT_NAMES[restaurant as Restaurant];
    return {
      text: `${kind === 'story' ? `${date} Story` : `${week} 주간 피드`} 테스트 이미지를 요청했습니다: ${name}\n\n몇 분 안에 여기로 보냅니다. 오지 않으면 최근 실행을 확인하세요.`,
      buttons: [[{ text: '최근 실행', data: 'm:runs' }, { text: '← 처음으로', data: 'm:home' }]],
    };
  }

  /**
   * Starts the run that posts. It waits until GitHub lists the run: Telegram delivers presses one at a time, so a
   * second tap finds it and does not start another.
   */
  async function postNow(request: PostRequest, force: boolean, settings: Settings): Promise<Screen> {
    const listed = async () => (await Promise.all(PUBLISHING.map(file => github.runs(file, 10)))).flat();
    const before = await listed(), running = before.find(run => run.status !== 'completed');
    if (running) return {
      text: '지금 다른 게시 실행이 돌고 있습니다. 방금 올리기를 눌렀다면 그대로 두세요. 아니면 끝난 뒤에 다시 올려 주세요.',
      buttons: [[{ text: '진행 상황 보기', url: running.url }], [{ text: '← 지금 올리기', data: 'm:post' }]],
    };
    const { feed, date, restaurant } = request;
    await github.dispatch(PUBLISHING[feed === 'story' ? 0 : 1], {
      restaurant, ...(feed === 'story' ? { date } : { week: isoWeek(date) }), preview: 'false', force: String(force), manual: 'true',
    });
    let started: WorkflowRun | undefined;
    for (let attempt = 0; attempt < 8 && !started; attempt++) {
      await sleep(1_000);
      started = (await listed().catch(() => [])).find(run => !before.some(old => old.url === run.url));
    }
    return {
      text: `올리기를 시작했습니다: ${targetName(request)}\n${postedRestaurants(request, settings).map(name => RESTAURANT_NAMES[name]).join(', ')}\n\n몇 분 안에 결과를 여기로 보냅니다.`,
      buttons: [...(started ? [[{ text: '진행 상황 보기', url: started.url }]] : []), [{ text: '최근 실행', data: 'm:runs' }, { text: '← 처음으로', data: 'm:home' }]],
    };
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
      await save(settings);
      return { screen: screen('home', settings, now()), note: '기본값으로 되돌렸습니다' };
    }
    const test = /^t:((?:story|weekly):[01])(?::(all|[a-z]+))?$/.exec(data);
    if (test && isTest(test[1]!)) {
      const restaurant = test[2];
      if (!restaurant) return { screen: testScreen(test[1]) };
      if (restaurant === 'all' || restaurant in RESTAURANT_NAMES) return { screen: await requestTest(test[1]!, restaurant), note: '요청했습니다' };
    }
    const settings = await readSettings();
    if (data === 'm:posts') return { screen: await postsScreen(settings) };
    if (data === 'm:post') return { screen: pickScreen(now()) };
    if (data.startsWith('n:')) {
      const next = pressPost(data, settings, now());
      return 'request' in next ? { screen: await postNow(next.request, next.force, settings) } : { screen: next.screen, ...(next.note ? { note: next.note, alert: true } : {}) };
    }
    if (data.startsWith('x:defaults:')) {
      const restored = restoreDefaults(settings, data.slice('x:defaults:'.length));
      if (!restored) return { screen: screen('changes', settings, now()), note: '그 사이 설정이 바뀌었습니다. 다시 확인해 주세요.', alert: true };
      await save(restored);
      return { screen: screen('changes', restored, now()), note: '기본값으로 되돌렸습니다' };
    }
    if (data === `e:${RESUME_FIELD}` && !settings.posting.enabled) {
      const { text, placeholder } = resumeQuestion(settings);
      await telegram.ask(chat, text, placeholder);
      return {};
    }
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
    if (data === `e:${MODEL_FIELD}`) {
      const { text, placeholder } = modelQuestion(settings.art.model);
      await telegram.ask(chat, text, placeholder);
      return {};
    }
    const amount = data.startsWith('e:') ? asAmountField(data.slice(2)) : undefined;
    if (amount) {
      const { text, placeholder } = amountQuestion(amount);
      await telegram.ask(chat, text, placeholder);
      return {};
    }
    const field = data.startsWith('e:') ? parseField(data.slice(2)) : undefined;
    if (field) {
      const { text, placeholder } = question(field, settings);
      await telegram.ask(chat, text, placeholder);
      return {};
    }
    const applied = applyButton(data, settings, today());
    if (applied?.refused) return { screen: await show(applied.screen, applied.settings), note: applied.refused, alert: true };
    if (applied) {
      await save(applied.settings);
      return { screen: await show(applied.screen, applied.settings), note: '저장했습니다' };
    }
    return { screen: await show(data.startsWith('m:') ? data.slice(2) : 'home', settings) };
  }

  /** An answer to one of the bot's questions, or anything else, which opens the menu. */
  async function read(message: Message): Promise<void> {
    const chat = message.chat.id, asked = message.reply_to_message;
    const code = asked?.from?.is_bot ? /#([a-z.]+)$/.exec(asked.text?.trim() ?? '')?.[1] : undefined;
    const field = code === undefined ? undefined : parseField(code), text = message.text ?? '';
    const settings = await readSettings();
    if (code === RESUME_FIELD && !text.startsWith('/') && !settings.posting.enabled) {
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
        await github.writeVariable(CREDIT_VARIABLE, JSON.stringify({ won, on: today(), usd: month.usd } satisfies CreditReading));
      }
      const { text: shown, buttons } = await show(amount === 'budget' ? 'budget' : 'art', settings);
      return telegram.send(chat, `저장했습니다: ${wonText(won)}\n\n${shown}`, buttons);
    }
    if (!field || text.startsWith('/')) {
      const { text: menu, buttons } = screen('home', settings, now());
      return telegram.send(chat, menu, buttons);
    }
    const { restaurant, day, meal } = field;
    // A sticker or a photo has no text, which is not the same as asking to hide the value.
    const value = message.text === undefined ? undefined : day && meal ? normalizeHours(text) : normalizePlace(text);
    if (value === undefined) {
      const { text: again, placeholder } = question(field, settings);
      return telegram.ask(chat, `${day ? '시간은 11:30~13:30처럼 적어 주세요.' : '위치는 한글·영문·숫자로 12자까지 적어 주세요.'}\n\n${again}`, placeholder);
    }
    const target = settings.restaurants[restaurant];
    if (day && meal) (target.hours[day] ??= { ...target.hours.weekday })[meal] = value;
    else target.place = value;
    await save(settings);
    const { text: shown, buttons } = screen(day ? `r:${restaurant}:${day}` : `r:${restaurant}`, settings, now());
    return telegram.send(chat, `저장했습니다: ${value || '표시 안 함'} (${fieldCode(field)})\n\n${shown}`, buttons);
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
      if (next) await telegram.edit(chat.id, callback.message!.message_id, next);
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
