import assert from 'node:assert/strict';
import { test } from 'node:test';
import { watchBot } from '../../../src/services/bot-watch.js';

const env = { TELEGRAM_BOT_TOKEN: '1:TOKEN', TELEGRAM_WEBHOOK_SECRET: 'secret', SUPABASE_URL: 'https://project.supabase.co/', GITHUB_TOKEN: 'gh', GITHUB_REPOSITORY: 'owner/repo' };
const url = 'https://project.supabase.co/functions/v1/kmou-bot';

test('a bot that answers stays quiet; a broken one is reported once a week and never fails the run', async t => {
  const comments: string[] = [];
  let webhook: Record<string, unknown> = { url }, health: () => Response = () => Response.json({ ok: true });
  t.mock.method(console, 'warn', () => {});
  t.mock.method(globalThis, 'fetch', async (input: string, init?: RequestInit) => {
    const target = String(input);
    if (target.startsWith('https://api.telegram.org')) return Response.json({ ok: true, result: webhook });
    if (target === url) { assert.equal(new Headers(init?.headers).get('X-Telegram-Bot-Api-Secret-Token'), 'secret'); return health(); }
    if (!target.includes('/comments')) return Response.json([{ number: 3, title: 'KMOU 텔레그램 봇 알림' }]);
    if (init?.method !== 'POST') return Response.json(comments.map(body => ({ body })));
    comments.push(JSON.parse(String(init.body)).body);
    return Response.json({});
  });
  assert.equal(await watchBot('2027-01-12', {}), undefined, 'no bot is set up');
  assert.equal(await watchBot('2027-01-12', env), undefined);
  webhook = { url, last_error_date: 1, last_error_message: 'old' };
  assert.equal(await watchBot('2027-01-12', env), undefined, 'an old delivery error is over');
  health = () => Response.json({ ok: false, error: '설정 읽기 실패: GitHub HTTP 401.' });
  const first = await watchBot('2027-01-12', env);
  assert.match(first!.line, /GitHub HTTP 401/);
  assert.deepEqual([first!.fresh, (await watchBot('2027-01-13', env))!.fresh], [true, false]);
  assert.equal(comments.length, 1);
  assert.match(comments[0]!, /@sihyeon10222 텔레그램 봇이 동작하지 않습니다: .*401[\s\S]*KMOU_SETTINGS/);
  webhook = { url: '' };
  assert.match((await watchBot('2027-01-18', env))!.line, /등록돼 있지 않습니다/);
  health = () => { throw new Error('1:TOKEN'); };
  webhook = { url };
  assert.doesNotMatch((await watchBot('2027-01-18', env))!.line, /TOKEN/);
});
