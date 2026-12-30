import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openState } from '../src/state.mjs';
import { createAdmission } from '../src/admission.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-adm-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const floors = { availGb: 4, pressure: 10, estGb: 0.6 };
const pc = (availGb) => async () => ({ availGb, pressure: 0, load1: 1, cores: 16 });
let n = 0; let store; let a; let processes;
const fakeProcess = (attempt) => { processes.add(attempt); return { attempt }; };
async function make(opts = {}) {
  store = await openState(path.join(root, `s${n++}`)); processes = new Set();
  a = createAdmission({ store, readPc: pc(9), floors, ...opts });
  return a;
}

test('two starts at once at the floor: one gets in', async () => {
  await make({ readPc: pc(4.5) });
  const [x, y] = await Promise.all([a.admit({ kind: 'turn', bot: 'senior-1', worktree: '/w1' }), a.admit({ kind: 'chat', bot: 'senior-2', worktree: '/w2' })]);
  assert.deepEqual([x.ok, y.ok], [true, false]); assert.match(y.why, /3\.9 GB/); assert.equal(y.busy, true);
});
test('a poll and a refresh at once: one ClickUp run, and the other is told busy', async () => { await make(); const [x, y] = await Promise.all([a.admit({ kind: 'clickup' }), a.admit({ kind: 'clickup' })]); assert.deepEqual([x.ok, y.ok, y.busy], [true, false, true]); });
test('a busy bot and a busy worktree are refused', async () => {
  await make(); const first = await a.admit({ kind: 'turn', bot: 'senior-1', worktree: '/w1' });
  assert.equal((await a.admit({ kind: 'chat', bot: 'senior-1', worktree: '/w9' })).ok, false);
  assert.equal((await a.admit({ kind: 'turn', bot: 'junior-1', worktree: '/w1' })).ok, false);
  first.release(); assert.equal((await a.admit({ kind: 'turn', bot: 'junior-1', worktree: '/w1' })).ok, true);
});
test('pause refuses turns, chat and setup and lets a ClickUp run through', async () => {
  await make(); await store.update((st) => { st.paused = true; });
  for (const kind of ['turn', 'chat', 'setup']) { const r = await a.admit({ kind, bot: `b-${kind}`, worktree: `/w-${kind}` }); assert.deepEqual([r.ok, r.busy], [false, true]); assert.match(r.why, /paused/); }
  assert.equal((await a.admit({ kind: 'clickup' })).ok, true);
});
test('a ticket on hold is refused even when everything else is free', async () => { await make(); await store.update((st) => { st.tickets.t1 = { waiting: { hold: 'taken away' } }; }); assert.equal((await a.admit({ kind: 'turn', bot: 'senior-1', worktree: '/w1', ticket: 't1' })).ok, false); });
test('a ticket JB has taken over is refused, also for a ClickUp call', async () => { await make(); await store.update((st) => { st.tickets.t1 = { waiting: { jb: true } }; }); for (const kind of ['turn', 'chat', 'setup', 'clickup']) assert.equal((await a.admit({ kind, bot: `b-${kind}`, ticket: 't1' })).ok, false, kind); });
test('a ticket with a question at the door starts no step, and can still be talked about', async () => {
  await make(); await store.update((st) => { st.tickets.t1 = { waiting: { door: 'd1' } }; });
  assert.equal((await a.admit({ kind: 'turn', bot: 'senior-1', worktree: '/w1', ticket: 't1' })).ok, false); assert.equal((await a.admit({ kind: 'setup', ticket: 't1' })).ok, false);
  assert.equal((await a.admit({ kind: 'chat', bot: 'senior-1', worktree: '/w1', ticket: 't1' })).ok, true);
});
test('the reservation and the attempt record are one write', async () => { await make(); const r = await a.admit({ kind: 'turn', bot: 'senior-1', worktree: '/w1', ticket: 't2' }); assert.deepEqual(Object.keys(store.get().attempts), [r.attempt]); assert.equal(store.get().attempts[r.attempt].ticket, 't2'); });
test('the attempt record names the kind, the bot, the messages and the time, and a step is written on its ticket', async () => {
  await make({ now: () => 1000 }); await store.update((st) => { st.tickets.t1 = { waiting: null, turn: null }; });
  const r = await a.admit({ kind: 'turn', bot: 'senior-1', worktree: '/w1', ticket: 't1', messages: ['m1'], turn: { bot: 'senior-1', step: 'plan', headAtStart: 'abc' } });
  assert.deepEqual(store.get().attempts[r.attempt], { kind: 'turn', bot: 'senior-1', ticket: 't1', messages: ['m1'], startedAt: 1000 });
  assert.deepEqual(store.get().tickets.t1.turn, { bot: 'senior-1', step: 'plan', headAtStart: 'abc', attempt: r.attempt, startedAt: 1000 });
});
test('a refusal writes nothing', async () => { await make({ readPc: pc(1) }); const r = await a.admit({ kind: 'turn', bot: 'senior-1', worktree: '/w1', ticket: 't1' }); assert.equal(r.ok, false); assert.deepEqual(store.get().attempts, {}); assert.equal(a.active().length, 0); });
test('a hold that arrives between the reservation and the spawn waits, then finds the attempt and its process', async () => {
  await make(); let held;
  const r = await a.start({ kind: 'turn', bot: 'senior-1', worktree: '/w1', ticket: 't3' }, (attempt) => { held = a.holdTicket('t3', 'taken away'); return fakeProcess(attempt); });
  assert.equal(r.ok, true); assert.deepEqual(await held, [r.attempt]); assert.equal(processes.has(r.attempt), true); assert.ok(store.get().tickets.t3.waiting.hold);
});
test('a hold that comes first refuses the start, and nothing is spawned', async () => { await make(); await a.holdTicket('t4', 'x'); let spawned = 0; const r = await a.start({ kind: 'clickup', ticket: 't4' }, () => { spawned++; }); assert.deepEqual([r.ok, r.busy, spawned], [false, true, 0]); });
test('a hold keeps the door item the ticket already waits on', async () => { await make(); await store.update((st) => { st.tickets.t1 = { waiting: { door: 'd1' } }; }); await a.holdTicket('t1', 'taken away'); assert.deepEqual(store.get().tickets.t1.waiting, { door: 'd1', hold: 'taken away' }); });
test('a hold returns every attempt of the ticket and none of another', async () => {
  await make(); const x = await a.start({ kind: 'turn', bot: 'senior-1', worktree: '/w1', ticket: 't1' }, fakeProcess); const y = await a.start({ kind: 'clickup', ticket: 't1' }, fakeProcess); await a.start({ kind: 'turn', bot: 'senior-2', worktree: '/w2', ticket: 't2' }, fakeProcess);
  assert.deepEqual((await a.holdTicket('t1', 'x')).sort(), [x.attempt, y.attempt].sort());
});
test('a spawn that throws leaves no attempt and no reservation, and is a real failure', async () => {
  await make(); await store.update((st) => { st.tickets.t5 = { waiting: null, turn: null }; });
  const r = await a.start({ kind: 'turn', bot: 'senior-1', worktree: '/w1', ticket: 't5', turn: { bot: 'senior-1', step: 'plan' } }, () => { throw new Error('no such program'); });
  assert.deepEqual([r.ok, r.busy], [false, undefined]); assert.ok(r.why.includes('no such program')); assert.deepEqual(store.get().attempts, {}); assert.equal(a.active().length, 0); assert.equal(store.get().tickets.t5.turn, null);
});
test('a start gives back what the spawn returned, and its release frees the bot', async () => {
  await make(); const r = await a.start({ kind: 'turn', bot: 'senior-1', worktree: '/w1' }, async (attempt) => ({ pid: 7, attempt }));
  assert.equal(r.handle.pid, 7); assert.equal(r.handle.attempt, r.attempt); assert.equal(a.active().length, 1); assert.equal(a.active()[0].attempt, r.attempt);
  r.release(); assert.equal(a.active().length, 0); assert.equal((await a.admit({ kind: 'turn', bot: 'senior-1', worktree: '/w1' })).ok, true);
});
test('the floor is read again for every decision', async () => {
  const readings = [9, 3]; await make({ readPc: async () => ({ availGb: readings.shift(), pressure: 0, load1: 1, cores: 16 }) });
  const first = await a.admit({ kind: 'turn', bot: 'senior-1', worktree: '/w1' }); assert.equal(first.ok, true); first.release();
  const second = await a.admit({ kind: 'turn', bot: 'senior-1', worktree: '/w1' }); assert.equal(second.ok, false); assert.match(second.why, /GB of memory free/);
});
test('a process admitted more than 20 seconds ago is in the reading already', async () => {
  let t = 0; await make({ readPc: pc(4.5), now: () => t }); assert.equal((await a.admit({ kind: 'turn', bot: 'senior-1', worktree: '/w1' })).ok, true);
  t = 21_000; assert.equal((await a.admit({ kind: 'turn', bot: 'senior-2', worktree: '/w2' })).ok, true);
});
test('nothing is admitted before the Dispatcher is ready', async () => {
  let ready = false; await make({ ready: () => ready }); const r = await a.admit({ kind: 'clickup' }); assert.deepEqual([r.ok, r.busy], [false, true]); assert.match(r.why, /starting/);
  ready = true; assert.equal((await a.admit({ kind: 'clickup' })).ok, true);
});
test('a PC reading that fails refuses, and the next decision still runs', async () => {
  let fail = true; await make({ readPc: async () => { if (fail) throw new Error('no /proc'); return { availGb: 9, pressure: 0, load1: 1, cores: 16 }; } });
  const r = await a.admit({ kind: 'clickup' }); assert.deepEqual([r.ok, r.busy], [false, true]); assert.match(r.why, /no \/proc/);
  fail = false; assert.equal((await a.admit({ kind: 'clickup' })).ok, true);
});

