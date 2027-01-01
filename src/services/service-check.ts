import { createFoodAi, CloudflareAiError, cloudflareConfig, modelGone } from '../clients/cloudflare/food-ai.js';
import { geminiConfig, geminiModelAnswers } from '../clients/google/food-image.js';
import { fetchHolidayCalendar } from '../clients/google/holidays.js';
import { InstagramPublisher } from '../clients/instagram/client.js';
import { fetchAcademicCalendar } from '../clients/kmou/academic-calendar.js';
import { fetchCoopDailyMenu } from '../clients/kmou/coop.js';
import { fetchNotices, NOTICE_BOARDS } from '../clients/kmou/notices.js';
import { fetchBadaroMenu, fetchDailyMenu } from '../clients/kmou/residence.js';
import { StoryStorage } from '../clients/supabase/storage.js';
import type { Button } from '../clients/telegram/client.js';
import { loadConfig } from '../config/publishing.js';
import { hasFood } from '../domain/closure.js';
import { addDays, seoulDate } from '../domain/dates.js';
import { coopSections, mealSections } from '../domain/menu.js';
import { dayLabel } from '../domain/schedule.js';
import { describeTerms, termsFor } from '../domain/semester.js';
import { weekdayOf, type Settings } from '../domain/settings.js';
import { safeError } from '../utils/safe-error.js';

/** What one outside service answered. `needed`: without it nothing is posted. `fix` leads to the bot's screen that helps. */
export interface Check { name: string; ok: boolean; detail: string; needed?: boolean; fix?: 'secrets' | 'reader' | 'model' | 'meals' }
/** `school`: asked one after the other, since the school's server drops connections when several come at once. */
interface Probe { name: string; needed?: boolean; school?: true; fix?: Check['fix']; run: () => Promise<string | { ok: boolean; detail: string; fix?: Check['fix'] }> }

const filled = (sections: Parameters<typeof hasFood>[0]) => hasFood(sections) ? '메뉴 있음' : '아직 비어 있음';
/** The next day all four restaurants may serve. */
const nextWeekday = (today: string) => [1, 2, 3].map(days => addDays(today, days)).find(date => !['sat', 'sun'].includes(weekdayOf(date)))!;

function probes(settings: Settings, env: NodeJS.ProcessEnv, today: string): Probe[] {
  const date = nextWeekday(today), day = dayLabel(date);
  return [
    { name: 'Instagram', needed: true, fix: 'secrets', run: async () => {
      const instagram = new InstagramPublisher(loadConfig(env)), name = await instagram.checkAccount(), until = await instagram.tokenExpiry().catch(() => undefined);
      return { ok: !until, detail: `@${name}${until ? `, 토큰이 ${until}에 끝납니다. 만료 없는 토큰으로 바꿔 주세요` : ''}` };
    } },
    { name: '저장소(Supabase)', needed: true, fix: 'secrets', run: async () => { await new StoryStorage(loadConfig(env)).checkBucket(); return '정상'; } },
    { name: '기숙사 식단', needed: true, school: true, fix: 'meals', run: async () => `${day} ${filled(mealSections(await fetchDailyMenu(date)))}` },
    { name: '승선생활관 식단', needed: true, school: true, fix: 'meals', run: async () => `${day} ${filled(mealSections(await fetchBadaroMenu(date)))}` },
    { name: '학식·교직원식당 식단', needed: true, school: true, fix: 'meals', run: async () => {
      const menu = await fetchCoopDailyMenu(date);
      return `${day} 학식 ${filled(coopSections(menu, 'snack'))}, 교직원식당 ${filled(coopSections(menu, 'teacher'))}`;
    } },
    { name: '학사일정', school: true, run: async () => {
      const terms = termsFor(today, await fetchAcademicCalendar());
      return { ok: terms.source === 'official', detail: describeTerms(terms) };
    } },
    { name: '공휴일 달력', run: async () => `${(await fetchHolidayCalendar()).size}일 읽음` },
    { name: '식당 공지 게시판', school: true, run: async () => { for (const board of NOTICE_BOARDS) await fetchNotices(board); return '정상'; } },
    { name: '메뉴 읽는 AI(Cloudflare)', fix: 'reader', run: async () => {
      const config = cloudflareConfig(env);
      if (!config) return { ok: false, detail: '설정이 없습니다', fix: 'secrets' };
      try {
        const food = await createFoodAi(config, fetch, { reader: settings.art.reader, judge: settings.art.judge }).isFood('김치찌개');
        return { ok: food, detail: food ? '정상' : '김치찌개를 음식이 아니라고 답했습니다. 다른 모델로 바꿔 주세요' };
      } catch (error) {
        const refused = error instanceof CloudflareAiError && [401, 403].includes(error.failure.status) && !modelGone(error.failure);
        return { ok: false, detail: safeError(error, env).slice(0, 200), ...(refused ? { fix: 'secrets' as const } : {}) };
      }
    } },
    { name: '그림 그리는 AI(Gemini)', fix: 'model', run: async () => {
      const config = geminiConfig(env);
      if (!config) return { ok: settings.art.food !== 'generate', detail: '키가 없습니다', fix: 'secrets' };
      const status = await geminiModelAnswers(config.apiKey, settings.art.model);
      return { ok: status === 200, detail: status === 200 ? settings.art.model : `${settings.art.model}: HTTP ${status}`, ...(status === 404 ? {} : { fix: 'secrets' as const }) };
    } },
  ];
}

