import test from 'node:test';
import assert from 'node:assert/strict';
import { untilNext, keptSaid } from '../office/js/tickets.js';

const T = 1_800_000_000_000;
test('the countdown to the next read of the list is said in minutes and seconds', () => {
  const u = (ms) => untilNext(T + ms, T);
  assert.deepEqual([u(15 * 60_000), u(754_000), u(61_000), u(60_000), u(9_000), u(1), u(999)], ['next read in 15:00', 'next read in 12:34', 'next read in 1:01', 'next read in 1:00', 'next read in 0:09', 'next read in 0:01', 'next read in 0:01']);
});
test('a read that is due says so, a long wait is said in hours, and an unknown time says nothing', () => {
  assert.equal(untilNext(T, T), 'next read is due now'); assert.equal(untilNext(T - 5000, T), 'next read is due now');
  assert.equal(untilNext(T + 3_600_000, T), 'next read in 1 h 00 min'); assert.equal(untilNext(T + 2 * 3_600_000 + 5 * 60_000, T), 'next read in 2 h 05 min');
  for (const none of [null, undefined, NaN, '5', Infinity]) assert.equal(untilNext(none, T), '');
});

test('a failed Refresh is said until the list is read again, and no longer', () => {
  assert.equal(keptSaid('The list was not read: busy', 1000, 1000), 'The list was not read: busy'); // the list is the one that was there
  assert.equal(keptSaid('The list was not read: busy', 1000, 2000), ''); // a later read, by itself or by the button
  assert.equal(keptSaid('The list was not read: busy', 0, null), 'The list was not read: busy'); assert.equal(keptSaid('', 0, 5), ''); assert.equal(keptSaid(undefined, undefined, 5), '');
});
