import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCliOptions } from '../../../src/commands/options.js';
import { createPublishingServices } from '../../../src/clients/publishing.js';

test('simple CLI resolves exact date and restaurant without exposing Story mode names', () => {
  assert.deepEqual(parseCliOptions(['story', '--preview', '--restaurant', 'dormitory', '--date', '2026-09-18']), {
    command: 'story', mode: 'today_dormitory_full', baseDate: '2026-09-18', preview: true, force: false, manual: false,
  });
  const batch = parseCliOptions(['story', '--date', '2026-09-21']);
  assert.equal(batch.command === 'story' && batch.mode, 'today_full_batch');
  assert.equal(batch.preview, false);
  const feed = parseCliOptions(['feed', '--preview', '--date', '2026-09-20']);
  assert.equal(feed.command === 'feed' && feed.range?.monday, '2026-09-21');
  const scheduled = parseCliOptions(['feed', '--restaurant', 'all']);
  assert.ok(!('range' in scheduled), 'without a week the operator\'s posting days pick it');
  assert.equal(feed.command === 'feed' && feed.restaurant, 'all');
  for (const restaurant of ['badaro', 'snack', 'teacher', 'dormitory']) {
    const selected = parseCliOptions(['feed', '--restaurant', restaurant, '--preview', '--week', '2026-W39', '--force']);
    assert.equal(selected.command === 'feed' && selected.restaurant, restaurant);
    assert.equal(selected.command === 'feed' && selected.force, true);
  }
  for (const args of [
    ['story', '--date', '2026-02-30'], ['story', 'today_full_batch'],
    ['story', '--meal', 'lunch'], ['story', '--week', '2026-W39'], ['feed', '--meal', 'lunch'],
    ['feed', '--date', '2026-09-20', '--week', '2026-W39'],
    ['feed', '--restaurant', 'combined'], ['story', '--restaurant', 'combined'], ['story', '--ignore-semester'], ['feed', '--ignore-semester'],
  ]) assert.throws(() => parseCliOptions(args));
});

test('both commands take a request from the bot, and post again only when told to', () => {
  for (const command of ['story', 'feed']) {
    const { force, manual } = parseCliOptions([command, '--manual']);
    assert.deepEqual([force, manual], [false, true], command);
    assert.equal(parseCliOptions([command, '--force']).force, true, command);
  }
});

test('a scheduled Story run leaves its day to the operator\'s time, and only one named post can be unlocked', () => {
  const due = parseCliOptions(['story', '--date', 'auto']);
  assert.ok(due.command === 'story' && due.dueDate && /^\d{4}-\d{2}-\d{2}$/.test(due.baseDate));
  assert.throws(() => parseCliOptions(['feed', '--date', 'auto']));
  const unlock = parseCliOptions(['feed', '--restaurant', 'teacher', '--week', '2026-W53', '--manual', '--unlock']);
  assert.ok(unlock.command === 'feed' && unlock.unlock);
  for (const args of [['--week', '2026-W53'], ['--restaurant', 'teacher'], ['--restaurant', 'teacher', '--week', '2026-W53', '--preview']]) assert.throws(() => parseCliOptions(['feed', '--unlock', ...args]), /--unlock/);
  assert.throws(() => parseCliOptions(['story', '--unlock']), /--unlock/);
});

test('Badaro Stories accept all meals or a single meal', () => {
  for (const meal of ['full', 'breakfast', 'lunch', 'dinner']) {
    const options = parseCliOptions(['story', '--restaurant', 'badaro', '--meal', meal, '--preview']);
    assert.equal(options.command === 'story' && options.mode, `today_badaro_${meal}`);
    assert.equal(options.preview, true);
  }
});

test('publishing initialization is lazy and its failure is shared across callers', async () => {
  let calls = 0;
  const error = new Error('account blocked');
  const getServices = createPublishingServices(async () => { calls++; throw error; });
  assert.equal(calls, 0);
  const first = getServices();
  const second = getServices();
  assert.equal(first, second);
  await assert.rejects(first, e => e === error);
  await assert.rejects(getServices(), e => e === error);
  assert.equal(calls, 1);
});
