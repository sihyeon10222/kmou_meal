import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TelegramClient } from '../../../../src/clients/telegram/client.js';

const file = (name: string) => ({ name, bytes: new Uint8Array([1, 2, 3]) });
function client(respond: (method: string) => Response = () => Response.json({ ok: true, result: {} })) {
  const requests: { method: string; body: Record<string, unknown> | FormData }[] = [];
  return { requests, telegram: new TelegramClient('123:SECRET', async (url, init) => {
    const method = String(url).split('/').at(-1)!;
    requests.push({ method, body: init!.body instanceof FormData ? init!.body : JSON.parse(String(init!.body)) });
    return respond(method);
  }) };
}

test('images go out as files, ten to an album, with the caption on the first', async () => {
  const { requests, telegram } = client();
  await telegram.sendFiles(1, [file('a.jpg')], '한 장');
  await telegram.sendFiles(1, Array.from({ length: 11 }, (_, index) => file(`${index}.jpg`)), '여러 장');
  assert.deepEqual(requests.map(request => request.method), ['sendDocument', 'sendMediaGroup', 'sendDocument']);
  const [single, album, rest] = requests.map(request => request.body as FormData);
  assert.equal(single!.get('caption'), '한 장');
  assert.equal((single!.get('document') as File).name, 'a.jpg');
  const media = JSON.parse(String(album!.get('media')));
  assert.equal(media.length, 10);
  assert.deepEqual([media[0].caption, media[1].caption, (album!.get('file9') as File).name], ['여러 장', undefined, '9.jpg']);
  assert.equal(rest!.get('caption'), null, 'an album of one is refused, so the eleventh is sent alone');
});

test('only a silent message asks for no sound', async () => {
  const { requests, telegram } = client();
  await telegram.send(1, '실패');
  await telegram.send(1, '정상', [], true);
  assert.deepEqual(requests.map(({ body }) => (body as Record<string, unknown>).disable_notification), [undefined, true]);
});

test('errors never repeat the token, and an unchanged message is not an error', async () => {
  const refused = client(() => Response.json({ ok: false, description: 'Unauthorized' }, { status: 401 })).telegram;
  await assert.rejects(refused.send(1, 'x'), (error: Error) => /HTTP 401 Unauthorized/.test(error.message) && !error.message.includes('SECRET'));
  const offline = new TelegramClient('123:SECRET', async url => { throw new Error(`connect failed ${String(url)}`); });
  await assert.rejects(offline.send(1, 'x'), (error: Error) => /연결 오류/.test(error.message) && !error.message.includes('SECRET') && !error.cause);
  const same = client(() => Response.json({ ok: false, description: 'Bad Request: message is not modified: …' }, { status: 400 })).telegram;
  await same.edit(1, 2, { text: '같은 글', buttons: [] });
});