test('a busy processor holds back a step and a Setup, and never a chat or a read', async () => {
  await make({ readPc: async () => ({ availGb: 9, pressure: 0, load1: 18.52, cores: 16 }) });
  const step = await a.admit({ kind: 'turn', bot: 'senior-1', worktree: '/w1', ticket: 't1', turn: { bot: 'senior-1', role: 'senior', step: 'implement' } }); assert.equal(step.ok, false); assert.match(step.why, /load 18\.52 is above 16 threads/);
  assert.match((await a.admit({ kind: 'setup', ticket: 't2' })).why, /load 18\.52/);
  assert.equal((await a.admit({ kind: 'chat', bot: 'senior-2', worktree: '/seat2' })).ok, true); // JB asks a bot at its seat
  assert.equal((await a.admit({ kind: 'turn', bot: 'senior-3', worktree: '/w3', ticket: 't3', turn: { bot: 'senior-3', role: 'senior', step: 'chat' } })).ok, true); // and a bot on its ticket
  assert.equal((await a.admit({ kind: 'clickup' })).ok, true); assert.equal((await a.admit({ kind: 'limits' })).ok, true);
});
test('memory holds back a chat as it holds back everything', async () => {
  await make({ readPc: async () => ({ availGb: 1, pressure: 0, load1: 18.52, cores: 16 }) });
  const r = await a.admit({ kind: 'chat', bot: 'senior-2', worktree: '/seat2' }); assert.equal(r.ok, false); assert.match(r.why, /GB of memory free/); assert.doesNotMatch(r.why, /load/);
});

