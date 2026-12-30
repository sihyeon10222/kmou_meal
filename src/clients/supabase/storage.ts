import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from '@supabase/supabase-js';
import { safeError } from '../../utils/safe-error.js';
import type { PublishConfig } from '../../config/publishing.js';
import type { PostRecord } from '../../domain/publishing.js';
import { isRetryableStatus } from '../../utils/http.js';

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_ATTEMPTS = 3;
const RECORD_ATTEMPTS = 3;
const LIST_PAGE = 1000;
const REMOVE_BATCH = 100;

function isTransient(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if ('status' in error && typeof error.status === 'number') {
    return isRetryableStatus(error.status);
  }
  if ('originalError' in error) return isTransient(error.originalError);
  return error instanceof TypeError || error instanceof SyntaxError || ['TimeoutError', 'AbortError'].includes(error.name);
}

function isDuplicate(error: Error): boolean {
  return ('status' in error && error.status === 409)
    || ('statusCode' in error && String(error.statusCode) === '409')
    || ('code' in error && error.code === 'ResourceAlreadyExists');
}

/** Keep useful diagnostics even when the service only returns message: "<none>". */
function uploadError(error: Error): Error {
  const details = ['status', 'statusCode', 'code'].flatMap(key => {
    const value = (error as unknown as Record<string, unknown>)[key];
    return (typeof value === 'string' || typeof value === 'number') && /^[\w-]+$/.test(String(value))
      ? [`${key}=${value}`] : [];
  });
  if ('originalError' in error && error.originalError instanceof Error) details.push(`cause=${error.originalError.name}`);
  return new Error(`Supabase 이미지 업로드 실패: ${error.message} (${details.join(', ') || error.name})`, { cause: error });
}


export class StoryStorage {
  private readonly client;
  private readonly bucket;

