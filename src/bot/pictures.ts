import type { Button, Screen } from '../clients/telegram/client.js';
import type { DrawnFood } from '../clients/supabase/drawn-foods.js';
import { seoulDate } from '../domain/dates.js';
import { toWon, wonText } from '../domain/drawing-cost.js';
import { dayLabel } from '../domain/schedule.js';

/** The screens for the pictures Gemini drew. `d:` names a picture by its id; drawing it again costs money, so that is asked once more. */
const SHOWN = 10;
const back: Button[] = [{ text: '← 그림', data: 'm:art' }];
const LIST: Button = { text: '← 새로 그린 그림', data: 'm:drawn' };
export const PICTURE_ID = /^g-[0-9a-f]{10}$/;

const VALID_MINUTES = 10;
const minute = (now: Date) => Math.floor(now.getTime() / 60_000);
/** Whether the confirmation was shown just now: an old message must not spend money when it is pressed by accident. */
export const confirmed = (shown: string | undefined, now: Date) => { const age = minute(now) - Number.parseInt(shown ?? '', 36); return age >= 0 && age < VALID_MINUTES; };

export function drawnScreen(foods: readonly DrawnFood[] | undefined): Screen {
  if (!foods) return { text: '새로 그린 그림\n\n목록을 읽지 못했습니다. 잠시 뒤 다시 눌러 주세요.', buttons: [[{ text: '새로 고침', data: 'm:drawn' }], back] };
  const shown = foods.slice(0, SHOWN);
  return {
    text: ['새로 그린 그림', 'Gemini가 그려 지금 쓰고 있는 그림입니다. 누르면 그림을 보여 주고, 이상하면 다시 그릴 수 있습니다.',
      shown.length ? `최근 ${shown.length}개${foods.length > shown.length ? ` (모두 ${foods.length}개)` : ''}` : '지금은 새로 그린 그림이 없습니다.',
      '개발할 때 기본 보관함으로 옮긴 그림은 여기에 나오지 않습니다.'].join('\n\n'),
    buttons: [...shown.map(({ id, name, cost, created }): Button[] => [{ text: `${name} (${dayLabel(seoulDate(new Date(created)))}, ${wonText(toWon(cost))})`, data: `d:show:${id}` }]), back],
  };
}
export const pictureCaption = ({ name }: DrawnFood) => `${name}\n\n이상하면 다시 그릴 수 있습니다.`;
export const pictureButtons = (id: string): Button[][] => [[{ text: '🎨 다시 그리기', data: `d:ask:${id}` }, { text: '이전 그림으로', data: `d:undo:${id}` }], [LIST]];
/** `price` as the model screen words it. */
export const redrawScreen = ({ id, name }: DrawnFood, model: string, price: string, now: Date): Screen => ({
  text: `${name} 그림을 다시 그릴까요?\n\n${model} 모델로 새로 그립니다. ${price.startsWith('한 장') ? `${price}이 들고` : '값을 읽지 못해 얼마가 들지 알 수 없고'}, 마음에 안 들어도 돌려받지 못합니다. 지금 그림은 보관해 두므로 이전 그림으로 돌아갈 수 있습니다.\n\n이미 올린 게시물은 바뀌지 않습니다.`,
  buttons: [[{ text: '다시 그리기', data: `d:go:${id}:${minute(now).toString(36)}` }, { text: '취소', data: `d:show:${id}` }]],
});
