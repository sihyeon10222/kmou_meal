import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InstagramPublisher, InstagramApiError } from '../../../../src/clients/instagram/client.js';
import type { PublishConfig } from '../../../../src/config/publishing.js';

const config: PublishConfig = {
  igAccessToken: 'test-token', igUserId: '123',
  supabaseUrl: 'https://example.supabase.co', supabaseKey: 'test-key', supabaseBucket: 'stories',
};

for (const scenario of ['recover', 'exhaust', 'other', 'network'] as const) {
  test(`publish recovery: ${scenario}`, async (t) => {
    let containers = 0;
    let publishes = 0;
    const ids: string[] = [];
    const sleeps: number[] = [];
    t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
      if (url.pathname === '/v27.0/123/media') return Response.json({ id: `c${++containers}` });
      if (url.pathname === '/v27.0/123/media_publish') {
        publishes++;
        assert.equal((init.body as URLSearchParams).get('creation_id'), `c${publishes}`);
        if (scenario === 'network') throw new Error('Connection reset');
        if (scenario === 'recover' && publishes === 2) return Response.json({ id: 'm1' });
        return Response.json({ error: { code: scenario === 'other' ? 190 : 24, error_subcode: 2207006 } }, { status: 400 });
      }
      return Response.json({ status_code: 'FINISHED' });
    });
    // Sleeping is the only thing that moves this clock, so every rest is the full five seconds.
    let clock = 0;
    const publisher = new InstagramPublisher(config, async (ms) => { sleeps.push(ms); clock += ms; }, () => clock);
    const result = publisher.publishStory('https://example.com/story.jpg', async (id) => { ids.push(id); });
    if (scenario === 'recover') assert.equal(await result, 'm1');
    else await assert.rejects(result, scenario === 'network' ? /Connection reset/ : InstagramApiError);
    const retry = scenario === 'recover' || scenario === 'exhaust';
    assert.equal(publishes, retry ? 2 : 1);
    assert.equal(containers, publishes);
    assert.deepEqual(ids, retry ? ['c1', 'c2'] : ['c1']);
    assert.deepEqual(sleeps, retry ? [5000, 10000, 5000] : [5000]);
  });
}

test('a staged Story records its container while Instagram processes it and publishes without resting twice', async t => {
  const events: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    if (url.pathname === '/v27.0/123/media') { events.push('create'); return Response.json({ id: 'c1' }); }
    if (url.pathname === '/v27.0/123/media_publish') {
      events.push(`publish:${(init.body as URLSearchParams).get('creation_id')}`);
      return Response.json({ id: 'm1' });
    }
    events.push('status');
    return Response.json({ status_code: 'FINISHED' });
  });
  let clock = 0;
  const sleeps: number[] = [];
  const publisher = new InstagramPublisher(config, async ms => { sleeps.push(ms); clock += ms; }, () => clock);
  let recorded!: () => void;
  const staging = publisher.stageStory('https://example.com/story.jpg', id => {
    events.push(`record:${id}`);
    return new Promise<void>(resolve => { recorded = resolve; });
  });
  // Polling does not wait for the record, but staging is not finished until the record is saved.
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ['create', 'record:c1', 'status']);
  let staged = false;
  void staging.then(() => { staged = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(staged, false);
  recorded();
  const container = await staging;
  assert.deepEqual(container, { containerId: 'c1', readyAt: 0 });

  // Two seconds pass while an earlier Story publishes: only the remaining three are waited.
  clock += 2_000;
  assert.equal(await publisher.publishStory('https://example.com/story.jpg', async () => assert.fail('새 container 생성 금지'), container), 'm1');
  assert.deepEqual(sleeps, [3_000]);
  assert.deepEqual(events.slice(3), ['publish:c1']);

  // A container that has already rested is published at once.
  clock += 60_000;
  sleeps.length = 0;
  await publisher.publishStory('https://example.com/story.jpg', async () => {}, container);
  assert.deepEqual(sleeps, []);
});

