import { EDITS_VARIABLE, parseMenuEdits, type MenuEdits } from '../domain/menu-edits.js';

/** The menus the operator typed, from the `KMOU_MENUS` Actions variable. What cannot be read never keeps the school's menu from being posted. */
export function loadMenuEdits(env: NodeJS.ProcessEnv = process.env): MenuEdits {
  const { edits, broken } = parseMenuEdits(env[EDITS_VARIABLE]);
  if (broken) console.warn(`${EDITS_VARIABLE}에서 읽지 못한 값은 빼고 학교 식단을 씁니다.`);
  return edits;
}
