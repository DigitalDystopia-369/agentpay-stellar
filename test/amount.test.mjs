import test from 'node:test';
import assert from 'node:assert/strict';
import { fromStroops, normalizeAmount, sumAmounts, toStroops } from '../src/amount.mjs';

test('toStroops converts decimal strings without floating point drift', () => {
  assert.equal(toStroops('1'), 10_000_000n);
  assert.equal(toStroops('0.0000001'), 1n);
  assert.equal(toStroops('12.3456789'), 123_456_789n);
  assert.equal(toStroops('0.1') + toStroops('0.2'), toStroops('0.3'));
  assert.equal(toStroops('922337203685.4775807'), 9223372036854775807n); // int64 max stroops
});

test('fromStroops round-trips canonical amounts', () => {
  assert.equal(fromStroops(123_456_789n), '12.3456789');
  assert.equal(fromStroops(1n), '0.0000001');
  assert.equal(fromStroops(0n), '0.0000000');
  assert.equal(fromStroops(9223372036854775807n), '922337203685.4775807');
});

test('invalid amounts are rejected', () => {
  assert.throws(() => toStroops('1.12345678'), /max 7 decimal places/);
  assert.throws(() => toStroops('-1'), /invalid Stellar amount/);
  assert.throws(() => toStroops('1e3'), /invalid Stellar amount/);
  assert.throws(() => toStroops('abc'), /invalid Stellar amount/);
  assert.throws(() => normalizeAmount('0'), /greater than zero/);
  assert.throws(() => normalizeAmount('0.0000000'), /greater than zero/);
});

test('sumAmounts adds exactly', () => {
  assert.equal(sumAmounts(['0.1', '0.2']), 3_000_000n);
  assert.equal(sumAmounts([]), 0n);
});