test('a staged Story that fails with 24/2207006 recovers once with a new container', async t => {
  const published: (string | null)[] = [];
  let containers = 1;
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    if (url.pathname === '/v27.0/123/media') return Response.json({ id: `c${++containers}` });
    if (url.pathname === '/v27.0/123/media_publish') {
      published.push((init.body as URLSearchParams).get('creation_id'));
      return published.length === 1
        ? Response.json({ error: { code: 24, error_subcode: 2207006 } }, { status: 400 })
        : Response.json({ id: 'm1' });
    }
    return Response.json({ status_code: 'FINISHED' });
  });
  let clock = 10_000;
  const sleeps: number[] = [];
  const recorded: string[] = [];
  const publisher = new InstagramPublisher(config, async ms => { sleeps.push(ms); clock += ms; }, () => clock);
  const media = await publisher.publishStory('https://example.com/story.jpg', async id => { recorded.push(id); }, { containerId: 'c1', readyAt: 0 });
  assert.equal(media, 'm1');
  assert.deepEqual(published, ['c1', 'c2']);
  assert.deepEqual(recorded, ['c2']);
  assert.deepEqual(sleeps, [10_000, 5_000]);
});

test('creates, polls, publishes and verifies an active Story with Unified Login', async (t) => {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.origin, 'https://graph.facebook.com');
    assert.equal(url.searchParams.has('access_token'), false);
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer test-token');
    requests.push(url.pathname);
    switch (url.pathname) {
      case '/v27.0/123': return Response.json({ id: '123', username: 'kmou_meal' });
      case '/v27.0/123/media':
        assert.equal((init.body as URLSearchParams).get('media_type'), 'STORIES');
        return Response.json({ id: 'container' });
      case '/v27.0/container': return Response.json({ status_code: 'FINISHED' });
      case '/v27.0/123/media_publish':
        assert.equal((init.body as URLSearchParams).get('creation_id'), 'container');
        return Response.json({ id: 'media' });
      case '/v27.0/media': return Response.json({ id: 'media', media_type: 'IMAGE', timestamp: '2026-09-16T13:00:00Z' });
      case '/v27.0/123/stories': return Response.json({ data: [{ id: 'media' }] });
      default: throw new Error('Unexpected URL');
    }
  });
  const publisher = new InstagramPublisher(config);
  await publisher.checkAccount();
  const container = await publisher.createContainer('https://example.supabase.co/image.jpg');
  await publisher.waitUntilReady(container);
  const media = await publisher.publish(container);
  assert.equal((await publisher.verifyStory(media)).id, 'media');
  assert.deepEqual(requests, ['/v27.0/123', '/v27.0/123/media', '/v27.0/container', '/v27.0/123/media_publish', '/v27.0/media', '/v27.0/123/stories']);
});

test('stops publishing on a different account or a processing failure', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: '456', username: 'other' }));
  const publisher = new InstagramPublisher(config);
  await assert.rejects(publisher.checkAccount(), /다릅니다/);
  fetchMock.mock.mockImplementation(async () => Response.json({ status_code: 'ERROR' }));
  await assert.rejects(publisher.waitUntilReady('container'), /ERROR/);
});

test('never resends a publish POST whose response was lost', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => { throw new Error('Connection reset'); });
  await assert.rejects(new InstagramPublisher(config).publish('container'), /Connection reset/);
  assert.equal(fetchMock.mock.callCount(), 1);
});

