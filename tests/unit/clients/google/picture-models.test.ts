import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fetchModelGuide, ModelPageError, parseLifetimes, parsePrices } from '../../../../src/clients/google/picture-models.js';
import { KNOWN_PICTURE_MODELS } from '../../../../src/domain/picture-model.js';

const page = (name: string) => readFile(new URL(`../../../fixtures/google/${name}.md`, import.meta.url), 'utf8');
const answers = (pages: Record<string, string | number>): typeof fetch => async url => {
  const body = pages[/([a-z]+)\.md$/.exec(String(url))![1]!]!;
  return typeof body === 'number' ? new Response('', { status: body }) : new Response(body);
};

test('Google\'s price page gives the standard price of every model that draws by the token, and of no other', async () => {
  const models = parsePrices(await page('pricing'));
  // The oldest one is priced by the picture alone; Gemini Helium only reads pictures.
  assert.deepEqual(models.map(({ id }) => id).sort(), KNOWN_PICTURE_MODELS.map(({ id }) => id).filter(id => id !== 'gemini-2.5-flash-image').sort());
  for (const model of models) assert.deepEqual(model, KNOWN_PICTURE_MODELS.find(({ id }) => id === model.id), 'not the batch price, which is half');
});

test('the page of lifetimes gives an announced end and what comes after', async () => {
  const lifetimes = parseLifetimes(await page('deprecations'));
  assert.deepEqual(lifetimes.get('gemini-nano-banana-3'), {});
  assert.deepEqual(lifetimes.get('gemini-3.1-flash-image'), { replacement: 'gemini-nano-banana-3' });
  assert.deepEqual(lifetimes.get('gemini-2.5-flash-image'), { shutdown: '2027-03-15', replacement: 'gemini-3.1-flash-lite-image' });
  assert.deepEqual(lifetimes.get('gemini-2.5-pro'), { shutdown: '2026-12-01', replacement: 'gemini-3.8-flash' });
});

test('a page that is down is told from one that changed, and prices do without the lifetimes', async () => {
  const pricing = await page('pricing'), deprecations = await page('deprecations');
  const guide = await fetchModelGuide(answers({ pricing, deprecations }));
  assert.deepEqual([guide.models.length, guide.lifetimes!.size > 6, guide.lifetimesError], [5, true, undefined]);
  const priced = await fetchModelGuide(answers({ pricing, deprecations: 503 }));
  assert.deepEqual([priced.models.length, priced.lifetimes, priced.lifetimesError?.changed], [5, undefined, false]);
  assert.equal((await fetchModelGuide(answers({ pricing, deprecations: '# Moved' }))).lifetimesError?.changed, true);
  const refused = (changed: boolean) => (error: unknown) => error instanceof ModelPageError && error.changed === changed;
  await assert.rejects(fetchModelGuide(answers({ pricing: 500, deprecations })), refused(false));
  await assert.rejects(fetchModelGuide(answers({ pricing: 429, deprecations })), refused(false));
  for (const status of [403, 404]) await assert.rejects(fetchModelGuide(answers({ pricing: status, deprecations })), refused(true));
  await assert.rejects(fetchModelGuide(answers({ pricing: '<html>', deprecations })), refused(true));
  await assert.rejects(fetchModelGuide(async () => { throw new Error('timeout'); }), refused(false));
});
