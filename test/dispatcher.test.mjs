import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { git } from './helpers/repo.mjs';
import * as realGit from '../src/git.mjs';
import { findAttempt } from '../src/runner/turn.mjs';
import { open, answer } from '../src/door.mjs';
import { world, plays, leave, target, sleep, alive, ended, HOLD, cleanupWorlds } from './helpers/world.mjs';
import { say } from '../src/chat.mjs';

test.after(cleanupWorlds);

test('a queued ticket reaches built through every step', async () => {
  const w = await world(); await w.go(); const t = w.t();
  assert.equal(t.stage, 'built'); assert.equal(t.team, null);
  assert.deepEqual(w.runner.calls.map((c) => c.bot.id), ['senior-1', 'taqa-1', 'junior-1', 'senior-1', 'taqa-1']);
  assert.deepEqual(w.runner.calls.map((c) => c.step), ['plan', 'review-plan', 'implement', 'review-code', 'double-check']);
  assert.deepEqual(w.moves(), [['t1', 'in progress'], ['t1', 'dev review']]);
  assert.equal(git(t.worktree, 'log', '--format=%an', '-1'), 'Test JB'); // the Dispatcher made the commit
  assert.match(git(t.worktree, 'log', '--format=%B', '-1'), /^feat: implement for OE-1/); assert.ok(!git(t.worktree, 'log', '--format=%B', '-1').includes('Co-Authored-By'));
  assert.deepEqual(w.store.get().attempts, {}); assert.equal(open(w.store.get()).length, 0); assert.ok(t.builtAt); assert.deepEqual(Object.keys(t.attempts).sort(), ['check', 'planReview', 'review']);
  assert.equal(git(t.worktree, 'status', '--porcelain'), ''); // the ticket's own files are not part of the project
});
test('each bot is told its step, its ticket and the attempt its proof must name', async () => {
  const w = await world(); await w.go(); const [plan, review] = w.runner.calls;
  assert.ok(plan.prompt.includes('OE-1') && plan.prompt.includes('Do the thing.') && plan.prompt.includes('plan.md')); assert.ok(review.prompt.includes(review.attempt)); assert.equal(plan.kind, 'worker'); assert.equal(review.kind, 'taqa');
  assert.equal(plan.cwd, w.t().worktree); assert.equal(plan.ctx.repoGit, path.join(w.r.repo, '.git')); assert.equal(plan.minutes, 45); assert.equal(plan.usd, 10); assert.ok(plan.logFile.startsWith(path.join(w.stateDir, 'logs', 'OE-1')));
});
test('built needs the status read back', async () => { const w = await world({ clickup: { refuse: 'dev review' } }); await w.go(); assert.notEqual(w.t().stage, 'built'); assert.equal(open(w.store.get())[0].blocking, true); assert.equal(w.t().team, 1); assert.match(open(w.store.get())[0].question, /dev review/); });
test('a setup that fails never touches the status', async () => { const w = await world({ deps: { git: { ...realGit, setupWorktree: async () => ({ ok: false, why: 'boom' }) } } }); await w.go(); assert.deepEqual(w.moves(), []); assert.match(open(w.store.get())[0].question, /boom/); assert.equal(w.runner.calls.length, 0); });
test('the fourth ticket waits for a free team', async () => {
  const w = await world({ script: () => ({ hang: true }) }); for (const id of ['t1', 't2', 't3', 't4']) await w.d.queue(target(id)); await w.drain();
  assert.deepEqual(['t1', 't2', 't3', 't4'].map((id) => w.t(id).team), [1, 2, 3, null]); assert.match(w.t('t4').why, /no free team/); assert.equal(w.runner.calls.length, 3); assert.deepEqual(w.runner.calls.map((c) => c.bot.id).sort(), ['senior-1', 'senior-2', 'senior-3']);
  assert.equal(new Set(['t1', 't2', 't3'].map((id) => w.t(id).worktree)).size, 3);
});
test('a held ticket does not start its next step while paused', async () => { const w = await world(); await w.d.queue(target('t1')); for (let i = 0; i < 8 && w.runner.calls.length < 1; i++) await w.step(); await w.d.pause(true); await w.drain(); assert.equal(w.runner.calls.length, 1); assert.equal(w.t().pending.why, 'paused'); assert.equal(w.t().step, 'review-plan'); await w.d.pause(false); await w.drain(); assert.equal(w.t().stage, 'built'); });
test('memory dropping under the floor between two steps holds the next step', async () => { const w = await world(); w.pc.availGb = 9; await w.d.queue(target('t1')); for (let i = 0; i < 8 && w.runner.calls.length < 1; i++) await w.step(); w.pc.availGb = 3; await w.drain(); assert.equal(w.runner.calls.length, 1); assert.match(w.t().pending.why, /3 GB of memory free/); assert.equal(open(w.store.get()).length, 0); assert.equal(w.t().failures, 0); });
test('two ticks at once start one turn', async () => { const w = await world({ script: () => ({ hang: true }) }); await w.d.queue(target('t1')); for (let i = 0; i < 8 && w.runner.calls.length < 1; i++) await Promise.all([w.d.tick(), w.d.tick()]); await Promise.all([w.d.tick(), w.d.tick()]); assert.equal(w.runner.calls.length, 1); });
test('the double check runs under the heavy lock', async () => { const w = await world(); await w.go(); const by = (s) => w.runner.calls.find((c) => c.step === s); assert.equal(by('double-check').lock, w.cfg.heavyLock); assert.equal(by('plan').lock, undefined); assert.equal(by('review-plan').lock, undefined); });
test('an old verdict cannot count for a new round', async () => {
  const w = await world({ script: plays({ 'review-plan': [{ verdict: 'CHANGES' }, 'nothing', 'hang'] }) }); await w.go();
  assert.deepEqual(w.runner.calls.map((c) => c.step), ['plan', 'review-plan', 'revise-plan', 'review-plan', 'review-plan']); assert.equal(w.t().step, 'review-plan'); assert.equal(w.t().failures, 1); assert.equal(w.t().rounds.plan, 1);
});
test('a commit made after the review sends the ticket back to review', async () => {
  const commits = (o) => { fs.writeFileSync(path.join(o.cwd, 'late.txt'), 'y\n'); git(o.cwd, 'add', 'late.txt'); git(o.cwd, 'commit', '-q', '-m', 'a late commit'); };
  const w = await world({ script: plays({ 'double-check': [{ after: commits }], 'review-code': [undefined, 'hang'] }) }); await w.go();
  assert.equal(w.t().step, 'review-code'); assert.equal(w.runner.calls.at(-1).step, 'review-code'); assert.equal(w.t().stage, 'steps'); assert.deepEqual(w.moves(), [['t1', 'in progress']]);
});
test('a failed turn that left a diff and a commit message is not committed', async () => {
  const w = await world({ script: plays({ implement: [{ ok: false }, 'hang'] }) }); await w.go(); const t = w.t();
  assert.equal(git(t.worktree, 'rev-parse', 'HEAD'), t.base); assert.match(git(t.worktree, 'status', '--porcelain'), /implement-/); assert.equal(t.step, 'implement'); assert.equal(t.failures, 1);
});
test('a retry at the same commit cannot use the failed attempt\'s verdict', async () => {
  const w = await world({ script: plays({ 'review-code': [{ ok: false }, 'nothing'] }) }); await w.go(); const item = open(w.store.get())[0];
  assert.equal(item.kind, 'failed'); assert.equal(w.t().attempts.review, undefined); assert.equal(w.t().step, 'review-code'); assert.equal(item.bot, 'senior-1');
});
test('talk without proof twice goes to the door', async () => { const w = await world({ script: plays({ plan: ['nothing', 'nothing'] }) }); await w.go(); assert.equal(open(w.store.get())[0].kind, 'failed'); assert.ok(w.t().waiting.door); assert.equal(w.runner.calls.length, 2); const item = open(w.store.get())[0]; assert.equal(item.question, 'OE-1: How should the Senior go on? It failed twice to write the plan.'); assert.equal(item.ask.recommended, 'Try again'); assert.match(item.ask.why, /It ended without a plan/); assert.ok(item.ask.options.every((x) => x.means)); });
test('a result file with no proof is talk too', async () => { const w = await world({ script: plays({ plan: [{ noProof: true }, 'hang'] }) }); await w.go(); assert.equal(w.t().failures, 1); assert.equal(w.t().step, 'plan'); });
test('after two failures JB says try again, and the step runs again', async () => {
  const w = await world({ script: plays({ plan: ['nothing', 'nothing'] }) }); await w.go(); await answer(w.store, w.t().waiting.door, { choice: 'Try again' }); await w.drain();
  assert.equal(w.t().stage, 'built'); assert.equal(w.runner.calls.filter((c) => c.step === 'plan').length, 3);
});
test('JB drops a ticket at the door, and its team is free', async () => { const w = await world({ script: plays({ plan: ['nothing', 'nothing'] }) }); await w.go(); await answer(w.store, w.t().waiting.door, { choice: 'Drop it' }); await w.drain(); assert.equal(w.t().stage, 'dropped'); assert.equal(w.t().team, null); assert.deepEqual(w.moves(), [['t1', 'in progress']]); });