for (const failure of ['network', 'timeout', '503', '429', 'auth', 'invalid', 'exhaust'] as const) {
  test(`Instagram GET retry scope: ${failure}`, async t => {
    let calls = 0;
    const waits: number[] = [];
    t.mock.method(globalThis, 'fetch', async () => {
      calls++;
      if (calls > 1 && failure !== 'exhaust') return Response.json({ status_code: 'FINISHED' });
      if (failure === 'network') throw new TypeError('fetch failed');
      if (failure === 'timeout') throw new DOMException('timed out', 'TimeoutError');
      if (failure === 'invalid') return Response.json([]);
      return Response.json({ error: { code: failure === 'auth' ? 190 : 2 } }, {
        status: failure === 'auth' ? 400 : failure === '429' ? 429 : 503,
      });
    });
    const result = new InstagramPublisher(config, async ms => { waits.push(ms); }).containerStatus('c1');
    if (['auth', 'invalid', 'exhaust'].includes(failure)) await assert.rejects(result);
    else assert.equal(await result, 'FINISHED');
    assert.equal(calls, failure === 'exhaust' ? 3 : ['auth', 'invalid'].includes(failure) ? 1 : 2);
    assert.deepEqual(waits, failure === 'exhaust' ? [1000, 2000] : ['auth', 'invalid'].includes(failure) ? [] : [1000]);
  });
}

test('never resends create or publish POSTs, even on 503', async t => {
  const mock = t.mock.method(globalThis, 'fetch', async () => Response.json({ error: { code: 2 } }, { status: 503 }));
  const publisher = new InstagramPublisher(config, async () => assert.fail('POST 재시도 금지'));
  await assert.rejects(publisher.createContainer('https://example.com/a.jpg'), InstagramApiError);
  await assert.rejects(publisher.publish('c1'), InstagramApiError);
  assert.equal(mock.mock.callCount(), 2);
});

test('honors Retry-After on Instagram reads and stops when it exceeds 60 seconds', async t => {
  const waits: number[] = [];
  let calls = 0;
  const mock = t.mock.method(globalThis, 'fetch', async () => ++calls === 1
    ? Response.json({ error: { code: 2 } }, { status: 429, headers: { 'Retry-After': '7' } })
    : Response.json({ status_code: 'FINISHED' }));
  const publisher = new InstagramPublisher(config, async ms => { waits.push(ms); });
  assert.equal(await publisher.containerStatus('c1'), 'FINISHED');
  assert.deepEqual(waits, [7000]);
  mock.mock.mockImplementation(async () => Response.json({ error: { code: 2 } }, { status: 429, headers: { 'Retry-After': '61' } }));
  await assert.rejects(publisher.containerStatus('c1'), InstagramApiError);
  assert.equal(mock.mock.callCount(), 3);
  assert.deepEqual(waits, [7000]);
});

test('container polling backs off from 1 s to 5 s and gives up after about 3 minutes', async t => {
  let checks = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    checks++;
    return Response.json({ status_code: checks === 7 ? 'FINISHED' : 'IN_PROGRESS' });
  });
  const sleeps: number[] = [];
  const publisher = new InstagramPublisher(config, async ms => { sleeps.push(ms); });
  await publisher.waitUntilReady('container');
  assert.deepEqual(sleeps, [1000, 1000, 2000, 3000, 5000, 5000]);

  t.mock.method(globalThis, 'fetch', async () => Response.json({ status_code: 'IN_PROGRESS' }));
  sleeps.length = 0;
  await assert.rejects(publisher.waitUntilReady('container'), /대기 시간이 초과/);
  const waited = sleeps.reduce((sum, ms) => sum + ms, 0);
  assert.ok(waited >= 180_000 && waited < 190_000);
});

test('carousel children are created in order and processed concurrently', async t => {
  const events: string[] = [];
  const polls = new Map<string, number>();
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    if (url.pathname === '/v27.0/123/media') {
      const body = init.body as URLSearchParams;
      const id = body.get('media_type') === 'CAROUSEL' ? 'parent' : `c${events.filter(event => event.startsWith('create')).length + 1}`;
      events.push(`create:${id}`);
      return Response.json({ id });
    }
    if (url.pathname === '/v27.0/123/media_publish') return Response.json({ id: 'feed' });
    const id = url.pathname.split('/').pop()!;
    polls.set(id, (polls.get(id) ?? 0) + 1);
    events.push(`status:${id}`);
    return Response.json({ status_code: polls.get(id)! >= 2 || id === 'parent' ? 'FINISHED' : 'IN_PROGRESS' });
  });
  const publisher = new InstagramPublisher(config, async () => {});
  const recorded: string[] = [];
  await publisher.publishFeed(['https://example.com/1.jpg', 'https://example.com/2.jpg'], 'caption', async id => { recorded.push(id); }, async () => {});
  assert.deepEqual(recorded, ['c1', 'c2', 'parent']);
  // Both children exist before either is polled.
  assert.ok(events.indexOf('create:c2') < events.indexOf('status:c1'));
});

