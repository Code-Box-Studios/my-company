import test from 'node:test';
import assert from 'node:assert/strict';
import { roomOf } from '../office/js/placement.js';

test('where each bot stands', () => {
  const b = (o) => ({ role: 'senior', status: 'working', step: 'plan', ...o });
  assert.equal(roomOf(b({})), 'plan'); assert.equal(roomOf(b({ role: 'junior', step: 'implement' })), 'dev');
  assert.equal(roomOf(b({ role: 'taqa', step: 'double-check' })), 'review'); assert.equal(roomOf(b({ role: 'branch', status: 'idle' })), 'game');
  assert.equal(roomOf(b({ status: 'door' })), 'door'); assert.equal(roomOf(b({ role: 'listener', status: 'working', step: null })), 'frontdesk');
  assert.equal(roomOf(b({ role: 'pr-checker', status: 'working', step: null })), 'prcheck'); assert.equal(roomOf(b({ status: 'waiting' })), 'game');
});
test('each step has its place, and a bot nobody knows is in the game room', () => {
  const at = (role, step) => roomOf({ role, status: 'working', step });
  assert.deepEqual(['revise-plan', 'fix-instructions', 'answer-junior'].map((s) => at('senior', s)), ['plan', 'plan', 'plan']); assert.deepEqual(['correct', 'fix', 'takeover'].map((s) => at('junior', s)), ['dev', 'dev', 'dev']);
  assert.deepEqual(['review-plan', 'review-code'].map((s) => at('taqa', s)), ['review', 'review']); assert.equal(at('junior', 'chat'), 'dev'); assert.equal(at('branch', null), 'release'); assert.equal(roomOf(null), 'game'); assert.equal(at('stranger', 'dance'), 'game');
});
