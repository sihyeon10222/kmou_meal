import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import type { StorageConfig } from '../../config/publishing.js';

/** A picture the nightly run drew because the bundled library had none; shaped like a library entry. */
export interface StoredFood {
  id: string; name: string; looks: string; names: string[]; source: string; role?: 'main' | 'soup' | 'side';
  /** Computed USD the picture cost, and when it was made. */
  cost: number; created: string;
}
/** What the generated pictures cost in one month (`YYYY-MM`, Asia/Seoul). */
export interface MonthlySpend { month: string; usd: number; images: number }
export interface FoodPictureStore {
  list(): Promise<StoredFood[]>;
  read(id: string): Promise<Buffer>;
  /** Stores the picture first, so the list never names a missing file. */
  add(food: StoredFood, picture: Buffer): Promise<void>;
  /** Puts another picture of a listed dish in its place and keeps the one before, for `restore`. */
  replace(id: string, picture: Buffer): Promise<void>;
  /** Swaps the picture with the one before it, so a second time swaps them back; undefined when there is none. */
  restore(id: string): Promise<Buffer | undefined>;
  spend(month: string): Promise<MonthlySpend>;
  addSpend(month: string, usd: number, images: number): Promise<MonthlySpend>;
}

/**
 * Keeps generated pictures in the Supabase bucket the Stories already use, so a dish is paid for once and
 * reused on every later run. Runs are serialised by the workflow's concurrency group, so a read-modify-write
 * of the list cannot race.
 */
export function createFoodPictureStore(config: StorageConfig, prefix = '_food'): FoodPictureStore {
  const client = createClient(config.supabaseUrl, config.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) }) },
  });
  const bucket = client.storage.from(config.supabaseBucket);
  const missing = (error: object) => ('statusCode' in error && String(error.statusCode) === '404')
    || ('status' in error && error.status === 404) || ('code' in error && error.code === 'NoSuchKey');
  const download = async (path: string): Promise<Buffer | undefined> => {
    const { data, error } = await bucket.download(path, { cacheNonce: randomUUID() }, { cache: 'no-store' });
    if (error) {
      if (missing(error)) return undefined;
      throw new Error(`음식 그림 저장소 조회 실패 (${path}): ${error.message}`);
    }
    return Buffer.from(await data.arrayBuffer());
  };
  const upload = async (path: string, body: Buffer | string, contentType: string) => {
    const { error } = await bucket.upload(path, body, { contentType, upsert: true, cacheControl: '0' });
    if (error) throw new Error(`음식 그림 저장소 저장 실패 (${path}): ${error.message}`);
  };
  const json = async <T>(path: string, fallback: T): Promise<T> => {
    const bytes = await download(path);
    return bytes ? JSON.parse(bytes.toString('utf8')) as T : fallback;
  };
  const store: FoodPictureStore = {
    list: () => json<StoredFood[]>(`${prefix}/library.json`, []),
    async read(id) {
      const bytes = await download(`${prefix}/${id}.webp`);
      if (!bytes) throw new Error(`저장된 음식 그림이 없습니다: ${id}`);
      return bytes;
    },
    async add(food, picture) {
      await upload(`${prefix}/${food.id}.webp`, picture, 'image/webp');
      const list = (await store.list()).filter(entry => entry.id !== food.id);
      await upload(`${prefix}/library.json`, JSON.stringify([...list, food], null, 2), 'application/json');
    },
    async replace(id, picture) {
      // The list stays as it is: a scheduled run may be adding to it right now.
      await upload(`${prefix}/previous/${id}.webp`, await store.read(id), 'image/webp');
      await upload(`${prefix}/${id}.webp`, picture, 'image/webp');
    },
    async restore(id) {
      const [previous, current] = [await download(`${prefix}/previous/${id}.webp`), await store.read(id)];
      if (!previous) return undefined;
      await upload(`${prefix}/previous/${id}.webp`, current, 'image/webp');
      await upload(`${prefix}/${id}.webp`, previous, 'image/webp');
      return previous;
    },
    spend: month => json<MonthlySpend>(`${prefix}/spend/${month}.json`, { month, usd: 0, images: 0 }),
    async addSpend(month, usd, images) {
      const current = await store.spend(month);
      const next = { month, usd: Math.round((current.usd + usd) * 1e6) / 1e6, images: current.images + images };
      await upload(`${prefix}/spend/${month}.json`, JSON.stringify(next, null, 2), 'application/json');
      return next;
    },
  };
  return store;
}
