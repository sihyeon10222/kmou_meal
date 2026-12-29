import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadSettings } from '../../../src/config/settings.js';
import { DEFAULT_SETTINGS } from '../../../src/domain/settings.js';

test('a real run stops on settings it cannot read; a preview goes on with the defaults', t => {
  const warn = t.mock.method(console, 'warn', () => {});
  assert.deepEqual(loadSettings(false, {}), DEFAULT_SETTINGS, 'the variable does not exist yet');
  assert.deepEqual(loadSettings(false, { KMOU_SETTINGS: '' }), DEFAULT_SETTINGS, 'Actions passes a missing variable as an empty string');
  assert.equal(loadSettings(false, { KMOU_SETTINGS: '{"posting":{"enabled":false}}' }).posting.enabled, false);
  assert.throws(() => loadSettings(false, { KMOU_SETTINGS: '{"posting":{"enabled":"no"}}' }), /posting\.enabled/);
  const paused = { KMOU_SETTINGS: '{"posting":{"enabled":false,"resumeOn":"2027-01-05"}}' };
  assert.deepEqual([loadSettings(false, paused, '2027-01-04'), loadSettings(false, paused, '2027-01-05')].map(({ posting }) => posting.enabled), [false, true], 'the run of that day posts again without anybody pressing a button');
  assert.equal(warn.mock.callCount(), 0);
  assert.deepEqual(loadSettings(true, { KMOU_SETTINGS: 'broken' }), DEFAULT_SETTINGS);
  assert.equal(loadSettings(false, { KMOU_SETTINGS: '{"art":{"mascot":1},"display":{"place":false}}' }).display.place, false);
  assert.match(String(warn.mock.calls.at(-1)!.arguments[0]), /art\.mascot/);
});
