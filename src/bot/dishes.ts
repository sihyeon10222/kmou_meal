import type { Button, Screen } from '../clients/telegram/client.js';
import { dishKey, MAX_DISH_NAME, MAX_DISH_RULES, normalizeDish, type DishRule } from '../domain/dish-rules.js';
import type { Settings } from '../domain/settings.js';
import { fingerprint, OLD_BUTTON, type Question, type Step } from './step.js';

/** What the operator decides about the picture of one dish. The choice comes first and the name is typed, since a name does not fit on a button. */
type Kind = 'hide' | 'food' | 'main' | 'as' | 'find';
const KINDS: Readonly<Record<Kind, { button: string; ask: string; example: string }>> = {
  hide: { button: '그림 넣지 않기', ask: '그림을 넣지 않을 메뉴 이름을', example: '적도제' },
  food: { button: '음식이 맞음', ask: '음식이 맞는 메뉴 이름을', example: '궁보계정' },
  main: { button: '대표 메뉴로', ask: '그 끼니의 대표 메뉴로 보여 줄 메뉴 이름을', example: '김치찌개' },
  as: { button: '다른 음식 그림으로', ask: '메뉴 이름과 대신 쓸 음식 이름을 = 로 이어', example: '콩불고기 = 제육볶음' },
  find: { button: '🔎 그림 찾아보기', ask: '그림을 찾아볼 음식 이름을', example: '제육볶음' },
};
const asKind = (text: string | undefined) => (Object.keys(KINDS) as Kind[]).find(kind => kind === text);
export const ruleText = (rule: string) => rule.startsWith('as:') ? `${rule.slice(3)} 그림으로` : rule === 'hide' ? '그림 넣지 않음' : rule === 'food' ? '음식이 맞음' : '대표 메뉴';
const MAX_SHOWN = 40;

export function dishesScreen(settings: Settings): Screen {
  const rules = Object.entries(settings.art.dishes), mark = fingerprint(settings), shown = rules.map(([name, rule], index) => ({ name, rule, index })).slice(-MAX_SHOWN);
  return {
    text: ['메뉴별 그림', '한 메뉴의 그림이 이상할 때 그 메뉴만 고칩니다. 그 이름이 나오는 모든 날에 다음 실행부터 적용됩니다.',
      '- 그림 넣지 않기: 음식이 아니거나 그림이 틀린 메뉴\n- 음식이 맞음: 음식이 아니라고 잘못 본 메뉴. 설정에 따라 새로 그립니다\n- 대표 메뉴로: 그 끼니에서 가장 먼저 보여 줄 메뉴\n- 다른 음식 그림으로: 비슷한 음식의 그림을 대신 씁니다',
      rules.length ? `지금 정한 메뉴 ${rules.length}개\n${shown.map(({ name, rule }) => `- ${name}: ${ruleText(rule)}`).join('\n')}\n\n↩️를 누르면 그 메뉴는 자동으로 돌아갑니다.` : '지금은 모든 메뉴가 자동입니다.'].join('\n\n'),
    buttons: [(['hide', 'food'] as const).map(button), (['main', 'as'] as const).map(button), [button('find'), { text: '새로 그린 그림 보기', data: 'm:drawn' }],
      ...shown.map(({ name, index }): Button[] => [{ text: `↩️ ${name}`, data: `g:undo:${index}:${mark}` }]), [{ text: '← 그림', data: 'm:art' }]],
  };
}
const button = (kind: Kind): Button => ({ text: KINDS[kind].button, data: `e:dish.${kind}` });
const question = (kind: Kind): Question => ({
  text: `${KINDS[kind].ask} 답장으로 보내 주세요. 식단에 적힌 이름 그대로 적습니다.${kind === 'as' || kind === 'find' ? '' : ' 여러 개면 한 줄에 하나씩 적으세요.'}\n예: ${KINDS[kind].example}\n\n#dish.${kind}`, placeholder: KINDS[kind].example,
});

export const isDishField = (code: string | undefined): code is string => !!code && asKind(/^dish\.([a-z]+)$/.exec(code)?.[1]) !== undefined;
/** The picture there is for a dish; undefined when there is none. Rejects while it cannot be looked up. */
export type FindPicture = (name: string) => Promise<{ name: string; url: string } | undefined>;
export type DishStep = Step & { photo?: { url: string; caption: string } };

export function pressDishes(data: string, settings: Settings): DishStep {
  if (data.startsWith('e:dish.')) return { ask: question(asKind(data.slice(7))!) };
  const [, , index = '', mark] = data.split(':'), name = Object.keys(settings.art.dishes)[Number(index)];
  if (mark !== fingerprint(settings) || name === undefined) return { screen: dishesScreen(settings), note: OLD_BUTTON, alert: true };
  const edited = structuredClone(settings);
  delete edited.art.dishes[name];
  return { save: edited, screen: dishesScreen(edited), note: `자동으로 되돌렸습니다: ${name}` };
}

export async function answerDishes(code: string, text: string, settings: Settings, find: FindPicture | undefined): Promise<DishStep> {
  const kind = asKind(code.slice(5))!, again = (why: string): DishStep => ({ ask: { ...question(kind), text: `${why}\n\n${question(kind).text}` } });
  const names = (kind === 'as' ? text.split('=') : text.split(/\r\n|\r|\n/u).filter(line => line.trim())).map(normalizeDish);
  if (!names.length || names.some(name => name === undefined) || (kind === 'as' && names.length !== 2)) {
    return again(kind === 'as' ? `'메뉴 이름 = 대신 쓸 음식'처럼 적어 주세요. 이름은 ${MAX_DISH_NAME}자까지입니다.` : `이름을 읽지 못했습니다. ${MAX_DISH_NAME}자까지 글자로 적어 주세요.`);
  }
  const [name, other] = names as string[];
  if (kind === 'find' || kind === 'as') {
    const wanted = other ?? name!, picture = find ? await find(wanted).catch(() => null) : null;
    if (picture === undefined) return again(`기본 보관함에 '${wanted}' 그림이 없습니다.${kind === 'find' ? ' 새로 그린 그림이면 새로 그린 그림 보기에 있습니다.' : ' 다른 이름으로 적어 주세요.'}`);
    if (kind === 'find') return picture ? { photo: { url: picture.url, caption: `${wanted}: ${picture.name} 그림을 씁니다.` }, screen: dishesScreen(settings) } : { screen: dishesScreen(settings), note: '그림을 지금 확인하지 못했습니다. 잠시 뒤 다시 해 주세요.' };
    return save(settings, [name!], `as:${wanted}`, picture ? { url: picture.url, caption: `앞으로 ${name}에는 이 그림이 나옵니다.` } : undefined);
  }
  return save(settings, names as string[], kind);
}
function save(settings: Settings, names: string[], rule: DishRule, photo?: { url: string; caption: string }): DishStep {
  const edited = structuredClone(settings), { dishes } = edited.art;
  for (const name of names) {
    for (const known of Object.keys(dishes)) if (dishKey(known) === dishKey(name)) delete dishes[known];
    dishes[name] = rule;
  }
  if (Object.keys(dishes).length > MAX_DISH_RULES) return { screen: dishesScreen(settings), note: `${MAX_DISH_RULES}개까지 정할 수 있습니다. 필요 없는 것을 먼저 지워 주세요.` };
  return { save: edited, screen: dishesScreen(edited), note: `저장했습니다: ${names.join(', ')} (${ruleText(rule)})`, ...(photo ? { photo } : {}) };
}