  constructor(private readonly config: PublishConfig, private readonly sleep: (ms: number) => Promise<unknown> = delay) {
    this.client = createClient(config.supabaseUrl, config.supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) => {
          const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
          const signal = init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
          return fetch(input, { ...init, signal });
        },
      },
    });
    this.bucket = this.client.storage.from(config.supabaseBucket);
  }

  async checkBucket(): Promise<void> {
    const { data, error } = await this.client.storage.getBucket(this.config.supabaseBucket);
    if (error || !data) throw new Error('Supabase 버킷 조회 실패. 프로젝트 URL, 서버 키, 버킷 이름을 확인하세요.');
    if (!data.public) throw new Error('Instagram이 이미지를 읽을 수 있도록 설정된 버킷이 Public이어야 합니다.');
  }

  /** A real database read, so the free project counts as active while nothing is published. */
  async touch(): Promise<void> {
    const { error } = await this.bucket.list('', { limit: 1 });
    if (error) throw new Error(`Supabase 저장소 목록 조회 실패: ${error.message}`);
  }

  /** Folders and files directly under a prefix. Storage reports a folder as an entry without an id. */
  private async entries(prefix: string): Promise<{ folders: string[]; files: string[] }> {
    const folders: string[] = [];
    const files: string[] = [];
    for (let offset = 0; ; offset += LIST_PAGE) {
      const { data, error } = await this.bucket.list(prefix, { limit: LIST_PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
      if (error) throw new Error(`Supabase 저장소 목록 조회 실패: ${error.message}`);
      for (const item of data) (item.id === null ? folders : files).push(item.name);
      if (data.length < LIST_PAGE) return { folders, files };
    }
  }

  async listFolders(prefix: string): Promise<string[]> {
    return (await this.entries(prefix)).folders;
  }

  /** Deletes every file under the prefix and returns how many were removed. */
  async removeTree(prefix: string): Promise<number> {
    const paths: string[] = [];
    const walk = async (folder: string): Promise<void> => {
      const { folders, files } = await this.entries(folder);
      paths.push(...files.map(file => `${folder}/${file}`));
      for (const child of folders) await walk(`${folder}/${child}`);
    };
    await walk(prefix);
    for (let index = 0; index < paths.length; index += REMOVE_BATCH) {
      const { error } = await this.bucket.remove(paths.slice(index, index + REMOVE_BATCH));
      if (error) throw new Error(`Supabase 이미지 삭제 실패: ${error.message}`);
    }
    return paths.length;
  }

  async uploadImage(path: string, objectPath: string): Promise<string> {
    const bytes = await readFile(path);
    if (bytes.length > MAX_IMAGE_BYTES) throw new Error('Story JPEG가 8MB를 초과합니다.');
    for (let attempt = 1; ; attempt++) {
      const { error } = await this.bucket.upload(objectPath, bytes, { contentType: 'image/jpeg', upsert: false, cacheControl: '3600' });
      // A lost response can leave the object stored. Never overwrite it: verify its bytes below.
      if (!error || isDuplicate(error)) break;
      if (attempt >= IMAGE_ATTEMPTS || !isTransient(error)) throw uploadError(error);
      console.warn(`Supabase 이미지 업로드 재시도 ${attempt}/${IMAGE_ATTEMPTS - 1}: ${safeError(uploadError(error))}`);
      await this.sleep(1_000 * 2 ** (attempt - 1));
    }
    const { data } = this.bucket.getPublicUrl(objectPath);
    // Retry the read separately so a transient public URL failure never repeats a successful upload.
    for (let attempt = 1; ; attempt++) {
      try {
        await this.verifyImage(data.publicUrl, bytes);
        return data.publicUrl;
      } catch (error) {
        const notReady = error instanceof Error && 'status' in error && error.status === 404;
        if (attempt >= IMAGE_ATTEMPTS || (!notReady && !isTransient(error))) throw error;
        await this.sleep(1_000 * 2 ** (attempt - 1));
      }
    }
  }

  private async verifyImage(url: string, bytes: Buffer): Promise<void> {
    const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    if (!response.ok) {
      await response.body?.cancel();
      throw Object.assign(new Error(`업로드 이미지의 공개 URL 검증에 실패했습니다: HTTP ${response.status}`), { status: response.status });
    }
    if (contentType !== 'image/jpeg') {
      await response.body?.cancel();
      throw new Error('업로드 이미지의 공개 URL 검증에 실패했습니다: JPEG가 아닙니다.');
    }
    const downloaded = Buffer.from(await response.arrayBuffer());
    if (!downloaded.equals(bytes)) {
      throw new Error('업로드 이미지의 공개 URL 검증에 실패했습니다.');
    }
  }

  async writeRecord(record: PostRecord): Promise<void> {
    const { error } = await this.bucket.upload(`_posts/${record.date}/${record.mode}/${record.runId}.json`, JSON.stringify(record, null, 2), {
      contentType: 'application/json', upsert: true, cacheControl: '0',
    });
    if (error) throw new Error(`게시 기록 저장 실패: ${error.message}`);
    if (record.status === 'published') await this.markPublished(record);
  }

  /**
   * A second copy under a name the bot can guess, since it may not list the bucket. Only its status screen reads it,
   * so a copy that could not be saved never fails a Story that is up.
   */
  private async markPublished(record: PostRecord): Promise<void> {
    const { error } = await this.bucket.upload(`_posts/${record.date}/${record.mode}/published.json`, JSON.stringify(record, null, 2), {
      contentType: 'application/json', upsert: true, cacheControl: '0',
    }).catch((error: unknown) => ({ error: new Error(safeError(error)) }));
    if (error) console.warn(`봇에 보여 줄 게시 기록을 저장하지 못했습니다: ${error.message}`);
  }

  /**
   * Whether an earlier run posted this Story, by its records. A failed read is retried and then an error: taken for
   * "not yet", it would post the Story twice.
   */
  async storyPublished(date: string, mode: string): Promise<boolean> {
    const folder = `_posts/${date}/${mode}`;
    for (let attempt = 1; ; attempt++) {
      try {
        const { files } = await this.entries(folder);
        const records = await Promise.all(files.map(async file => {
          const { data, error } = await this.bucket.download(`${folder}/${file}`, { cacheNonce: randomUUID() }, { cache: 'no-store' });
          if (error || !data) throw new Error(`게시 기록 조회 실패: ${error?.message ?? '본문 없음'}`);
          return JSON.parse(await data.text()) as Partial<PostRecord>;
        }));
        return records.some(record => record.status === 'published');
      } catch (error) {
        if (attempt >= RECORD_ATTEMPTS) throw error;
        await this.sleep(1_000 * 2 ** (attempt - 1));
      }
    }
  }

  async readWeeklyJson(path: string): Promise<unknown | undefined> {
    // A record overwritten earlier in the same run must be read back, so bypass stale CDN copies.
    const { data, error } = await this.bucket.download(`_weekly/${path}`, { cacheNonce: randomUUID() }, { cache: 'no-store' });
    if (error) {
      const code = 'statusCode' in error ? String(error.statusCode) : '';
      if (code === '404' || ('code' in error && error.code === 'NoSuchKey')) return undefined;
      throw new Error(`주간 게시 기록 조회 실패: ${error.message}`);
    }
    if (!data) throw new Error('주간 게시 기록 본문이 없습니다.');
    return JSON.parse(await data.text()) as unknown;
  }

  async writeWeeklyJson(path: string, record: unknown, upsert = true): Promise<void> {
    const { error } = await this.bucket.upload(`_weekly/${path}`, JSON.stringify(record, null, 2), {
      contentType: 'application/json', upsert, cacheControl: '0',
    });
    if (error) throw new Error(`주간 게시 기록/잠금 저장 실패 (${path}): ${error.message}`);
  }

  async removeWeeklyLock(path: string): Promise<void> {
    const { error } = await this.bucket.remove([`_weekly/${path}/lock.json`]);
    if (error) throw new Error(`주간 게시 잠금 해제 실패: ${error.message}`);
  }
}