/** Asks every service the account depends on once. Posts nothing and draws nothing; one that fails never hides the others. */
export async function checkServices(settings: Settings, env: NodeJS.ProcessEnv = process.env, today = seoulDate(), list = probes(settings, env, today)): Promise<Check[]> {
  let school: Promise<unknown> = Promise.resolve();
  return Promise.all(list.map(async ({ name, needed, school: queued, fix, run: ask }): Promise<Check> => {
    const run = () => { if (!queued) return ask(); const turn = school.then(ask); school = turn.catch(() => undefined); return turn; };
    const base = { name, ...(needed ? { needed } : {}) };
    try {
      const answer = await run(), { ok, detail, fix: own } = typeof answer === 'string' ? { ok: true, detail: answer, fix: undefined } : { fix: undefined, ...answer };
      return { ...base, ok, detail, ...(ok || !(own ?? fix) ? {} : { fix: (own ?? fix)! }) };
    } catch (error) { return { ...base, ok: false, detail: safeError(error, env).split('\n')[0]!.slice(0, 200), ...(fix ? { fix } : {}) }; }
  }));
}

const FIXES: Readonly<Record<NonNullable<Check['fix']>, Button>> = {
  secrets: { text: '🔑 열쇠 바꾸는 방법', data: 'm:secrets' }, reader: { text: '메뉴 읽는 AI 바꾸기', data: 'm:readers' }, model: { text: '그림 모델 바꾸기', data: 'm:model' }, meals: { text: '식단 직접 입력', data: 'm:meals' },
};
export function checkMessage(checks: readonly Check[]): { text: string; buttons: Button[][] } {
  const broken = checks.filter(({ ok }) => !ok), stops = broken.filter(({ needed }) => needed);
  return {
    text: [`🔍 전체 점검: ${broken.length ? `${broken.length}개를 확인해 주세요` : '모두 정상입니다'}`, checks.map(({ name, ok, detail }) => `${ok ? '✅' : '⚠️'} ${name}: ${detail}`).join('\n'),
      ...(stops.length ? [`고칠 때까지 올라가지 않을 수 있는 것: ${stops.map(({ name }) => name).join(', ')}. 학교 사이트는 잠시 느린 것일 수 있으니 조금 뒤 한 번 더 점검해 보세요.`]
        : broken.length ? ['게시는 계속됩니다. 학사일정과 공휴일은 읽지 못하면 계산한 날짜를 쓰고, AI가 안 되면 그림만 빠집니다.'] : [])].join('\n\n'),
    buttons: [...[...new Set(broken.flatMap(({ fix }) => fix ?? []))].map(fix => [FIXES[fix]]), [{ text: '← 점검과 수리', data: 'm:health' }]],
  };
}