test('a stop after the turn was recorded and before it was started runs it once, in a fresh conversation', async () => {
  const w = await world({ script: () => ({ hang: true }) }); await w.go(); assert.ok(w.t().turn); await w.store.update((st) => { st.tickets.t1.sessions.senior = { id: 'u', live: false }; });
  await w.restart(() => ({ hang: true })); await w.step(); const [call] = w.runner.calls;
  assert.equal(w.runner.calls.length, 1); assert.equal(w.t().failures, 0); assert.equal(call.resume, false); assert.notEqual(call.sessionId, 'u'); assert.match(call.sessionId, /^[0-9a-f-]{36}$/); assert.equal(call.step, 'plan');
});
test('a session that was live is resumed', async () => {
  const w = await world({ script: () => ({ hang: true }) }); await w.go(); const was = w.t().sessions.senior; assert.equal(was.live, true);
  await w.restart(() => ({ hang: true })); await w.step(); assert.equal(w.runner.calls[0].resume, true); assert.equal(w.runner.calls[0].sessionId, was.id);
});
test('a seat chat that was running at the stop is stopped and its message waits again', async () => {
  const id = `c1-${process.pid}`; const p = spawn('sleep', ['30'], { env: { PATH: '/usr/bin:/bin', COMPANY_ATTEMPT: id }, stdio: 'ignore' }); await sleep(100);
  const w = await world({ raw: true }); await w.store.update((st) => { st.attempts[id] = { kind: 'chat', bot: 'junior-3', ticket: null, messages: ['m1'], startedAt: 1 }; st.chat = [{ id: 'm1', to: 'junior-3', ticket: null, text: 'hi', state: 'sent', attempt: id }]; });
  await w.d.recover(); assert.equal(await ended(p), true); assert.equal(w.store.get().chat.find((m) => m.id === 'm1').state, 'waiting'); assert.deepEqual(w.store.get().attempts, {});
});
test('nothing is admitted before recovery has finished', async () => {
  const w = await world({ raw: true }); assert.equal(w.d.ready(), false); await w.d.queue(target('t1')); await w.step(); assert.equal(w.runner.calls.length, 0); assert.equal(w.cu.prompts.length, 0); assert.equal(w.t().team, null);
  assert.equal((await w.clickup.me()).busy, true); await w.d.recover(); assert.equal(w.d.ready(), true); await w.step(); assert.ok(w.runner.calls.length + w.cu.prompts.length > 0);
});
test('a stop after the commit and before the result was applied does not commit or run the step again', async () => {
  const w = await world({ script: plays({ implement: ['hang'] }) }); await w.go(); const t = w.t(); const a = t.turn.attempt; assert.equal(t.turn.step, 'implement');
  fs.writeFileSync(path.join(t.worktree, 'b.txt'), 'b\n'); git(t.worktree, 'add', 'b.txt'); git(t.worktree, 'commit', '-q', '-m', 'feat: the commit the Dispatcher made'); leave({ cwd: t.worktree, ticket: 't1', step: 'implement', attempt: a }, { noProof: true });
  await w.store.update((st) => { st.attempts[a].receipt = { ok: true, result: 'done', error: null, costUsd: null, spoke: true }; });
  await w.restart(plays({ 'review-code': ['hang'] })); await w.drain();
  assert.equal(w.t().step, 'review-code'); assert.equal(git(t.worktree, 'rev-list', '--count', `${t.turn.headAtStart}..HEAD`), '1'); assert.deepEqual(w.runner.calls.map((c) => c.bot.id), ['senior-1']);
});
test('a stop after the status moved does not move it again, and recovery itself calls nothing', async () => {
  const w = await world({ script: plays({ 'double-check': [{ after: async () => { w.slot = await w.admission.admit({ kind: 'clickup' }); } }] }) }); await w.go();
  assert.equal(w.t().stage, 'finish'); assert.equal(w.t().pending.what, 'the move to dev review'); w.cu.tasks.t1.status = 'dev review'; const reads = w.cu.reads.length; const muts = w.cu.mutations.length;
  await w.restart(plays(), { raw: true }); await w.d.recover(); assert.equal(w.cu.reads.length, reads); assert.equal(w.cu.mutations.length, muts);
  await w.drain(); assert.equal(w.t().stage, 'built'); assert.equal(w.cu.reads.length, reads + 1); assert.equal(w.cu.mutations.length, muts);
});
test('a leftover turn is stopped by its attempt, and its child too', async () => {
  const id = `x-${process.pid}`; const p = spawn('sh', ['-c', 'sleep 30 & wait'], { env: { PATH: '/usr/bin:/bin', COMPANY_ATTEMPT: id }, stdio: 'ignore' }); await sleep(150);
  const w = await world({ raw: true }); await w.store.update((st) => { st.tickets.t1 = { id: 't1', code: 'OE-1', team: 1, stage: 'steps', step: 'plan', turn: { attempt: id, step: 'plan', bot: 'senior-1' }, repo: 'oxygenrx-frontend', waiting: { jb: true } }; st.attempts[id] = { kind: 'turn', bot: 'senior-1', ticket: 't1', messages: [], startedAt: 1 }; });
  assert.equal(findAttempt(id).length, 2); await w.d.recover(); assert.equal(await ended(p), true); assert.deepEqual(findAttempt(id), []); assert.equal(w.t().turn, null); assert.deepEqual(w.store.get().attempts, {});
});
test('a process that only shares a recorded pid is left alone', async () => {
  const other = spawn('sleep', ['30'], { stdio: 'ignore' }); const w = await world({ raw: true }); const id = `y-${process.pid}`;
  await w.store.update((st) => { st.tickets.t1 = { id: 't1', code: 'OE-1', team: 1, stage: 'steps', step: 'plan', turn: { attempt: id, step: 'plan', bot: 'senior-1', pid: other.pid }, repo: 'oxygenrx-frontend', waiting: { jb: true } }; st.attempts[id] = { kind: 'turn', bot: 'senior-1', ticket: 't1', messages: [], startedAt: 1, pid: other.pid }; });
  await w.d.recover(); assert.equal(alive(other.pid), true); other.kill();
});
test('a Codex turn with no session recorded starts a fresh conversation, and so does its check of something else', async () => {
  const w = await world(); await w.go(); const taqa = w.runner.calls.filter((c) => c.bot.id === 'taqa-1');
  assert.deepEqual([taqa[0].resume, taqa[0].sessionId], [false, null]); assert.deepEqual([taqa[1].step, taqa[1].resume, taqa[1].sessionId], ['double-check', false, null]);
  const senior = w.runner.calls.filter((c) => c.bot.id === 'senior-1'); assert.equal(senior[0].resume, false); assert.equal(senior[1].resume, true); assert.equal(senior[1].sessionId, senior[0].sessionId);
});
test('hold stops the turn and waits at the door', async () => {
  const w = await world({ script: () => ({ hang: true }) }); await w.go(); const before = w.runner.calls.length; assert.equal(w.runner.alive('t1'), 1);
  const r = await w.d.hold('t1', HOLD); assert.equal(r.ok, true); assert.equal(w.runner.alive('t1'), 0); assert.ok(w.t().waiting.door); assert.equal(w.t().waiting.hold, 'taken-away'); await w.drain(); assert.equal(w.runner.calls.length, before);
  assert.equal(w.t().failures, 0); assert.equal(w.t().turn, null); assert.deepEqual(w.store.get().attempts, {}); assert.equal(open(w.store.get())[0].question, 'Reassigned in ClickUp');
});
test('a hold that JB lets go carries on from the same step, and one he drops frees the team', async () => {
  const w = await world({ script: plays({ plan: ['hang'] }) }); await w.go(); await w.d.hold('t1', HOLD); await answer(w.store, w.t().waiting.door, { choice: 'Carry on with it' }); await w.drain(); assert.equal(w.t().stage, 'built'); assert.equal(w.runner.calls.filter((c) => c.step === 'plan').length, 2);
  const v = await world({ script: () => ({ hang: true }) }); await v.go(); await v.d.hold('t1', HOLD); await answer(v.store, v.t().waiting.door, { choice: 'Drop it' }); await v.drain(); assert.equal(v.t().stage, 'dropped'); assert.equal(v.t().team, null);
});
test('hold on a ticket the company does not have changes nothing', async () => { const w = await world(); assert.equal((await w.d.hold('nope', HOLD)).ok, false); assert.equal(w.store.get().tickets.nope, undefined); assert.equal(open(w.store.get()).length, 0); });
test('a tick and a finishing turn during a hold start nothing', async () => {
  const w = await world({ script: () => ({ hang: true }), deps: { stopAttempt: async () => { await sleep(200); return 0; } } }); await w.go(); const before = w.runner.calls.length;
  const h = w.d.hold('t1', HOLD); w.runner.finish(); await Promise.all([w.d.tick(), w.d.tick(), h]); await w.drain(); assert.equal(w.runner.calls.length, before); assert.ok(w.t().waiting.hold);
});
test('a check that wrote its verdict and was cut off before it ended is run again', async () => {
  const w = await world({ script: plays({ 'double-check': ['hang'] }) }); await w.go(); const t = w.t(); assert.equal(t.turn.step, 'double-check');
  leave({ cwd: t.worktree, ticket: 't1', step: 'double-check', attempt: t.turn.attempt });
  await w.restart(plays({ 'double-check': ['hang'] })); await w.drain(); assert.deepEqual(w.runner.calls.map((c) => c.bot.id), ['taqa-1']); assert.notEqual(w.t().stage, 'built'); assert.equal(w.t().attempts.check, undefined); assert.equal(w.t().failures, 0);
});
test('a blocked turn that left a diff and a commit message is not committed', async () => {
  const w = await world({ script: plays({ implement: [{ result: 'blocked', question: 'Which colour?' }], 'answer-junior': ['hang'] }) }); await w.go(); const t = w.t();
  assert.equal(git(t.worktree, 'rev-parse', 'HEAD'), t.base); assert.match(git(t.worktree, 'status', '--porcelain'), /implement-/); assert.equal(t.step, 'answer-junior'); assert.equal(t.returnTo, 'implement');
  assert.ok(w.runner.calls.at(-1).prompt.includes('Which colour?')); assert.equal(w.runner.calls.at(-1).bot.id, 'senior-1'); assert.equal(open(w.store.get()).length, 0);
});
test('a Junior that asked goes back to its step with its Senior\'s answer', async () => {
  const w = await world({ script: plays({ implement: [{ result: 'blocked', question: 'Which colour?' }] }) }); await w.go(); const again = w.runner.calls.filter((c) => c.step === 'implement')[1];
  assert.equal(w.t().stage, 'built'); assert.ok(again.prompt.includes('answers.md')); assert.equal(again.resume, true);
});
test('a hold after the reservation and before the spawn leaves nothing running', async () => {
  const w = await world({ script: () => ({ hang: true }) }); let held; w.runner.onSpawn(() => { held ??= w.d.hold('t1', HOLD); }); await w.d.queue(target('t1'));
  for (let i = 0; i < 10 && !held; i++) await w.d.tick(); await held;
  assert.equal(w.runner.alive('t1'), 0); assert.ok(w.t().waiting.hold); assert.equal(Object.values(w.store.get().attempts).filter((a) => a.ticket === 't1').length, 0); await w.drain(); assert.equal(w.runner.alive('t1'), 0); assert.equal(w.runner.calls.length, 1);
});
test('a hold while the status write is under way makes no write', async () => {
  const w = await world({ script: plays({ 'double-check': [{ after: () => { w.cu.afterRead = () => { w.h = w.d.hold('t1', HOLD); }; } }] }) }); await w.go(); await w.h;
  assert.deepEqual(w.moves(), [['t1', 'in progress']]); assert.equal(w.t().stage, 'finish'); assert.ok(w.t().waiting.hold); assert.deepEqual(open(w.store.get()).map((i) => i.kind), ['taken-away']);
});
const INSTALL = { files: { 'package.json': '{"name":"scratch"}\n' }, repo: { setup: { depFiles: ['package.json'], install: ['node', 'install.mjs'] } } };
test('a stop in the middle of Setup runs Setup again and the ticket does not go on with a half copy', async () => {
  const install = (argv, o) => { fs.mkdirSync(path.join(o.cwd, 'node_modules'), { recursive: true }); fs.writeFileSync(path.join(o.cwd, 'node_modules', 'ok'), '1'); return Promise.resolve({ code: 0, signal: null, out: '' }); };
  const w = await world({ ...INSTALL, script: () => ({ hang: true }), deps: { sandboxed: install } }); await w.go(); const wt = w.t().worktree; assert.ok(fs.existsSync(path.join(wt, 'node_modules', 'ok')));
  // As a Dispatcher killed in the middle of the copy leaves it: half a copy, no record, the ticket still in Setup.
  fs.rmSync(path.join(wt, 'node_modules'), { recursive: true }); const staging = path.join(wt, '.superpowers', 'company', 'node_modules.staging'); fs.mkdirSync(staging, { recursive: true }); fs.writeFileSync(path.join(staging, 'half'), '1');
  w.cu.tasks.t1.status = 'selected for development'; const muts = w.cu.mutations.length;
  await w.store.update((st) => { const t = st.tickets.t1; st.attempts = { s1: { kind: 'setup', bot: null, ticket: 't1', messages: [], startedAt: 1 } }; Object.assign(t, { stage: 'setup', step: null, turn: null }); delete st.worktrees[wt]; });
  let okAtMove = null; w.cu.onMutation = () => { okAtMove ??= fs.existsSync(path.join(wt, 'node_modules', 'ok')); };
  await w.restart(() => ({ hang: true })); await w.drain();
  assert.equal(okAtMove, true); assert.equal(fs.existsSync(staging), false); assert.equal(w.cu.mutations.length, muts + 1); assert.deepEqual(w.runner.calls.map((c) => c.step), ['plan']); assert.equal(w.store.get().attempts.s1, undefined);
});
test('a hold during Setup stops the install', async () => {
  let child = null; const hangs = (argv, o) => new Promise((res) => { child = spawn('sleep', ['30'], { env: { PATH: '/usr/bin:/bin', COMPANY_ATTEMPT: o.env.COMPANY_ATTEMPT }, stdio: 'ignore' }); child.on('close', (c, sig) => res({ code: c ?? 1, signal: sig, out: '' })); });
  const w = await world({ ...INSTALL, deps: { sandboxed: hangs } }); await w.d.queue(target('t1')); let ticking;
  for (let i = 0; i < 20 && !child; i++) { ticking = w.d.tick(); await Promise.race([ticking, sleep(150)]); }
  assert.ok(child, 'the install was started'); assert.ok(Object.values(w.store.get().attempts).some((a) => a.kind === 'setup' && a.ticket === 't1'));
  await w.d.hold('t1', HOLD); await ticking; assert.equal(await ended(child), true); assert.deepEqual(w.moves(), []); assert.ok(w.t().waiting.hold); assert.deepEqual(w.store.get().attempts, {}); assert.equal(w.runner.calls.length, 0);
});
test('a poll in the ClickUp slot at Setup leaves the ticket pending, not at the door', async () => {
  const w = await world(); const slot = await w.admission.admit({ kind: 'clickup' }); await w.d.queue(target('t1')); await w.step(); assert.ok(w.t().pending); assert.match(w.t().pending.why, /ClickUp run is already going/); assert.equal(open(w.store.get()).length, 0);
  slot.release(); await w.drain(); assert.deepEqual(w.moves()[0], ['t1', 'in progress']); assert.equal(w.t().stage, 'built'); assert.equal(w.t().pending, null);
});
test('a poll in the ClickUp slot at the finish leaves the ticket pending, not at the door', async () => {
  const w = await world({ script: plays({ 'double-check': [{ after: async () => { w.slot = await w.admission.admit({ kind: 'clickup' }); } }] }) }); await w.go();
  assert.equal(w.t().stage, 'finish'); assert.match(w.t().pending.why, /ClickUp run is already going/); assert.equal(open(w.store.get()).length, 0); assert.equal(w.t().team, 1); w.slot.release(); await w.drain(); assert.equal(w.t().stage, 'built');
});
test('a ticket reassigned while it waited in the queue is not set up', async () => {
  const w = await world({ clickup: { assignees: { t1: ['someone-else'] } } }); await w.go(); const item = open(w.store.get())[0];
  assert.match(item.question, /no longer JB's/); assert.equal(item.blocking, true); assert.equal(w.t().worktree, null); assert.deepEqual(w.moves(), []); assert.equal(w.runner.calls.length, 0); assert.equal(fs.existsSync(path.join(w.r.root, 'worktrees')), false);
});
test('an answered question resumes the same step with the answer', async () => {
  const w = await world({ script: plays({ plan: [{ result: 'blocked', question: 'Blue or green?', noProof: true }] }) }); await w.go(); const item = open(w.store.get())[0];
  assert.equal(item.kind, 'question'); assert.match(item.question, /Blue or green\?/); assert.equal(item.bot, 'senior-1'); assert.equal(w.runner.calls.length, 1);
  await answer(w.store, item.id, { text: 'Use the blue one' }); await w.drain(); const next = w.runner.calls[1];
  assert.equal(next.step, 'plan'); assert.ok(next.prompt.includes('Use the blue one')); assert.equal(next.resume, true); assert.equal(w.t().stage, 'built'); const other = w.runner.calls[2].prompt; assert.ok(!other.includes('<jb-answer>')); assert.equal(other.split('Use the blue one').length, 2, 'the answer is for that step, and the next bot is told once what JB said');
});
// "opus" is a name of the CLI for the newest Opus it knows. Which model that is, only a real turn says: its first
// line names it. The company writes that down, so that the office can say it beside the choice.
test('the model a turn really ran as is written down beside the name it was asked for', async () => {
  const w = await world({ script: plays({ plan: [{ events: [{ kind: 'session', model: 'claude-opus-5-6' }] }] }) });
  await w.store.update((st) => { st.bots['senior-1'] = { model: 'opus' }; }); await w.go();
  assert.deepEqual(w.store.get().ranAs, { 'claude:opus': 'claude-opus-5-6' });
});
test('a turn that was asked for no model, or for a full name, teaches nothing', async () => {
  const w = await world({ script: plays({ plan: [{ events: [{ kind: 'session', model: 'claude-fable-5-2' }] }] }) }); await w.go();
  assert.equal(w.store.get().ranAs, undefined, 'no model was asked for');
  const v = await world({ script: plays({ plan: [{ events: [{ kind: 'session', model: 'claude-opus-5-6' }] }] }) });
  await v.store.update((st) => { st.bots['senior-1'] = { model: 'claude-opus-5-6' }; }); await v.go();
  assert.equal(v.store.get().ranAs, undefined, 'the name asked for is the name it ran as');
});
test('settings reach the run', async () => { const w = await world(); await w.store.update((st) => { st.bots['junior-1'] = { model: 'haiku', effort: 'low' }; }); await w.go(); const j = w.runner.calls.find((c) => c.bot.id === 'junior-1'); assert.deepEqual([j.model, j.effort], ['haiku', 'low']); assert.deepEqual([w.runner.calls[0].model, w.runner.calls[0].effort], [null, null]); });
test('the plan review that does not agree three times goes to JB, and his word goes to the Senior', async () => {
  const no = { verdict: 'CHANGES' }; const w = await world({ script: plays({ 'review-plan': [no, no, no] }) }); await w.go(); const item = open(w.store.get())[0];
  assert.equal(item.kind, 'deadlock'); assert.equal(w.runner.calls.filter((c) => c.step === 'review-plan').length, 3); await answer(w.store, item.id, { text: 'Keep the first approach.' }); await w.drain();
  const revise = w.runner.calls.filter((c) => c.step === 'revise-plan').at(-1); assert.ok(revise.prompt.includes('Keep the first approach.')); assert.equal(w.t().stage, 'built');
});
test('corrections go to the Junior once, then the Senior takes over', async () => {
  const no = { verdict: 'corrections' }; const w = await world({ script: plays({ 'review-code': [no, no] }) }); await w.go();
  assert.deepEqual(w.runner.calls.map((c) => c.step), ['plan', 'review-plan', 'implement', 'review-code', 'correct', 'review-code', 'takeover', 'double-check']); assert.equal(w.t().stage, 'built'); assert.equal(git(w.t().worktree, 'rev-list', '--count', `${w.t().base}..HEAD`), '3');
});
test('issues from the double check are fixed, reviewed again and checked again', async () => {
  const w = await world({ script: plays({ 'double-check': [{ verdict: 'issues' }] }) }); await w.go();
  assert.deepEqual(w.runner.calls.map((c) => c.step), ['plan', 'review-plan', 'implement', 'review-code', 'double-check', 'fix-instructions', 'fix', 'review-code', 'double-check']); assert.equal(w.t().stage, 'built');
});
test('a built ticket that QA failed comes back before the queue, with QA\'s words', async () => {
  const w = await world(); await w.go(); assert.equal(w.t().stage, 'built'); const first = w.runner.calls.length; w.cu.tasks.t1.status = 'qa failed';
  await w.d.queue(target('t2')); assert.deepEqual(await w.d.rework('t1', 'The total is wrong on mobile.'), { ok: true }); assert.equal((await w.d.rework('t3', 'x')).ok, false);
  await w.step(); assert.equal(w.t('t1').team, 1); assert.equal(w.t('t2').team, 2); await w.drain();
  const plan = w.runner.calls.slice(first).find((c) => c.ticket === 't1' && c.step === 'plan'); assert.ok(plan.prompt.includes('The total is wrong on mobile.')); assert.equal(plan.resume, true);
  assert.deepEqual(w.moves().filter(([id]) => id === 't1'), [['t1', 'in progress'], ['t1', 'dev review'], ['t1', 'in progress'], ['t1', 'dev review']]); assert.equal(w.t('t1').stage, 'built'); assert.equal(w.t('t1').worktree, plan.cwd);
});
test('a Senior that changes the code while reviewing sends it to review again, and a Junior\'s unfinished work is not the Senior\'s change', async () => {
  const edits = (o) => { fs.appendFileSync(path.join(o.cwd, 'README.md'), 'edited by the reviewer\n'); };
  const w = await world({ script: plays({ 'review-code': [{ after: edits }, 'hang'] }) }); await w.go();
  assert.deepEqual(w.runner.calls.map((c) => c.step), ['plan', 'review-plan', 'implement', 'review-code', 'review-code']); assert.match(git(w.t().worktree, 'log', '--format=%s', '-1'), /changes made during the review-code step of OE-1/); assert.equal(w.t().attempts.review, undefined);
});
test('a ticket can be taken out of the queue only while it waits there', async () => {
  const w = await world({ script: () => ({ hang: true }) }); for (const id of ['t1', 't2', 't3', 't4']) await w.d.queue(target(id)); await w.drain();
  assert.equal((await w.d.unqueue('t1')).ok, false); assert.deepEqual(await w.d.unqueue('t4'), { ok: true }); assert.equal(w.t('t4'), undefined); assert.equal((await w.d.queue(target('t1'))).ok, false); assert.equal((await w.d.queue({ ...target('t4'), repo: 'nope' })).ok, false);
});
test('the office hears what a bot does, and can reach its turn', async () => {
  const w = await world({ script: (o) => ({ hang: true, events: [{ kind: 'think', text: '' }, { kind: 'act', tool: 'Read', summary: 'hello.mjs' }, { kind: 'say', text: `working on ${o.step}` }] }) }); const heard = []; w.d.on((e) => heard.push(e)); await w.go();
  const feed = w.d.feedOf('senior-1'); assert.equal(feed.say, 'working on plan'); assert.deepEqual(feed.acts.map((a) => a.summary), ['hello.mjs']); assert.equal(feed.ticket, 't1'); assert.equal(feed.step, 'plan');
  assert.ok(heard.some((e) => e.type === 'turn' && e.bot === 'senior-1' && e.event.kind === 'say')); assert.equal(w.d.turnOf('senior-1').send('hello'), true); assert.equal(w.d.turnOf('junior-1'), null);
});
test('replace puts a ticket where its facts say it stands', async () => {
  const w = await world({ script: plays({ 'review-code': ['hang'] }) }); await w.go(); await w.d.hold('t1', HOLD); const t = w.t(); fs.writeFileSync(path.join(t.worktree, 'by-hand.txt'), 'jb\n');
  const r = await w.d.replace('t1'); assert.deepEqual(r, { ok: true, step: 'review-code' }); assert.equal(git(t.worktree, 'status', '--porcelain'), ''); assert.match(git(t.worktree, 'log', '--format=%s', '-1'), /changes made by hand on OE-1/); assert.equal(w.t().step, 'review-code');
});

// What a bot is coding (Task 23): the feed shows only changes that happened.
const editOf = (w, file, id = 'tu1', more = {}) => ({ kind: 'code', id, file: path.join(w.t().worktree, file), change: 'edit', removed: 'old line', added: 'new line', ...more });
const okOf = (id = 'tu1', ok = true) => ({ kind: 'result', id, ok });
// The Junior's implement turn plays `before`, hangs, plays `after`, and ends. `w` is known to the events through a box.
async function coding(before, after = []) {
  const box = {}; const seen = [];
  const w = await world({ script: plays({ implement: [{ events: before.map((e) => (typeof e === 'function' ? (o) => e(box.w, o) : e)), hang: true, afterHang: after.map((e) => (typeof e === 'function' ? (o) => e(box.w, o) : e)) }] }) });
  box.w = w; w.d.on((e) => seen.push(e)); await w.go(); assert.equal(w.t().step, 'implement');
  return { w, seen, feed: () => w.d.feedOf('junior-1'), finish: async () => { w.runner.finish(); await w.drain(); } };
}
// When the made-up Junior's turn ends, the rig writes its "work" (implement-<attempt>.txt) with no edit event, so the
// look at the end of the turn rightly lists that file as changed by a command. These tests are about the others.
const own = (edits) => edits.filter((e) => !/^implement-att-/.test(e.file));
test('work a turn leaves with no edit to show for it is listed when the turn ends', async () => { const c = await coding([]); assert.deepEqual(c.feed().edits, []); await c.finish(); assert.deepEqual(c.feed().edits.map((e) => [/^implement-att-/.test(e.file), e.change]), [[true, 'command']]); });
test('an edit is shown only after its result came back ok, and the ticket code stays where it was', async () => {
  const c = await coding([(w) => editOf(w, 'src/a.ts')], [okOf()]); assert.deepEqual(c.feed().edits, []); assert.equal(c.feed().code, 'OE-1'); assert.equal(c.seen.filter((e) => e.type === 'edit').length, 0);
  await c.finish(); const [edit] = own(c.feed().edits); assert.deepEqual({ ...edit, at: 0 }, { file: 'src/a.ts', change: 'edit', removed: 'old line', added: 'new line', at: 0 }); assert.equal(typeof edit.at, 'number'); assert.equal(c.feed().code, 'OE-1');
  const sent = c.seen.filter((e) => e.type === 'edit' && own([e.edit]).length); assert.equal(sent.length, 1); assert.deepEqual([sent[0].bot, sent[0].ticket, sent[0].edit.file], ['junior-1', 't1', 'src/a.ts']); assert.ok(sent[0].attempt);
});
test('an edit whose result is an error is never shown', async () => { const c = await coding([(w) => editOf(w, 'src/a.ts'), okOf('tu1', false)]); await c.finish(); assert.deepEqual(own(c.feed().edits), []); assert.equal(c.seen.filter((e) => e.type === 'edit' && own([e.edit]).length).length, 0); });
test('a refused edit is never shown, even if a result for it comes later', async () => { const c = await coding([(w) => editOf(w, 'src/a.ts'), { kind: 'refused', tool: 'Edit', summary: 'a.ts', id: 'tu1' }, okOf()]); await c.finish(); assert.deepEqual(own(c.feed().edits), []); });
test('each call of a turn says how it ended, and the one that still runs says nothing yet', async () => {
  const act = (id, tool, summary) => ({ kind: 'act', id, tool, summary });
  const c = await coding([act('c1', 'Bash', 'npm test'), okOf('c1', false), act('c2', 'Read', 'a.ts'), { kind: 'refused', tool: 'Read', summary: 'a.ts', id: 'c2' }, { kind: 'act', tool: 'Bash', summary: 'no id' }, act('c3', 'Bash', 'npm run build')], [okOf('c3')]);
  const [one, two, bare, three] = c.feed().acts; assert.deepEqual([one.summary, two.summary, bare.summary, three.summary], ['npm test', 'a.ts', 'no id', 'npm run build']);
  assert.equal(typeof one.took, 'number'); assert.ok(one.took >= 0); assert.equal(one.ok, false); assert.equal(two.ok, false); assert.equal(typeof two.took, 'number'); // a failed command, a refused call
  assert.ok(!('took' in bare) && !('ok' in bare)); assert.ok(!('took' in three)); // a call with no id is never closed; the newest one still runs
  await c.finish(); const last = c.feed().acts[3]; assert.equal(last.ok, true); assert.equal(typeof last.took, 'number');
});
test('what an edit would write stays inside the Dispatcher until it is done', async () => {
  const c = await coding([(w) => editOf(w, 'src/a.ts', 'tu1', { added: 'SECRET-PENDING-TEXT' })], [okOf()]); assert.ok(!JSON.stringify(c.seen).includes('SECRET-PENDING-TEXT')); assert.ok(!JSON.stringify(c.feed()).includes('SECRET-PENDING-TEXT'));
  await c.finish(); const holding = c.seen.filter((e) => JSON.stringify(e).includes('SECRET-PENDING-TEXT')); assert.deepEqual(holding.map((e) => e.type), ['edit']); assert.equal(c.seen.filter((e) => e.type === 'turn' && ['code', 'result'].includes(e.event.kind)).length, 0);
});
test('a Codex change that arrives as applied is shown at once', async () => { const c = await coding([{ kind: 'code', id: 'i1', file: 'src/a.ts', change: 'update', applied: true }]); assert.deepEqual(c.feed().edits.map((e) => [e.file, e.change, e.added ?? null]), [['src/a.ts', 'update', null]]); await c.finish(); });
test('a file a command changed is listed by its name, with no text', async () => {
  const write = (w) => { fs.writeFileSync(path.join(w.t().worktree, 'gen.txt'), 'made by a command\n'); };
  const c = await coding([write, { kind: 'act', tool: 'Bash', summary: 'ran a generator', id: 'b1' }, okOf('b1')]); assert.deepEqual(c.feed().edits.map((e) => [e.file, e.change, e.added ?? null]), [['gen.txt', 'command', null]]); assert.equal(c.seen.filter((e) => e.type === 'edit')[0].edit.file, 'gen.txt');
  await c.finish(); assert.equal(c.feed().edits.filter((e) => e.file === 'gen.txt').length, 1, 'the look at the end of the turn does not list it again');
});
test('a file that was already changed when the turn started is not listed, and a failed command is not looked at', async () => {
  const w = await world({ script: plays({ plan: [{ after: (o) => { fs.writeFileSync(path.join(o.cwd, 'left-by-the-senior.txt'), 'x\n'); } }], implement: [{ events: [{ kind: 'act', tool: 'Bash', summary: 'x', id: 'b1' }, okOf('b1')], hang: true }] }) }); await w.go();
  assert.equal(w.t().step, 'implement'); assert.deepEqual(w.d.feedOf('junior-1').edits, []);
  const c = await coding([(x) => { fs.writeFileSync(path.join(x.t().worktree, 'gen.txt'), 'x\n'); }, { kind: 'act', tool: 'Bash', summary: 'x', id: 'b1' }, okOf('b1', false)]); assert.deepEqual(c.feed().edits, []); await c.finish(); assert.deepEqual(own(c.feed().edits).map((e) => e.file), ['gen.txt'], 'the end of the turn still finds it');
});
test('a file changed by an edit that was shown is not listed a second time as a command\'s', async () => {
  const c = await coding([(w) => editOf(w, 'src/a.ts'), (w) => { fs.mkdirSync(path.join(w.t().worktree, 'src'), { recursive: true }); fs.writeFileSync(path.join(w.t().worktree, 'src/a.ts'), 'new line\n'); }, okOf(), { kind: 'act', tool: 'Bash', summary: 'ran tests', id: 'b1' }, okOf('b1')]);
  assert.deepEqual(c.feed().edits.map((e) => [e.file, e.change]), [['src/a.ts', 'edit']]); await c.finish(); assert.deepEqual(own(c.feed().edits).map((e) => [e.file, e.change]), [['src/a.ts', 'edit']]);
});
test('the feed keeps the last five, with paths inside the worktree made relative', async () => {
  const before = []; for (let i = 1; i <= 6; i++) before.push((w) => editOf(w, `src/f${i}.ts`, `t${i}`), okOf(`t${i}`)); before.push({ kind: 'code', id: 'out', file: '/etc/passwd', change: 'write', added: 'x' }, okOf('out'));
  const c = await coding(before); assert.deepEqual(c.feed().edits.map((e) => e.file), ['src/f3.ts', 'src/f4.ts', 'src/f5.ts', 'src/f6.ts', 'passwd']); await c.finish();
});
// A ticket that was queued before the company knew what its repository lacks: it keeps waiting, with the reason, and
// takes no team. It starts by itself once nothing is missing.
test('a queued ticket of a repository that lacks something waits and takes no team', async () => {
  let stops = ['pnpm is on no path of a bot (name its folder)'];
  const w = await world({ deps: { blockers: () => stops } });
  assert.deepEqual(await w.d.queue(target('t1')), { ok: true }); await w.drain();
  assert.equal(w.t().team, null); assert.equal(w.t().stage, 'queued'); assert.match(w.t().why, /cannot work on it yet: pnpm is on no path/); assert.equal(w.runner.calls.length, 0);
  stops = []; await w.drain();
  assert.equal(w.t().stage, 'built'); assert.equal(w.t().why, null); assert.ok(w.runner.calls.length > 0); // the whole play ran, and its team is free again
});
// A message an earlier version of the company took for the PR checker and never delivered: it is closed as not
// delivered, and no turn starts for a bot that cannot be written to yet.
test('a message kept for a bot that cannot be written to yet starts no turn', async () => {
  const w = await world();
  await w.store.update((st) => { st.chat = [...(st.chat ?? []), { id: 'old1', to: 'pr-checker', role: 'jb', ticket: null, text: 'hi', at: 1, state: 'waiting', attempt: null, tries: 0 }]; });
  await w.drain();
  assert.equal(w.runner.calls.length, 0); assert.equal(w.store.get().chat.find((m) => m.id === 'old1').state, 'failed');
  assert.deepEqual(await w.d.seat('pr-checker'), { ok: false, why: 'pr-checker starts its work in phase 4: it cannot be written to yet' });
});
test('a seat chat shows an edit of its own and takes no look at a project', async () => {
  const w = await world({ script: () => ({ events: [{ kind: 'code', id: 'tu1', file: '/somewhere/else/notes.md', change: 'write', added: 'x' }, okOf(), { kind: 'act', tool: 'Bash', summary: 'x', id: 'b1' }, okOf('b1')] }) });
  const { say } = await import('../src/chat.mjs'); await say(w.d, w.store, { bot: 'junior-3', text: 'hi' }); await w.drain(); assert.deepEqual(w.d.feedOf('junior-3').edits.map((e) => [e.file, e.change]), [['notes.md', 'write']]);
});

// ---------- what ClickUp holds about a ticket, saved in its worktree ----------

const snapDir = (w, id = 't1') => path.join(w.t(id).worktree, '.superpowers', 'company', w.t(id).code, 'clickup');
const NAMED = /`\.superpowers\/company\/OE-1\/clickup\/`/;
const ASKS = { plan: [{ result: 'blocked', question: 'Blue or green?', noProof: true }] };
const GUIDE = { attachments: { t1: [{ id: 'a1.md', title: 'guide.md', extension: 'md', size: 30 }] } };
// Notes, each time a snapshot is staged, which turns had been started by then.
const staged = (w) => { const at = []; w.ctx.onStage = () => { at.push(w.runner.calls.map((c) => c.step).join(',')); }; return at; };
const holdsNow = async (w, what) => { for (let i = 0; i < 200 && !w.t().waiting?.[what]; i++) await sleep(5); };

test('what ClickUp holds about a ticket is saved once before its first turn, and the briefs name the folder', async () => {
  const w = await world(); const at = staged(w); await w.go(); const t = w.t();
  assert.deepEqual(at, ['']); assert.deepEqual([w.ctx.calls.gather, w.ctx.calls.stage, w.ctx.calls.publish], [1, 1, 1]);
  assert.equal(t.context.ok, true); assert.equal(t.context.for, 'setup'); assert.equal(t.contextDue, null); assert.equal(t.contextSwap ?? null, null);
  assert.ok(fs.statSync(path.join(snapDir(w), 'README.md')).isFile()); assert.equal(git(t.worktree, 'status', '--porcelain'), ''); // git does not see it
  const plan = w.runner.calls[0].prompt; assert.match(plan, NAMED); assert.match(plan, /Read `README\.md` there first/); assert.match(plan, /You cannot reach ClickUp/); assert.ok(plan.indexOf('</ticket>') < plan.search(NAMED));
  const junior = w.runner.calls[2]; assert.equal(junior.bot.id, 'junior-1'); assert.match(junior.prompt, NAMED); assert.match(junior.prompt, /The guides, prototypes and backend notes of this ticket are in/); assert.doesNotMatch(junior.prompt, /You cannot reach ClickUp/);
  for (const c of w.runner.calls) assert.match(c.prompt, NAMED, c.step);
});
test('a ticket whose ClickUp cannot be read goes on with no snapshot, and the read is tried once, also over a restart', async () => {
  const w = await world(); w.cu.breaks = () => true; await w.go();
  assert.equal(w.t().stage, 'built'); assert.deepEqual([w.t().context.ok, w.t().context.for, w.t().context.why], [false, 'setup', 'the ClickUp run failed']); assert.equal(w.cu.guarded.length, 1); assert.equal(w.ctx.calls.publish, 0);
  assert.equal(fs.existsSync(snapDir(w)), false); for (const c of w.runner.calls) assert.doesNotMatch(c.prompt, NAMED);
  const v = await world({ script: plays({ plan: ['hang'] }) }); v.cu.breaks = () => true; await v.go(); assert.equal(v.runner.calls.length, 1); assert.equal(v.t().context.ok, false);
  await v.restart(plays()); await v.drain(); assert.equal(v.t().stage, 'built'); assert.equal(v.cu.guarded.length, 1); assert.equal(v.ctx.calls.gather, 0);
});
test('no room for the reads of a snapshot leaves the ticket in Setup with nothing started, and it is made before the first turn when there is room', async () => {
  const w = await world(); const at = staged(w); w.ctx.busy = 'the PC has no room for a ClickUp run'; await w.d.queue(target('t1')); await w.step(); await w.step();
  assert.equal(w.t().stage, 'setup'); assert.equal(w.t().pending.what, 'the ticket in ClickUp'); assert.match(w.t().pending.why, /no room/); assert.equal(w.t().contextDue, 'setup'); assert.equal(w.runner.calls.length, 0); assert.deepEqual(w.moves(), []); assert.equal(open(w.store.get()).length, 0);
  w.ctx.busy = null; await w.restart(); await w.drain();
  assert.equal(w.t().stage, 'built'); assert.equal(w.t().context.ok, true); assert.equal(w.t().pending, null); assert.deepEqual(at, ['']); assert.match(w.runner.calls[0].prompt, NAMED);
});
test('a Setup that waits at the status move and is run again makes the snapshot once', async () => {
  const w = await world(); const publish = w.context.publish; let slot = null;
  w.context.publish = (a) => { const r = publish(a); slot ??= w.admission.admit({ kind: 'clickup' }); return r; }; // the ClickUp slot is taken right after the snapshot is in place
  await w.d.queue(target('t1')); await w.step(); const runs = w.cu.guarded.length;
  assert.equal(w.t().stage, 'setup'); assert.match(w.t().pending.why, /ClickUp run is already going/); assert.equal(w.t().context.ok, true); assert.deepEqual(w.moves(), []);
  (await slot).release(); await w.drain();
  assert.equal(w.t().stage, 'built'); assert.deepEqual([w.ctx.calls.gather, w.ctx.calls.stage, w.ctx.calls.publish], [1, 1, 1]); assert.equal(w.cu.guarded.length, runs);
});
test('after JB answers a question the snapshot is made again before the bot goes on, however new the last one is', async () => {
  const w = await world({ script: plays(ASKS) }); const at = staged(w); await w.go(); const item = open(w.store.get())[0]; const first = w.t().context.at;
  assert.equal(w.ctx.calls.publish, 1); assert.equal(w.t().context.for, 'setup');
  w.cu.comments = [{ id: 'c2', comment_text: 'The guide: use the blue one from the mockup', user: { id: 9, username: 'QA' }, date: '2000' }];
  await answer(w.store, item.id, { text: 'See the comment I just added' }); await w.drain();
  assert.deepEqual(at, ['', 'plan']); assert.equal(w.ctx.calls.publish, 2); assert.equal(w.t().context.for, item.id); assert.equal(w.t().context.ok, true); assert.ok(w.t().context.at >= first); assert.equal(w.t().stage, 'built');
  const said = fs.readdirSync(snapDir(w), { recursive: true }).filter((f) => fs.statSync(path.join(snapDir(w), f)).isFile()).map((f) => fs.readFileSync(path.join(snapDir(w), f), 'utf8')).join('\n');
  assert.match(said, /use the blue one from the mockup/); assert.match(w.runner.calls[1].prompt, NAMED);
});
test('a message of JB\'s for the ticket waits for the snapshot that is owed', async () => {
  const w = await world({ script: plays(ASKS) }); const at = staged(w); await w.go(); const item = open(w.store.get())[0];
  await answer(w.store, item.id, { text: 'Blue' }); await say(w.d, w.store, { bot: 'senior-1', text: 'One more thing: keep it small.' }); await w.drain();
  assert.deepEqual(at, ['', 'plan']); assert.equal(w.runner.calls[1].step, 'chat'); assert.match(w.runner.calls[1].prompt, NAMED); assert.equal(w.t().stage, 'built');
});
test('a hold or a takeover while an attachment is downloaded leaves the worktree as it was, and the snapshot stays owed', async () => {
  for (const what of ['hold', 'jb']) {
    const w = await world({ clickup: GUIDE }); let stop = null;
    w.fetchAnswer = async () => { stop ??= what === 'hold' ? w.d.hold('t1', HOLD) : w.d.takeOver('t1'); await holdsNow(w, what); return new Response('# the guide\n'); };
    await w.d.queue(target('t1')); await w.drain(); assert.equal((await stop).ok, true, what);
    assert.equal(w.fetched.length, 1, what); assert.ok(w.t().waiting[what], what); assert.equal(w.ctx.calls.publish, 0, what); assert.equal(w.t().contextDue, 'setup', what); assert.equal(w.t().context ?? null, null, what);
    assert.equal(fs.existsSync(path.join(w.t().worktree, '.superpowers', 'company', 'OE-1', 'clickup')), false, what); assert.equal(w.runner.calls.length, 0, what); assert.deepEqual(w.moves(), [], what);
    const left = fs.existsSync(path.join(w.stateDir, 'context', 't1')) ? fs.readdirSync(path.join(w.stateDir, 'context', 't1')) : []; assert.deepEqual(left, [], what); // what was staged is gone
  }
});
test('a hold placed just before the ticket is read: the read carries the ticket\'s id, the gate refuses it, and no ClickUp run starts', async () => {
  const w = await world(); const asked = []; const start = w.admission.start; w.admission.start = (req, f) => { asked.push(req); return start.call(w.admission, req, f); };
  // The hold comes from outside the ticket's own work, as from the office: it is started here and not waited for.
  const tasks = w.clickup.tasks; let held = null; w.clickup.tasks = async (ids, forTicket) => { held ??= w.d.hold('t1', HOLD); await holdsNow(w, 'hold'); return tasks(ids, forTicket); };
  await w.d.queue(target('t1')); await w.drain(); assert.equal((await held).ok, true);
  assert.deepEqual(asked.at(-1), { kind: 'clickup', ticket: 't1' }); assert.equal(w.cu.guarded.length, 0); assert.equal(w.ctx.calls.gather, 0);
  assert.ok(w.t().waiting.hold); assert.equal(w.t().contextDue, 'setup'); assert.equal(w.runner.calls.length, 0);
  w.clickup.tasks = tasks; await answer(w.store, w.t().waiting.door, { choice: 'Carry on with it' }); await w.drain(); assert.equal(w.t().stage, 'built'); assert.equal(w.t().context.ok, true);
});
test('every read of one snapshot reaches the gate with the ticket\'s id', async () => {
  const w = await world({ statuses: { t1: 'selected for development', p1: 'in progress', b1: 'in progress' }, clickup: { ...GUIDE, parent: { t1: 'p1' }, links: { t1: ['b1'] },
    commentsData: (id) => (id === 't1' ? [{ id: '9001', comment_text: 'see the thread', user: { id: 9, username: 'QA' }, date: '1000', reply_count: 1 }] : []), replies: { 9001: [{ id: '9002', comment_text: 'a reply', user: { id: 9, username: 'QA' }, date: '1001' }] } } });
  const by = {}; const start = w.admission.start; w.admission.start = (req, f) => start.call(w.admission, req, (attempt) => { by[attempt] = req; return f(attempt); });
  await w.go(); const reads = w.cu.specs.filter((x) => x.guarded);
  assert.ok(reads.length >= 4, String(reads.length)); for (const r of reads) assert.deepEqual(by[r.attempt], { kind: 'clickup', ticket: 't1' });
  const tools = new Set(w.cu.guarded.flatMap((g) => g.calls.map((c) => c.tool.replace(/^.*__/, ''))));
  assert.deepEqual([...tools].sort(), ['clickup_download_task_attachment', 'clickup_get_task', 'clickup_get_task_comments', 'clickup_get_threaded_comments']);
  assert.equal(w.fetched.length, 1); assert.equal(w.t().context.ok, true); assert.deepEqual(new Set(w.cu.guarded.flatMap((g) => g.calls.map((c) => c.input.task_id)).filter(Boolean)), new Set(['t1', 'p1', 'b1']));
});
test('a snapshot that a crash left moved aside is put back at the start, with ClickUp out of reach, and the next brief names it', async () => {
  const w = await world({ script: plays({ plan: ['hang'] }) }); await w.go(); const dir = snapDir(w); const swap = w.context.newSwap(); const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
  fs.renameSync(dir, path.join(path.dirname(dir), swap.old)); await w.store.update((st) => { st.tickets.t1.contextSwap = swap; }); w.cu.breaks = () => true; const runs = w.cu.guarded.length;
  await w.restart(plays());
  assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), readme); assert.equal(w.t().contextSwap, null); assert.equal(fs.existsSync(path.join(path.dirname(dir), swap.old)), false);
  await w.drain(); assert.match(w.runner.calls[0].prompt, NAMED); assert.equal(w.t().stage, 'built'); assert.equal(w.cu.guarded.length, runs);
});
test('a ticket that is no longer JB\'s when he answers gets no new snapshot, and the old one stays', async () => {
  const w = await world({ script: plays(ASKS) }); await w.go(); const item = open(w.store.get())[0]; const readme = path.join(snapDir(w), 'README.md'); const was = [fs.readFileSync(readme, 'utf8'), fs.statSync(readme).mtimeMs];
  w.cu.tasks.t1.assignees = [{ id: 99, username: 'someone-else', email: 'x@scratch.invalid' }];
  await answer(w.store, item.id, { text: 'Blue' }); await w.drain();
  assert.deepEqual([w.t().context.ok, w.t().context.for, w.t().context.why], [false, item.id, "the ticket is no longer JB's"]); assert.equal(w.ctx.calls.publish, 1); assert.equal(w.ctx.calls.gather, 1);
  assert.deepEqual([fs.readFileSync(readme, 'utf8'), fs.statSync(readme).mtimeMs], was); assert.equal(w.t().contextDue, null); assert.match(w.runner.calls[1].prompt, NAMED);
});
test('a publish whose two renames fail is written down as failed with its swap kept, and the next start puts the old snapshot back', async () => {
  const w = await world({ script: plays({ plan: [ASKS.plan[0], 'hang'] }) }); await w.go(); const item = open(w.store.get())[0]; const dir = snapDir(w); const readme = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
  let n = 0; w.ctx.ops = { renameSync: (a, b) => { n += 1; if (n === 1) return fs.renameSync(a, b); throw Object.assign(new Error('EIO: i/o error'), { code: 'EIO' }); } }; // the old one is moved aside, then nothing more can be renamed
  await answer(w.store, item.id, { text: 'Blue' }); await w.drain();
  assert.deepEqual([w.t().context.ok, w.t().context.for, w.t().context.why], [false, item.id, 'the new snapshot could not be put in place']); const swap = w.t().contextSwap; assert.match(swap.old, /^\.clickup-old-[0-9a-f]{16}$/);
  assert.equal(fs.existsSync(dir), false); assert.equal(w.runner.calls.length, 2); assert.equal(w.runner.calls[1].step, 'plan'); assert.doesNotMatch(w.runner.calls[1].prompt, NAMED); assert.ok(w.runner.calls[1].prompt.includes('Blue'));
  w.ctx.ops = null; w.cu.breaks = () => true; const runs = w.cu.guarded.length; await w.restart(plays());
  assert.equal(w.t().contextSwap, null); assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), readme); assert.equal(fs.existsSync(path.join(path.dirname(dir), swap.old)), false);
  await w.drain(); assert.match(w.runner.calls[0].prompt, NAMED); assert.equal(w.cu.guarded.length, runs); assert.equal(w.t().stage, 'built');
});
test('while an earlier swap cannot be settled, a snapshot that is owed is not published and the recorded names stay', async () => {
  const q = { result: 'blocked', question: 'Blue or green?', noProof: true }; const w = await world({ script: plays({ plan: [q, { ...q, question: 'Round or square?' }, 'hang'] }) }); await w.go();
  let n = 0; w.ctx.ops = { renameSync: (a, b) => { n += 1; if (n === 1) return fs.renameSync(a, b); throw new Error('EIO'); } };
  await answer(w.store, open(w.store.get())[0].id, { text: 'Blue' }); await w.drain(); const swap = { ...w.t().contextSwap }; const second = open(w.store.get())[0]; assert.match(second.question, /Round or square/);
  const before = { ...w.ctx.calls }; const runs = w.cu.guarded.length;
  await answer(w.store, second.id, { text: 'Round' }); await w.drain();
  assert.deepEqual([w.t().context.ok, w.t().context.for, w.t().context.why], [false, second.id, 'the last snapshot could not be put back']); assert.deepEqual(w.t().contextSwap, swap);
  assert.deepEqual([w.ctx.calls.gather, w.ctx.calls.stage, w.ctx.calls.publish], [before.gather, before.stage, before.publish]); assert.equal(w.cu.guarded.length, runs); assert.equal(w.runner.calls.length, 3); assert.ok(w.runner.calls[2].prompt.includes('Round'));
});
test('a swap that was written down and never made is forgotten at the start, and the snapshot that is owed is then made', async () => {
  const w = await world(); w.ctx.busy = 'the PC has no room for a ClickUp run'; await w.d.queue(target('t1')); await w.step(); assert.equal(w.t().contextDue, 'setup'); assert.ok(w.t().worktree);
  await w.store.update((st) => { st.tickets.t1.contextSwap = w.context.newSwap(); }); w.ctx.busy = null;
  await w.restart(); assert.equal(w.t().contextSwap, null); await w.drain();
  assert.equal(w.t().stage, 'built'); assert.equal(w.t().context.ok, true); assert.equal(w.t().contextSwap ?? null, null); assert.ok(fs.existsSync(path.join(snapDir(w), 'README.md'))); assert.equal(w.ctx.calls.publish, 1);
});
test('a ticket that was under way before the company saved snapshots gets one before its next turn', async () => {
  const w = await world({ script: plays({ plan: ['hang'] }) }); await w.go(); fs.rmSync(snapDir(w), { recursive: true });
  await w.store.update((st) => { delete st.tickets.t1.context; delete st.tickets.t1.contextDue; delete st.tickets.t1.contextSwap; }); // as an earlier version wrote the ticket
  await w.restart(plays()); const at = staged(w); await w.drain();
  assert.deepEqual(at, ['']); assert.deepEqual([w.t().context.ok, w.t().context.for], [true, 'first']); assert.match(w.runner.calls[0].prompt, NAMED); assert.equal(w.t().stage, 'built'); assert.equal(w.ctx.calls.publish, 2);
});

