// A job: work the company itself gives to a bot that is on no team, such as the conflicts of a merge for the
// Development Claude. It takes a slot like every process, and what came of it is written down until it is read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { world, plays, target, cleanupWorlds, alive, ended, HOLD } from './helpers/world.mjs';
import { say, interrupt } from '../src/chat.mjs';

test.after(cleanupWorlds);
const BOT = 'dev-branch'; const says = (text, more = {}) => ({ events: [{ kind: 'say', text }], ...more });
// A folder is made only inside the slot, and counted.
function asks(w, more = {}) {
  const seen = { prepared: [], marks: [], sessions: [] }; const dir = path.join(w.stateDir, 'made-up-merge');
  const go = (o = {}) => w.d.job(BOT, { ticket: 't1', code: 'OE-1', solve: 's1', step: 'solve', prepare: async (attempt) => { seen.prepared.push(attempt); fs.mkdirSync(dir, { recursive: true }); return { ok: true, dir }; },
    prompt: ({ attempt, messages }) => `solve ${attempt}\n${messages.join('\n')}`, mark: (st, attempt) => { seen.marks.push(attempt); st.tickets.t1.mine = attempt; }, onSession: (id) => { seen.sessions.push(id); }, ...more, ...o });
  return { go, seen, dir };
}
const built = async (o) => { const w = await world(o); await w.go(); assert.equal(w.t().stage, 'built'); return w; };
const jobs = (w) => w.runner.calls.filter((c) => c.step === 'solve'); const record = (w, id) => w.store.get().attempts[id];

