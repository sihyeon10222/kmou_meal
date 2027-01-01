import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDishRules, isDishRule, normalizeDish } from '../../../src/domain/dish-rules.js';

test('without a rule for it a menu stays as the school wrote it', () => {
  const items = ['백미밥', '제육볶음&쌈채소', '탕수(육,가지)', '김치'];
  assert.deepEqual(applyDishRules(items, {}), { items, main: [], food: [] });
  assert.deepEqual(applyDishRules(items, { 돈까스: 'hide' }), { items, main: [], food: [] });
});

test('a rule is for one dish, by its name without spaces, also inside a longer line', () => {
  const items = ['백미밥', '제육 볶음 & 쌈채소', '궁보계정', '적도제', '김치'];
  assert.deepEqual(applyDishRules(items, { 쌈채소: 'hide', 궁보계정: 'food', 적도제: 'hide' }), { items: ['백미밥', '제육 볶음', '궁보계정', '김치'], main: [], food: ['궁보계정'] });
  assert.deepEqual(applyDishRules(items, { 제육볶음: 'main' }), { items, main: ['제육 볶음 & 쌈채소'], food: ['제육 볶음 & 쌈채소'] });
  assert.deepEqual(applyDishRules(['콩불고기(국내산)', '밥'], { 콩불고기: 'as:제육볶음' }), { items: ['제육볶음', '밥'], main: [], food: ['제육볶음'] });
  assert.deepEqual(applyDishRules(['제육볶음&쌈채소'], { '제육볶음&쌈채소': 'hide' }).items, []);
});

test('only names and rules the renderer understands are taken', () => {
  assert.equal(normalizeDish('  콩  불고기 '), '콩 불고기');
  for (const name of ['', '---', 'a=b', '가'.repeat(31)]) assert.equal(normalizeDish(name), undefined, name);
  assert.deepEqual(['hide', 'food', 'main', 'as:제육볶음', 'as:', 'pro', 1].map(isDishRule), [true, true, true, true, false, false, false]);
});
