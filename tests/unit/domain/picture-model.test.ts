import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PICTURE_MODEL, findModel, KNOWN_PICTURE_MODELS, normalizeModel, picturePrice, type PictureModel } from '../../../src/domain/picture-model.js';

const next: PictureModel = { id: 'gemini-nano-banana-4', rates: { input: 2, text: 10, image: 40 }, picture: 0.0448 };

test('a model name is read as people copy it, and nothing else can reach the request address', () => {
  for (const name of ['gemini-nano-banana-3', ' models/gemini-nano-banana-3 ', '`gemini-nano-banana-3`', 'Gemini Nano Banana 3']) assert.equal(normalizeModel(name), 'gemini-nano-banana-3', name);
  assert.equal(normalizeModel('gemini-3.1-flash-image-preview'), 'gemini-3.1-flash-image-preview');
  for (const name of ['', '나노바나나 3', '../files', 'a/b', 'a..b', 'x:generateContent?key=1', 'a'.repeat(51)]) assert.equal(normalizeModel(name), undefined, name);
  assert.deepEqual(['gemini-nano-banana-4', 'nano-banana-4', 'banana-4'].map(id => findModel(id, [next])?.id), ['gemini-nano-banana-4', 'gemini-nano-banana-4', undefined]);
});

test('Google\'s price of today goes before the known one, and an unknown price is taken for the costliest', () => {
  // The two pictures drawn with it so far cost $0.0370 and $0.0375.
  assert.equal(picturePrice(DEFAULT_PICTURE_MODEL).usd.toFixed(4), '0.0374');
  assert.deepEqual(picturePrice(DEFAULT_PICTURE_MODEL, [{ ...next, id: DEFAULT_PICTURE_MODEL }]).rates, next.rates);
  assert.deepEqual([picturePrice(next.id, [next]).known, picturePrice(next.id).known], [true, false]);
  assert.equal(picturePrice(next.id).usd, Math.max(...KNOWN_PICTURE_MODELS.map(({ id }) => picturePrice(id).usd)));
});
