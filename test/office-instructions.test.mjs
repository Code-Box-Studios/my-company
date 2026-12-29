import test from 'node:test';
import assert from 'node:assert/strict';
import { instructionsBox, INSTRUCTIONS_MAX } from '../office/js/instructions.js';
import { INSTRUCTIONS_MAX as SERVER_MAX } from '../src/briefs.mjs';

const clock = () => '18:02';
test('the office and the company allow instructions of the same length', () => assert.equal(INSTRUCTIONS_MAX, SERVER_MAX));
test('a ticket of JB\'s list that the bots do not have gets a box whose words go with the ticket', () => {
  assert.equal(instructionsBox(null, null, false), null); assert.equal(instructionsBox({ stage: 'built' }, null, false), null);
  const b = instructionsBox(null, null, true); assert.deepEqual([b.mode, b.value, b.saved, b.changed], ['queue', '', '', false]); assert.match(b.hint, /^Optional\. Every bot that works on the ticket reads them/);
  const typed = instructionsBox(null, 'Use the new table.', true); assert.deepEqual([typed.mode, typed.value, typed.changed], ['queue', 'Use the new table.', false]);
});
test('a ticket that was built or dropped before starts with the instructions it had', () => {
  for (const stage of ['built', 'dropped']) {
    const b = instructionsBox({ stage, instructions: { text: 'Use the new table.', at: 5 } }, null, true); assert.deepEqual([b.mode, b.value, b.saved], ['queue', 'Use the new table.', '']); assert.match(b.hint, /the instructions you gave the last time/);
    const cleared = instructionsBox({ stage, instructions: { text: 'Use the new table.', at: 5 } }, '', true); assert.equal(cleared.value, ''); assert.match(cleared.hint, /^Optional/);
  }
});
test('a ticket the bots have shows its saved instructions and says when what JB typed is not saved', () => {
  for (const stage of ['queued', 'setup', 'steps', 'finish']) {
    const none = instructionsBox({ stage }, null, false); assert.deepEqual([none.mode, none.value, none.changed], ['save', '', false]); assert.match(none.hint, /^None given/);
    const has = instructionsBox({ stage, instructions: { text: 'Use the new table.', at: 5 } }, null, true, clock); assert.deepEqual([has.value, has.saved, has.changed], ['Use the new table.', 'Use the new table.', false]); assert.equal(has.hint, 'Saved at 18:02. Every bot reads them at the start of its next turn.');
    const typing = instructionsBox({ stage, instructions: { text: 'Use the new table.', at: 5 } }, 'Use the new table. And keep it small.', true, clock); assert.equal(typing.changed, true); assert.equal(typing.hint, 'Changed, not saved yet.');
    assert.equal(instructionsBox({ stage }, 'New words', true).hint, 'Not saved yet.');
    assert.equal(instructionsBox({ stage, instructions: { text: 'Use the new table.', at: 5 } }, '  Use the new table.\n', true).changed, false); // only spaces differ
    assert.equal(instructionsBox({ stage, instructions: { text: 'Use the new table.', at: 5 } }, '', true).changed, true); // emptied: saving removes them
  }
});
