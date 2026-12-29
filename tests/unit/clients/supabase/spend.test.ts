import assert from 'node:assert/strict';
import { test } from 'node:test';
import { monthSpend } from '../../../../src/clients/supabase/spend.js';

const read = (respond: () => Response, seen: string[] = []) => monthSpend({ supabaseUrl: 'https://project.supabase.co/', bucket: 'stories', request: async (url, init) => {
  seen.push(String(url));
  assert.equal(init?.headers, undefined, 'the public address needs no key');
  return respond();
} }, '2026-12');

test('the month is read over the public address, and a month without pictures costs nothing', async () => {
  const seen: string[] = [];
  assert.deepEqual(await read(() => Response.json({ month: '2026-12', usd: 1.2458, images: 24 }), seen), { usd: 1.2458, images: 24 });
  await read(() => Response.json({ usd: 0, images: 0 }), seen);
  assert.match(seen[0]!, /^https:\/\/project\.supabase\.co\/storage\/v1\/object\/public\/stories\/_food\/spend\/2026-12\.json\?at=/);
  assert.notEqual(seen[0], seen[1], 'a cached copy is never served');
  assert.deepEqual(await read(() => Response.json({ statusCode: '404', error: 'not_found', code: 'NoSuchKey' }, { status: 400 })), { usd: 0, images: 0 });
});

test('anything else is an error rather than a wrong figure', async () => {
  await assert.rejects(read(() => new Response('down', { status: 503 })), /HTTP 503/);
  await assert.rejects(read(() => Response.json({ statusCode: '404', error: 'Bucket not found', code: 'NoSuchBucket' }, { status: 400 })), /HTTP 400/, 'a wrong bucket is not a month without pictures');
  await assert.rejects(read(() => Response.json({ usd: '1' })), /그림 비용 조회 실패/);
});
