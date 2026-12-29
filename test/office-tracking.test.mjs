import test from 'node:test';
import assert from 'node:assert/strict';
import { trackingLine } from '../office/js/tracking.js';

const rows = [{ id: 't1', name: '[DM-101] Show a greeting' }, { id: 't7', name: '[DM-107] Round prices to two decimals' }];
const on = { at: 1, ok: true, tracking: true, task: { id: 9, name: '[DM-107] Round prices to two decimals' }, project: { id: 7, name: 'Demo shop / Development' }, todayMin: 179 };

test('a running timer shows the task with its code, the project, today\'s time, and the listed ticket it belongs to', () => {
  assert.deepEqual(trackingLine(on, rows), { tone: 'on', head: 'Tracking', code: 'DM-107', name: 'Round prices to two decimals', project: 'Demo shop / Development', today: '2 h 59 min today', ticket: 't7' });
});
test('a task that is not in the list, or has no code, opens nothing', () => {
  assert.equal(trackingLine(on, []).ticket, null); assert.equal(trackingLine(on, null).ticket, null);
  const plain = trackingLine({ ...on, task: { id: 1, name: 'Weekly meeting' } }, rows); assert.deepEqual([plain.code, plain.name, plain.ticket], ['', 'Weekly meeting', null]);
});
test('a stopped timer says so and names what was tracked last', () => {
  const off = trackingLine({ ...on, tracking: false }, rows); assert.deepEqual([off.tone, off.head, off.code, off.ticket], ['off', 'Timer stopped. Last:', 'DM-107', 't7']);
  assert.deepEqual(trackingLine({ at: 1, ok: true, tracking: false, task: null, project: null, todayMin: null }, rows), { tone: 'off', head: 'Timer stopped', code: '', name: '', project: '', today: '', ticket: null });
});
test('time on a project with no task shows the project as what is tracked', () => {
  const r = trackingLine({ ...on, task: null }, rows); assert.deepEqual([r.name, r.project, r.code], ['Demo shop / Development', '', '']);
});
test('the time of today is said in hours and minutes', () => {
  const t = (min) => trackingLine({ ...on, todayMin: min }, rows).today;
  assert.deepEqual([t(0), t(59), t(60), t(61), t(600), t(null)], ['0 min today', '59 min today', '1 h today', '1 h 1 min today', '10 h today', '']);
});
test('an app that does not answer says why, and a PC without Hubstaff shows nothing', () => {
  assert.deepEqual(trackingLine({ at: 1, ok: false, why: 'the Hubstaff app did not answer. Is it running?' }, rows), { tone: 'none', head: 'Not read', code: '', name: 'the Hubstaff app did not answer. Is it running?', project: '', today: '', ticket: null });
  assert.equal(trackingLine(null, rows), null); assert.equal(trackingLine(undefined, rows), null);
});