// ---------- JB's own instructions for a ticket ----------

const TOLD = /<jb-instructions>\nUse the new table\.\n<\/jb-instructions>/;
test('instructions JB gives with a ticket reach every bot of it in every turn', async () => {
  const w = await world(); const r = await w.d.queue({ ...target('t1'), instructions: '  Use the new table.  ' }); assert.equal(r.ok, true);
  assert.equal(w.t().instructions.text, 'Use the new table.'); assert.ok(w.t().instructions.at > 0); await w.drain();
  assert.equal(w.t().stage, 'built'); assert.ok(w.runner.calls.length >= 4); for (const c of w.runner.calls) assert.match(c.prompt, TOLD, c.step);
  assert.deepEqual([...new Set(w.runner.calls.map((c) => c.bot.id.replace(/-\d+$/, '')))].sort(), ['junior', 'senior', 'taqa']);
  const v = await world(); await v.go(); assert.equal(v.t().instructions, null); for (const c of v.runner.calls) assert.doesNotMatch(c.prompt, /jb-instructions/, c.step);
});
test('instructions JB changes while the bots have the ticket are in the next turn, and removed ones are in none', async () => {
  const w = await world({ script: plays({ plan: [{ result: 'blocked', question: 'Blue or green?', noProof: true }] }) }); await w.go(); assert.doesNotMatch(w.runner.calls[0].prompt, /jb-instructions/);
  const r = await w.d.instruct('t1', 'Use the new table.'); assert.deepEqual([r.ok, r.running, r.instructions.text], [true, false, 'Use the new table.']);
  await answer(w.store, open(w.store.get())[0].id, { text: 'Blue' }); await w.step(); assert.match(w.runner.calls[1].prompt, TOLD); const n = w.runner.calls.length;
  const off = await w.d.instruct('t1', '   '); assert.deepEqual([off.ok, off.instructions], [true, null]); assert.equal(w.t().instructions, null);
  await w.drain(); assert.equal(w.t().stage, 'built'); assert.ok(w.runner.calls.length > n); for (const c of w.runner.calls.slice(n)) assert.doesNotMatch(c.prompt, /jb-instructions/, c.step);
});
test('instructions are refused for a ticket the bots do not have, for text that is too long and for what is not text', async () => {
  const w = await world(); assert.deepEqual(await w.d.instruct('nope', 'a'), { ok: false, why: 'the bots do not have that ticket' }); assert.equal(w.store.get().tickets.nope, undefined);
  await w.go(); assert.equal(w.t().stage, 'built'); assert.equal((await w.d.instruct('t1', 'a')).ok, false); assert.equal(w.t().instructions, null);
  const v = await world({ script: plays({ plan: ['hang'] }) }); await v.go(); const long = 'x'.repeat(8001);
  assert.match((await v.d.instruct('t1', long)).why, /at most 8000 characters/); assert.equal((await v.d.instruct('t1', 7)).ok, false); assert.equal(v.t().instructions, null);
  const on = await v.d.instruct('t1', 'x'.repeat(8000)); assert.deepEqual([on.ok, on.running], [true, true]); // the turn that runs goes on with what it had
  assert.match((await v.d.queue({ ...target('t2'), instructions: long })).why, /at most 8000 characters/); assert.equal(v.store.get().tickets.t2, undefined);
});
test('a ticket that is queued again keeps its instructions when none are named, and takes new or empty ones when they are', async () => {
  const w = await world(); await w.d.queue({ ...target('t1'), instructions: 'Use the new table.' }); await w.drain(); assert.equal(w.t().stage, 'built');
  await w.d.queue(target('t1')); assert.equal(w.t().stage, 'queued'); assert.equal(w.t().instructions.text, 'Use the new table.'); await w.d.unqueue('t1');
  await w.d.queue({ ...target('t1'), instructions: 'Now the other way.' }); assert.equal(w.t().instructions.text, 'Now the other way.'); await w.d.unqueue('t1');
  await w.d.queue({ ...target('t1'), instructions: '' }); assert.equal(w.t().instructions, null);
});

