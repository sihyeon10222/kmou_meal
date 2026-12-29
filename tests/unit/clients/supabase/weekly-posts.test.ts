import assert from 'node:assert/strict';
import { test } from 'node:test';
import { weeklyPost } from '../../../../src/clients/supabase/weekly-posts.js';

const missing = () => Response.json({ statusCode: '404', error: 'not_found', code: 'NoSuchKey' }, { status: 400 });
const read = (files: Record<string, () => Response>) => weeklyPost({ supabaseUrl: 'https://project.supabase.co', bucket: 'stories', request: async url => {
  const name = /_weekly\/2026-W53\/snack\/(success|lock)\.json\?at=/.exec(String(url))![1]!;
  return (files[name] ?? missing)();
} }, '2026-W53', 'snack');

test('a week is posted, replaced or left locked, as its records say', async () => {
  const publishedAt = '2026-12-29T09:01:54.000Z';
  assert.deepEqual(await read({}), { replaced: 0, locked: false });
  assert.deepEqual(await read({ success: () => Response.json({ publishedAt, supersededMediaIds: [] }) }), { publishedAt, replaced: 0, locked: false });
  assert.deepEqual(await read({ success: () => Response.json({ publishedAt, supersededMediaIds: ['1', '2'] }), lock: () => Response.json({ runId: 'r' }) }), { publishedAt, replaced: 2, locked: true });
});

test('a record that cannot be read is an error, never "not posted yet"', async () => {
  await assert.rejects(read({ success: () => new Response('down', { status: 503 }) }), /HTTP 503/);
  await assert.rejects(read({ lock: () => Response.json({ code: 'NoSuchBucket' }, { status: 400 }) }), /HTTP 400/);
  await assert.rejects(read({ success: () => Response.json({ status: 'published' }) }), /알 수 없는 형식/);
});
