// What changes while a merged ticket is on its way to QA: its subtasks, its place, what JB says, and later rounds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cleanupWorlds, target } from './helpers/world.mjs';
import { AGAIN, brief, byHand, GO_ON, handed, IT_IS, MERGE, merged, MYSELF, READY } from './helpers/handover-rig.mjs';
import { git } from './helpers/repo.mjs';
import { STATUSES } from '../src/clickup-fake.mjs';
import { say } from '../src/chat.mjs';
import { closeServers, serve } from './helpers/serve.mjs';

test.after(async () => { await closeServers(); cleanupWorlds(); });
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
    let w; w = await handed({ over: { write: [{ after: () => change(w.cu.tasks.t1) }] } }); await w.build(); await w.press(MERGE); assert.equal(w.one().kind, 'qa-held'); assert.deepEqual([w.cu.posted.length, w.status(), w.t().kept], [0, 'dev review', 1]); assert.match(w.one().ask.lines.join(' '), /Pull request #1 is there\. No QA brief is posted yet\./);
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

test('a pause and a hold stop it before the next write, and it goes on after', async () => {
  let w; w = await handed({ over: {} }); w.after = { open: async () => { await w.d.pause(true); } }; await w.build(); await w.press(MERGE); assert.deepEqual([w.creates(), w.posts().length, w.held().length], [1, 0, 0]); w.later(30); await w.rest(); assert.equal(w.posts().length, 0); w.after = {}; await w.d.pause(false); await w.rest(); done(w);
  let v; v = await handed(); const waits = (x) => v.store.update((st) => { st.tickets.t1.waiting = x; }); v.after = { comment: async () => { v.after = {}; await waits({ hold: 'x', door: 'y' }); } }; await v.build(); await v.press(MERGE); assert.deepEqual([v.posts().length, v.status(), v.held().length], [1, 'dev review', 0]); await waits(null); await v.rest(); done(v); assert.equal(v.posts().length, 1);
});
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

test('a colleague merges the pull request into main between the brief and the status, also with the branch taken away', async () => {
  for (const gone of [false, true]) { let w; w = await handed(); w.after = { comment: async () => { w.mergePr({ gone }); } }; await w.build(); await w.press(MERGE); done(w); assert.deepEqual([w.creates(), w.prs().length, w.posts().length, w.status()], [1, 1, 1, 'ready for qa']); }
});
test('JB talks to its bots while the Senior writes: the texts are not thrown away', async () => {
  const w = await handed({ over: { write: [{ hang: true }] } }); await w.build(); await w.say(MERGE); await w.until(() => w.q()?.attempt); await say(w.d, w.store, { ticket: 't1', text: 'How is it going?' }); for (let i = 0; i < 5; i += 1) { await w.d.tick(); w.land.tick(); await w.land.idle(); } assert.ok(!w.asked()[0].ended); w.runner.finish(); await w.rest(); done(w); assert.equal(w.asked().length, 1);
});
test('stop waits for a write that is on its way', async () => {
  let w; let open; const gate = new Promise((r) => { open = r; }); w = await handed(); let at = false; w.before = { comment: async () => { at = true; await gate; } }; await w.build(); await w.say(MERGE); const going = w.rest().catch(() => {}); for (let i = 0; i < 400 && !at; i += 1) await new Promise((r) => { setTimeout(r, 10); }); assert.ok(at); let over = false; const stop = w.land.stop().then(() => { over = true; }); await new Promise((r) => { setTimeout(r, 50); }); assert.equal(over, false); open(); await stop; assert.equal(w.posts().length, 1); assert.equal(w.q().writing, null); assert.equal(w.status(), 'dev review'); await going;
});
test('no paper and no text of a ticket outlives its hand-over, and the writer reads JB\'s own rules', async () => {
  let seen; const w = await handed({ over: { write: [{ before: (o) => { seen = { dir: o.ctx.papers, names: fs.readdirSync(o.ctx.papers), ticket: fs.readFileSync(path.join(o.ctx.papers, 'ticket.md'), 'utf8') }; } }] } }); w.cu.comments = [{ id: '2', comment_text: 'The second.', user: { id: 9, username: 'Tess' }, date: '2000' }, { id: '1', comment_text: 'The first.', user: { id: 9, username: 'Tess' }, date: '1000' }]; await w.build(); await w.press(MERGE); done(w);
  for (const n of ['ticket.md', 'check.md', 'commits.txt', 'changes.diff', 'pr-rules.md', 'brief-rules.md', 'plan.md']) assert.ok(seen.names.includes(n), n); assert.ok(seen.ticket.indexOf('The first.') < seen.ticket.indexOf('The second.')); assert.equal(fs.existsSync(seen.dir), false); assert.ok(!JSON.stringify(w.q()).includes('What does this PR do'));
});

test('it cannot be set to ready for qa again: after three tries JB is told why, and nothing goes on by itself', async () => {
  const w = await merged(); done(w); w.cu.tasks.t1.status = 'dev review'; await w.list(); assert.equal(w.one().kind, 'qa-back'); w.cu.stuck = true; const n = w.cu.mutations.length; await w.tell(READY); for (let i = 0; i < 12; i += 1) { w.later(20); await w.rest(); } assert.equal(w.cu.mutations.length - n, 3);
  const c = w.one(); assert.equal(c.kind, 'qa-back'); assert.match(c.ask.lines.join(' '), /could not be set/); w.cu.stuck = false; await w.tell(READY); done(w); assert.equal(w.status(), 'ready for qa');
});
test('JB does it himself: the papers go, and the team is free once ClickUp shows it', async () => {
  const w = await merged({ over: { write: [{ question: 'Which of the two?' }] } }); assert.ok(fs.readdirSync(path.join(w.stateDir, 'handover')).length); await w.tell(MYSELF); assert.deepEqual([w.q().state, w.t().kept, fs.readdirSync(path.join(w.stateDir, 'handover')).length], ['mine', 1, 0]); w.later(60); await w.list(); assert.deepEqual([w.t().kept, w.creates(), w.asked().length], [1, 0, 1]); w.cu.tasks.t1.status = 'ready for qa'; await w.list(); assert.equal(w.t().kept, null);
});
test('a ticket that is with QA is put on again: what was posted stays known, and the next merge posts one new brief', async () => {
  const w = await merged(); done(w); const { briefed } = w.t(); const old = w.tip(); assert.deepEqual(await w.d.queue(target('t1')), { ok: true }); await w.rest(); assert.deepEqual(w.t().briefed, briefed); w.cu.tasks.t1.status = 'dev review';
  if (w.tip() === old) { git(w.t().worktree, 'commit', '-q', '--allow-empty', '-m', 'More.'); await w.listed(); await w.rest(); } await w.press(w.card().choices.includes(MERGE) ? MERGE : w.card().choices[0]); done(w); assert.deepEqual([w.creates(), w.posts().length, w.asked().at(-1).prompt.includes('This is a later round')], [1, 2, true]); assert.notEqual(w.tip(), old);
});
test('the answers the office takes: the card of now, a button or words where words may stand, and no bots at work', async () => {
  const w = await merged({ over: { write: [{ question: 'Which of the two?' }] } }); await serve(w); const c = w.one(); assert.equal(c.kind, 'qa-question'); assert.equal((await w.answer(c.id, null, ' ')).status, 400); assert.equal((await w.answer(c.id, 'Merge')).status, 400);
  await w.store.update((st) => { st.tickets.t1.qa.card = 'door-other'; }); const { pokes } = w; const r = await w.answer(c.id, MYSELF); assert.equal(r.status, 409); assert.match(r.json().why, /has changed/); assert.ok(w.pokes > pokes); await w.store.update((st) => { st.tickets.t1.qa.card = c.id; });
  await w.store.update((st) => { st.tickets.t1.team = 1; }); assert.equal((await w.answer(c.id, MYSELF)).json().why, 'The bots are working on it now.'); await w.store.update((st) => { st.tickets.t1.team = null; }); assert.equal((await w.answer(c.id, null, 'The first.')).status, 200); await w.rest(); done(w); assert.match(w.asked()[1].prompt, /My answer: The first\./);
  const v = await merged({ clickup: { statuses: STATUSES.filter((s) => s !== 'ready for qa') } }); await serve(v); const d = v.one(); assert.equal((await v.answer(d.id, null, 'words')).status, 400); assert.equal((await v.answer(d.id, MYSELF)).status, 200); await v.rest(); assert.deepEqual([v.q().state, v.held().length, v.t().kept], ['mine', 0, 1]);
});
