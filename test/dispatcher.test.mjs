import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { tempRepo, git } from './helpers/repo.mjs';
import { fakeWorld, cleanup } from './helpers/fake-clickup.mjs';
import { loadConfig } from '../src/config.mjs';
import { openState } from '../src/state.mjs';
import { createAdmission } from '../src/admission.mjs';
import { fakeRunner } from '../src/runner/fake.mjs';
import { createDispatcher } from '../src/dispatcher.mjs';
import * as realGit from '../src/git.mjs';
import { findAttempt } from '../src/runner/turn.mjs';
import { open, answer } from '../src/door.mjs';

const repos = [];
test.after(() => { for (const r of repos) r.remove(); cleanup(); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// A child of this test that was killed stays in the process table until Node has taken note of it.
const ended = (child) => Promise.race([new Promise((r) => { if (child.exitCode != null || child.signalCode) r(true); else child.once('exit', () => r(true)); }), sleep(3000).then(() => false)]);
const code = (o) => `OE-${String(o.ticket).slice(1)}`;
const target = (id) => ({ id, code: `OE-${id.slice(1)}`, title: 'The title', repo: 'oxygenrx-frontend', text: 'Do the thing.' });
const dirOf = (o) => path.join(o.cwd, '.superpowers', 'company', code(o));
const HOLD = { kind: 'taken-away', question: 'Reassigned in ClickUp', choices: ['Carry on with it', 'Drop it'] };

// What an honest bot leaves behind for its step.
function leave(o, more = {}) {
  const dir = dirOf(o); fs.mkdirSync(dir, { recursive: true });
  const put = (name, v) => fs.writeFileSync(path.join(dir, name), typeof v === 'string' ? v : JSON.stringify(v));
  const head = git(o.cwd, 'rev-parse', 'HEAD');
  const planSha = () => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'plan.md'))).digest('hex');
  if (!more.noProof) switch (o.step) {
    case 'plan': case 'revise-plan': put('plan.md', `# the plan of ${code(o)}\n${o.step} ${o.attempt}\n`); break;
    case 'review-plan': put('plan-verdict.json', { verdict: more.verdict ?? 'APPROVED', planSha: planSha(), attempt: o.attempt, points: [] }); break;
    case 'implement': case 'correct': case 'fix': case 'takeover': fs.writeFileSync(path.join(o.cwd, `${o.step}-${o.attempt}.txt`), 'x\n'); put('commit-message.txt', `feat: ${o.step} for ${code(o)}\n\nCo-Authored-By: A Bot <bot@scratch.invalid>\n`); break;
    case 'review-code': put('review.json', { verdict: more.verdict ?? 'accepted', head, attempt: o.attempt, points: [] }); break;
    case 'double-check': put('check-verdict.json', { verdict: more.verdict ?? 'clean', head, attempt: o.attempt, points: [] }); break;
    case 'fix-instructions': put('instructions.md', 'do this\n'); break;
    case 'answer-junior': put('answers.md', 'the answer\n'); break;
    default:
  }
  if (!more.noResult) put(`${o.step}.json`, { result: more.result ?? 'done', summary: 's', ...(more.question ? { question: more.question } : {}) });
}

// A script: every step is done honestly, except where `over[step]` says otherwise for its first, second … turn.
// An item is 'hang', 'nothing' (the bot ends ok and leaves no file), or { verdict?, result?, question?, ok?, noProof?, noResult?, before?, after? }.
function plays(over = {}) {
  const used = {};
  return (o) => {
    used[o.step] = (used[o.step] ?? 0) + 1; const item = (over[o.step] ?? [])[used[o.step] - 1];
    if (item === 'hang') return { hang: true };
    if (item === 'nothing') return {};
    return { ok: item?.ok, hang: item?.hang, effect: async () => { await item?.before?.(o); leave(o, item ?? {}); await item?.after?.(o); } };
  };
}

async function world(o = {}) {
  const r = tempRepo({ 'README.md': '# scratch\n', 'src/hello.mjs': "console.log('hello');\n", ...(o.files ?? {}) }); repos.push(r);
  const stateDir = path.join(r.root, 'state'); const file = path.join(r.root, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ stateDir, heavyLock: path.join(r.root, 'heavy.lock'), skillsDir: path.join(r.root, 'skills'),
    repos: [{ name: 'oxygenrx-frontend', path: r.repo, worktreeDir: path.join(r.root, 'worktrees'), clickupLists: ['L1'], ...(o.repo ?? {}) }] }));
  const cfg = loadConfig(file); const store = await openState(stateDir);
  const w = { r, cfg, store, stateDir, pc: { availGb: 20, pressure: 0, load1: 1, cores: 16 } };
  const gate = () => createAdmission({ store, readPc: async () => ({ ...w.pc }), floors: cfg.floors });
  w.admission = gate();
  w.cu = await fakeWorld(o.statuses ?? { t1: 'selected for development', t2: 'selected for development', t3: 'selected for development', t4: 'selected for development' }, { store, admission: w.admission, ...(o.clickup ?? {}) });
  w.clickup = w.cu.clickup;
  w.start = async (script = plays(), { raw = false } = {}) => {
    w.runner = fakeRunner(script);
    w.d = createDispatcher({ cfg, store, admission: w.admission, runner: w.runner, clickup: w.clickup, ...(o.deps ?? {}) });
    if (!raw) await w.d.recover();
    return w.d;
  };
  // What a restart of the Dispatcher is: the same state folder, and everything else new.
  w.restart = async (script, opts) => { w.admission = gate(); w.clickup = w.cu.clickupFor(w.admission); return w.start(script, opts); };
  w.t = (id = 't1') => store.get().tickets[id];
  w.step = async () => { await w.d.tick(); await w.runner.settled(); await new Promise((res) => setImmediate(res)); await w.d.idle(); };
  w.drain = async () => { let last = null; for (let i = 0; i < 80; i++) { await w.step(); const snap = JSON.stringify(store.get()); if (snap === last) return; last = snap; } throw new Error('the Dispatcher did not come to rest'); };
  w.go = async (id = 't1') => { assert.deepEqual(await w.d.queue(target(id)), { ok: true }); await w.drain(); };
  w.moves = () => w.cu.mutations.map((m) => [m.task_id, m.status]);
  await w.start(o.script ?? plays(), { raw: o.raw });
  return w;
}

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
test('talk without proof twice goes to the door', async () => { const w = await world({ script: plays({ plan: ['nothing', 'nothing'] }) }); await w.go(); assert.equal(open(w.store.get())[0].kind, 'failed'); assert.ok(w.t().waiting.door); assert.equal(w.runner.calls.length, 2); assert.match(open(w.store.get())[0].question, /OE-1: The plan step failed twice/); });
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
test('a Codex turn with no session recorded starts a fresh conversation, and its next turn resumes it', async () => {
  const w = await world(); await w.go(); const taqa = w.runner.calls.filter((c) => c.bot.id === 'taqa-1');
  assert.deepEqual([taqa[0].resume, taqa[0].sessionId], [false, null]); assert.equal(taqa[1].resume, true); assert.equal(taqa[1].sessionId, w.t().sessions.taqa.id);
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
  assert.equal(next.step, 'plan'); assert.ok(next.prompt.includes('Use the blue one')); assert.equal(next.resume, true); assert.equal(w.t().stage, 'built'); assert.ok(!w.runner.calls[2].prompt.includes('Use the blue one')); // the answer is for that step only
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
