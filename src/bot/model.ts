import type { Button, Screen } from '../clients/telegram/client.js';
import { koreanDate } from '../domain/dates.js';
import { picturesFor, toWon, wonText } from '../domain/drawing-cost.js';
import { drawsPictures, findModel, picturePrice, type ModelLifetime, type PictureModel } from '../domain/picture-model.js';

/** The screens that change the model that draws new dishes. A button names the model, so an old message's cannot save another one. */
export const MODEL_FIELD = 'model';
/** What Google's pages say right now. Undefined when they could not be read: nothing but the known prices is left then. */
export interface ModelList { models: readonly PictureModel[]; lifetimes?: ReadonlyMap<string, ModelLifetime> }

const MODELS_PAGE = 'https://aistudio.google.com/docs/pricing';
const UNREAD = 'Google 가격표를 읽지 못했습니다.';
const back: Button[] = [{ text: '← 그림', data: 'm:art' }];
/** `한 장 약 56원` */
export function priceText(id: string, list: ModelList | undefined): string {
  const { usd, known } = picturePrice(id, list?.models);
  return known ? `한 장 약 ${wonText(toWon(usd))}` : '가격 모름';
}
const ending = (id: string, list: ModelList | undefined) => {
  const shutdown = list?.lifetimes?.get(id)?.shutdown;
  return shutdown ? [`${koreanDate(shutdown)} 종료`] : [];
};

export function modelScreen(current: string, list: ModelList | undefined): Screen {
  const offers = list?.models ?? [];
  return {
    text: ['그림 모델', '보관함에 없는 음식을 새로 그릴 때 쓰는 Gemini 모델입니다. 새 모델이 나오면 알려 드리며, 저절로 바뀌지는 않습니다.',
      `지금: ${current} (${[priceText(current, list), ...ending(current, list)].join(', ')})`,
      ...(offers.length ? [`Google 가격표에 있는 그림 모델입니다. 값은 부가세를 포함한 계산값입니다.\n${offers.map(({ id }) => `- ${id}: ${[priceText(id, list), ...ending(id, list)].join(', ')}`).join('\n')}`] : [`${UNREAD} 모델명을 직접 입력할 수는 있습니다.`]),
      '고르면 바꾸기 전에 한 번 더 확인합니다.'].join('\n\n'),
    buttons: [...offers.map(({ id }): Button[] => [{ text: `${id === current ? '🔘' : '⚪️'} ${id}`, data: `c:model:${id}` }]),
      [{ text: '모델명 직접 입력', data: `e:${MODEL_FIELD}` }, { text: 'Google 가격표', url: MODELS_PAGE }], back],
  };
}

export const modelQuestion = (current: string): { text: string; placeholder: string } => ({
  text: `바꿀 모델명을 답장으로 보내 주세요.\n예: gemini-nano-banana-3\n지금: ${current}\n\n#${MODEL_FIELD}`, placeholder: 'gemini-nano-banana-3',
});

/**
 * The model a name stands for, or why it cannot be used. A name neither of Google's pages has is a slip or no model
 * for pictures; only while they cannot be read is the operator's word taken for it.
 */
export function chosenModel(id: string, list: ModelList | undefined): { id: string } | { refused: string } {
  const found = list && (findModel(id, list.models)?.id ?? [id, `gemini-${id}`].find(name => list.lifetimes?.has(name) && drawsPictures(name)));
  if (list && !found) return { refused: `Google의 그림 모델 목록에 없는 이름입니다: ${id}\n이름을 확인해 주세요. 그림을 그리지 못하는 모델은 쓸 수 없습니다.` };
  return { id: found ?? id };
}

/** `budget`: the month's, in USD. */
export function confirmScreen(id: string, current: string, list: ModelList | undefined, budget: number | undefined): Screen {
  const { usd, known } = picturePrice(id, list?.models), won = budget === undefined ? undefined : toWon(budget);
  return {
    text: ['그림 모델을 바꿀까요?', `지금: ${current} (${priceText(current, list)})\n바꿀 모델: ${id} (${[priceText(id, list), ...ending(id, list)].join(', ')})`,
      ...(list ? [] : [`${UNREAD} 이름이 틀리면 새 메뉴가 그림 없이 나갑니다.`]),
      ...(known ? [] : [`이 모델의 가격을 읽지 못했습니다. 비용은 가장 비싼 모델 값(한 장 약 ${wonText(toWon(usd))})으로 계산합니다.`]),
      ...(won === undefined ? [] : [`월 예산 ${wonText(won)}으로 한 달에 약 ${picturesFor(won, usd)}장을 그릴 수 있습니다.`]),
      '다음 실행에서 새로 그리는 그림부터 적용됩니다. 이미 그려 둔 그림은 그대로이고, 새 그림은 느낌이 조금 다를 수 있습니다.'].join('\n\n'),
    buttons: [[{ text: '바꾸기', data: `x:model:${id}` }, { text: '취소', data: 'm:model' }]],
  };
}