test('a ticket keeps its bots after it is built, and the next ticket takes another team', async () => {
  const w = await world(); await w.go(); assert.equal(w.t().stage, 'built'); assert.equal(w.t().team, null); assert.equal(w.t().kept, 1); assert.equal(w.t().lastTeam, 1);
  await w.go('t2'); assert.equal(w.t('t2').kept, 2); await w.go('t3'); assert.equal(w.t('t3').kept, 3); // a team has one ticket for as long as there are teams
  await w.go('t4'); assert.deepEqual([w.t('t4').stage, w.t('t4').team, w.t('t4').kept], ['queued', null, null]); assert.match(w.t('t4').why, /no free team: each one keeps its ticket until that is merged into development and ready for qa \(OE-1, OE-2, OE-3\)/); assert.ok(!w.runner.calls.some((c) => c.ticket === 't4'));
  const before = w.runner.calls.length; assert.deepEqual(await w.d.rework('t2', 'The made-up total is wrong.'), { ok: true }); await w.drain();
  const again = w.runner.calls.slice(before).filter((c) => c.ticket === 't2'); assert.ok(again.length > 0); assert.ok(again.every((c) => /-2$/.test(c.bot.id)), again.map((c) => c.bot.id).join(' ')); // its own bots, with what they know
  assert.equal(again.find((c) => c.step === 'plan').resume, true);
  assert.equal(w.t('t4').stage, 'queued'); await w.d.release('t2'); await w.drain(); assert.deepEqual([w.t('t4').stage, w.t('t4').kept], ['built', 2]); // the first team that is free takes it
});
test('a ticket that comes back waits for its own team while that team works on another ticket', async () => {
  // Only a state from before a team had one ticket at a time can hold this: team 1 keeps t1 and works on t4.
  const honest = plays(); const w = await world({ script: (o) => (o.ticket === 't4' ? { hang: true } : honest(o)) });
  await w.go(); await w.go('t2'); await w.go('t3'); await w.store.update((st) => { st.tickets.t1.kept = null; }); await w.d.queue(target('t4')); await w.drain(); assert.equal(w.t('t4').team, 1); await w.store.update((st) => { st.tickets.t1.kept = 1; });
  assert.deepEqual(await w.d.rework('t1', 'Made-up words of QA.'), { ok: true }); await w.drain();
  assert.equal(w.t().stage, 'queued'); assert.equal(w.t().team, null); assert.match(w.t().why, /its own team works on OE-4 and takes it after that/); // teams 2 and 3 are free and do not take it
  assert.deepEqual(await w.d.rework('t2', 'More made-up words.'), { ok: true }); await w.drain(); assert.equal(w.t('t2').lastTeam, 2); assert.equal(w.t('t2').stage, 'built'); // a ticket behind it in the line is not held up
});
test('a ticket merged to development lets its bots go, and a dropped one too', async () => {
  const w = await world({ script: plays({ plan: [undefined, undefined, 'nothing', 'nothing'] }) }); await w.go();
  assert.equal((await w.d.release('nope')).ok, false); assert.deepEqual(await w.d.release('t1', 'ClickUp shows it as ready for qa'), { ok: true }); assert.equal(w.t().kept, null); assert.equal(w.t().lastTeam, 1); assert.equal((await w.d.release('t1')).ok, false);
  await w.go('t2'); assert.equal(w.t('t2').kept, 1); // team 1 keeps nothing now, so it is the first free team again
  await w.d.queue(target('t3')); await w.drain(); assert.equal(w.t('t3').team, 2); assert.ok(w.t('t3').waiting?.door); assert.equal((await w.d.release('t3')).ok, false); // its bots work on it: nothing to let go
  await answer(w.store, w.t('t3').waiting.door, { choice: 'Drop it' }); await w.drain(); assert.equal(w.t('t3').stage, 'dropped'); assert.equal(w.t('t3').kept, null); assert.equal(w.t('t3').lastTeam, 2);
});
test('a ticket put on again goes on with the bots it had and their conversations', async () => {
  const w = await world(); await w.go(); await w.go('t2'); const was = w.t().sessions.senior.id; assert.ok(was);
  const before = w.runner.calls.length; assert.deepEqual(await w.d.queue(target('t1')), { ok: true }); assert.equal(w.t().kept, 1); await w.drain();
  const plan = w.runner.calls.slice(before).find((c) => c.ticket === 't1' && c.bot.id === 'senior-1'); assert.ok(plan); assert.equal(plan.resume, true); assert.equal(plan.sessionId, was);
});
test('a ticket in work when the company starts keeps the team it has', async () => {
  const w = await world({ script: () => ({ hang: true }) }); await w.d.queue(target('t1')); await w.drain(); await w.store.update((st) => { delete st.tickets.t1.kept; delete st.tickets.t1.lastTeam; });
  await w.restart(() => ({ hang: true })); assert.equal(w.t().kept, 1); assert.equal(w.t().lastTeam, 1);
});
test('what a conversation has cost is counted once, however often it goes on', async () => {
  // Claude says at the end of every turn what the whole conversation has cost so far.
  const w = await world({ script: plays({ plan: [{ costUsd: 1.5 }], 'review-plan': [{ verdict: 'CHANGES' }], 'revise-plan': [{ costUsd: 4 }], implement: [{ costUsd: 2 }], 'review-code': [{ costUsd: 4.25 }] }) }); await w.go();
  assert.equal(w.t().stage, 'built'); assert.equal(w.t().costUsd, 6.25);
  // One that breaks off in it may say 0, or less than before: what was counted stays counted.
  const x = await world({ script: plays({ plan: [{ costUsd: 1.5 }], 'review-plan': [{ verdict: 'CHANGES' }], 'revise-plan': [{ costUsd: 0, ok: false, error: 'API 529', noProof: true, events: [{ kind: 'say', text: 'I begin.' }] }, { costUsd: 2 }], implement: [{ costUsd: 1 }], 'review-code': [{ costUsd: 2 }] }) }); await x.go(); assert.equal(x.t().stage, 'built'); assert.equal(x.t().costUsd, 3);
});
test('a conversation from before that was written down starts to count from where it is', async () => {
  const w = await world({ script: plays({ plan: [{ costUsd: 1.5 }], 'review-plan': [{ verdict: 'CHANGES', after: () => w.store.update((st) => { delete st.tickets.t1.sessions.senior.cost; }) }], 'revise-plan': [{ costUsd: 4 }], 'review-code': [{ costUsd: 5 }] }) }); await w.go();
  assert.equal(w.t().costUsd, 2.5);
});
