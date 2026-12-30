// The cards of a merged ticket on its way to QA, and what each answer does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanupWorlds } from './helpers/world.mjs';
import { AGAIN, brief, byHand, handed, IT_IS, IT_IS_NOT, LEAVE, MERGE, merged, MYSELF, READY, writes } from './helpers/handover-rig.mjs';
import { mayGo } from '../src/status.mjs';
import { find } from '../src/door.mjs';

test.after(cleanupWorlds);
// Everything is out, once, and the team is free.
const complete = (w, more = {}) => {
  assert.deepEqual([w.q()?.state, w.prs().length, w.creates(), w.posts().length, w.status(), w.t().kept, w.held().length], ['done', 1, more.creates ?? 1, more.posts ?? 1, 'ready for qa', null, 0], JSON.stringify([w.q(), w.held().map((c) => [c.question, c.ask?.lines])]));
  assert.deepEqual(w.errors, []);
};

test('the status is there before the pull request: the team stays until there is one', async () => {
  const w = await handed({ over: { write: ['hang'] } }); await w.build(); w.cu.tasks.t1.status = 'ready for qa'; await w.shows('ready for qa'); await w.say(MERGE); await w.until(() => w.q()?.attempt); assert.deepEqual([w.t().land.state, w.t().kept], ['done', 1]); const t = w.t(); assert.equal(mayGo(t, w.cfg, 'ready for qa'), false); assert.equal(mayGo({ ...t, qa: { ...t.qa, state: 'done' } }, w.cfg, 'ready for qa'), true); assert.equal(mayGo({ ...t, qa: { ...t.qa, state: 'done', tip: 'other' } }, w.cfg, 'ready for qa'), false); assert.equal(mayGo({ ...t, qa: { ...t.qa, state: 'mine' } }, w.cfg, 'shipped', ['Shipped']), true); assert.equal(mayGo({ ...t, qa: { ...t.qa, state: 'done' } }, w.cfg, 'dev review'), false);
  await w.d.stopJob(w.q().id); await w.land.stop();
});
test('a comment of JB\'s that may be the brief: he is asked, and what he says holds for that comment', async () => {
  const start = async () => { const w = await merged({ off: true }); w.jb('t1', byHand(9)); w.on(); await w.rest(); return w; };
  for (const [say, posts] of [[IT_IS, 0], [IT_IS_NOT, 1]]) {
    const w = await start(); const c = w.one(); assert.equal(c.kind, 'qa-question'); assert.match(c.question, /^OE-1: Is this the QA brief of "/); assert.deepEqual(c.choices, [IT_IS, IT_IS_NOT]); assert.ok(c.ask.lines.join('\n').includes('It shows the thing.')); assert.deepEqual([w.posts().length, w.creates(), w.asked().length], [0, 0, 0]);
    await w.say(say); await w.again(writes()); await w.rest(); complete(w, { posts }); assert.equal(find(w.store.get(), c.id).answer.choice, say);
  }
  const v = await start(); v.jb('t1', byHand(9, 'other thing')); await v.tell(IT_IS_NOT); assert.equal(v.held().length, 1, 'the second one is asked about by itself'); await v.tell(IT_IS_NOT); complete(v);
});
test('JB posted the brief by hand before the company saw the merge: he is asked', async () => {
  const w = await handed({ off: true }); await w.build(); w.jb('t1', byHand(1)); w.later(1); await w.press(MERGE); w.opened(); w.on(); await w.rest(); assert.equal(w.one().kind, 'qa-question'); await w.tell(IT_IS); complete(w, { creates: 0, posts: 0 });
});
test('JB posts it by hand while the Senior writes, or further back than the first page', async () => {
  let w; const over = { write: [{ after: () => { w.later(1); w.jb('t1', byHand(1)); } }] }; w = await handed({ over }); await w.build(); await w.press(MERGE); complete(w, { posts: 0 });
  const v = await merged({ off: true }); v.later(1); v.jb('t1', byHand(1)); for (let i = 0; i < 30; i += 1) v.jb('t1', `Note ${i}`, v.now() + i); v.opened(); v.on(); await v.rest(); complete(v, { creates: 0, posts: 0 });
});
test('the comments do not come: nothing is posted until they do', async () => {
  const w = await handed(); await w.build(); w.cu.breaks = (s) => s.tools.length === 1 && s.tools[0].endsWith('get_task_comments'); await w.press(MERGE); assert.deepEqual([w.posts().length, w.held().length, w.creates(), w.t().kept], [0, 0, 0, 1]); assert.match(w.q().why, /comments/); w.later(2); await w.rest(); assert.equal(w.posts().length, 0); w.cu.breaks = null; w.later(6); await w.rest(); complete(w);
});

test('three bad tries: a card with the reasons, and his words go into the next', async () => {
  const w = await handed({ over: { write: [{ wrong: true }, { nothing: true }, { ok: false, error: 'It broke' }, {}] } }); await w.build(); await w.press(MERGE); for (const m of [2, 3, 6]) { w.later(m); await w.rest(); } const c = w.one(); assert.equal(c.kind, 'qa-held'); assert.match(c.ask.lines.join(' '), /three tries.*It broke/); assert.equal(w.asked().length, 3); assert.match(w.asked()[1].prompt, /The title must be/); assert.match(w.asked()[2].prompt, /no file draft\.json/); assert.equal(w.creates(), 0);
  await w.tell(AGAIN, 'Say that it is for admins.'); assert.equal(w.asked().length, 4); assert.match(w.asked()[3].prompt, /Say that it is for admins\./); complete(w);
});
test('the Senior asks JB, and his answer goes into its next turn', async () => {
  const w = await merged({ over: { write: [{ question: 'Which of the two?' }] } }); const c = w.one(); assert.equal(c.kind, 'qa-question'); assert.equal(c.question, 'OE-1: Which of the two?'); assert.deepEqual(c.choices, ['The first', 'The second', MYSELF]); assert.equal(c.ask.recommended, 'The first'); await w.tell('The second', 'It is the new one.'); assert.match(w.asked()[1].prompt, /You asked: "Which of the two\?" My answer: The second\. It is the new one\./); complete(w);
});
test('gh is signed out: no card, the reason on the ticket, and it goes on when it answers', async () => {
  const w = await handed(); await w.build(); w.fake.set({ signedOut: true }); await w.press(MERGE); assert.deepEqual([w.held().length, w.t().kept, w.asked().length], [0, 1, 0]); assert.match(w.q().why, /not signed in/); await w.rest(); w.fake.set({ signedOut: false }); await w.rest(); assert.equal(w.creates(), 0, 'not before it is time'); w.later(2); await w.rest(); complete(w);
});
test('a pull request that was closed without a merge', async () => {
  const w = await merged({ off: true }); w.opened(7, 'CLOSED'); w.on(); await w.rest(); assert.match(w.one().ask.lines.join(' '), /#7 .*closed/); assert.equal(w.creates(), 0); w.fake.set({ pulls: w.prs().map((p) => ({ ...p, state: 'OPEN' })) }); await w.tell(AGAIN); complete(w, { creates: 0 });
});
test('GitHub refuses the pull request: a card with what it said', async () => {
  const w = await handed(); await w.build(); w.fake.set({ create: { only: 'say', code: 1, err: 'GraphQL: Draft or other nonsense (createPullRequest)\n' } }); await w.press(MERGE); assert.match(w.one().ask.lines.join(' '), /nonsense/); assert.equal(w.q().writing, null); w.fake.set({ create: {} }); await w.tell(AGAIN); assert.equal(w.asked().length, 1, 'the texts are good still'); complete(w, { creates: 2 });
});

test('it is moved back to dev review: one card each time, and its answer moves it again', async () => {
  const w = await merged(); complete(w); w.cu.comments = [{ id: '900001', comment_text: 'No preview line in the brief.', user: { id: 9, username: 'Gate' }, date: String(w.now() + 60_000) }]; w.cu.tasks.t1.status = 'dev review'; await w.list(); const c = w.one(); assert.equal(c.kind, 'qa-back'); assert.deepEqual(c.choices, [READY, LEAVE]); assert.match(c.ask.lines.join(' '), /Gate.*No preview line in the brief\./); await w.list(); assert.equal(w.one().id, c.id);
  await w.tell(READY); assert.deepEqual([w.status(), w.held().length, w.q().moved.length, w.q().state], ['ready for qa', 0, 2, 'done']); await w.list(); assert.equal(w.held().length, 0); w.cu.tasks.t1.status = 'dev review'; await w.list(); assert.notEqual(w.one().id, c.id); await w.tell(LEAVE); await w.list(); await w.list(); assert.deepEqual([w.held().length, w.status()], [0, 'dev review']);
});
