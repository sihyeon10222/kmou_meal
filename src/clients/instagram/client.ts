import { setTimeout as delay } from 'node:timers/promises';
import type { PublishConfig } from '../../config/publishing.js';
import { isRetryableStatus, retryAfterMs } from '../../utils/http.js';
import { allDone } from '../../utils/settle.js';

const GRAPH_API_URL = 'https://graph.facebook.com/v27.0/';
const REQUEST_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 5_000;
// Most containers finish within a few seconds; poll quickly first, then settle at 5 s.
const CONTAINER_POLL_DELAYS_MS = [1_000, 1_000, 2_000, 3_000];
const CONTAINER_WAIT_LIMIT_MS = 180_000;
const STORY_POLL_ATTEMPTS = 6;
// A container that just reported FINISHED is published only after it has rested this long.
const SETTLE_MS = 5_000;
const RECOVERY_DELAY_MS = 10_000;

type GraphData = Record<string, unknown>;

function isGraphData(value: unknown): value is GraphData {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(data: GraphData, field: string, message: string): string {
  const value = data[field];
  if (typeof value !== 'string' || !value.trim()) throw new Error(message);
  return value;
}

function errorCode(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) ? value : undefined;
}

export class InstagramApiError extends Error {
  constructor(readonly httpStatus: number, readonly code?: number, readonly subcode?: number, readonly retryAfterMs = 0) {
    super(`Instagram API 실패: HTTP ${httpStatus}, code=${code ?? '-'}, subcode=${subcode ?? '-'}`);
    this.name = 'InstagramApiError';
  }
}

/** A Story container that finished processing at `readyAt` and has not been published yet. */
export interface StagedStory { containerId: string; readyAt: number }

export class InstagramPublisher {
  constructor(
    private readonly config: PublishConfig,
    private readonly sleep: (ms: number) => Promise<unknown> = delay,
    private readonly now: () => number = Date.now,
  ) {}

