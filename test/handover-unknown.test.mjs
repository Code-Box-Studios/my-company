// A write whose end nobody knows, and a branch that moves while a merged ticket is on its way to QA.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanupWorlds } from './helpers/world.mjs';
import { AGAIN, brief, byHand, handed, MERGE, MYSELF, RESEND, THERE, writes } from './helpers/handover-rig.mjs';
import { MINE } from './helpers/landing-rig.mjs';
import { git } from './helpers/repo.mjs';

test.after(cleanupWorlds);
// Everything is out, once, and the team is free.
const complete = (w, more = {}) => {
  assert.deepEqual([w.q()?.state, w.prs().length, w.creates(), w.posts().length, w.status(), w.t().kept, w.held().length], ['done', 1, more.creates ?? 1, more.posts ?? 1, 'ready for qa', null, 0], JSON.stringify([w.q(), w.held().map((c) => [c.question, c.ask?.lines])]));
  assert.deepEqual(w.errors, []);
};

test('a stop after each write, and before each: everything is there once', async () => {
  const gone = () => { throw new Error('the process is gone'); };
  for (const [name, when, call] of [['the pull request, sent', 'after', 'open'], ['the brief, sent', 'after', 'comment'], ['the status, sent', 'after', 'update'], ['the pull request, not sent', 'before', 'open'], ['the status, not sent', 'before', 'update']]) {
    const w = await handed(); await w.build(); w[when] = { [call]: gone }; await w.say(MERGE); await w.rest(); assert.ok(w.q().writing, name); assert.notEqual(w.q().state, 'done', name); assert.equal(w.t().kept, 1); w[when] = {}; w.errors.length = 0;
    await w.again(writes()); for (let i = 0; i < 2; i += 1) { w.later(2); await w.rest(); } complete(w); assert.equal(w.asked().length <= 1, true, name);
  }
});
test('a brief of which nobody knows: it is looked for, and then JB is asked', async () => {
  const lost = async () => { const w = await handed(); await w.build(); w.cu.hide = () => true; w.cu.mute = true; await w.say(MERGE); await w.rest(); assert.deepEqual([w.q().writing?.what, w.posts().length, w.held().length], ['brief', 1, 0]); return w; };
  const wait = async (w, ...min) => { for (const m of min) { w.later(m); await w.rest(); } };
  // It shows up at the second look.
  const a = await lost(); a.cu.hide = null; a.cu.mute = false; await wait(a, 2); complete(a);
  // It never does. Until JB says so nothing more is sent, and "It is there" goes on.
  const b = await lost(); await wait(b, 2, 6, 16); assert.equal(b.held().length, 0); assert.equal(b.posts().length, 1); await wait(b, 61); const c = b.one(); assert.equal(c.kind, 'qa-held'); assert.match(c.question, /^OE-1: Is the QA brief of "/); assert.deepEqual(c.choices, [THERE, RESEND, MYSELF]); assert.equal(b.status(), 'dev review'); b.cu.mute = false; await b.tell(THERE); complete(b);
  const d = await lost(); await wait(d, 2, 6, 16, 61); d.cu.mute = false; await d.tell(RESEND); complete(d, { posts: 2 });
  // After a restart, with a page that does not come.
  const e = await lost(); e.cu.hide = null; await e.again(writes()); e.cu.breaks = (s) => s.tools.some((t) => t.endsWith('get_task_comments')) && !s.tools.some((t) => t.endsWith('get_task')); await wait(e, 2, 6, 16, 61); assert.equal(e.posts().length, 1); assert.deepEqual(e.one().choices, [THERE, RESEND, MYSELF]); e.cu.breaks = null; e.cu.mute = false; await e.tell(RESEND); complete(e);
});
test('a brief that surely was not sent is sent again without a question', async () => {
  const w = await handed(); await w.build(); let n = 0; w.cu.tries = (listed, spec) => (spec.tools.some((t) => t.endsWith('create_comment')) && n++ === 0 ? [{ tool: listed[0].tool, input: { ...listed[0].input, comment_text: 'other words' } }] : null); await w.say(MERGE); await w.rest(); assert.deepEqual([w.posts().length, w.q().writing, w.held().length], [0, null, 0]); assert.ok(w.q().why); w.later(2); await w.rest(); complete(w);
});
test('a brief of JB\'s from the same minute with one other step does not settle it', async () => {
  const w = await handed(); await w.build(); w.cu.hide = (c) => !c.byHand; w.cu.mute = true; w.after = { comment: async () => { if (!w.cu.posted.some((c) => c.byHand)) w.jb('t1', byHand(1, 'thing of t1 2')); } }; await w.say(MERGE); await w.rest(); for (const m of [2, 6, 16, 61]) { w.later(m); await w.rest(); } assert.equal(w.status(), 'dev review'); assert.deepEqual(w.one().choices, [THERE, RESEND, MYSELF]);
});

test('the branch has another commit before anything is sent: no pull request, one card', async () => {
  const w = await handed(); await w.build(); w.cfg.repos[0].land.pr = null; await w.press(MERGE); const [sha, push] = w.pushed(); push(); w.on(); await w.rest(); const c = w.one(); assert.equal(c.kind, 'qa-held'); assert.match(c.ask.lines.join(' '), new RegExp(`has another commit than the one you approved: ${sha.slice(0, 9)} and not ${w.tip().slice(0, 9)}`)); assert.match(c.ask.lines.join(' '), /no pull request/);
  assert.deepEqual([w.creates(), w.asked().length, w.posts().length, w.status(), w.t().kept], [0, 0, 0, 'dev review', 1]); await w.list(); assert.equal(w.one().id, c.id); await w.tell(AGAIN); assert.notEqual(w.one().id, c.id); assert.equal(w.creates(), 0); await w.tell(MYSELF); assert.deepEqual([w.q().state, w.held().length, w.t().kept], ['mine', 0, 1]); w.cu.tasks.t1.status = 'ready for qa'; await w.list(); assert.equal(w.t().kept, null);
});
test('the branch moves, or development is put back, while the Senior writes: nothing goes out', async () => {
  for (const move of [(w) => w.pushed()[1](), (w) => git(w.r.remote, 'update-ref', 'refs/heads/development', git(w.r.remote, 'rev-parse', 'development~1'))]) { let w; w = await handed({ over: { write: [{ after: () => move(w) }] } }); await w.build(); await w.press(MERGE); assert.equal(w.asked().length, 1); assert.deepEqual([w.creates(), w.posts().length, w.status(), w.one().kind], [0, 0, 'dev review', 'qa-held']); }
});
test('the branch moves between the look and the pull request: the card names both, and later the same one is taken', async () => {
  const w = await handed({ over: { implement: [], 'fix-instructions': [] } }); const t = await w.build(); let sha; w.before = { open: async () => { const [c, push] = w.pushed(); sha = c; w.fake.set({ create: { moveTo: c } }); w.after = { open: async () => { push(); w.before = {}; w.after = {}; w.fake.set({ create: {} }); } }; } }; await w.press(MERGE);
  const said = w.one().ask.lines.join(' '); assert.match(said, /#1\b/); assert.match(said, new RegExp(sha.slice(0, 9))); assert.deepEqual([w.creates(), w.posts().length, w.status(), w.q().pr.moved], [1, 0, 'dev review', sha]);
  // The bots take that commit in, and JB merges it himself, because it is somebody else's.
  git(w.r.repo, 'fetch', '-q', 'origin'); await w.d.rework('t1', 'Take the other commit in.', { by: 'JB' }); await w.rest().catch(() => {}); git(t.worktree, 'merge', '-q', '--no-edit', `origin/${t.branch}`); await w.listed(); await w.rest(); assert.equal(w.held().length, 0); await w.press(MINE); git(w.r.repo, 'push', '-q', 'origin', `${w.tip()}:refs/heads/${t.branch}`); w.byHand(); await w.listed(); await w.rest(); assert.equal(w.q().tip, w.tip()); complete(w); assert.equal(w.q().follow, false);
});
