import { GitHubIssues, OPERATOR } from '../clients/github/issues.js';
import { LIFETIME_PAGE, ModelPageError, PRICING_PAGE, type ModelGuide } from '../clients/google/picture-models.js';
import { koreanDate, seoulDate } from '../domain/dates.js';
import { toWon, wonText } from '../domain/drawing-cost.js';
import { drawsPictures, KNOWN_PICTURE_MODELS, picturePrice } from '../domain/picture-model.js';
import type { Upkeep } from '../domain/publishing.js';
import type { Settings } from '../domain/settings.js';
import { safeError } from '../utils/safe-error.js';

const ISSUE_TITLE = 'KMOU 그림 모델 알림';
const ISSUE_BODY = '음식 그림을 그리는 Gemini 모델에 새 모델이 나오거나, 지금 쓰는 모델의 종료가 발표되면 댓글로 알립니다. 모델은 저절로 바뀌지 않습니다. 텔레그램 봇의 그림 → 그림 모델 바꾸기에서 바꿉니다. 알림을 받으려면 이 이슈를 구독하세요.';
const HOW = '바꾸려면 텔레그램 봇에서 그림 → 그림 모델 바꾸기를 누르세요.';
/** An end this near is said once more, though it was said when Google announced it. */
const LAST_CALL_DAYS = 14;

/** `key` names the news for good: the same one is told once. */
export interface ModelNews { key: string; line: string }

/** What Google's pages say today that the operator may want to act on. Models of before this check are not news. */
export function modelNews(current: string, guide: ModelGuide, today: string): ModelNews[] {
  const price = (id: string) => {
    const { usd, known } = picturePrice(id, guide.models);
    return known ? `한 장 약 ${wonText(toWon(usd))}` : '가격은 Google 가격표에서 확인하세요';
  };
  // Either page may name it first, or price it in words of its own.
  const listed = new Set([...guide.models.map(({ id }) => id), ...[...guide.lifetimes?.keys() ?? []].filter(drawsPictures)]);
  const news: ModelNews[] = [...listed]
    .filter(id => id !== current && !KNOWN_PICTURE_MODELS.some(known => known.id === id) && !guide.lifetimes?.get(id)?.shutdown)
    .map(id => ({ key: `new:${id}`, line: `🆕 새 그림 모델이 나왔습니다: \`${id}\` (${price(id)}). 지금 모델은 \`${current}\` (${price(current)})입니다. ${HOW}` }));
  const { shutdown, replacement } = guide.lifetimes?.get(current) ?? {};
  const next = replacement ? ` Google이 권하는 후속 모델은 \`${replacement}\` (${price(replacement)})입니다.` : '';
  if (shutdown) {
    const days = Math.round((Date.parse(shutdown) - Date.parse(today)) / 86_400_000), soon = days <= LAST_CALL_DAYS;
    news.push({ key: `${soon ? 'soon' : 'end'}:${current}:${shutdown}`,
      line: `⚠️ 지금 쓰는 그림 모델(\`${current}\`)이 ${koreanDate(shutdown)}에 ${days < 0 ? '종료됐습니다' : '종료될 예정입니다'}. 그 뒤로는 새 메뉴가 그림 없이 나갈 수 있습니다.${next} ${HOW}` });
  } else if (replacement) {
    news.push({ key: `replaced:${current}:${replacement}`, line: `ℹ️ 지금 쓰는 그림 모델(\`${current}\`)의 후속 모델이 정해졌습니다. 종료 날짜는 아직 없습니다.${next} ${HOW}` });
  } else if (!listed.has(current)) {
    news.push({ key: `gone:${current}`, line: `⚠️ 지금 쓰는 그림 모델(\`${current}\`)이 Google 가격표에 없습니다. 이름이 틀렸거나 종료를 앞둔 모델일 수 있습니다. ${HOW}` });
  }
  return news;
}

/** Leaves the news nobody was told yet on the operator's issue, and hands it back. */
async function tellOnce(news: readonly ModelNews[], repo: string, token: string): Promise<ModelNews[]> {
  const issues = new GitHubIssues(repo, token), marker = ({ key }: ModelNews) => `<!-- kmou-picture-model:${key} -->`;
  const number = await issues.findOrCreate(ISSUE_TITLE, ISSUE_BODY, [OPERATOR]);
  const fresh: ModelNews[] = [];
  for (const item of news) if (!await issues.hasComment(number, marker(item))) fresh.push(item);
  if (fresh.length) await issues.comment(number, `${fresh.map(marker).join('')}\n@${OPERATOR}\n${fresh.map(({ line }) => `- ${line}`).join('\n')}\n\n가격과 일정: ${PRICING_PAGE} , ${LIFETIME_PAGE}`);
  return fresh;
}

/**
 * Runs once in every real Daily run that may draw. Never switches the model: another one costs up to four times as
 * much and draws differently, so that stays the operator's choice. Never rejects.
 */
export async function watchPictureModels(settings: Settings, readGuide: () => Promise<ModelGuide>, env: NodeJS.ProcessEnv = process.env, today = seoulDate()): Promise<Upkeep | undefined> {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, GEMINI_API_KEY: key } = env;
  if (!token || !repo || !key?.trim() || settings.art.food !== 'generate') return undefined;
  let news: ModelNews[] = [], trouble: unknown;
  try {
    const guide = await readGuide();
    news = modelNews(settings.art.model, guide, today);
    trouble = guide.lifetimesError;
  } catch (error) { trouble = error; }
  if (trouble) console.warn(`그림 모델 소식을 확인하지 못했습니다: ${safeError(trouble, env)}`);
  // A page that is only down answers again tomorrow; one that changed would keep every later model a secret.
  if (trouble instanceof ModelPageError && trouble.changed) {
    news.push({ key: `page:${today.slice(0, 7)}`, line: `⚠️ 새 그림 모델과 종료 일정을 확인하지 못하고 있습니다. ${trouble.message}. 고칠 때까지 ${LIFETIME_PAGE} 에서 직접 확인하세요. 읽는 코드는 \`src/clients/google/picture-models.ts\`입니다.` });
  }
  if (!news.length) return undefined;
  try { news = await tellOnce(news, repo, token); }
  catch (error) { console.warn(`그림 모델 알림을 보내지 못했습니다: ${safeError(error, env)}`); }
  return news.length ? { line: news.map(({ line }) => line).join('\n\n'), fresh: true, opens: 'model' } : undefined;
}
