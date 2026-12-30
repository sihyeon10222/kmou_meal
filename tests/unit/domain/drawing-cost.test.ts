import assert from 'node:assert/strict';
import { test } from 'node:test';
import { creditLeft, monthsSince, parseCredit, parseWon, picturesFor, toUsd, toWon, type CreditReading } from '../../../src/domain/drawing-cost.js';

const reading: CreditReading = { won: 6_000, on: '2026-12-29', usd: 1.2 };

test('a typed amount survives the way to USD and back', () => {
  for (const won of [100, 1_500, 4_000, 29_900]) assert.equal(toWon(toUsd(won)), won);
  assert.deepEqual([picturesFor(0, 0.04), picturesFor(59, 0.04), picturesFor(6_000, 0.04), picturesFor(6_000, 0.14)], [0, 0, 100, 28]);
});

test('won are read as people write them', () => {
  assert.deepEqual(['6000', '6,000원', '₩ 6,000', '0', '', '-5', '3.5', '6000달러', '12345678'].map(parseWon), [6000, 6000, 6000, 0, undefined, undefined, undefined, undefined, undefined]);
});

test('a reading that cannot be used is no reading', () => {
  assert.deepEqual(parseCredit(JSON.stringify(reading)), reading);
  for (const text of [undefined, '', 'null', '{}', '6000', 'broken', '{"won":"6000","on":"2026-12-29","usd":1}', '{"won":6000,"on":"2026-13-01","usd":1}', '{"won":-1,"on":"2026-12-29","usd":1}']) assert.equal(parseCredit(text), undefined, text);
});

test('every month since the reading counts once, over a new year too', () => {
  assert.deepEqual(monthsSince(reading, '2026-12-31'), ['2026-12']);
  assert.deepEqual(monthsSince(reading, '2027-02-01'), ['2026-12', '2027-01', '2027-02']);
});

test('the credit goes down by what was drawn after the reading, and up by the reload', () => {
  assert.equal(creditLeft(reading, [1.2]), 6_000);
  assert.equal(creditLeft(reading, [1.4, 1]), 6_000 - 299 - 1_495);
  assert.equal(creditLeft(reading, [1.2, 3, 1]), 6_000 - 4_485 - 1_495 + 8_000);
  assert.equal(creditLeft(reading, [0.5]), 6_000, 'a ledger that shrank never adds credit');
  assert.equal(creditLeft({ ...reading, won: 500 }, [1.2, 0.2]), 201, 'a balance read below the line means there was no reload');
  assert.equal(creditLeft({ ...reading, won: 100 }, [1.2, 1]), 0);
});
