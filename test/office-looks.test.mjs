import test from 'node:test';
import assert from 'node:assert/strict';
import { lookOf, labelInk, BUILDS, HEADS, TOPS, FACES } from '../office/js/looks.js';
import { STAFF } from '../src/staff.mjs';
const outline = (l) => [l.build, l.head, l.top, l.prop].join('/');
test('no two of the thirteen bots have the same outline', () => assert.equal(new Set(STAFF.map((b) => outline(lookOf(b)))).size, 13));
test('a bot looks the same every time', () => assert.deepEqual(lookOf(STAFF[0]), lookOf({ ...STAFF[0] })));
test('the role is in the clothes', () => {
  const of = (role) => STAFF.filter((b) => b.role === role).map((b) => lookOf(b));
  assert.ok(of('senior').every((l) => l.outfit === 'blazer' && l.prop === 'tablet')); assert.ok(of('junior').every((l) => l.outfit === 'hoodie' && l.prop === 'laptop')); assert.ok(of('taqa').every((l) => l.outfit === 'lab-coat' && l.prop === 'clipboard'));
  assert.ok(of('branch').every((l) => l.top === 'hard-hat')); assert.equal(of('pr-checker')[0].prop, 'magnifier'); assert.equal(of('listener')[0].top, 'headset'); assert.equal(lookOf({ id: 'ceo' }).outfit, 'suit');
});
test('two hand-run sessions differ, and an unknown actor is a visitor', () => { const a = lookOf({ id: 'hand-101', kind: 'claude', pid: 101 }); const b = lookOf({ id: 'hand-102', kind: 'codex', pid: 102 }); assert.equal(a.outfit, 'hoodie'); assert.notEqual(outline(a) + a.colour, outline(b) + b.colour); assert.equal(lookOf({ id: 'who' }).outfit, 'hoodie'); assert.equal(lookOf(null).outfit, 'hoodie'); });
test('every value is one the body builder knows', () => { for (const b of [...STAFF, { id: 'ceo' }]) { const l = lookOf(b); assert.ok(BUILDS.includes(l.build) && HEADS.includes(l.head) && TOPS.includes(l.top) && FACES.includes(l.face)); assert.ok(l.height >= 1.6 && l.height <= 2.1); assert.match(l.colour, /^#[0-9a-f]{6}$/); } });
test('the name over a bot can be read on its colour', () => { assert.equal(labelInk('#ffffff'), '#000000'); assert.equal(labelInk('#10204a'), '#ffffff'); });
test('CodeRabbit is a rabbit, and the visitor look says so', () => { assert.equal(lookOf({ id: 'coderabbit' }).top, 'ears'); assert.equal(lookOf({ id: 'hand-1', kind: 'claude', pid: 1 }).visitor, true); assert.equal(lookOf({ id: 'senior-1' }).visitor, undefined); });

// The light follows JB's own clock.
import { palette } from '../office/js/dressing.js';
test('the light is full day from 07:00 to 18:00 and evening from 19:00 to 06:00', () => {
  for (const h of [7, 12.5, 18]) { assert.equal(palette(h).k, 1); assert.equal(palette(h).day, true); }
  for (const h of [0, 5.99, 19, 23.5]) { assert.equal(palette(h).k, 0); assert.equal(palette(h).day, false); }
  assert.equal(palette(6.5).k, 0.5); assert.equal(palette(18.25).k, 0.75); assert.deepEqual(palette(31), palette(7));
});
test('the sun rises in the east, stands highest at midday and sets in the west', () => {
  const at = (h) => palette(h).sunAt;
  assert.ok(at(8)[0] < 0 && at(17)[0] > 0); assert.ok(at(12.5)[1] > at(8)[1] && at(12.5)[1] > at(17)[1]);
  assert.ok(Math.abs(at(12.5)[0]) < 1e-9); assert.ok(at(7)[1] > 0.3); assert.deepEqual(at(22), at(3));
});
test('dawn and dusk are warmer than noon and brighter than night', () => {
  const red = (hex) => hex >> 16; const blue = (hex) => hex & 255;
  assert.ok(red(palette(6.5).sun) - blue(palette(6.5).sun) > red(palette(12).sun) - blue(palette(12).sun));
  assert.ok(palette(6.5).sunPower > palette(3).sunPower && palette(6.5).sunPower < palette(12).sunPower);
});
