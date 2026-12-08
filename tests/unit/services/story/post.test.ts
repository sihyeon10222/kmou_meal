import assert from 'node:assert/strict';
import { test } from 'node:test';
import { postStory, stageStoryPost, PublishedStoryError } from '../../../../src/services/story/post.js';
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
    async stageStory(_url: string, callback: (id: string) => Promise<void>) {
      await callback(`c${++publishes}`);
      return { containerId: `c${publishes}`, readyAt: 0 };
    },
    async publishStory(_url: string, _callback: unknown, staged?: { containerId: string }) {
      assert.equal(staged?.containerId, `c${publishes}`, 'the staged container is the one published');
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
    async stageStory() { return { containerId: 'c1', readyAt: 0 }; },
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

test('staging uploads and prepares the container without publishing; the returned function publishes', async () => {
  const events: string[] = [];
  const records: PostRecord[] = [];
  const storage = {
    uploadImage: async () => { events.push('upload'); return 'https://example.com/a.jpg'; },
    writeRecord: async (record: PostRecord) => { records.push(structuredClone(record)); },
  };
  const instagram = {
    async stageStory(url: string, onContainer: (id: string) => Promise<void>) {
      assert.equal(url, 'https://example.com/a.jpg');
      await onContainer('c1');
      events.push('stage');
      return { containerId: 'c1', readyAt: 0 };
    },
    async publishStory(_url: string, _onContainer: unknown, staged?: { containerId: string }) {
      assert.equal(staged?.containerId, 'c1');
      events.push('publish');
      return 'm1';
    },
    async verifyStory(id: string) { events.push('verify'); return { id, mediaType: 'IMAGE', timestamp: 'now' }; },
  };
  const publish = await stageStoryPost('2026-09-17', 'today_dormitory_lunch', 'image.jpg', storage, instagram, async () => {});
  assert.deepEqual(events, ['upload', 'stage']);
  assert.deepEqual(records.map(record => [record.status, record.containerIds?.length ?? 0]), [['posting', 0], ['posting', 1]]);
  const record = await publish();
  assert.deepEqual(events, ['upload', 'stage', 'publish', 'verify']);
  assert.equal(record.mediaId, 'm1');
  assert.equal(records.at(-1)!.status, 'published');
});

test('a staging failure is recorded as failed and never reaches publishing', async () => {
  const records: PostRecord[] = [];
  const storage = {
    uploadImage: async (): Promise<string> => { throw new Error('upload error'); },
    writeRecord: async (record: PostRecord) => { records.push(structuredClone(record)); },
  };
  const instagram = {
    async stageStory(): Promise<never> { assert.fail('업로드 실패 후 컨테이너 생성 금지'); },
    async publishStory(): Promise<never> { assert.fail('업로드 실패 후 게시 금지'); },
    async verifyStory(): Promise<never> { assert.fail('업로드 실패 후 확인 금지'); },
  };
  await assert.rejects(stageStoryPost('2026-09-17', 'today_dormitory_lunch', 'image.jpg', storage, instagram, async () => {}), /upload error/);
  assert.equal(records.at(-1)!.status, 'failed');
  assert.match(records.at(-1)!.error ?? '', /upload error/);
});
