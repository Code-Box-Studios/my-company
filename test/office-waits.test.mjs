// What a bot waits for, in words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { waitsFor } from '../office/js/waits.js';

const staff = [{ id: 'senior-1', role: 'senior', team: 1, nickname: 'Dust', status: 'waiting' }, { id: 'junior-1', role: 'junior', team: 1, nickname: 'Pip', status: 'waiting' }, { id: 'taqa-1', role: 'taqa', team: 1, nickname: 'Reed', status: 'waiting' }];
const [dust] = staff; const T = (more = {}) => ({ id: 't1', code: 'DM-1', stage: 'steps', step: 'review-plan', team: 1, turn: null, waiting: null, pending: null, ...more }); const S = (more = {}) => ({ staff, door: [], paused: false, ...more });

test('a bot that works or has no ticket waits for nothing', () => { assert.equal(waitsFor({ ...dust, status: 'working' }, T(), S()), null); assert.equal(waitsFor(dust, null, S()), null); });
test('another bot of the team is at work', () => {
  const w = waitsFor(dust, T({ step: 'double-check', turn: { bot: 'taqa-1', step: 'double-check', startedAt: new Date(2026, 0, 1, 9, 5).getTime() } }), S()); assert.deepEqual(w, { chip: 'Waits for Reed', text: 'Reed (TA/QA) checks the finished work, since 09:05.' });
});
test('nobody works yet: the next one is named, or it is the bot itself', () => {
  assert.deepEqual(waitsFor(dust, T(), S()), { chip: 'Waits for Reed', text: 'Next: Reed (TA/QA) checks the plan. That starts in a moment.' });
  assert.deepEqual(waitsFor(dust, T({ step: 'review-code' }), S()), { chip: 'Its turn is next', text: 'Next: it reviews the code. That starts in a moment.' });
  assert.match(waitsFor(dust, T({ stage: 'setup', step: null }), S()).text, /^The company sets the ticket up/);
});
test('what holds the next turn back is said, and what makes it go on', () => {
  assert.deepEqual(waitsFor(dust, T(), S({ paused: true })), { chip: 'Paused', text: 'Next: Reed (TA/QA) checks the plan. The company is paused. Press "Paused: resume" at the top to go on.' });
  assert.match(waitsFor(dust, T(), S({ paused: true, pausedWhy: 'it restarts for an update.' })).text, /The company is paused: it restarts for an update\.$/);
  assert.deepEqual(waitsFor(dust, T({ pending: { what: 'x', why: 'only 2 GB of memory free' } }), S()), { chip: 'Held back', text: 'Next: Reed (TA/QA) checks the plan. Held back: only 2 GB of memory free. It starts by itself when that has passed.' });
});
test('JB is what it waits for', () => {
  const door = [{ id: 'd1', question: 'DM-1: Which?', ask: { need: 'Which?' } }]; assert.deepEqual(waitsFor(dust, T({ waiting: { door: 'd1' } }), S({ door })), { chip: 'Waits for you', text: 'Which?', door: 'd1' });
  assert.equal(waitsFor(dust, T({ waiting: { hold: 'taken-away' } }), S()).text, 'DM-1 needs your answer.'); assert.equal(waitsFor(dust, T({ waiting: { jb: true } }), S()).chip, 'You have it');
});

test('the Senior who holds a finished ticket says what JB is asked', () => {
  const t = T({ stage: 'built', step: null, team: null, kept: 1, land: { state: 'ask', card: 'd1' } }); assert.deepEqual(waitsFor({ ...dust, status: 'door' }, t, S({ door: [{ id: 'd1', ask: { need: 'Who merges it?' } }] })), { chip: 'Waits for you', text: 'Who merges it?', door: 'd1' });
  const u = T({ stage: 'built', step: null, team: null, kept: 1, land: { state: 'done', card: null }, qa: { state: 'ask', card: 'd2' } }); assert.deepEqual(waitsFor({ ...dust, status: 'door' }, u, S({ door: [{ id: 'd2', ask: { need: 'Is it the brief?' } }] })), { chip: 'Waits for you', text: 'Is it the brief?', door: 'd2' });
  assert.deepEqual(waitsFor({ ...dust, status: 'door' }, t, S()), { chip: 'Waits for you', text: 'DM-1 waits for your review.', door: 'd1' });
});