  private async request(path: string, method: 'GET' | 'POST' | 'DELETE', parameters: Record<string, string>): Promise<GraphData> {
    // Only reads are retried. Retrying a lost create/publish POST response risks a duplicate post.
    for (let attempt = 1; ; attempt++) {
      try { return await this.requestOnce(path, method, parameters); }
      catch (error) {
        const retryable = error instanceof InstagramApiError
          ? isRetryableStatus(error.httpStatus)
          : error instanceof TypeError || (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name));
        if (method !== 'GET' || attempt >= 3 || !retryable) throw error;
        const serverDelay = error instanceof InstagramApiError ? error.retryAfterMs : 0;
        if (serverDelay > 60_000) throw error;
        await this.sleep(Math.max(1_000 * 2 ** (attempt - 1), serverDelay));
      }
    }
  }

  private async requestOnce(path: string, method: 'GET' | 'POST' | 'DELETE', parameters: Record<string, string>): Promise<GraphData> {
    const url = new URL(path, GRAPH_API_URL);
    const params = new URLSearchParams(parameters);
    if (method === 'GET') url.search = params.toString();
    const response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${this.config.igAccessToken}` },
      ...(method === 'POST' ? { body: params } : {}),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    // Response bodies are untrusted; API errors never carry the token or upstream messages.
    const data: unknown = await response.json().catch(() => undefined);
    const apiError = isGraphData(data) ? data.error : undefined;
    if (!response.ok || apiError) {
      const details = isGraphData(apiError) ? apiError : {};
      throw new InstagramApiError(response.status, errorCode(details.code), errorCode(details.error_subcode),
        retryAfterMs(response.headers.get('retry-after')));
    }
    if (!isGraphData(data)) throw new Error('Instagram API 응답이 올바른 JSON 객체가 아닙니다.');
    return data;
  }

  /** Deletes a replaced weekly feed post. It cannot be undone, so it is never retried. */
  async deleteMedia(mediaId: string): Promise<void> {
    const data = await this.request(mediaId, 'DELETE', {});
    if (data.success !== true) throw new Error('Instagram 게시물 삭제 응답이 올바르지 않습니다.');
  }

  /** Resolves to the account's name. */
  async checkAccount(): Promise<string> {
    // Unified Login's /me is a Business Integration System User, so look up
    // the Instagram account directly by the ID from /me/assigned_instagram_accounts.
    // Its username is not compared: the operator may rename the account in the app at any time.
    const account = await this.request(this.config.igUserId, 'GET', { fields: 'id,username' });
    if (account.id !== this.config.igUserId) throw new Error('Instagram 토큰의 계정이 설정된 IG_USER_ID와 다릅니다.');
    return typeof account.username === 'string' ? account.username : account.id;
  }

  /** When the token stops working, as `YYYY-MM-DD`; undefined for one without an end, as the system user's should be. */
  async tokenExpiry(): Promise<string | undefined> {
    const { data } = await this.request('debug_token', 'GET', { input_token: this.config.igAccessToken });
    const at = isGraphData(data) ? data.expires_at : undefined;
    return typeof at === 'number' && at > 0 ? new Date(at * 1_000).toISOString().slice(0, 10) : undefined;
  }

  async createContainer(imageUrl: string): Promise<string> {
    const data = await this.request(`${this.config.igUserId}/media`, 'POST', { media_type: 'STORIES', image_url: imageUrl });
    return requiredString(data, 'id', 'Instagram container ID가 없습니다.');
  }

  async containerStatus(id: string): Promise<string> {
    const data = await this.request(id, 'GET', { fields: 'status_code' });
    return requiredString(data, 'status_code', 'Instagram container 상태가 없습니다.');
  }

  async waitUntilReady(id: string): Promise<void> {
    for (let attempt = 0, waited = 0; ; attempt++) {
      const status = await this.containerStatus(id);
      if (status === 'FINISHED') return;
      if (status !== 'IN_PROGRESS') throw new Error(`Instagram container 상태: ${status}`);
      if (waited >= CONTAINER_WAIT_LIMIT_MS) throw new Error('Instagram 이미지 처리 대기 시간이 초과되었습니다.');
      const delay = CONTAINER_POLL_DELAYS_MS[attempt] ?? POLL_INTERVAL_MS;
      await this.sleep(delay);
      waited += delay;
    }
  }

  /** POSTs are never retried automatically; after a lost response the publish state must be checked first. */
  async publish(containerId: string): Promise<string> {
    const data = await this.request(`${this.config.igUserId}/media_publish`, 'POST', { creation_id: containerId });
    return requiredString(data, 'id', 'Instagram 게시 media ID가 없습니다.');
  }

  /**
   * Creates a Story container and waits until Instagram has processed it, without publishing.
   * The ID is recorded while Instagram works; both are done before the container is returned.
   */
  async stageStory(imageUrl: string, onContainer: (id: string) => Promise<void>): Promise<StagedStory> {
    const containerId = await this.createContainer(imageUrl);
    await allDone([onContainer(containerId), this.waitUntilReady(containerId)]);
    return { containerId, readyAt: this.now() };
  }

  /** Publishes the staged container, or stages one first. A container staged earlier has usually rested already. */
  async publishStory(imageUrl: string, onContainer: (id: string) => Promise<void>, staged?: StagedStory): Promise<string> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const { containerId, readyAt } = attempt === 0 && staged ? staged : await this.stageStory(imageUrl, onContainer);
      const rest = SETTLE_MS - (this.now() - readyAt);
      if (rest > 0) await this.sleep(rest);
      try {
        return await this.publish(containerId);
      } catch (error) {
        if (attempt !== 0 || !(error instanceof InstagramApiError)
          || error.code !== 24 || error.subcode !== 2207006) throw error;
        console.warn('Instagram 24/2207006: 10초 후 새 container로 복구합니다 (복구 1/1).');
        await this.sleep(RECOVERY_DELAY_MS);
      }
    }
    throw new Error('Instagram 게시 시도 횟수를 초과했습니다.');
  }

  /** Feed images omit media_type; carousel children are never published alone. */
  async publishFeed(imageUrls: string[], caption: string, onContainer: (id: string) => Promise<void>, beforePublish: () => Promise<void>): Promise<string> {
    if (imageUrls.length !== 1 && imageUrls.length !== 2) throw new Error('주간 피드는 1장 또는 2장이어야 합니다.');
    for (let attempt = 0; attempt < 2; attempt++) {
      // Create children in order so their IDs are recorded first, then let Instagram process them together.
      const children: string[] = [];
      for (const imageUrl of imageUrls) {
        const parameters: Record<string, string> = { image_url: imageUrl };
        if (imageUrls.length > 1) parameters.is_carousel_item = 'true';
        else parameters.caption = caption;
        const container = await this.request(`${this.config.igUserId}/media`, 'POST', parameters);
        const id = requiredString(container, 'id', 'Instagram feed container ID가 없습니다.');
        await onContainer(id);
        children.push(id);
      }
      // No polling loop keeps running in the background after a failure.
      await allDone(children.map(id => this.waitUntilReady(id)));
      let parent = children[0]!;
      if (children.length > 1) {
        const container = await this.request(`${this.config.igUserId}/media`, 'POST', {
          media_type: 'CAROUSEL', children: children.join(','), caption,
        });
        parent = requiredString(container, 'id', 'Instagram carousel container ID가 없습니다.');
        await onContainer(parent);
        await this.waitUntilReady(parent);
      }
      // The publishing state is recorded while the container rests; both are done before the POST.
      await allDone([this.sleep(SETTLE_MS), beforePublish()]);
      try { return await this.publish(parent); }
      catch (error) {
        if (attempt !== 0 || !(error instanceof InstagramApiError) || error.code !== 24 || error.subcode !== 2207006) throw error;
        console.warn('Instagram feed 24/2207006: 10초 후 새 container로 복구합니다 (복구 1/1).');
        await this.sleep(RECOVERY_DELAY_MS);
      }
    }
    throw new Error('Instagram 피드 게시 시도 횟수를 초과했습니다.');
  }

  async verifyFeed(mediaId: string, imageCount: number): Promise<void> {
    const media = await this.request(mediaId, 'GET', { fields: 'id,media_type,children{id}' });
    if (media.id !== mediaId || media.media_type !== (imageCount === 1 ? 'IMAGE' : 'CAROUSEL_ALBUM')) {
      throw new Error('Instagram 피드 게시 결과 확인 실패');
    }
    if (imageCount > 1 && (!isGraphData(media.children) || !Array.isArray(media.children.data) || media.children.data.length !== imageCount)) {
      throw new Error('Instagram 캐러셀 이미지 수 확인 실패');
    }
  }

  async verifyStory(mediaId: string): Promise<{ id: string; mediaType: string; timestamp: string }> {
    const media = await this.request(mediaId, 'GET', { fields: 'id,media_type,timestamp' });
    if (media.id !== mediaId || media.media_type !== 'IMAGE') throw new Error('게시된 이미지 확인 실패');
    const timestamp = requiredString(media, 'timestamp', '게시된 이미지 확인 실패');
    for (let attempt = 0; attempt < STORY_POLL_ATTEMPTS; attempt++) {
      const stories = await this.request(`${this.config.igUserId}/stories`, 'GET', { fields: 'id', limit: '100' });
      if (!Array.isArray(stories.data) || !stories.data.every(story => isGraphData(story) && typeof story.id === 'string')) {
        throw new Error('Instagram 활성 Story 목록 응답 형식이 올바르지 않습니다.');
      }
      if (stories.data.some((story: GraphData) => story.id === mediaId)) {
        return { id: mediaId, mediaType: media.media_type, timestamp };
      }
      await this.sleep(POLL_INTERVAL_MS);
    }
    throw new Error('게시 응답은 성공했지만 활성 Story 목록에서 아직 확인되지 않습니다. 재게시하지 말고 계정을 확인하세요.');
  }
}
