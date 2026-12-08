import assert from 'node:assert/strict';
import { test } from 'node:test';
import { postStory, PublishedStoryError } from '../../../../src/services/story/post.js';
import { StoryStorage } from '../../../../src/clients/supabase/storage.js';
import type { PostRecord } from '../../../../src/domain/publishing.js';

test('republishes the same date and mode, ignores legacy records and uses per-run Storage paths', async (t) => {
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    assert.equal(request.method, 'POST'); // legacy record GETs are not allowed
    assert.equal(request.headers.get('x-upsert'), 'true');
    paths.push(new URL(request.url).pathname);
    return Response.json({ Key: 'ok' });
  });
  const storage = new StoryStorage({ igAccessToken: 'test', igUserId: '123', supabaseUrl: 'https://example.supabase.co', supabaseKey: 'test', supabaseBucket: 'stories' });
  let publishes = 0;
  const instagram = {
    async publishStory(_url: string, callback: (id: string) => Promise<void>) {
      await callback(`c${++publishes}`);
      return `m${publishes}`;
    },
    async verifyStory(id: string) { return { id, mediaType: 'IMAGE', timestamp: 'now' }; },
  };
  const run = () => postStory('2026-09-17', 'today_dormitory_lunch', 'image.jpg', {
    uploadImage: async (_path, objectPath) => `https://example.com/${objectPath}`,
    writeRecord: (record) => storage.writeRecord(record),
  }, instagram, async () => {});
  const a = await run();
  const b = await run();
  assert.equal(publishes, 2);
  assert.notEqual(a.runId, b.runId);
  for (const record of [a, b]) {
    assert.equal(record.status, 'published');
    assert.equal(record.imagePath, `2026-09-17/today_dormitory_lunch/${record.runId}.jpg`);
    assert.equal(paths.filter(p => p.endsWith(`/_posts/2026-09-17/today_dormitory_lunch/${record.runId}.json`)).length, 3);
  }
});

test('a failure record never blocks the next run, and a post-publish verification failure stays published', async () => {
  const records: PostRecord[] = [];
  let failPublish = true;
  const storage = { uploadImage: async () => 'https://example.com/a.jpg', writeRecord: async (r: PostRecord) => { records.push(structuredClone(r)); } };
  const instagram = {
    async publishStory() { if (failPublish) throw new Error('publish error'); return 'm1'; },
    async verifyStory(): Promise<never> { throw new Error('verify error'); },
  };
  const run = () => postStory('2026-09-17', 'today_dormitory_lunch', 'image.jpg', storage, instagram, async () => {});
  await assert.rejects(run(), /publish error/);
  const failed = records.at(-1)!;
  assert.equal(failed.status, 'failed');
  failPublish = false;
  await assert.rejects(run(), error => error instanceof PublishedStoryError && error.mediaId === 'm1' && /verify error/.test(error.message));
  const published = records.at(-1)!;
  assert.notEqual(failed.runId, published.runId);
  assert.equal(published.status, 'published');
  assert.equal(published.mediaId, 'm1');
});