test('a job is one admitted turn, its end is written down, and a second one for that bot is refused', async () => {
  const w = await built({ script: plays({ solve: [{ ...says('Solved.'), hang: true }] }) }); const j = asks(w); const r = await j.go(); assert.equal(r.ok, true, r.why); assert.deepEqual([j.seen.prepared, j.seen.marks, w.t().mine], [[r.attempt], [r.attempt], r.attempt]);
  const [c] = jobs(w); assert.deepEqual([c.kind, c.bot.id, c.cwd, c.resume, c.ticket, c.attempt], ['worker', BOT, j.dir, false, 't1', r.attempt]); assert.match(c.prompt, new RegExp(`^solve ${r.attempt}`)); assert.equal(c.ctx.worktree, j.dir); assert.equal(c.ctx.repoGit, path.join(j.dir, '.git')); assert.ok(!JSON.stringify(c.ctx).includes(`${w.r.repo}/.git`), "JB's repository is not named to it");
  assert.deepEqual({ ...record(w, r.attempt), startedAt: 0 }, { kind: 'job', bot: BOT, ticket: 't1', solve: 's1', messages: [], startedAt: 0 }); assert.deepEqual(w.d.working(BOT), { ticket: 't1', attempt: r.attempt, step: 'solve' }); assert.equal(w.d.feedOf(BOT).code, 'OE-1');
  const two = await j.go({ solve: 's2' }); assert.deepEqual([two.ok, two.busy], [false, true]); assert.equal(j.seen.prepared.length, 1); assert.equal(j.seen.marks.length, 1);
  w.runner.finish(); await w.d.idle(); const { receipt } = record(w, r.attempt); assert.deepEqual([receipt.ok, receipt.error], [true, null]); assert.equal(w.d.working(BOT), null); assert.equal(w.admission.active().length, 0); assert.equal(j.seen.sessions.length >= 1, true); assert.equal(w.t().stage, 'built');
});
test('nothing is prepared while the company is paused, the ticket is held or the PC is busy', async () => {
  const w = await built(); const j = asks(w); const no = async (want) => { const r = await j.go(); assert.deepEqual([r.ok, r.busy], [false, true]); assert.match(r.why, want); const s = await w.d.slot(BOT, { ticket: 't1', solve: 's1' }, async () => { j.seen.prepared.push('slot'); }); assert.deepEqual([s.ok, s.busy], [false, true]); };
  await w.d.pause(true); await no(/paused/); await w.d.pause(false); w.pc.availGb = 1; await no(/memory|GB/i); w.pc.availGb = 20; w.pc.load1 = 90; await no(/./); w.pc.load1 = 1; await w.store.update((st) => { st.tickets.t1.waiting = { hold: 'taken-away' }; }); await no(/on hold/);
  assert.deepEqual([j.seen.prepared, j.seen.marks, jobs(w).length], [[], [], 0]); await w.store.update((st) => { st.tickets.t1.waiting = null; }); assert.equal((await j.go()).ok, true); await w.d.idle();
});
test('a folder that cannot be made gives the slot back, with the reason', async () => {
  const w = await built(); const j = asks(w); for (const prepare of [async () => ({ ok: false, why: 'the install failed', retry: true }), async () => { throw new Error('no space'); }]) { const r = await j.go({ prepare }); assert.deepEqual([r.ok, r.busy], [false, false]); assert.match(r.why, /the install failed|no space/); assert.equal(Object.keys(w.store.get().attempts).length, 0); assert.equal(w.admission.active().length, 0); }
  const cannot = await world({ script: plays({ solve: [{ throw: 'claude is not there' }] }) }); await cannot.go(); const k = asks(cannot); await say(cannot.d, cannot.store, { bot: BOT, text: 'x' }).catch(() => {}); const r = await k.go(); assert.deepEqual([r.ok, r.busy], [false, false]); assert.match(r.why, /claude is not there/); assert.equal(Object.keys(cannot.store.get().attempts).length, 0); assert.equal(cannot.admission.active().length, 0); assert.equal((await k.go()).ok, true); await cannot.d.idle();
});
test('what JB writes to the bot goes into the running job, and what waited goes into its brief', async () => {
  const w = await built({ script: plays({ solve: [{ events: [{ kind: 'say', text: 'Reading.' }], hang: true, afterHang: [{ kind: 'say', text: 'JB: yes.' }] }] }) }); const j = asks(w); await w.d.pause(true); await say(w.d, w.store, { bot: BOT, text: 'Keep both tables.' }); assert.equal(w.store.get().chat.at(-1).state, 'waiting'); await w.store.update((st) => { st.paused = false; });
  const r = await j.go(); assert.equal(r.ok, true, r.why); assert.match(jobs(w)[0].prompt, /Keep both tables\./); await say(w.d, w.store, { bot: BOT, text: 'Is it hard?' }); assert.equal(jobs(w)[0].sent.length, 1); assert.match(jobs(w)[0].sent[0], /Is it hard\?/);
  w.runner.finish(); await w.d.idle(); assert.deepEqual(w.store.get().chat.map((m) => m.state), ['acked', 'acked']); assert.equal(w.runner.calls.filter((c) => c.step === 'chat').length, 0);
});
test('a stop ends it, is written down as one, and its messages wait again', async () => {
  const w = await built({ script: plays({ solve: ['hang'], chat: [says('Hello.')] }) }); const j = asks(w); const r = await j.go(); await say(w.d, w.store, { bot: BOT, text: 'Stop that.' }); assert.equal((await interrupt(w.d, w.store, BOT)).ok, true); assert.equal(jobs(w)[0].ended, true); assert.deepEqual([record(w, r.attempt).receipt.ok, record(w, r.attempt).receipt.error], [false, 'stopped']);
  assert.equal(w.store.get().chat[0].tries, 0); await w.drain(); assert.equal(w.store.get().chat[0].state, 'acked');
  // One that went in with the brief: a stop is no try of it, a turn that failed is one.
  const v = await built({ script: plays({ solve: ['hang', { ok: false }] }) }); const k = asks(v); await v.d.pause(true); await say(v.d, v.store, { bot: BOT, text: 'Both.' }); await v.store.update((st) => { st.paused = false; }); await k.go(); assert.equal(v.store.get().chat[0].tries, 1); await v.d.pause(true); await interrupt(v.d, v.store, BOT); assert.deepEqual([v.store.get().chat[0].state, v.store.get().chat[0].tries], ['waiting', 0]);
  await v.store.update((st) => { st.paused = false; }); await k.go(); await v.d.idle(); assert.deepEqual([v.store.get().chat[0].state, v.store.get().chat[0].tries], ['waiting', 1]);
});
test('a program that is started after the stop is ended too, and no job begins before the company has recovered', async () => {
  const w = await built(); const pids = []; const s = w.d.slot(BOT, { ticket: 't1', solve: 's1' }, async (attempt) => { for (let i = 0; i < 2; i += 1) { const kid = spawn('sleep', ['30'], { env: { ...process.env, COMPANY_ATTEMPT: attempt } }); pids.push(kid.pid); await ended(kid); } }); while (!pids.length) await new Promise((x) => setTimeout(x, 10));
  await w.d.stopJob('s1'); assert.equal(pids.length, 2); assert.deepEqual(pids.map(alive), [false, false]); assert.equal((await s).stopped, true);
  const v = await world({ raw: true }); const r = await asks(v).go(); assert.deepEqual([r.ok, r.busy], [false, true]); assert.match(r.why, /still starting/); assert.equal(v.admission.active().length, 0);
});
test('a hold of the ticket stops its job, also while the folder is still being made', async () => {
  const w = await built({ script: plays({ solve: ['hang'] }) }); const j = asks(w); const r = await j.go(); await w.d.hold('t1', HOLD); assert.equal(jobs(w)[0].ended, true); assert.equal(record(w, r.attempt)?.receipt?.error ?? 'stopped', 'stopped');
  const v = await built(); const k = asks(v); let kid = null; const slow = async (attempt) => { k.seen.prepared.push(attempt); kid = spawn('sleep', ['30'], { env: { ...process.env, COMPANY_ATTEMPT: attempt } }); await ended(kid); return { ok: true, dir: v.stateDir }; }; const job = k.go({ prepare: slow }); while (!kid) await new Promise((x) => setTimeout(x, 10));
  await v.d.hold('t1', HOLD); const out = await job; assert.deepEqual([out.ok, out.busy], [false, true]); assert.equal(alive(kid.pid), false); assert.equal(jobs(v).length, 0); assert.equal(Object.keys(v.store.get().attempts).length, 0);
});
test('stopJob returns after everything of that solve is gone, and leaves the others alone', async () => {
  const w = await built({ script: plays({ solve: ['hang', 'hang'] }) }); const j = asks(w); await j.go(); await w.d.stopJob('s2'); assert.equal(jobs(w)[0].ended, false); await w.d.stopJob('s1'); assert.equal(jobs(w)[0].ended, true); assert.equal(w.d.working(BOT), null); await w.d.idle();
  let kid = null; let over = false; const s = w.d.slot(BOT, { ticket: 't1', solve: 's3' }, async (attempt, stopped) => { for (let i = 0; i < 3 && !stopped(); i += 1) { kid = spawn('sleep', ['30'], { env: { ...process.env, COMPANY_ATTEMPT: attempt } }); await ended(kid); } over = true; return i3(stopped); }); while (!kid) await new Promise((x) => setTimeout(x, 10)); await w.d.stopJob('s3'); assert.equal(over, true); assert.equal(alive(kid.pid), false); const r = await s; assert.deepEqual([r.ok, r.stopped, r.value], [true, true, 'stopped']); assert.equal(Object.keys(w.store.get().attempts).filter((id) => w.store.get().attempts[id].solve === 's3').length, 0);
});
const i3 = (stopped) => (stopped() ? 'stopped' : 'whole');
test('a slot is the same place without a turn, and goes also when what ran in it breaks', async () => {
  const w = await built(); const r = await w.d.slot(BOT, { ticket: 't1', solve: 's1' }, async (attempt) => { assert.equal(record(w, attempt).solve, 's1'); assert.equal((await asks(w).go()).busy, true); return 7; }); assert.deepEqual([r.ok, r.value, r.stopped], [true, 7, false]);
  await assert.rejects(w.d.slot(BOT, { ticket: 't1', solve: 's1' }, async () => { throw new Error('broken'); }), /broken/); assert.equal(Object.keys(w.store.get().attempts).length, 0); assert.equal((await asks(w).go()).ok, true); await w.d.idle();
});
test('a restart in the middle drops the attempt, a restart after its end keeps what came of it, and no message is lost', async () => {
  const w = await built({ script: plays({ solve: ['hang'] }) }); const j = asks(w); const r = await j.go(); await say(w.d, w.store, { bot: BOT, text: 'Hello?' }); assert.equal(w.store.get().chat[0].state, 'sent'); await w.restart(plays({ chat: [says('Yes?')] })); assert.equal(record(w, r.attempt), undefined); assert.equal(w.t().mine, r.attempt); await w.drain(); assert.equal(w.store.get().chat[0].state, 'acked');
  const v = await built({ script: plays({ solve: [says('Done.')] }) }); const k = asks(v); const done = await k.go(); await v.d.idle(); await v.restart(plays()); assert.equal(record(v, done.attempt).receipt.ok, true); await v.drain(); assert.equal(record(v, done.attempt).receipt.ok, true, 'it stays until it is read');
});
// Lets the test stand between two steps of the company: go() once it is there.
const gateOf = () => { let go; let there; const at = new Promise((r) => { there = r; }); const open = new Promise((r) => { go = r; }); return { at, go, pass: async () => { there(); await open; } }; };
test('stopped between the slot and the folder, or between the folder and the turn: nothing begins', async () => {
  const w = await built(); const g = gateOf(); const real = w.admission.start; w.admission.start = async (...a) => { const r = await real(...a); if (a[0].kind === 'job') await g.pass(); return r; };
  const j = asks(w); const job = j.go(); await g.at; const stop = w.d.stopJob('s1'); g.go(); const r = await job; await stop; assert.deepEqual([r.ok, r.busy, j.seen.prepared.length, jobs(w).length], [false, true, 0, 0]); assert.equal(Object.keys(w.store.get().attempts).length, 0); assert.equal(w.admission.active().length, 0);
  const h = gateOf(); w.admission.start = async (...a) => { const x = await real(...a); if (a[0].kind === 'job') await h.pass(); return x; }; let ran = false; const s = w.d.slot(BOT, { ticket: 't1', solve: 's1' }, async () => { ran = true; }); await h.at; const end = w.d.stopJob('s1'); h.go(); const x = await s; await end; assert.deepEqual([x.ok, x.busy, ran], [false, true, false]); w.admission.start = real;
  // The words JB wrote are claimed in one update of the state, and the stop falls into it.
  await w.d.pause(true); await say(w.d, w.store, { bot: BOT, text: 'Both.' }); await w.store.update((st) => { st.paused = false; }); const k = gateOf(); const update = w.store.update; const slow = asks(w, { prepare: async () => { w.store.update = async (fn, o) => { w.store.update = update; await k.pass(); return update(fn, o); }; return { ok: true, dir: w.stateDir }; } });
  const third = slow.go(); await k.at; const halt = w.d.stopJob('s1'); k.go(); const y = await third; await halt; assert.deepEqual([y.ok, y.busy, jobs(w).length], [false, true, 0]); const [m] = w.store.get().chat; assert.deepEqual([m.state, m.attempt, m.tries], ['waiting', null, 0]); assert.equal(Object.keys(w.store.get().attempts).length, 0);
});
test('what JB wrote into a job that he interrupts waits for that job, and for the seat when the merge is off', async () => {
  const w = await built({ script: plays({ solve: ['hang', 'hang'], chat: [says('Hello.')] }) }); const solving = (id) => w.store.update((st) => { st.tickets.t1.land = id ? { gen: 'g', state: 'solve', solve: { id } } : null; }); await solving('s1'); const j = asks(w); await j.go(); await say(w.d, w.store, { bot: BOT, text: 'Keep the new table.' });
  await interrupt(w.d, w.store, BOT); await w.d.tick(); await w.d.idle(); assert.equal(w.store.get().chat[0].state, 'waiting', 'the seat does not take it'); assert.equal(w.runner.calls.filter((c) => c.step === 'chat').length, 0); assert.equal((await j.go({ solve: 's2' })).ok, true); assert.ok(!jobs(w)[1].prompt.includes('Keep the new table.'), 'another merge does not get it'); await w.d.stopJob('s2');
  assert.equal((await j.go()).ok, true); assert.match(jobs(w)[2].prompt, /Keep the new table\./); await w.d.stopJob('s1'); await solving(null); await w.drain(); assert.equal(w.store.get().chat[0].state, 'acked'); assert.equal(w.runner.calls.filter((c) => c.step === 'chat').length, 1);
});
test('only a bot that keeps a branch, and works already, takes a job', async () => {
  const w = await built(); for (const id of ['senior-1', 'junior-2', 'taqa-1', 'qa-branch', 'pr-checker', 'listener', 'nobody']) { const j = asks(w); let ran = false; const r = await w.d.job(id, { ticket: 't1', solve: 's1', step: 'solve', prepare: async () => { ran = true; return { ok: true, dir: w.stateDir }; }, prompt: () => 'x' }); const s = await w.d.slot(id, { ticket: 't1', solve: 's1' }, async () => { ran = true; }); assert.deepEqual([r.ok, r.busy, s.ok, s.busy, ran], [false, false, false, false, false], id); assert.match(r.why, new RegExp(id)); assert.equal(j.seen.prepared.length, 0); }
  assert.equal(Object.keys(w.store.get().attempts).length, 0);
});
test('a conversation is gone on with when it is there', async () => {
  const w = await built(); const j = asks(w); await j.go({ session: { id: 'made-up-session', live: true } }); await w.d.idle(); await j.go({ session: { id: 'never-named', live: false } }); await w.d.idle(); const [a, b] = jobs(w); assert.deepEqual([a.resume, a.sessionId], [true, 'made-up-session']); assert.equal(b.resume, false); assert.notEqual(b.sessionId, 'never-named');
});
test('the bot is never given a ticket', async () => { const w = await world(); for (const id of ['t1', 't2', 't3', 't4']) await w.d.queue(target(id)); await w.drain(); assert.ok(w.runner.calls.every((c) => c.bot.team != null)); });
test('a turn that takes no words any more: what JB wrote is for its merge all the same', async () => {
  const w = await built({ script: plays({ solve: [{ hang: true, deaf: true }, 'hang'], chat: [says('Hello.')] }) }); const solving = (id) => w.store.update((st) => { st.tickets.t1.land = id ? { gen: 'g', state: 'solve', solve: { id } } : null; }); await solving('s1'); const j = asks(w); await j.go();
  const r = await say(w.d, w.store, { bot: BOT, text: 'Keep the new table.' }); assert.equal(r.how, 'queued'); await interrupt(w.d, w.store, BOT); await w.d.tick(); await w.d.idle(); assert.equal(w.store.get().chat[0].state, 'waiting'); assert.equal(w.runner.calls.filter((c) => c.step === 'chat').length, 0, 'the seat does not take it');
  assert.equal((await j.go()).ok, true); assert.match(jobs(w)[1].prompt, /Keep the new table\./); await w.d.stopJob('s1'); await solving(null); await w.drain(); assert.equal(w.store.get().chat[0].state, 'acked');
});

