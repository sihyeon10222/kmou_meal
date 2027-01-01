import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCoopMenu } from '../../../src/clients/kmou/coop-page.js';
import { attribute, childElements, elementsBelow, hasClass, parseHtml, textOf } from '../../../src/utils/html.js';
import { coopHtml } from '../../helpers/menus.js';

test('finds elements in document order and reads their text, attributes and classes', () => {
  const page = parseHtml('<table class="menu  day"><tr><td>가<br>나<!-- 숨김 --></td><td COLSPAN="2">&lt;다&gt;</td></tr></table><table><tr><td>라</td></tr></table>');
  assert.deepEqual(elementsBelow(page, 'td').map(cell => textOf(cell)), ['가나', '<다>', '라']);
  assert.equal(textOf(elementsBelow(page, 'td')[0]!, '\n'), '가\n나', 'a line break has no text of its own');
  const [table] = elementsBelow(page, 'table');
  assert.deepEqual([hasClass(table!, 'menu'), hasClass(table!, 'day'), hasClass(table!, 'men')], [true, true, false]);
  assert.deepEqual([childElements(table!, 'tr').length, childElements(table!, 'tbody').length], [0, 1], 'a browser adds the missing tbody');
  assert.deepEqual(elementsBelow(table!, 'td').map(cell => attribute(cell, 'colspan')), [undefined, '2']);
});

test('a page nested far deeper than calls can go is still read, and quickly', () => {
  const deep = coopHtml.replace('돈까스', `${'<div>'.repeat(50_000)}돈까스${'</div>'.repeat(50_000)}`);
  const started = performance.now();
  assert.equal(parseCoopMenu(deep, '2026-09-18').snackCorner.western[0], '돈까스');
  assert.ok(performance.now() - started < 5_000);
});
