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

// A bot at a desk works on its computer: its eyes are on its own screen.
test('a bot at its screen leans in and looks at the screen', () => {
  const p = povPose({ x: 2, z: 5, facing: 1, height: 2, screen: { x: 2, y: 1.2, z: 3.8 } });
  assert.ok(near(p.eye, [2, 1.2, 5 - 0.36]), String(p.eye)); // down to the screen, so it is seen level assert.ok(near(p.look, [2, 1.2, 3.8]), String(p.look)); assert.ok(Math.abs(p.reach - 0.84) < 1e-9);
});
test('a turn of the head goes round the eye, and the screen stays as far away', () => {
  const p = povPose({ x: 0, z: 0, height: 2, screen: { x: 0, y: 1.2, z: -1 }, turn: Math.PI / 2 });
  assert.ok(near(p.eye, [0, 1.2, -0.3])); assert.ok(near(p.look, [-0.7, 1.2, -0.3]), String(p.look)); // facing -z, a quarter turn
  assert.ok(near(povPose({ x: 0, z: 0, height: 1.2, screen: { x: 0, y: 1.2, z: -1 } }).eye, [0, 1.08, -0.3])); // a short bot does not grow to see it
  assert.ok(near(povPose({ x: 0, z: 0, height: 2, screen: { x: 0, y: 1.2, z: -1 }, lean: 0 }).eye, [0, 1.2, 0]));
});
test('no screen, or a screen the bot stands on, is the plain view, six ahead', () => {
  const plain = povPose({ x: 3, z: -2, facing: 0, height: 2 }); assert.equal(plain.reach, 6);
  assert.deepEqual(povPose({ x: 3, z: -2, facing: 0, height: 2, screen: null }), plain); assert.deepEqual(povPose({ x: 3, z: -2, facing: 0, height: 2, screen: { x: 3, y: 1.2, z: -2 } }), plain);
});
