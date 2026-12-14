import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expiredImageFolders, pruneOldImages } from '../../../src/services/retention.js';

test('only Story date folders and weekly weeks older than 30 days expire', () => {
  const top = ['2026-11-12', '2026-11-13', '2026-12-13', 'weekly', '_posts', '_weekly', '_food', 'banner', '2026-02-30'];
  const weeks = ['2026-W45', '2026-W46', '2026-W50', 'not-a-week'];
  // 30 days before 2026-12-13 is 2026-11-13; W46 ends Sunday 11-15, W45 ends 11-08.
  assert.deepEqual(expiredImageFolders(top, weeks, '2026-12-13'), ['2026-11-12', 'weekly/2026-W45']);
});

test('prunes the expired folders and reports a failure instead of throwing', async () => {
  const removedFolders: string[] = [];
  const storage = {
    listFolders: async (prefix: string) => prefix === '' ? ['2026-10-01', '2026-12-12', 'weekly', '_posts'] : ['2026-W40', '2026-W50'],
    removeTree: async (prefix: string) => { removedFolders.push(prefix); return 4; },
  };
  assert.deepEqual(await pruneOldImages(storage, '2026-12-13'), { folders: 2, files: 8 });
  assert.deepEqual(removedFolders, ['2026-10-01', 'weekly/2026-W40']);

  storage.removeTree = async () => { throw new Error('Supabase 이미지 삭제 실패: HTTP 500'); };
  const failed = await pruneOldImages(storage, '2026-12-13');
  assert.equal(failed.folders, 0);
  assert.match(failed.error!, /HTTP 500/);
});
