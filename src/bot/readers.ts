import type { Screen } from '../clients/telegram/client.js';
import { DEFAULT_READERS, isReaderId, type ReaderModels } from '../domain/reader-model.js';
import type { Settings } from '../domain/settings.js';
import type { Question, Step } from './step.js';

/** The free Workers AI models that read the names of dishes. Cloudflare retires them from time to time; the alert about it leads here. */
type Role = keyof ReaderModels;
const ROLES: Readonly<Record<Role, string>> = { reader: '메뉴 이름 읽기', judge: '음식 판별과 설명' };
const CATALOG = 'https://developers.cloudflare.com/workers-ai/models/';
const asRole = (text: string | undefined): Role | undefined => text === 'reader' || text === 'judge' ? text : undefined;
const roleOf = (code: string | undefined) => asRole(/^ai\.([a-z]+)$/.exec(code ?? '')?.[1]);
export const isReaderField = (code: string | undefined): code is string => roleOf(code) !== undefined;
/** Cloudflare's own catalog: `find` resolves a short name to the full one, or undefined when there is no such model. */
export interface ReaderCatalog { list: () => Promise<string[]>; find: (name: string) => Promise<string | undefined> }

export async function readersScreen({ art }: Settings, catalog: ReaderCatalog | undefined): Promise<Screen> {
  const names = await catalog?.list().catch(() => undefined);
  return {
    text: ['메뉴 읽는 AI', '보관함에 없는 메뉴가 음식인지 가리고, 어떤 음식인지 설명하는 무료 AI입니다. 그림을 그리는 모델과는 다릅니다. Cloudflare가 모델을 없애면 알려 드리니, 그때 여기서 다른 모델로 바꾸세요. 평소에는 바꿀 필요가 없습니다.',
      (Object.entries(ROLES) as [Role, string][]).map(([role, name]) => `${name}: ${art[role]}`).join('\n'),
      names?.length ? `Cloudflare에 지금 있는 글 모델\n${names.join(', ')}\n\n이름이 비슷하고 숫자가 더 큰 것부터 골라 보세요. 유료 전용 모델은 쓸 수 없습니다.` : 'Cloudflare의 모델 목록을 지금 읽지 못했습니다.',
      "바꾼 뒤에는 '전체 점검'으로 새 모델이 대답하는지 확인하세요."].join('\n\n'),
    buttons: [(Object.entries(ROLES) as [Role, string][]).map(([role, name]) => ({ text: `${name} 바꾸기`, data: `e:ai.${role}` })), ...(art.reader === DEFAULT_READERS.reader && art.judge === DEFAULT_READERS.judge ? [] : [[{ text: '처음 모델로 되돌리기', data: 'c:ai:default' }]]),
      [{ text: '🔍 전체 점검', data: 'v:check' }, { text: 'Cloudflare 모델 목록', url: CATALOG }], [{ text: '← 그림', data: 'm:art' }]],
  };
}
export const readerQuestion = (code: string, { art }: Settings): Question => {
  const role = roleOf(code)!;
  return { text: `${ROLES[role]}에 쓸 모델 이름을 답장으로 보내 주세요.\n예: gpt-oss-120b\n지금: ${art[role]}\n\n#${code}`, placeholder: 'gpt-oss-120b' };
};
export async function answerReader(code: string, text: string, settings: Settings, catalog: ReaderCatalog | undefined): Promise<Step> {
  const role = roleOf(code)!, again = (why: string): Step => ({ ask: { ...readerQuestion(code, settings), text: `${why}\n\n${readerQuestion(code, settings).text}` } });
  let id: string | undefined, unread = false;
  try { id = catalog && await catalog.find(text); unread = !catalog; } catch { unread = true; }
  // Only while Cloudflare's pages cannot be read is a full name taken on the operator's word.
  if (unread) id = isReaderId(text.trim()) ? text.trim() : undefined;
  if (!id) return again(unread ? 'Cloudflare 모델 목록을 지금 읽지 못합니다. @cf/openai/gpt-oss-120b처럼 전체 이름으로 적어 주세요.' : `Cloudflare에 없는 모델입니다: ${text.slice(0, 60)}`);
  const edited = structuredClone(settings);
  edited.art[role] = id;
  return { save: edited, screen: await readersScreen(edited, catalog), note: `저장했습니다: ${ROLES[role]} ${id}` };
}
