import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findReader, parseTextModels, textModels } from '../../../../src/clients/cloudflare/model-catalog.js';

const row = (name: string, task: string) => `[![Meta logo](https://examples.test/a.svg)<h3>${name}</h3>Meta${task} A model.](https://developers.cloudflare.com/workers-ai/models/${name}/)\n\n- Cloudflare-hosted\n`;

test('the catalog lists the models that answer with text', async t => {
  const page = `# Workers AI Models\n${row('llama-3.3-70b-instruct-fp8-fast', 'Text Generation')}${row('aura-1', 'Text-to-Speech')}${row('gemma-4-26b-a4b-it', 'Text Generation')}`;
  assert.deepEqual(parseTextModels(page), ['llama-3.3-70b-instruct-fp8-fast', 'gemma-4-26b-a4b-it']);
  t.mock.method(globalThis, 'fetch', async () => new Response(page));
  assert.equal((await textModels()).length, 2);
});

test('a short or a full name becomes the one the API knows, read from the model\'s own page', async t => {
  const asked: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => { asked.push(url); return url.includes('/gpt-oss-120b/') ? new Response('Use `@cf/openai/gpt-oss-120b`. See also @cf/zai-org/glm-4.7-flash.') : new Response('', { status: url.includes('down') ? 503 : 404 }); });
  assert.equal(await findReader(' GPT-OSS-120b '), '@cf/openai/gpt-oss-120b');
  assert.equal(await findReader('@cf/openai/gpt-oss-120b'), '@cf/openai/gpt-oss-120b');
  assert.equal(await findReader('gpt-9'), undefined);
  await assert.rejects(findReader('down'), /503/);
  const before = asked.length;
  assert.equal(await findReader('../../x y'), undefined);
  assert.equal(asked.length, before, 'nothing but a name ever reaches the address');
});
