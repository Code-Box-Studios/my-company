// A merged ticket on its way to QA with its subtasks: whose they are, where they are, and what their lists know.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanupWorlds } from './helpers/world.mjs';
import { AGAIN, brief, GO_ON, handed, MERGE, merged } from './helpers/handover-rig.mjs';
import { STATUSES } from '../src/clickup-fake.mjs';

test.after(cleanupWorlds);
const nothing = (w) => { assert.deepEqual([w.creates(), w.cu.posted.length, w.status()], [0, 0, 'dev review']); };
const done = (w) => { assert.equal(w.q()?.state, 'done', JSON.stringify([w.q(), w.held().map((c) => c.ask?.lines)])); assert.deepEqual([w.held().length, w.t().kept, w.errors], [0, null, []]); };
const FAMILY = { statuses: { t1: 'selected for development', a: 'in progress', b: 'backlog', c: 'ready for qa', g: 'backlog' }, clickup: { parent: { a: 't1', b: 't1', c: 't1', g: 'c' }, assignees: { b: [9] } } };
const left = (w) => w.q().left.map((x) => [x.id, x.why]);

test('each subtask of JB\'s gets its own brief and is moved, the ticket last; a colleague\'s is left alone', async () => {
  const w = await merged(FAMILY); done(w); assert.deepEqual(w.cu.posted.map((c) => c.task), ['a', 'g', 't1']); assert.deepEqual(w.q().moved.map((m) => [m.id, m.to]), [['a', 'ready for qa'], ['g', 'ready for qa'], ['t1', 'ready for qa']]); assert.deepEqual(['a', 'b', 'c', 'g', 't1'].map(w.status), ['ready for qa', 'backlog', 'ready for qa', 'ready for qa', 'ready for qa']);
  assert.deepEqual(left(w), [['b', 'it is not assigned to JB']]); assert.match(w.posts('a')[0].text, /thing of a 1/); assert.equal(w.asked().length, 1); assert.equal(w.t().briefed.length, 3); const order = w.cu.mutations.map((m) => m.task_id); assert.equal(order.at(-1), 't1');
});
test('a subtask goes to a colleague, or under another ticket, while the texts are written: no comment, no move', async () => {
  for (const [change, re] of [[(x) => { x.a.assignees = [{ id: 9, username: 'Other' }]; }, /JB/], [(x) => { x.g.parent = 'zz'; }, /another parent/]]) {
    let w; w = await handed({ ...FAMILY, over: { write: [{ after: () => change(w.cu.tasks) }] } }); await w.build(); await w.press(MERGE); done(w); const [id, why] = left(w).find(([x]) => x !== 'b'); assert.match(why, re); assert.equal(w.posts(id).length, 0); assert.notEqual(w.status(id), 'ready for qa'); assert.equal(w.status(), 'ready for qa');
  }
});
test('the ticket itself goes to another list, or to a colleague: nothing more goes out, one card', async () => {
  for (const change of [(t) => { t.list = { id: 'L9', name: 'x' }; }, (t) => { t.assignees = [{ id: 9, username: 'Other' }]; }]) {
    const w = await handed(); w.after = { open: () => change(w.cu.tasks.t1) }; await w.build(); await w.press(MERGE); assert.equal(w.one().kind, 'qa-held'); assert.deepEqual([w.cu.posted.length, w.status(), w.t().kept], [0, 'dev review', 1]); assert.match(w.one().ask.lines.join(' '), /Pull request #1 is there\. No QA brief is posted yet\./);
    const v = await merged({ off: true }); change(v.cu.tasks.t1); v.on(); await v.rest(); nothing(v); assert.equal(v.one().kind, 'qa-held'); assert.equal(v.asked().length, 0);
  }
});
test('a family that did not come whole: a card before anything is sent, and JB may go on without the rest', async () => {
  const w = await merged({ ...FAMILY, off: true }); w.cu.tries = (listed, spec) => (spec.tools.length === 2 ? listed.filter((k) => k.input.task_id !== 'a') : null); w.on(); await w.rest(); nothing(w); const c = w.one(); assert.ok(c.choices.includes(GO_ON)); assert.match(c.ask.lines.join(' '), /1 of its subtasks/); assert.equal(w.asked().length, 0); await w.tell(GO_ON); done(w); assert.deepEqual(left(w), [['b', 'it is not assigned to JB'], ['a', 'ClickUp did not give it back']]); assert.equal(w.posts('a').length, 0); assert.equal(w.status(), 'ready for qa');
});
test('the list has no "ready for qa": a card, and the team is kept', async () => {
  const w = await merged({ clickup: { statuses: STATUSES.filter((s) => s !== 'ready for qa') } }); const c = w.one(); assert.match(c.ask.lines.join(' '), /no status "ready for qa"/); assert.deepEqual([w.t().kept, w.status(), w.posts().length], [1, 'dev review', 1]); await w.tell(AGAIN); assert.deepEqual([w.posts().length, w.creates(), w.asked().length, w.held().length], [1, 1, 1, 1]);
});
test('a closed status with a name of its own: no brief is asked for, no comment, no status', async () => {
  const own = { closed: 'shipped', statuses: ['backlog', 'selected for development', 'in progress', 'dev review', 'ready for qa', 'shipped'] }; const all = { ...FAMILY, clickup: { ...FAMILY.clickup, ...own } };
  const w = await merged({ ...all, off: true }); w.cu.tasks.a.status = 'shipped'; w.cu.tasks.t1.status = 'shipped'; w.on(); await w.rest(); done(w); assert.deepEqual(w.cu.posted.map((c) => c.task), ['g']); assert.deepEqual(w.q().moved.map((m) => m.id), ['g']); assert.deepEqual([w.status(), w.status('a'), w.creates()], ['shipped', 'shipped', 1]);
  let v; v = await handed({ ...all, over: { write: [{ after: () => { v.cu.tasks.a.status = 'shipped'; } }] } }); await v.build(); await v.press(MERGE); done(v); assert.deepEqual(v.cu.posted.map((c) => c.task), ['g', 't1']); assert.equal(v.status('a'), 'shipped');
  // A ticket that left the list for it: its team is free at once without `pr`, and with it only when this is done.
  for (const off of [true, false]) { const u = await handed({ off, clickup: own, over: { write: ['hang'] } }); await u.build(); await u.say(MERGE); await (off ? u.rest() : u.until(() => u.q()?.attempt)); u.cu.tasks.t1.status = 'shipped'; await u.gone(); assert.equal(u.t().kept, off ? null : 1); await u.land.stop(); if (!off) await u.d.stopJob(u.q().id); }
});