test('what the one who asks looks at is asked in the update that gives the place', async () => {
  await make(); await store.update((st) => { st.tickets.t9 = { stage: 'built' }; }); const seen = []; const check = (st) => { seen.push(st.tickets.t9.stage); return st.tickets.t9.stage === 'built' ? null : 'the ticket is in work'; };
  const r = await a.admit({ kind: 'job', bot: 'senior-1', ticket: 't9', worktree: '/w8', check }); assert.equal(r.ok, true); r.release(); await store.update((st) => { st.tickets.t9.stage = 'steps'; }); const n = Object.keys(store.get().attempts).length;
  const no = await a.admit({ kind: 'job', bot: 'senior-1', ticket: 't9', worktree: '/w8', check }); assert.deepEqual([no.ok, no.busy, no.why], [false, true, 'the ticket is in work']); assert.equal(Object.keys(store.get().attempts).length, n); assert.deepEqual(seen, ['built', 'steps']);
});
test('a job that only reads and writes texts is not held back by a busy processor', async () => { await make({ readPc: async () => ({ availGb: 9, pressure: 0, load1: 99, cores: 16 }) }); assert.equal((await a.admit({ kind: 'job', bot: 'senior-1' })).ok, false); const r = await a.admit({ kind: 'job', bot: 'senior-1', light: true }); assert.equal(r.ok, true, r.why); });