for (const count of [1, 2]) {
  test(`feed API publishes ${count} image(s), validates containers and retains child order`, async t => {
    const containers: string[] = [];
    const parameters: URLSearchParams[] = [];
    let publishCount = 0;
    let persistedBeforePublish = false;
    t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
      if (url.pathname === '/v27.0/123/media') {
        parameters.push(new URLSearchParams(init.body as URLSearchParams));
        return Response.json({ id: `c${parameters.length}` });
      }
      if (url.pathname === '/v27.0/123/media_publish') {
        assert.equal(persistedBeforePublish, true);
        assert.equal((init.body as URLSearchParams).get('creation_id'), count === 1 ? 'c1' : 'c3');
        publishCount++; return Response.json({ id: 'feed' });
      }
      if (url.pathname === '/v27.0/feed') return Response.json({ id: 'feed', media_type: count === 1 ? 'IMAGE' : 'CAROUSEL_ALBUM', children: { data: [{ id: 'one' }, { id: 'two' }] } });
      return Response.json({ status_code: 'FINISHED' });
    });
    const publisher = new InstagramPublisher(config, async () => {});
    const urls = ['https://example.com/1.jpg', 'https://example.com/2.jpg'].slice(0, count);
    assert.equal(await publisher.publishFeed(urls, 'caption', async id => { containers.push(id); }, async () => { persistedBeforePublish = true; }), 'feed');
    assert.equal(publishCount, 1);
    assert.equal(parameters[0]!.get('image_url'), urls[0]);
    assert.equal(parameters[0]!.get('media_type'), null);
    if (count === 2) {
      assert.equal(parameters[0]!.get('is_carousel_item'), 'true');
      assert.equal(parameters[1]!.get('image_url'), urls[1]);
      assert.equal(parameters[2]!.get('children'), 'c1,c2');
      assert.equal(parameters[2]!.get('media_type'), 'CAROUSEL');
      assert.equal(parameters[2]!.get('caption'), 'caption');
      assert.deepEqual(containers, ['c1', 'c2', 'c3']);
    } else assert.equal(parameters[0]!.get('caption'), 'caption');
    await publisher.verifyFeed('feed', count);
  });
}
for (const scenario of ['recover', 'network', 'auth', 'exhaust'] as const) {
  test(`feed recovery policy: ${scenario}`, async t => {
    let publishes = 0;
    let created = 0;
    t.mock.method(globalThis, 'fetch', async (url: URL) => {
      if (url.pathname === '/v27.0/123/media') return Response.json({ id: `c${++created}` });
      if (url.pathname === '/v27.0/123/media_publish') {
        publishes++;
        if (scenario === 'network') throw new Error('connection reset');
        if (scenario === 'recover' && publishes === 2) return Response.json({ id: 'feed' });
        return Response.json({ error: { code: scenario === 'auth' ? 190 : 24, error_subcode: 2207006 } }, { status: 400 });
      }
      return Response.json({ status_code: 'FINISHED' });
    });
    const publisher = new InstagramPublisher(config, async () => {});
    const promise = publisher.publishFeed(['https://example.com/1.jpg'], 'caption', async () => {}, async () => {});
    if (scenario === 'recover') assert.equal(await promise, 'feed');
    else await assert.rejects(promise);
    assert.equal(publishes, ['recover', 'exhaust'].includes(scenario) ? 2 : 1);
  });
}
