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

test('images go out as files without a sound, ten to an album', async () => {
  const { requests, telegram } = client();
  await telegram.sendFiles(1, [file('a.jpg')]);
  await telegram.sendFiles(1, Array.from({ length: 11 }, (_, index) => file(`${index}.jpg`)));
  assert.deepEqual(requests.map(request => request.method), ['sendDocument', 'sendMediaGroup', 'sendDocument']);
  const [single, album, rest] = requests.map(request => request.body as FormData);
  assert.equal((single!.get('document') as File).name, 'a.jpg');
  const media = JSON.parse(String(album!.get('media')));
  assert.deepEqual([media.length, (album!.get('file9') as File).name, (rest!.get('document') as File).name], [10, '9.jpg', '10.jpg'], 'an album of one is refused, so the eleventh is sent alone');
  for (const body of [single, album, rest]) assert.equal(body!.get('disable_notification'), 'true', 'the message after them makes the sound');
  assert.ok(media.every((item: { caption?: string }) => item.caption === undefined), 'a caption would stand between the images');
});

test('a picture is shown with its buttons, by address or as bytes', async () => {
  const { requests, telegram } = client(), buttons = [[{ text: '다시 그리기', data: 'd:ask:g-1' }]];
  await telegram.sendPhoto(1, 'https://example.com/a.webp', '순대전골', buttons);
  await telegram.sendPhoto(1, file('a.webp'), '순대전골', buttons);
  const [address, bytes] = requests.map(request => request.body) as [Record<string, unknown>, FormData], markup = { inline_keyboard: [[{ text: '다시 그리기', callback_data: 'd:ask:g-1' }]] };
  assert.deepEqual([address.photo, address.caption, address.reply_markup], ['https://example.com/a.webp', '순대전골', markup]);
  assert.deepEqual([(bytes.get('photo') as File).name, JSON.parse(String(bytes.get('reply_markup')))], ['a.webp', markup]);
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
