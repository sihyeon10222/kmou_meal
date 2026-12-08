import { seoulDate } from '../../domain/dates.js';
import { randomUUID } from 'node:crypto';
import { safeError } from '../../utils/safe-error.js';
import { InstagramApiError, type InstagramPublisher } from '../../clients/instagram/client.js';
import type { StoryStorage } from '../../clients/supabase/storage.js';
import type { WeeklyData, WeeklyKind, WeeklyPage } from '../../domain/weekly.js';
import { weeklyMenuHash, hasFutureAddition, prepareWeekly } from './snapshot.js';
import type { WeeklyRecord } from '../../domain/publishing.js';

type Storage = Pick<StoryStorage, 'readWeeklyJson' | 'writeWeeklyJson' | 'removeWeeklyLock' | 'uploadImage'>;
export async function publishedWeekly(storage: Pick<Storage, 'readWeeklyJson'>, week: string, kind: WeeklyKind): Promise<WeeklyRecord | undefined> {
  const value = await storage.readWeeklyJson(`${week}/${kind}/success.json`);
  if (value === undefined) return undefined;
  const record = value as Partial<WeeklyRecord> | null;
  if (!record || record.week !== week || record.kind !== kind || record.status !== 'published' || typeof record.mediaId !== 'string' || !record.mediaId
    || (record.menuHash !== undefined && !/^[a-f0-9]{64}$/.test(record.menuHash))
    || (record.menuSnapshot !== undefined && !validMenuSnapshot(record.menuSnapshot))
    || (record.pendingNotifications !== undefined && !Array.isArray(record.pendingNotifications))) {
    throw new Error('주간 게시 성공 기록이 올바르지 않습니다.');
  }
  return record as WeeklyRecord;
}
export async function postWeekly(data: WeeklyData, images: string[], force: boolean, storage: Storage,
  instagram: Pick<InstagramPublisher, 'publishFeed' | 'verifyFeed'> & Partial<Pick<InstagramPublisher, 'deleteMedia'>>, saveReceipt: (record: WeeklyRecord) => Promise<void>, today = seoulDate(),
): Promise<{ mediaId: string; skipped: boolean; replacedMediaId?: string; replacedDeleted?: boolean }> {
  const path = `${data.week}/${data.kind}`;
  const menuHash = weeklyMenuHash(data);
  const record: WeeklyRecord = { week: data.week, kind: data.kind, runId: randomUUID(), status: 'preparing', startedAt: new Date().toISOString(), containerIds: [], images, caption: data.caption, menuHash, menuSnapshot: structuredClone(data.pages) };
  // Atomic Storage insert also serializes CLI runs against Actions. Never expire an
  // uncertain publishing lock automatically: Instagram may have accepted the POST.
  await storage.writeWeeklyJson(`${path}/lock.json`, { runId: record.runId, startedAt: record.startedAt }, false);
  let publishAttempted = false;
  let successSaved = false;
  let uncertain = false;
  const persist = async () => {
    const snapshot = structuredClone(record);
    const results = await Promise.allSettled([
      saveReceipt(snapshot), storage.writeWeeklyJson(`${path}/attempts/${record.runId}.json`, snapshot),
    ]);
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  };
  try {
    const existing = await publishedWeekly(storage, data.week, data.kind);
    if (existing && !force && (!existing.menuSnapshot || !hasFutureAddition(data, existing.menuSnapshot, today))) {
      return { mediaId: existing.mediaId!, skipped: true };
    }
    if (!existing && !force && !hasFutureAddition(data, [], today)) {
      throw new Error('미래 식단이 없어 게시할 수 없습니다.');
    }
    if (images.length !== (data.kind === 'combined' ? data.pages.length : 2)) throw new Error('주간 게시 이미지 수가 올바르지 않습니다.');
    const prepared = prepareWeekly(data, existing?.menuSnapshot, today, !!existing);
    if (!prepared || weeklyMenuHash(prepared) !== menuHash || prepared.updatedOn !== data.updatedOn
      || JSON.stringify(prepared.menuChanges ?? []) !== JSON.stringify(data.menuChanges ?? [])) {
      throw new Error('게시 기준이 변경되었습니다. 다음 실행에서 이미지를 다시 생성해야 합니다.');
    }
    record.supersededMediaIds = existing ? [...new Set([...(existing.supersededMediaIds ?? []), existing.mediaId!])] : [];
    record.pendingNotifications = existing?.pendingNotifications ? [...existing.pendingNotifications] : [];
    await persist();
    // Upload carousel pages concurrently; Promise.all keeps the page order of the URLs.
    const urls = await Promise.all(images.map((image, index) =>
      storage.uploadImage(image, `weekly/${path}/${record.runId}/${index + 1}.jpg`)));
    record.mediaId = await instagram.publishFeed(urls, data.caption, async id => {
      record.containerIds.push(id); await persist();
    }, async () => {
      record.status = 'publishing'; await persist(); publishAttempted = true;
    });
    record.status = 'published'; record.publishedAt = new Date().toISOString();
    if (existing) record.pendingNotifications.push({
      runId: record.runId, week: data.week, kind: data.kind,
      oldMediaId: existing.mediaId!, newMediaId: record.mediaId,
    });
    console.log(`${data.week} ${data.kind} Instagram 게시 성공: ${record.mediaId}`);
    // Commit the deduplication marker immediately after actual publish succeeds.
    await storage.writeWeeklyJson(`${path}/success.json`, record);
    successSaved = true;
    await persist();
    await instagram.verifyFeed(record.mediaId, images.length);
    if (!existing) return { mediaId: record.mediaId, skipped: false };
    const replacedDeleted = await deleteReplaced(existing.mediaId!, record, instagram, async () => {
      await storage.writeWeeklyJson(`${path}/success.json`, record); await persist();
    });
    return { mediaId: record.mediaId, skipped: false, replacedMediaId: existing.mediaId!, replacedDeleted };
  } catch (error) {
    uncertain = publishAttempted && (!(error instanceof InstagramApiError) || error.httpStatus >= 500);
    if (!record.mediaId) record.status = uncertain ? 'publishing' : 'failed';
    record.error = safeError(error);
    try { await persist(); } catch (receiptError) { console.error(`주간 실행 기록 저장 실패: ${safeError(receiptError)}`); }
    throw error;
  } finally {
    if (successSaved || (!record.mediaId && !uncertain)) await storage.removeWeeklyLock(path);
    else console.error(`게시 결과가 불확실하여 _weekly/${path}/lock.json을 유지합니다. Instagram과 실행 기록 확인이 필요합니다.`);
  }
}

