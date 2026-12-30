import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawnFoods, drawnFoodUrl } from '../../../../src/clients/supabase/drawn-foods.js';
import { storyPost, weeklyPost } from '../../../../src/clients/supabase/posts.js';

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

test('a Story is up when its marker says so, and a missing marker is told from an unreadable one', async () => {
  const at = (restaurant: string, respond: () => Response) => storyPost({ supabaseUrl: 'https://project.supabase.co', bucket: 'stories', request: async url => {
    assert.match(String(url), restaurant === 'snack' ? /\/_posts\/2026-12-30\/today_snack\/published\.json\?at=/ : /\/_posts\/2026-12-30\/today_teacher_full\/published\.json\?at=/);
    return respond();
  } }, '2026-12-30', restaurant);
  assert.equal(await at('snack', () => Response.json({ publishedAt: '2026-12-29T13:01:00Z' })), '2026-12-29T13:01:00Z');
  assert.equal(await at('teacher', missing), undefined);
  await assert.rejects(at('teacher', () => new Response('down', { status: 503 })), /HTTP 503/);
});

test('drawn pictures are listed newest first, and every look asks for the picture as it is now', async () => {
  const from = (respond: () => Response) => ({ supabaseUrl: 'https://project.supabase.co/', bucket: 'stories', request: async () => respond() });
  const food = (id: string, created: string) => ({ id, name: id, cost: 0.037, created, looks: 'x', names: [id] });
  assert.deepEqual((await drawnFoods(from(() => Response.json([food('a', '2026-12-01T00:00:00Z'), food('b', '2026-12-22T00:00:00Z')])))).map(({ id }) => id), ['b', 'a']);
  assert.deepEqual(await drawnFoods(from(missing)), []);
  const url = () => drawnFoodUrl(from(missing), 'g-dcf82d5dfa');
  assert.match(url(), /^https:\/\/project\.supabase\.co\/storage\/v1\/object\/public\/stories\/_food\/g-dcf82d5dfa\.webp\?at=/);
  assert.notEqual(url(), url());
});