// ---------- the Senior writes about its finished ticket ----------
const papersIn = (w, n = 'q1') => path.join(w.stateDir, 'handover', n);
const write = (w, o = {}) => { const dir = papersIn(w, o.solve); return w.d.job(o.bot ?? 'senior-1', { ticket: 't1', code: 'OE-1', solve: o.solve ?? 'q1', step: 'write', inTicket: true, check: o.check, mark: o.mark ?? null, prepare: async (attempt) => { const out = path.join(dir, 'out', attempt); fs.mkdirSync(out, { recursive: true }); return { ok: true, dir, out }; }, prompt: ({ attempt, resume }) => `write ${attempt} ${resume ? 'goes on' : 'begins'}` }); };
const wrote = (w) => w.runner.calls.filter((c) => c.step === 'write'); const quiet = { noProof: true, noResult: true };
test('the Senior goes on in its conversation about the ticket, in the worktree, and can only write its texts', async () => {
  const w = await built({ script: plays({ write: [{ ...quiet, costUsd: 9 }] }) }); await w.store.update((st) => { st.tickets.t1.sessions.senior.cost = 8; st.tickets.t1.costUsd = 20; }); const was = w.t().sessions.senior; const marks = []; const r = await write(w, { mark: (st, attempt) => marks.push(attempt) }); assert.equal(r.ok, true, r.why); await w.d.idle();
  const [c] = wrote(w); assert.deepEqual([c.kind, c.bot.id, c.cwd, c.resume, c.sessionId, c.ticket], ['writer', 'senior-1', w.t().worktree, true, was.id, 't1']); assert.deepEqual(c.ctx, { worktree: w.t().worktree, papers: papersIn(w), out: path.join(papersIn(w), 'out', r.attempt), tools: w.cfg.tools }); assert.match(c.prompt, /goes on$/); assert.deepEqual(marks, [r.attempt]);
  assert.equal(w.t().costUsd, 21); assert.equal(w.t().sessions.senior.cost, 9); assert.deepEqual([w.t().sessions.senior.id, w.t().sessions.senior.live], [was.id, true]); assert.equal(w.t().stage, 'built'); assert.equal(record(w, r.attempt).receipt.ok, true); assert.match(c.logFile, /logs\/OE-1\//);
});
test('without the worktree, or without its conversation, it begins one beside the papers and goes on in that', async () => {
  const w = await built({ script: plays({ write: [{ ...quiet, costUsd: 2 }, { ...quiet, costUsd: 3 }, quiet] }) }); await w.store.update((st) => { st.tickets.t1.sessions.senior.live = false; st.tickets.t1.costUsd = 0; }); await write(w); await w.d.idle(); await write(w); await w.d.idle(); await write(w, { solve: 'q2' }); await w.d.idle();
  const [a, b, c] = wrote(w); assert.deepEqual([a.cwd, a.resume, b.cwd, b.resume, b.sessionId], [papersIn(w), false, papersIn(w), true, a.sessionId]); assert.deepEqual([c.cwd, c.resume], [papersIn(w, 'q2'), false]); assert.notEqual(c.sessionId, a.sessionId); assert.equal(w.t().costUsd, 3); assert.equal(a.ctx.worktree, w.t().worktree);
  const v = await built({ script: plays({ write: [quiet] }) }); fs.rmSync(v.t().worktree, { recursive: true, force: true }); await write(v); await v.d.idle(); assert.deepEqual([wrote(v)[0].cwd, wrote(v)[0].resume, wrote(v)[0].ctx.worktree], [papersIn(v), false, null]);
});
test('a conversation the program cannot find is begun anew at the next try, and a program that fails for another reason loses none', async () => {
  const w = await built({ script: plays({ write: [{ ...quiet, ok: false, silent: true, error: 'API Error: 529' }, { ...quiet, ok: false, silent: true, error: 'error_during_execution: No conversation found with session ID: x' }, quiet] }) }); for (let i = 0; i < 3; i += 1) { await write(w); await w.d.idle(); } assert.deepEqual(wrote(w).map((c) => c.resume), [true, true, false]); assert.equal(wrote(w)[2].cwd, papersIn(w));
});
test('only the Senior of the team that built it, only while the ticket is done and nobody works on it', async () => {
  const w = await built({ script: plays({ write: ['hang'] }) }); const no = async (o, re) => { const r = await write(w, o); assert.equal(r.ok, false); assert.match(r.why, re); }; await no({ bot: 'senior-2' }, /senior-2 takes no job/); await no({ bot: 'junior-1' }, /takes no job/); await no({ bot: 'taqa-1' }, /takes no job/);
  await no({ check: () => 'JB decided otherwise' }, /JB decided otherwise/); await w.store.update((st) => { st.tickets.t1.team = 1; st.tickets.t1.stage = 'steps'; }); await no({}, /in work/); await w.store.update((st) => { Object.assign(st.tickets.t1, { team: null, stage: 'built', kept: null, lastTeam: 1 }); });
  assert.equal(wrote(w).length, 0); assert.equal((await write(w)).ok, true); const two = await write(w); assert.deepEqual([two.ok, two.busy], [false, true]); await w.d.stopJob('q1'); assert.equal(wrote(w)[0].ended, true);
});
test('nobody else works in the worktree meanwhile, and it does not begin while somebody does', async () => {
  const w = await built({ script: plays({ write: ['hang'] }) }); const wt = w.t().worktree; const other = await w.admission.admit({ kind: 'chat', bot: 'taqa-1', worktree: wt }); const r = await write(w); assert.deepEqual([r.ok, r.busy], [false, true]); assert.match(r.why, /worktree/); other.release();
  assert.equal((await write(w)).ok, true); for (const kind of ['turn', 'chat', 'job']) assert.match((await w.admission.admit({ kind, bot: 'taqa-1', worktree: wt })).why, /the worktree already has a process/); await w.d.stopJob('q1');
});
