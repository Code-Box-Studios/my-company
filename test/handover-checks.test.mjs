// What is looked at once more right before a write: the round a brief belongs to, the branch, the pull request, whose ticket
// it is, and the status the team is freed by.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanupWorlds } from './helpers/world.mjs';
import { AGAIN, brief, handed, LEAVE, MERGE, merged, MYSELF, READY } from './helpers/handover-rig.mjs';

test.after(cleanupWorlds);
const done = (w) => { assert.deepEqual([w.q()?.state, w.status(), w.t().kept, w.held().length], ['done', 'ready for qa', null, 0], JSON.stringify([w.q(), w.held().map((c) => [c.question, c.ask?.lines])])); assert.deepEqual(w.errors, []); };
const why = (c) => c.ask.lines.join(' ');

test('a brief of an earlier round with the same words is not taken for the one whose end is not known', async () => {
  const same = brief('same thing'); const w = await merged({ over: { write: [{ files: { brief: same } }, { files: { brief: same } }] } }); done(w); const first = w.tip(); const [{ id: old }] = w.posts();
  await w.d.rework('t1', 'Fix it.', { by: 'JB' }); await w.rest(); assert.notEqual(w.tip(), first); w.cu.tasks.t1.status = 'dev review'; w.later(1);
  w.before = { comment: () => { throw new Error('stopped before it was sent'); } }; await w.press(MERGE); w.before = {}; assert.equal(w.q().writing?.what, 'brief'); assert.equal(w.posts().length, 1);
  for (const m of [2, 2, 6, 16, 61]) { w.later(m); await w.rest(); } const c = w.one(); assert.equal(c.kind, 'qa-held'); assert.match(`${c.question} ${why(c)}`, /never heard whether it arrived/); assert.equal(w.q().posted.t1, undefined); assert.notEqual(w.status(), 'ready for qa'); assert.equal(w.t().kept, 1);
  await w.tell('Post it again'); assert.equal(w.posts().length, 2); assert.notEqual(w.q().posted.t1.comment, old); assert.deepEqual([w.q().state, w.status(), w.t().kept], ['done', 'ready for qa', null]); assert.deepEqual(w.t().briefed.map((b) => b.tip), [first, w.tip()]);
});

test('"Set it to ready for qa again" looks at the branch first: with another commit on it nothing is moved', async () => {
  const w = await merged(); done(w); w.cu.tasks.t1.status = 'dev review'; await w.list(); assert.equal(w.one().kind, 'qa-back'); const [other, push] = w.pushed(); push(); const n = w.cu.mutations.length;
  await w.tell(READY); assert.equal(w.cu.mutations.length, n); assert.equal(w.status(), 'dev review'); const c = w.one(); assert.equal(c.kind, 'qa-held'); assert.match(why(c), new RegExp(other.slice(0, 9)));
  await w.tell(AGAIN); assert.equal(w.cu.mutations.length, n); assert.equal(w.one().kind, 'qa-held'); // it is looked at anew, and it is still so
  await w.tell(MYSELF); assert.equal(w.q().state, 'mine'); assert.equal(w.held().length, 0); assert.equal(w.cu.mutations.length, n);
});
test('"Set it to ready for qa again", "Try again" once the branch is as it was: it is moved', async () => {
  const w = await merged(); done(w); w.cu.tasks.t1.status = 'dev review'; await w.list(); w.fake.set({ pulls: w.prs().map((p) => ({ ...p, state: 'CLOSED' })) }); await w.tell(READY); assert.equal(w.status(), 'dev review'); assert.match(why(w.one()), /closed without a merge/);
  w.fake.set({ pulls: w.prs().map((p) => ({ ...p, state: 'OPEN' })) }); await w.tell(AGAIN); done(w);
});

test('the pull request is closed after the brief: no status, and JB is asked', async () => {
  const w = await handed(); w.after = { comment: () => w.fake.set({ pulls: w.prs().map((p) => ({ ...p, state: 'CLOSED' })) }) }; await w.build(); await w.press(MERGE); w.after = {};
  assert.equal(w.posts().length, 1); assert.notEqual(w.status(), 'ready for qa'); assert.equal(w.t().kept, 1); const c = w.one(); assert.equal(c.kind, 'qa-held'); assert.match(why(c), /#1 .*closed without a merge/);
  w.fake.set({ pulls: w.prs().map((p) => ({ ...p, state: 'OPEN' })) }); await w.tell(AGAIN); done(w); assert.deepEqual([w.posts().length, w.creates()], [1, 1]);
});
test('it is closed and another one is opened for the same commit: the brief names the one that is open', async () => {
  const w = await handed(); w.after = { open: () => w.fake.set({ pulls: [...w.prs().map((p) => ({ ...p, state: 'CLOSED' })), { ...w.prs()[0], number: 7, url: 'https://example.test/pull/7' }] }) }; await w.build(); await w.press(MERGE);
  done(w); assert.equal(w.q().pr.number, 7); assert.match(w.posts()[0].text, /#7|pull\/7/);
});

test('the ticket was with QA for a moment, and is at dev review again when its subtask is moved: the team stays', async () => {
  let w; w = await handed({ statuses: { t1: 'selected for development', a: 'in progress' }, clickup: { parent: { a: 't1' } }, over: { write: [{ after: () => { w.cu.tasks.t1.status = 'ready for qa'; } }] } });
  const seen = []; w.after = { update: (id, status) => { seen.push([id, status, w.t().kept]); if (id === 'a' && status === 'ready for qa') w.cu.tasks.t1.status = 'dev review'; } }; await w.build(); await w.press(MERGE);
  done(w); assert.deepEqual([w.posts('a').length, w.posts().length, w.creates()], [1, 1, 1]); assert.deepEqual(seen.filter(([, s]) => s === 'ready for qa'), [['a', 'ready for qa', 1], ['t1', 'ready for qa', 1]]);
});

test('the ticket is a colleague\'s, or on another list, when the texts are ready: no pull request is opened', async () => {
  for (const change of [(t) => { t.assignees = [{ id: 9, username: 'Tess' }]; }, (t) => { t.list = { id: 'other', name: 'Another list' }; }]) {
    let w; w = await handed({ over: { write: [{ after: () => change(w.cu.tasks.t1) }] } }); await w.build(); await w.press(MERGE);
    assert.deepEqual([w.creates(), w.prs().length, w.posts().length], [0, 0, 0]); const c = w.one(); assert.equal(c.kind, 'qa-held'); assert.match(why(c), /Nothing more is sent/); assert.equal(w.t().kept, 1);
  }
});

test('two tasks come back at once: one card after the other, and none is lost', async () => {
  const w = await merged({ statuses: { t1: 'selected for development', a: 'in progress' }, clickup: { parent: { a: 't1' } } }); done(w); w.cu.tasks.t1.status = 'dev review'; w.cu.tasks.a.status = 'dev review'; await w.list(); await w.rest();
  const first = w.one(); await w.rest(); assert.equal(w.one().id, first.id); await w.tell(LEAVE); const second = w.one(); assert.notEqual(second.ask.of.task, first.ask.of.task); await w.tell(READY); assert.equal(w.held().length, 0); assert.deepEqual([w.status(first.ask.of.task), w.status(second.ask.of.task)], ['dev review', 'ready for qa']);
});