/** Deletes the previous post only after the new one is verified; on failure, leaves manual deletion instructions. */
async function deleteReplaced(oldMediaId: string, record: WeeklyRecord,
  instagram: Partial<Pick<InstagramPublisher, 'deleteMedia'>>, save: () => Promise<void>): Promise<boolean> {
  if (!instagram.deleteMedia) return false;
  try {
    await instagram.deleteMedia(oldMediaId);
  } catch (error) {
    console.error(`기존 주간 게시물 ${oldMediaId} 자동 삭제 실패: ${safeError(error)}`);
    return false;
  }
  console.log(`기존 주간 게시물 자동 삭제 성공: ${oldMediaId}`);
  const notice = record.pendingNotifications?.find(item => item.runId === record.runId);
  if (notice) notice.oldMediaDeleted = true;
  try { await save(); } catch (error) { console.error(`자동 삭제 기록 저장 실패: ${safeError(error)}`); }
  return true;
}

function validMenuSnapshot(value: unknown): value is WeeklyPage[] {
  if (!Array.isArray(value) || !value.length) return false;
  const kinds = new Set<string>();
  return value.every(page => {
    if (!page || !['snack', 'teacher', 'badaro', 'dormitory'].includes(page.kind) || kinds.has(page.kind)
      || !Array.isArray(page.days) || !page.days.length) return false;
    kinds.add(page.kind);
    return page.days.every((day: WeeklyPage['days'][number]) => day && typeof day.date === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(day.date) && Array.isArray(day.sections)
      && day.sections.every(section => section && typeof section.key === 'string' && typeof section.label === 'string'
        && Array.isArray(section.items) && section.items.every(item => typeof item === 'string')));
  });
}
