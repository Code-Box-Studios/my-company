// Later rounds of a ticket: sent back, failed by QA, put on again, and what of the round before still counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanupWorlds, target } from './helpers/world.mjs';
import { brief, byHand, handed, IT_IS, MERGE, merged, READY } from './helpers/handover-rig.mjs';
import { git } from './helpers/repo.mjs';
import { say } from '../src/chat.mjs';
import { closeServers } from './helpers/serve.mjs';

test.after(async () => { await closeServers(); cleanupWorlds(); });
const nothing = (w) => { assert.deepEqual([w.creates(), w.cu.posted.length, w.status()], [0, 0, 'dev review']); };
const done = (w) => { assert.equal(w.q()?.state, 'done', JSON.stringify([w.q(), w.held().map((c) => c.ask?.lines)])); assert.deepEqual([w.held().length, w.t().kept, w.errors], [0, null, []]); };
const FAMILY = { statuses: { t1: 'selected for development', a: 'in progress', b: 'backlog', c: 'ready for qa', g: 'backlog' }, clickup: { parent: { a: 't1', b: 't1', c: 't1', g: 'c' }, assignees: { b: [9] } } };
const left = (w) => w.q().left.map((x) => [x.id, x.why]);

test('"send it back" while the Senior writes: its turn is stopped, and the next merge gets one brief on one pull request', async () => {
  const w = await handed({ over: { write: ['hang'] } }); await w.build(); const old = w.tip(); await w.say(MERGE); await w.until(() => w.q()?.attempt); await w.d.rework('t1', 'Make it blue.', { by: 'JB' }); await w.until(() => w.asked()[0].ended); await w.rest(); nothing(w); assert.notEqual(w.tip(), old); assert.equal(w.q().tip, old); assert.equal(w.held().length, 0);
  await w.press(MERGE); assert.equal(w.q().tip, w.tip()); done(w); assert.deepEqual([w.creates(), w.posts().length, w.q().follow], [1, 1, false]); assert.equal(Object.values(w.store.get().attempts).length, 0);
});
test('"send it back" between two writes: the next is not sent, and one on its way is settled and stays on record', async () => {
  let w; w = await handed(); w.after = { comment: async () => { w.after = {}; await w.d.rework('t1', 'Make it blue.', { by: 'JB' }); } }; await w.build(); const old = w.tip(); await w.press(MERGE); assert.deepEqual([w.posts().length, w.status()], [1, w.status()]); assert.notEqual(w.status(), 'ready for qa'); assert.deepEqual(w.t().briefed, [{ tip: old, task: 't1', comment: w.posts()[0].id }]);
  await w.press(MERGE); done(w); assert.deepEqual([w.creates(), w.posts().length, w.q().follow], [1, 2, true]); const [, second] = w.asked(); assert.match(second.prompt, /This is a later round/); assert.match(second.prompt, /before\.md/); assert.deepEqual(w.t().briefed.map((b) => b.tip), [old, w.tip()]);
  let v; v = await handed(); v.cu.mute = true; v.cu.hide = () => true; v.after = { comment: async () => { v.after = {}; await v.d.rework('t1', 'Make it blue.', { by: 'JB' }); } }; await v.build(); const tip = v.tip(); await v.press(MERGE); assert.equal(v.q().writing?.what, 'brief'); v.cu.mute = false; v.cu.hide = null; v.later(2); await v.rest(); assert.equal(v.q().writing, null); assert.deepEqual(v.t().briefed.map((b) => b.tip), [tip]); await v.press(MERGE); done(v); assert.equal(v.posts().length, 2);
});
test('QA failed it: round two on the same pull request, with the words of round one', async () => {
  const w = await merged(); done(w); const first = w.tip(); w.cu.comments = [{ id: '900001', comment_text: 'It is not blue.', user: { id: 9, username: 'Tess' }, date: String(w.now() + 1000) }]; w.cu.tasks.t1.status = 'qa failed'; await w.list(); assert.equal(w.t().kept, 1); assert.equal(w.q().tip, first); w.cu.tasks.t1.status = 'dev review'; await w.press(MERGE);
  done(w); assert.deepEqual([w.creates(), w.posts().length, w.prs()[0].headRefOid], [1, 2, w.tip()]); assert.equal(w.q().follow, true); assert.equal(w.q().last.tip, first); assert.equal(w.q().last.briefs[0].text, brief('thing of t1 1'));
});
// Another round, whose commit is older than everything that was said about the ticket.
async function again(w) {
  const old = w.tip(); await w.d.rework('t1', 'Fix it.', { by: 'JB' }); await w.rest(); process.env.GIT_COMMITTER_DATE = '2020-01-01T00:00:00Z'; try { git(w.t().worktree, 'commit', '-q', '--amend', '--no-edit'); } finally { delete process.env.GIT_COMMITTER_DATE; }
  w.later(5); await w.listed(); await w.rest(); assert.notEqual(w.tip(), old); w.cu.tasks.t1.status = 'dev review';
}
test('the fix is committed before the brief of round one is posted, and merged after it: that brief is passed over', async () => {
  // By the company, and by JB's own hand.
  for (const own of [false, true]) {
    const w = await merged({ off: own }); if (own) { w.later(1); w.opened(); w.jb('t1', byHand(1)); w.on(); await w.rest(); } done(w); await again(w); await w.press(MERGE); done(w); assert.equal(w.posts().length, own ? 1 : 2); assert.equal(w.status(), 'ready for qa'); assert.equal(w.t().briefed.length, 2); assert.equal(w.prs().length, 1);
  }
});
test('a brief of round one that the company never wrote down: JB is asked, and nothing is moved before he answers', async () => {
  const w = await merged({ off: true }); w.later(1); w.opened(); w.jb('t1', byHand(1)); await again(w); w.on(); await w.press(MERGE); const c = w.one(); assert.equal(c.kind, 'qa-question'); assert.equal(w.posts().length, 0); assert.notEqual(w.status(), 'ready for qa'); await w.tell(IT_IS); done(w); assert.equal(w.posts().length, 0);
});

test('it cannot be set to ready for qa again: after three tries JB is told why, and nothing goes on by itself', async () => {
  const w = await merged(); done(w); w.cu.tasks.t1.status = 'dev review'; await w.list(); assert.equal(w.one().kind, 'qa-back'); w.cu.stuck = true; const n = w.cu.mutations.length; await w.tell(READY); for (let i = 0; i < 12; i += 1) { w.later(20); await w.rest(); } assert.equal(w.cu.mutations.length - n, 3);
  const c = w.one(); assert.equal(c.kind, 'qa-back'); assert.match(c.ask.lines.join(' '), /could not be set/); w.cu.stuck = false; await w.tell(READY); done(w); assert.equal(w.status(), 'ready for qa');
});
test('a ticket that is with QA is put on again: what was posted stays known, and the next merge posts one new brief', async () => {
  const w = await merged(); done(w); const { briefed } = w.t(); const old = w.tip(); assert.deepEqual(await w.d.queue(target('t1')), { ok: true }); await w.rest(); assert.deepEqual(w.t().briefed, briefed); w.cu.tasks.t1.status = 'dev review';
  if (w.tip() === old) { git(w.t().worktree, 'commit', '-q', '--allow-empty', '-m', 'More.'); await w.listed(); await w.rest(); } await w.press(w.card().choices.includes(MERGE) ? MERGE : w.card().choices[0]); done(w); assert.deepEqual([w.creates(), w.posts().length, w.asked().at(-1).prompt.includes('This is a later round')], [1, 2, true]); assert.notEqual(w.tip(), old);
});
