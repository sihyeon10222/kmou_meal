import { randomUUID } from 'node:crypto';
import { safeError } from '../../utils/safe-error.js';
import { allDone } from '../../utils/settle.js';
import type { StoryMode } from '../../domain/story.js';
import type { StoryStorage } from '../../clients/supabase/storage.js';
import type { PostRecord } from '../../domain/publishing.js';
import type { InstagramPublisher } from '../../clients/instagram/client.js';

/** The Story itself was published, so a verification or record error must never trigger a republish. */
export class PublishedStoryError extends Error {
  constructor(readonly mediaId: string, cause: unknown) {
    super(`Instagram 게시 성공 (${mediaId}), 후속 기록/확인 실패: ${safeError(cause)}. 재게시하지 말고 계정과 기록을 확인하세요.`, { cause });
    this.name = 'PublishedStoryError';
  }
}

type Storage = Pick<StoryStorage, 'uploadImage' | 'writeRecord'>;
type Instagram = Pick<InstagramPublisher, 'stageStory' | 'publishStory' | 'verifyStory'>;

/**
 * Uploads the image and prepares its Instagram container without publishing, and returns the
 * function that publishes it. Staging may overlap with other Stories; publishing must not.
 * Every call is a new publish run; it never reads or locks earlier per-date records.
 */
export async function stageStoryPost(
  date: string, mode: StoryMode, imagePath: string,
  storage: Storage, instagram: Instagram, saveReceipt: (record: PostRecord) => Promise<void>,
): Promise<() => Promise<PostRecord>> {
  const runId = randomUUID();
  const containerIds: string[] = [];
  const record: PostRecord = {
    runId, date, mode, status: 'posting', startedAt: new Date().toISOString(),
    imagePath: `${date}/${mode}/${runId}.jpg`, containerIds,
  };
  const persist = async () => {
    const snapshot = structuredClone(record);
    // A failure in one store must not prevent recording the publish state in the other.
    const results = await Promise.allSettled([
      Promise.resolve().then(() => saveReceipt(snapshot)),
      Promise.resolve().then(() => storage.writeRecord(snapshot)),
    ]);
    const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason as unknown] : []);
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) {
      throw new AggregateError(errors, `게시 기록 저장 실패: ${errors.map(error => safeError(error)).join('; ')}`);
    }
  };
  const onContainer = async (id: string) => {
    record.containerId = id;
    containerIds.push(id);
    await persist();
  };
  const fail = async (error: unknown): Promise<never> => {
    // A save or read failure after a successful publish is not reported as a publish failure.
    if (!record.mediaId) record.status = 'failed';
    record.error = safeError(error);
    try { await persist(); } catch (receiptError) {
      console.error(`게시 기록 저장 실패: ${safeError(receiptError)}`);
    }
    if (record.mediaId) throw new PublishedStoryError(record.mediaId, error);
    throw error;
  };
  // Records are written one at a time: each concurrent step below is joined before the next write.
  let imageUrl: string;
  let staged: Awaited<ReturnType<Instagram['stageStory']>>;
  try {
    [, imageUrl] = await allDone([persist(), storage.uploadImage(imagePath, record.imagePath)]);
    console.log(`Supabase 이미지 공개 URL 확인 완료: ${imageUrl}`);
    staged = await instagram.stageStory(imageUrl, onContainer);
  } catch (error) {
    return fail(error);
  }
  return async () => {
    try {
      record.mediaId = await instagram.publishStory(imageUrl, onContainer, staged);
      record.status = 'published';
      record.publishedAt = new Date().toISOString();
      console.log(`Instagram 게시 성공: ${record.mediaId}`);
      const [, verified] = await allDone([persist(), instagram.verifyStory(record.mediaId)]);
      console.log(`활성 Story 확인 완료: ${JSON.stringify(verified)}`);
      return record;
    } catch (error) {
      return fail(error);
    }
  };
}

/** Stages and publishes one Story in a single call. */
export async function postStory(...args: Parameters<typeof stageStoryPost>): Promise<PostRecord> {
  return (await stageStoryPost(...args))();
}
