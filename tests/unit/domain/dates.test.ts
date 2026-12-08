import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seoulDate, validateDate } from '../../../src/domain/dates.js';

test('converts to the Korean date across midnight and year boundaries', () => {
  assert.equal(seoulDate(new Date('2026-12-31T14:59:59Z')), '2026-12-31');
  assert.equal(seoulDate(new Date('2026-12-31T15:00:00Z')), '2027-01-01');
  assert.throws(() => seoulDate(new Date(NaN)), /유효하지 않은 날짜/);
});

test('accepts leap days and rejects rolled-over dates', () => {
  assert.equal(validateDate('2028-02-29'), '2028-02-29');
  for (const value of ['2026-02-29', '2026-04-31', '2026-13-01']) {
    assert.throws(() => validateDate(value), /존재하지 않는 날짜/);
  }
  for (const value of ['2026-9-18', '2026/09/18', '2026-09-18T00:00:00Z']) {
    assert.throws(() => validateDate(value), /YYYY-MM-DD/);
  }
});
