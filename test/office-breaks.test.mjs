import test from 'node:test';
import assert from 'node:assert/strict';
import { breakPlan, slotOf, stay, hash } from '../office/js/breaks.js';
import { STAFF } from '../src/staff.mjs';

const kinds = () => [
  { act: 'pool', outdoor: false, spots: [{ n: 'pool-1' }, { n: 'pool-2' }, { n: 'pool-3' }, { n: 'pool-4' }] },
  { act: 'sofa', outdoor: false, spots: [{ n: 'sofa-1' }, { n: 'sofa-2' }, { n: 'sofa-3' }] },
  { act: 'coffee', outdoor: false, spots: [{ n: 'coffee-1' }, { n: 'coffee-2' }, { n: 'coffee-3' }] },
  { act: 'chat', outdoor: false, spots: Array.from({ length: 6 }, (_, i) => ({ n: `chat-${i}` })) },
  { act: 'hoops', outdoor: true, spots: Array.from({ length: 5 }, (_, i) => ({ n: `hoops-${i}` })) },
  { act: 'pickle', outdoor: true, spots: Array.from({ length: 4 }, (_, i) => ({ n: `pickle-${i}` })) },
  { act: 'stroll', outdoor: true, spots: Array.from({ length: 4 }, (_, i) => ({ n: `stroll-${i}` })) },
];
const names = (m) => [...m].map(([id, s]) => `${id}=${s.n}`);

test('every bot on a break gets a place of its own', () => {
  const k = kinds(); const plan = breakPlan(STAFF, k, { now: 1_800_000_000_000 });
  assert.equal(plan.size, STAFF.length); assert.equal(new Set(plan.values()).size, STAFF.length);
});
test('the same time gives the same places, and a later time moves the bots', () => {
  const k = kinds(); const T = 1_800_000_000_000;
  assert.deepEqual(names(breakPlan(STAFF, k, { now: T })), names(breakPlan(STAFF, k, { now: T })));
  const moved = (ms) => { const a = breakPlan(STAFF, k, { now: T }); const b = breakPlan(STAFF, k, { now: T + ms }); return STAFF.filter((x) => a.get(x.id) !== b.get(x.id)).length; };
  assert.ok(moved(10 * 60_000) >= 6, 'ten minutes later most bots do something else');
});
test('a bot stays where it is for the whole of its own stay', () => {
  const k = kinds(); const b = STAFF[0]; const p = stay(b.id); assert.ok(p >= 50_000 && p <= 98_000);
  // from the start of one of its slots to just before the end of it
  let t = 1_800_000_000_000; while (slotOf(b.id, t) === slotOf(b.id, t - 1)) t += 1;
  assert.equal(slotOf(b.id, t), slotOf(b.id, t + p - 1)); assert.notEqual(slotOf(b.id, t), slotOf(b.id, t + p));
  const first = breakPlan([b], k, { now: t }).get(b.id);
  assert.equal(breakPlan([b], k, { now: t + p - 1, held: new Map([[b.id, first]]) }).get(b.id), first);
});
test('a bot that is where it wants to be is not pushed out by another bot', () => {
  const k = kinds(); const T = 1_800_000_000_000; const plan = breakPlan(STAFF, k, { now: T });
  // the same moment, the others arrive in another order: who holds a wanted place keeps it
  const again = breakPlan([...STAFF].reverse(), k, { now: T, held: plan });
  const kept = STAFF.filter((b) => again.get(b.id) === plan.get(b.id)).length;
  assert.ok(kept >= STAFF.length - 3, `${kept} of ${STAFF.length} kept their place`);
  assert.equal(new Set(again.values()).size, STAFF.length);
});
test('with reduced motion nobody roams and nobody is sent outside', () => {
  const k = kinds(); const a = breakPlan(STAFF, k, { now: 1_800_000_000_000, still: true }); const b = breakPlan(STAFF, k, { now: 1_800_000_600_000, still: true });
  assert.deepEqual(names(a), names(b)); assert.ok([...a.values()].every((s) => !/^(hoops|pickle|stroll)/.test(s.n)));
});
test('at night the park is less liked than by day', () => {
  const k = kinds(); const out = (night) => { let n = 0; for (let i = 0; i < 40; i++) for (const s of breakPlan(STAFF, k, { now: 1_800_000_000_000 + i * 100_000, night }).values()) if (/^(hoops|pickle|stroll)/.test(s.n)) n += 1; return n; };
  assert.ok(out(true) < out(false) / 2, `${out(true)} at night, ${out(false)} by day`); assert.ok(out(false) > 100);
});
test('more bots than places: the rest are left out, nobody shares', () => {
  const plan = breakPlan(STAFF, [{ act: 'sofa', outdoor: false, spots: [{ n: 1 }, { n: 2 }] }], { now: 5 });
  assert.equal(plan.size, 2); assert.equal(breakPlan(STAFF, [], { now: 5 }).size, 0); assert.equal(breakPlan(null, null).size, 0);
  assert.equal(typeof hash('x'), 'number');
});
test('the canteen fills at lunch and empties after', () => {
  const k = [...kinds(), { act: 'canteen', outdoor: false, far: true, peaks: [[11.5, 13.5]], spots: Array.from({ length: 12 }, (_, i) => ({ n: `canteen-${i}` })) }];
  const eating = (hours) => { let n = 0; for (let i = 0; i < 20; i++) for (const s of breakPlan(STAFF, k, { now: 1_800_000_000_000 + i * 100_000, hours }).values()) if (/^canteen/.test(s.n)) n += 1; return n; };
  assert.ok(eating(12.5) > eating(15) * 3, `${eating(12.5)} at lunch, ${eating(15)} at three`); assert.equal(eating(13.5), eating(15));
  assert.ok([...breakPlan(STAFF, k, { now: 7, hours: 12.5, still: true }).values()].every((s) => !/^canteen/.test(s.n)), 'with reduced motion nobody is sent as far as the canteen');
});
test('a bot that only waits for a teammate stays close by', () => {
  const k = [...kinds(), { act: 'canteen', outdoor: false, far: true, peaks: [[11.5, 13.5]], spots: Array.from({ length: 12 }, (_, i) => ({ n: `canteen-${i}` })) }];
  const inside = new Set(k.filter((x) => !x.outdoor && !x.far).flatMap((x) => x.spots));
  const staff = STAFF.map((b, i) => ({ ...b, near: i < 4 }));
  for (let i = 0; i < 40; i++) { const plan = breakPlan(staff, k, { now: 1_800_000_000_000 + i * 77_000, hours: 12.5 }); for (const b of staff.slice(0, 4)) assert.ok(inside.has(plan.get(b.id)), `${b.id} went to ${plan.get(b.id)?.n}`); }
});
