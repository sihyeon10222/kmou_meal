import { randomUUID } from 'node:crypto';
import { safeError } from '../../utils/safe-error.js';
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

/** Every call is a new publish run; it never reads or locks earlier per-date records. */
export async function postStory(
  date: string, mode: StoryMode, imagePath: string,
  storage: Pick<StoryStorage, 'uploadImage' | 'writeRecord'>,
  instagram: Pick<InstagramPublisher, 'publishStory' | 'verifyStory'>,
  saveReceipt: (record: PostRecord) => Promise<void>,
): Promise<PostRecord> {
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
  try {
    await persist();
    const imageUrl = await storage.uploadImage(imagePath, record.imagePath);
    console.log(`Supabase 이미지 공개 URL 확인 완료: ${imageUrl}`);
    record.mediaId = await instagram.publishStory(imageUrl, async (id) => {
      record.containerId = id;
      containerIds.push(id);
      await persist();
    });
    record.status = 'published';
    record.publishedAt = new Date().toISOString();
    await persist();
    console.log(`Instagram 게시 성공: ${record.mediaId}`);
    const verified = await instagram.verifyStory(record.mediaId);
    console.log(`활성 Story 확인 완료: ${JSON.stringify(verified)}`);
    return record;
  } catch (error) {
    // A save or read failure after a successful publish is not reported as a publish failure.
    if (!record.mediaId) record.status = 'failed';
    record.error = safeError(error);
    try { await persist(); } catch (receiptError) {
      console.error(`게시 기록 저장 실패: ${safeError(receiptError)}`);
    }
    if (record.mediaId) throw new PublishedStoryError(record.mediaId, error);
    throw error;
  }
}
