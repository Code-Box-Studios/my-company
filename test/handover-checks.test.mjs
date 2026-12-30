// What is looked at once more right before a write: the round a brief belongs to, the branch, the pull request, whose ticket
// it is, and the status the team is freed by.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanupWorlds } from './helpers/world.mjs';
import { AGAIN, brief, byHand, handed, IT_IS, LEAVE, MERGE, merged, MYSELF, READY, SWAP } from './helpers/handover-rig.mjs';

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

// ClickUp takes its time, so the branch is looked at after it, and again before each write.
test('somebody pushes to the branch while ClickUp is read, right before a brief or a status: neither goes out', async () => {
  for (const [state, call] of [['post', 'commentsSince'], ['post', 'ticket'], ['move', 'ticket']]) {
    const w = await handed(); let push = null; w.before = { [call]: () => { if (w.q()?.state === state && push) { push(); push = null; } } }; await w.build(); w.after = { find: () => { if (!push && w.q()?.state === 'open') [, push] = w.pushed(); } }; await w.press(MERGE);
    assert.equal(push, null, `${state} ${call}: it was pushed`); assert.deepEqual([w.posts().length, w.status(), w.t().kept], [state === 'post' ? 0 : 1, 'dev review', 1], `${state} ${call}`); const c = w.one(); assert.equal(c.kind, 'qa-held'); assert.match(why(c), /another commit than the one you approved/);
  }
});

const FAMILY = { statuses: { t1: 'selected for development', a: 'in progress' }, clickup: { parent: { a: 't1' } } };
// #1 is closed and #7 is open, for the same commit. back: the other way round.
const swapped = (w, back = false) => { const [one] = w.prs(); w.fake.set({ pulls: [{ ...one, state: back ? 'OPEN' : 'CLOSED' }, { ...one, number: 7, url: 'https://example.test/pull/7', state: back ? 'CLOSED' : 'OPEN' }] }); };
const halfway = async () => { const w = await handed(FAMILY); w.after = { comment: () => { w.after = {}; swapped(w); } }; await w.build(); await w.press(MERGE); return w; };
test('the pull request is replaced after a brief that names it: JB is asked before anything else goes out', async () => {
  const w = await halfway(); const c = w.one(); assert.equal(c.kind, 'qa-held'); assert.match(why(c), /#1/); assert.match(why(c), /#7/); assert.doesNotMatch(why(c), /Pull request #1 is there/); assert.deepEqual([w.posts('a').length, w.posts().length, w.status('a'), w.status(), w.t().kept], [1, 0, 'in progress', 'dev review', 1]);
  await w.tell(AGAIN); assert.equal(w.one().kind, 'qa-held'); assert.ok(w.one().choices.includes(SWAP)); assert.equal(w.posts().length, 0); // it is still so
  await w.tell(SWAP); done(w); assert.deepEqual([w.posts('a').length, w.posts().length, w.creates(), w.q().pr.number], [1, 1, 1, 7]); assert.match(w.posts()[0].text, /pull\/7/); assert.match(w.posts('a')[0].text, /pull\/1/);
});
test('the first pull request is open again: "Try again" goes on with it, and both briefs name it', async () => {
  const w = await halfway(); w.one(); swapped(w, true); await w.tell(AGAIN); done(w); assert.deepEqual([w.posts('a').length, w.posts().length, w.q().pr.number], [1, 1, 1]); assert.match(w.posts()[0].text, /pull\/1/);
});
test('it is replaced once everything is out, and the ticket comes back: the same question, and then it is moved', async () => {
  const w = await merged(); done(w); w.cu.tasks.t1.status = 'dev review'; await w.list(); swapped(w); await w.tell(READY); assert.equal(w.status(), 'dev review'); assert.ok(w.one().choices.includes(SWAP)); await w.tell(SWAP); done(w); assert.deepEqual([w.posts().length, w.q().pr.number], [1, 7]);
});
test('a pull request that is closed is not said to be there', async () => {
  const w = await handed(); w.after = { comment: () => w.fake.set({ pulls: w.prs().map((p) => ({ ...p, state: 'CLOSED' })) }) }; await w.build(); await w.press(MERGE); assert.match(why(w.one()), /closed without a merge/); assert.doesNotMatch(why(w.one()), /#1 is there|no pull request yet/i);
});

test('JB says that his own comment is the brief, and the pull request it names is replaced meanwhile: he is asked about that too', async () => {
  const w = await merged({ off: true }); w.opened(); w.jb('t1', byHand(1), w.t().merged.at); w.on(); await w.rest(); assert.equal(w.one().kind, 'qa-question'); swapped(w); await w.tell(IT_IS);
  const c = w.one(); assert.ok(c.choices.includes(SWAP)); assert.match(why(c), /#1.*#7/); assert.deepEqual([w.status(), w.t().kept, w.posts().length], ['dev review', 1, 0]); await w.tell(SWAP); done(w); assert.deepEqual([w.posts().length, w.q().pr.number], [0, 7]);
});
test('his comment names another pull request than the one of now, or none: the card says so, his yes is about that, and he is not asked again', async () => {
  for (const [text, number] of [[byHand(5), 1], [byHand(1), 7], [brief(), 1]]) {
    const w = await merged({ off: true }); w.opened(number); w.jb('t1', text, w.t().merged.at); w.on(); await w.rest(); const c = w.one(); assert.equal(c.kind, 'qa-question'); const old = /#(\d)/.exec(text)?.[1]; const yes = c.ask.options.find((o) => o.label === IT_IS).means;
    if (old) { assert.match(why(c), new RegExp(`It names pull request #${old}, and the one for this commit is #${number}\\.`)); assert.match(yes, new RegExp(`link to #${old}`)); } else { assert.doesNotMatch(why(c), /It names pull request/); assert.doesNotMatch(yes, /link/); }
    await w.tell(IT_IS); done(w); assert.deepEqual([w.posts().length, w.q().pr.number], [0, number]);
  }
  const w = await merged({ off: true }); w.opened(); w.jb('t1', byHand(1), w.t().merged.at); w.on(); await w.rest(); assert.doesNotMatch(why(w.one()), /It names pull request/); // the same one: nothing to say
});
test('it is replaced twice: the card says for each brief which pull request it names', async () => {
  const three = { statuses: { ...FAMILY.statuses, b: 'in progress' }, clickup: { parent: { a: 't1', b: 't1' } } }; const w = await handed(three); w.after = { comment: () => { w.after = {}; swapped(w); } }; await w.build(); await w.press(MERGE);
  w.after = { comment: () => { w.after = {}; w.fake.set({ pulls: [...w.prs().map((p) => ({ ...p, state: 'CLOSED' })), { ...w.prs()[0], number: 8, url: 'https://example.test/pull/8', state: 'OPEN' }] }); } }; await w.tell(SWAP);
  const c = w.one(); const text = why(c); const [first, second] = w.cu.posted.filter((x) => !x.byHand).map((x) => x.task); assert.match(text, new RegExp(`${first}" names pull request #1\\.`)); assert.match(text, new RegExp(`${second}" names pull request #7\\.`)); assert.match(text, /Now #8 is there/); assert.doesNotMatch(JSON.stringify(c.ask.options), /#1|#7/);
  await w.tell(SWAP); done(w); assert.deepEqual([w.posts('a').length, w.posts('b').length, w.posts().length, w.creates()], [1, 1, 1, 1]); assert.match(w.posts()[0].text, /pull\/8/);
});
