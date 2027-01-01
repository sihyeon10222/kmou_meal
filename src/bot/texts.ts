import type { Screen } from '../clients/telegram/client.js';
import { DEFAULT_CAPTION, normalizeNote, normalizeTags } from '../domain/caption.js';
import { RESTAURANT_NAMES } from '../domain/restaurants.js';
import { SETTINGS_RESTAURANTS, type Settings } from '../domain/settings.js';
import type { Restaurant } from '../domain/story.js';
import type { Question, Step } from './step.js';

/** The text below the weekly posts. A Story has none. */
type Field = { note: true } | { restaurant: Restaurant };
const asField = (code: string | undefined): Field | undefined => {
  const match = /^caption\.(note|tags\.([a-z]+))$/.exec(code ?? ''), restaurant = SETTINGS_RESTAURANTS.find(name => name === match?.[2]);
  return match?.[1] === 'note' ? { note: true } : restaurant ? { restaurant } : undefined;
};
export const isTextField = (code: string | undefined): code is string => asField(code) !== undefined;

export function textsScreen({ caption: { note, tags } }: Settings): Screen {
  return {
    text: ['게시글 문구', '주간 식단표 게시물 아래에 나오는 글입니다. 안내 문장 뒤에 하고 싶은 말을 덧붙이고, 식당마다 해시태그를 바꿉니다. 다음에 올리는 게시물부터 나오며, 이미 올린 게시물의 글은 Instagram 앱에서 고칩니다.',
      `덧붙이는 말\n${note || '없음'}`, `해시태그\n${SETTINGS_RESTAURANTS.map(restaurant => `- ${RESTAURANT_NAMES[restaurant]}: ${tags[restaurant] || '없음'}`).join('\n')}`].join('\n\n'),
    buttons: [[{ text: '덧붙이는 말 바꾸기', data: 'e:caption.note' }], ...[SETTINGS_RESTAURANTS.slice(0, 2), SETTINGS_RESTAURANTS.slice(2)].map(row => row.map(restaurant => ({ text: `${RESTAURANT_NAMES[restaurant]} 해시태그`, data: `e:caption.tags.${restaurant}` }))),
      [{ text: '이번 주 식단표로 미리 보기', data: 'm:test' }], [{ text: '← 처음으로', data: 'm:home' }]],
  };
}
export function textQuestion(code: string, { caption }: Settings): Question {
  const field = asField(code)!;
  return 'note' in field ? { text: `안내 문장 뒤에 덧붙일 말을 답장으로 보내 주세요. 500자까지, 줄을 바꿔도 됩니다.\n없애려면: 없음\n\n지금: ${caption.note || '없음'}\n\n#${code}`, placeholder: '방학 잘 보내세요!' }
    : { text: `${RESTAURANT_NAMES[field.restaurant]} 게시물의 해시태그를 답장으로 보내 주세요. 띄어 쓰면 여러 개가 됩니다.\n없애려면: 없음\n\n지금: ${caption.tags[field.restaurant] || '없음'}\n처음 값: ${DEFAULT_CAPTION.tags[field.restaurant]}\n\n#${code}`, placeholder: DEFAULT_CAPTION.tags[field.restaurant] };
}
export function answerText(code: string, text: string, settings: Settings): Step {
  const field = asField(code)!, value = !text.trim() ? undefined : 'note' in field ? normalizeNote(text) : normalizeTags(text), again = textQuestion(code, settings);
  if (value === undefined) return { ask: { ...again, text: `${'note' in field ? '500자까지 글자로 적어 주세요.' : '해시태그는 한글, 영문, 숫자, _ 로 15개까지 적어 주세요.'}\n\n${again.text}` } };
  const edited = structuredClone(settings);
  if ('note' in field) edited.caption.note = value; else edited.caption.tags[field.restaurant] = value;
  return { save: edited, screen: textsScreen(edited), note: '저장했습니다' };
}
