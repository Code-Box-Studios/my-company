import test from 'node:test';
import assert from 'node:assert/strict';
import { povPose, povState } from '../office/js/pov.js';

// added in v6
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
test('the eye is at the bot, nine tenths of its height up', () => assert.ok(near(povPose({ x: 3, z: -2, facing: 0, height: 2 }).eye, [3, 1.8, -2])));
test('the look point is ahead of the bot and a little down', () => { assert.ok(near(povPose({ x: 3, z: -2, facing: 0, height: 2 }).look, [3, 1.3, 4])); assert.ok(near(povPose({ x: 0, z: 0, facing: Math.PI / 2, height: 2 }).look, [6, 1.3, 0])); });
test('a click takes the view, another click changes it, escape and a view button give it back', () => {
  let s = povState({ of: null }, { type: 'click', id: 'senior-1' }); assert.equal(s.of, 'senior-1'); s = povState(s, { type: 'click', id: 'ceo' }); assert.equal(s.of, 'ceo');
  assert.equal(povState(s, { type: 'escape' }).of, null); assert.equal(povState(s, { type: 'view' }).of, null);
});
test('a bot that is gone gives the view back, another bot that is gone does not', () => { assert.equal(povState({ of: 'x' }, { type: 'gone', id: 'x' }).of, null); assert.equal(povState({ of: 'x' }, { type: 'gone', id: 'y' }).of, 'x'); });
