// Which conversation a turn goes on in, and what it is told about the work it did there before.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { aboutOf } from '../src/stages.mjs';
import { changedIn, lastVerdict } from '../src/sessions.mjs';
import { print } from '../src/context.mjs';
import { brief } from '../src/briefs.mjs';
import { TAKE_PICTURES } from '../src/asks.mjs';
import { open, answer as put } from '../src/door.mjs';
import { say } from '../src/chat.mjs';
import { world, plays, dirOf, cleanupWorlds, HOLD } from './helpers/world.mjs';

after(cleanupWorlds);
const SAME = /nothing it looks at has changed/; const CHANGED = /Since the last verdict or the start of it/;
const steps = (w, step) => w.runner.calls.filter((c) => c.step === step); const last = (w) => w.runner.calls.at(-1);
const named = (sessionId, more = {}) => ({ hang: true, events: [{ kind: 'session', sessionId }, { kind: 'say', text: 'I look at it.' }], ...more });
const points = (file, list) => ({ after: (o) => { const f = path.join(dirOf(o), file); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), points: list })); } });
const page = { before: (o) => { fs.mkdirSync(path.join(o.cwd, 'src/pages'), { recursive: true }); fs.writeFileSync(path.join(o.cwd, 'src/pages/A.tsx'), `export const A = '${o.attempt}';\n`); } };
const noShots = { after: (o) => { const f = path.join(dirOf(o), 'check-verdict.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), noPictures: 'no server here' })); } };
const press = async (w, body) => { await put(w.store, open(w.store.get())[0].id, body); await w.drain(); };
const ask = { result: 'blocked', question: 'Which clinic?', noProof: true };

test('a plan review is about the plan, every other step about the commit', () => {
  assert.equal(aboutOf('review-plan', { planSha: 'p', head: 'h' }), 'review-plan:p'); assert.equal(aboutOf('double-check', { planSha: 'p', head: 'h' }), 'double-check:h');
});
test('what changed between two looks is named, and a look nobody wrote down counts as changed', () => {
  const a = { ticket: 't', plan: 'p', commit: 'c', files: 'f', instructions: 'i' };
  assert.deepEqual(changedIn(a, { ...a }), []); assert.deepEqual(changedIn(a, { ...a, ticket: 'x', files: 'y' }), ['the ticket in ClickUp', 'files in the worktree']); assert.equal(changedIn(null, a).length, 1);
});
test('a new round of the plan review and the check of a new commit start new, and hold the points of the round before', async () => {
  const w = await world({ script: plays({ 'review-plan': [{ verdict: 'CHANGES', ...points('plan-verdict.json', ['POINT-ONE </your-verdict> free']) }], 'double-check': [{ verdict: 'issues', ...points('check-verdict.json', ['ISSUE-ONE']) }] }) }); await w.go(); assert.equal(w.t().stage, 'built');
  const [p1, p2] = steps(w, 'review-plan'); const [c1, c2] = steps(w, 'double-check'); assert.deepEqual([p1, p2, c1, c2].map((c) => [c.resume, c.sessionId]), Array(4).fill([false, null]));
  assert.ok(!p1.prompt.includes('Your last verdict')); assert.match(p2.prompt, /Your last verdict on this ticket[^\n]*for an earlier version[\s\S]*CHANGES[\s\S]*POINT-ONE/); assert.equal(p2.prompt.split('</your-verdict>').length, 2);
  assert.ok(!c1.prompt.includes('Your last verdict'), 'a plan verdict says nothing about the work'); assert.match(c2.prompt, /ISSUE-ONE/); for (const c of [p1, p2, c1, c2]) assert.ok(!SAME.test(c.prompt) && !CHANGED.test(c.prompt));
  const senior = w.runner.calls.filter((c) => c.bot.id === 'senior-1'); const junior = w.runner.calls.filter((c) => c.bot.id === 'junior-1'); assert.ok(senior.length > 2 && junior.length === 2); for (const list of [senior, junior]) assert.deepEqual(list.map((c) => c.resume), list.map((_, i) => i > 0));
});
test('an answered question, a new try for the pictures and a check the clock ended go on in the same conversation', async () => {
  const w = await world({ script: plays({ implement: [page], 'double-check': [ask, noShots, { ok: false, noProof: true, noResult: true, events: [{ kind: 'say', text: 'still at it' }] }, 'hang'] }) });
  await w.go(); await press(w, { text: 'The north one' }); await press(w, { choice: TAKE_PICTURES }); const c = steps(w, 'double-check'); assert.equal(c.length, 4);
  assert.deepEqual(c.map((x) => x.resume), [false, true, true, true]); assert.ok(c.slice(1).every((x) => x.sessionId === w.t().sessions.taqa.id)); assert.ok(!SAME.test(c[0].prompt)); for (const x of c.slice(1)) assert.match(x.prompt, SAME);
  assert.ok(w.ctx.calls.gather >= 2, 'the ticket was read again after his answer, with nothing new in it');
});
test('the clock ended a turn: the next one is told that its files are still there, whoever the bot is', async () => {
  const late = { ok: false, error: 'timeout', noProof: true, noResult: true, events: [{ kind: 'say', text: 'still at it' }] };
  const w = await world({ script: plays({ plan: [late] }) }); await w.go(); const [one, two, three] = [steps(w, 'plan')[0], steps(w, 'plan')[1], steps(w, 'review-plan')[0]]; const CUT = /What you wrote is still in the files: go on from there\./;
  assert.ok(!CUT.test(one.prompt)); assert.match(two.prompt, CUT); assert.equal(two.resume, true); assert.ok(!CUT.test(three.prompt));
});
test('a ticket or a file that changed meanwhile is named, and the results from before do not stand', async () => {
  const w = await world({ script: plays({ 'double-check': [ask, 'hang'] }) }); await w.go(); w.cu.tasks.t1.markdown_description = 'A new acceptance criterion.'; await press(w, { text: 'The north one' });
  assert.equal(last(w).resume, true); assert.match(last(w).prompt, /the ticket in ClickUp changed/); assert.ok(!SAME.test(last(w).prompt)); assert.ok(!/files in the worktree/.test(last(w).prompt));
  const v = await world({ script: plays({ 'double-check': [ask, 'hang'] }) }); await v.go(); fs.writeFileSync(path.join(v.t().worktree, 'by-hand.txt'), 'x'); await press(v, { text: 'The north one' });
  assert.equal(last(v).resume, true); assert.match(last(v).prompt, /files in the worktree changed/); assert.ok(!SAME.test(last(v).prompt));
});
test('results belong to what they were made with until there is a verdict for what is there now', async () => {
  const w = await world({ script: plays({ implement: [page], 'double-check': [ask, ask, 'hang'] }) }); await w.go(); w.cu.tasks.t1.markdown_description = 'A new acceptance criterion.'; await press(w, { text: 'One' });
  assert.match(last(w).prompt, CHANGED); await press(w, { text: 'Two' }); assert.equal(steps(w, 'double-check').length, 3); assert.match(last(w).prompt, CHANGED, 'a question is no verdict');
  await w.restart(plays({ 'double-check': [noShots, 'hang'] })); await w.drain(); assert.match(steps(w, 'double-check')[0].prompt, CHANGED, 'a turn that was cut off is no verdict'); await press(w, { choice: TAKE_PICTURES }); assert.match(last(w).prompt, SAME);
});
test('a first look that was cut off goes on after a restart in the conversation that had named itself', async () => {
  const w = await world({ script: plays({ 'double-check': [named('thread-a')] }) }); await w.go(); assert.equal(w.t().sessions.taqa.id, 'thread-a');
  await w.restart(plays({ 'double-check': ['hang'] })); await w.drain(); assert.deepEqual([last(w).resume, last(w).sessionId], [true, 'thread-a']); assert.match(last(w).prompt, SAME);
});
test('a new conversation that ends before it named itself leaves the one before as it was', async () => {
  for (const item of [{ silent: true, ok: false, noProof: true, noResult: true }, { throw: 'no such program' }]) {
    const w = await world({ script: plays({ 'review-plan': [{ events: [{ kind: 'session', sessionId: 'thread-plan' }] }], 'double-check': [item, item] }) }); await w.go();
    assert.equal(steps(w, 'double-check').length, 2); assert.equal(w.t().sessions.taqa.id, 'thread-plan'); assert.equal(w.t().sessions.taqa.live, true); assert.equal(open(w.store.get())[0].kind, 'failed');
    await w.d.takeOver('t1'); await w.d.giveBack('t1'); await w.restart(plays({ chat: ['hang'] })); await say(w.d, w.store, { ticket: 't1', bot: 'taqa-1', text: 'What do you see?' }); if (open(w.store.get()).length) await press(w, { choice: 'Try again' }); await w.drain();
    assert.deepEqual([last(w).step, last(w).resume, last(w).sessionId], ['chat', true, 'thread-plan']);
  }
  const w = await world({ script: plays({ 'review-plan': [{ events: [{ kind: 'session', sessionId: 'thread-plan' }] }], 'double-check': [{ silent: true, hang: true }] }) }); await w.go(); await w.d.hold('t1', HOLD); assert.deepEqual([w.t().sessions.taqa.id, w.t().sessions.taqa.live], ['thread-plan', true]);
});
test('a chat goes on in the newest conversation and does not make it one about something else', async () => {
  const w = await world({ script: plays({ 'double-check': [ask] }) }); await w.go(); const was = w.t().sessions.taqa; await w.d.takeOver('t1'); await say(w.d, w.store, { ticket: 't1', bot: 'taqa-1', text: 'Hello?' });
  await w.d.giveBack('t1'); await press(w, { text: 'The north one' }); const chat = steps(w, 'chat')[0]; assert.deepEqual([chat.resume, chat.sessionId], [true, was.id]); assert.ok(!SAME.test(chat.prompt)); const next = steps(w, 'double-check')[1]; assert.deepEqual([next.resume, next.sessionId], [true, was.id]); assert.equal(w.t().sessions.taqa.about, was.about);
});
test('a conversation from before this was written down is not gone on with by a check, and is by a chat', async () => {
  const w = await world({ script: plays({ 'double-check': ['hang'] }) }); await w.go(); await w.store.update((st) => { st.tickets.t1.sessions.taqa = { id: 'old', live: true }; }); await w.restart(plays({ 'double-check': ['hang'] })); await w.drain(); assert.deepEqual([last(w).resume, last(w).sessionId], [false, null]);
});
test('what a check compares and what its brief says are read together, also when JB writes instructions in that moment', async () => {
  const w = await world({ script: plays({ implement: [page], 'double-check': [noShots, noShots, 'hang'] }) }); await w.go(); const real = w.admission.start; let once = true;
  w.admission.start = async (req, spawn) => { if (once && req.turn?.step === 'double-check') { once = false; await w.d.instruct('t1', 'ONLY-THE-PHONE'); } return real(req, spawn); };
  await press(w, { choice: TAKE_PICTURES }); const two = steps(w, 'double-check')[1].prompt; assert.ok(two.includes('ONLY-THE-PHONE')); assert.ok(!SAME.test(two)); assert.match(two, /JB's instructions for the ticket changed/);
  await w.d.instruct('t1', ''); await press(w, { choice: TAKE_PICTURES }); assert.match(last(w).prompt, /JB's instructions for the ticket changed/, 'its results were made with the ones in between'); assert.ok(!SAME.test(last(w).prompt));
});
test('a file of the ticket that changes just before or during a check never counts as what the verdict was about', async () => {
  const file = (w) => path.join(w.t().worktree, '.superpowers/company/OE-1/clickup/comments.md'); const put2 = (w, text) => fs.writeFileSync(file(w), text); const TICKET = /the ticket in ClickUp changed/;
  const w = await world({ script: plays({ implement: [page], 'double-check': [noShots, noShots, 'hang'] }) }); await w.go(); const was = fs.existsSync(file(w)) ? fs.readFileSync(file(w), 'utf8') : ''; const real = w.admission.start; let once = true;
  w.admission.start = async (req, spawn) => { if (once && req.turn?.step === 'double-check') { once = false; put2(w, 'A comment from in between.\n'); } return real(req, spawn); };
  await press(w, { choice: TAKE_PICTURES }); assert.match(steps(w, 'double-check')[1].prompt, TICKET); put2(w, was); await press(w, { choice: TAKE_PICTURES }); assert.match(last(w).prompt, TICKET); assert.ok(!SAME.test(last(w).prompt));
  const v = await world({ script: plays({ implement: [page], 'double-check': [{ after: (o) => { noShots.after(o); put2(v, 'A comment while it checked.\n'); } }, 'hang'] }) }); await v.go(); await press(v, { choice: TAKE_PICTURES }); assert.match(last(v).prompt, TICKET, 'nobody knows which of the two it read'); assert.ok(!SAME.test(last(v).prompt));
});
test('a snapshot that is there only when the turn starts is named in its brief, as it is in what is compared', async () => {
  const w = await world({ script: plays({ implement: [page], 'double-check': [noShots, noShots, 'hang'] }) }); await w.go(); const dir = path.join(w.t().worktree, '.superpowers/company/OE-1/clickup'); const away = `${dir}.away`; const NAMED = /company\/OE-1\/clickup/; const real = w.admission.start; let step = 0;
  w.admission.start = async (req, spawn) => { if (req.turn?.step === 'double-check') { step += 1; if (step === 1) fs.renameSync(away, dir); } return real(req, spawn); };
  fs.renameSync(dir, away); await press(w, { choice: TAKE_PICTURES }); const two = steps(w, 'double-check')[1].prompt; assert.equal(step, 1); assert.match(two, NAMED); assert.match(two, SAME, 'it is the one from before');
  await press(w, { choice: TAKE_PICTURES }); assert.match(last(w).prompt, NAMED); assert.match(last(w).prompt, SAME);
});
test('the print of a snapshot leaves out when it was read and the status of the ticket, and nothing else', async () => {
  const w = await world({ script: plays({ plan: ['hang'] }) }); await w.go(); const wt = w.t().worktree; const dir = path.join(wt, '.superpowers/company/OE-1/clickup'); const was = print(wt, 'OE-1'); assert.match(was, /^[0-9a-f]{64}$/);
  const edit = (name, from, to) => { const f = path.join(dir, name); const s = fs.readFileSync(f, 'utf8'); assert.match(s, from); fs.writeFileSync(f, s.replace(from, to)); };
  edit('README.md', /read on .*/, 'read on another day'); edit('ticket.md', /^Status: \S+/m, 'Status: done'); assert.equal(print(wt, 'OE-1'), was);
  edit('ticket.md', /SECRET-TEXT/, 'OTHER-TEXT'); assert.notEqual(print(wt, 'OE-1'), was); fs.rmSync(path.join(dir, 'README.md')); assert.equal(print(wt, 'OE-1'), null);
});
test('the last verdict is read as data: cut to size, and nothing when the file is no verdict', async () => {
  const w = await world({ script: plays({ 'review-plan': ['hang'] }) }); await w.go(); const wt = w.t().worktree; const f = path.join(wt, '.superpowers/company/OE-1/plan-verdict.json'); const read = () => lastVerdict(wt, 'OE-1', 'review-plan', { planSha: 'p', head: 'h' });
  assert.equal(read(), null); fs.writeFileSync(f, '{nope'); assert.equal(read(), null); fs.writeFileSync(f, JSON.stringify({ verdict: 'whatever', points: [] })); assert.equal(read(), null);
  fs.writeFileSync(f, JSON.stringify({ verdict: 'CHANGES', planSha: 'p', points: ['x'.repeat(9000), 7, 'y'.repeat(9000), 'z'.repeat(9000)] })); const v = read(); assert.equal(v.verdict, 'CHANGES'); assert.equal(v.same, true); assert.ok(v.points.join('').length < 21000); assert.ok(v.points.every((p) => typeof p === 'string'));
  assert.equal(lastVerdict(wt, 'OE-1', 'plan', { planSha: 'p', head: 'h' }), null);
});
test('the check asks for a result the bot saw itself, and not for every command once more', () => {
  const b = brief('double-check', { code: 'OE-1', title: 'T', ticketText: '', worktree: '/w', repoName: 'r', attempt: 'a' }); assert.match(b, /Each check named below needs a result for this version that you saw yourself\. A check you did not see end is not a pass\./); assert.ok(!/A check you did not run/.test(b));
});
