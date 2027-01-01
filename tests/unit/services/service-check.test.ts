import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkMessage, checkServices } from '../../../src/services/service-check.js';
import { DEFAULT_SETTINGS } from '../../../src/domain/settings.js';

test('the school is asked one question at a time, and a failed one does not hold up the next', async () => {
  const events: string[] = [];
  const probe = (name: string, fails = false) => ({ name, school: true as const, run: async () => { events.push(`+${name}`); await new Promise(resolve => setTimeout(resolve, 5)); events.push(`-${name}`); if (fails) throw new Error('끊김'); return '정상'; } });
  const checks = await checkServices(DEFAULT_SETTINGS, {}, '2027-01-01', [probe('a', true), probe('b'), probe('c')]);
  assert.deepEqual(events, ['+a', '-a', '+b', '-b', '+c', '-c']);
  assert.deepEqual(checks.map(({ ok }) => ok), [false, true, true]);
});

test('every service is asked though others fail, and no secret is repeated', async () => {
  const checks = await checkServices(DEFAULT_SETTINGS, { IG_ACCESS_TOKEN: 'hush' }, '2027-01-01', [
    { name: 'Instagram', needed: true, fix: 'secrets', run: async () => { throw new Error('거절: hush\n자세히'); } },
    { name: '공휴일 달력', run: async () => '20일 읽음' },
    { name: '학사일정', run: async () => ({ ok: false, detail: '추정' }) },
    { name: '메뉴 읽는 AI', fix: 'reader', run: async () => ({ ok: false, detail: '거절', fix: 'secrets' }) },
  ]);
  assert.deepEqual(checks, [
    { name: 'Instagram', needed: true, ok: false, detail: '거절: [REDACTED]', fix: 'secrets' }, { name: '공휴일 달력', ok: true, detail: '20일 읽음' },
    { name: '학사일정', ok: false, detail: '추정' }, { name: '메뉴 읽는 AI', ok: false, detail: '거절', fix: 'secrets' },
  ]);
  const { text, buttons } = checkMessage(checks);
  assert.match(text, /^🔍 전체 점검: 3개를 확인해 주세요\n\n⚠️ Instagram: 거절[\s\S]*올라가지 않을 수 있는 것: Instagram\./);
  assert.deepEqual(buttons.map(row => 'data' in row[0]! && row[0].data), ['m:secrets', 'm:health'], 'one button for both keys');
  assert.match(checkMessage(checks.filter(({ ok }) => ok)).text, /모두 정상입니다/);
  assert.match(checkMessage(checks.slice(1)).text, /게시는 계속됩니다/);
});
