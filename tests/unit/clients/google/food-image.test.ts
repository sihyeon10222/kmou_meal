import test from 'node:test';
import assert from 'node:assert/strict';
import { createGeminiFoodImage, geminiConfig, GeminiCreditError, GeminiImageError, GeminiSpendCapError, usageCost } from '../../../../src/clients/google/food-image.js';

const KEY = 'test-gemini-key';
const picture = (usage: object) => ({
  candidates: [{ content: { parts: [{ thought: true, inlineData: { mimeType: 'image/png', data: Buffer.from('draft').toString('base64') } }, { inlineData: { mimeType: 'image/jpeg', data: Buffer.from('final').toString('base64') } }] } }],
  usageMetadata: usage,
});

test('a 1K picture with minimal thinking is requested and its cost computed from the reported tokens', async () => {
  const bodies: Record<string, unknown>[] = [];
  const client = createGeminiFoodImage({ apiKey: KEY }, async (url, init) => {
    assert.equal(String(url), `https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent`);
    assert.equal((init!.headers as Record<string, string>)['x-goog-api-key'], KEY);
    bodies.push(JSON.parse(String(init!.body)) as Record<string, unknown>);
    return Response.json(picture({ promptTokenCount: 200, candidatesTokenCount: 1120, thoughtsTokenCount: 400, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }] }));
  });
  const result = await client.draw('음식 사진');
  assert.equal(result.image.toString(), 'final', 'a thought image is never the answer');
  assert.deepEqual(result.usage, { inputTokens: 200, textTokens: 400, imageTokens: 1120 });
  // $1.50 × 200 + $7.50 × 400 + $30 × 1,120 per million tokens.
  assert.equal(result.cost.toFixed(6), '0.036900');
  assert.deepEqual((bodies[0]!.generationConfig as Record<string, unknown>), {
    responseModalities: ['IMAGE'], imageConfig: { imageSize: '1K', aspectRatio: '1:1' }, thinkingConfig: { thinkingLevel: 'minimal' },
  });
});

test('an unsupported thinking setting is dropped once; the spend cap and other failures are told apart without the key', async () => {
  let calls = 0;
  const retried = createGeminiFoodImage({ apiKey: KEY }, async (_url, init) => {
    calls++;
    const body = JSON.parse(String(init!.body)) as { generationConfig: Record<string, unknown> };
    if (body.generationConfig.thinkingConfig) return Response.json({ error: { message: 'thinking_level is not supported' } }, { status: 400 });
    return Response.json(picture({ candidatesTokenCount: 1120, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }] }));
  });
  assert.equal((await retried.draw('x')).cost, usageCost({ inputTokens: 0, textTokens: 0, imageTokens: 1120 }));
  assert.equal(calls, 2);

  const capped = createGeminiFoodImage({ apiKey: KEY }, async () => Response.json({ error: { message: 'Your project has exceeded its monthly spending cap.' } }, { status: 429 }));
  await assert.rejects(capped.draw('x'), GeminiSpendCapError);
  for (const [status, message] of [[402, 'Payment Required'], [429, 'Your prepayment credits are depleted. Please go to AI Studio to manage your billing.']] as const) {
    await assert.rejects(createGeminiFoodImage({ apiKey: KEY }, async () => Response.json({ error: { message } }, { status })).draw('x'), GeminiCreditError);
  }
  await assert.rejects(createGeminiFoodImage({ apiKey: KEY }, async () => Response.json({ error: { message: 'Resource has been exhausted (e.g. check quota).' } }, { status: 429 })).draw('x'), GeminiImageError, 'a rate limit is neither');
  const broken = createGeminiFoodImage({ apiKey: KEY }, async () => new Response(`bad key ${KEY}`, { status: 403 }));
  await assert.rejects(broken.draw('x'), (error: Error) => error instanceof GeminiImageError && !error.message.includes(KEY) && error.message.includes('[REDACTED]'));
  const empty = createGeminiFoodImage({ apiKey: KEY }, async () => Response.json({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] }));
  await assert.rejects(empty.draw('x'), /SAFETY/);
});

test('another model is asked by its name and paid at the price of the one that answered', async () => {
  const rates = { input: 0, text: 0, image: 100 }, asked: (string | undefined)[] = [];
  const model = { id: 'gemini-nano-banana-4', rates: async (answered?: string) => { asked.push(answered); return rates; } };
  const client = createGeminiFoodImage({ apiKey: KEY, model }, async url => {
    assert.match(String(url), /\/models\/gemini-nano-banana-4:generateContent$/);
    return Response.json({ ...picture({ candidatesTokenCount: 1000, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1000 }] }), modelVersion: 'gemini-nano-banana-5' });
  });
  assert.equal((await client.draw('x')).cost, 0.1);
  assert.deepEqual(asked, ['gemini-nano-banana-5']);
  const gone = createGeminiFoodImage({ apiKey: KEY, model }, async () => Response.json({ error: { message: 'models/gemini-nano-banana-4 is not found for API version v1beta' } }, { status: 404 }));
  await assert.rejects(gone.draw('x'), /HTTP 404, gemini-nano-banana-4\)/);
});

test('the key is optional configuration', () => {
  assert.equal(geminiConfig({}), undefined);
  assert.deepEqual(geminiConfig({ GEMINI_API_KEY: ` ${KEY} ` }), { apiKey: KEY });
});
