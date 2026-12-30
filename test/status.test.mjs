import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, family, mayWrite, MERGED, needsQa, owned, reached, setStatus, toQa, withQa } from '../src/status.mjs';
import { fakeWorld, cleanup, CFG } from './helpers/fake-clickup.mjs';

test.after(cleanup);
// fake(statuses, opts) → the real ClickUp module over a made-up ClickUp; c.mutations lists the calls that got through the guard
const fake = async (statuses, opts) => { const w = await fakeWorld(statuses, opts); return Object.assign(w.clickup, { mutations: w.mutations, prompts: w.prompts, description: w.description, world: w }); };

test('the two moves follow the skill\'s table', () => {
  for (const s of ['backlog', 'selected for development', 'paused', 'qa failed']) assert.equal(decide(s, 'in progress'), 'set');
  for (const s of ['in progress', 'dev review', 'ready for qa', 'deployed on qa', 'done']) assert.equal(decide(s, 'in progress'), 'leave');
  assert.equal(decide('in progress', 'dev review'), 'set'); assert.equal(decide('ready for qa', 'dev review'), 'leave');
  for (const s of ['backlog', 'selected for development', 'paused', 'qa failed']) assert.equal(decide(s, 'dev review'), 'set');
  assert.equal(decide('In Progress ', 'dev review'), 'set'); assert.equal(decide('in progress', 'ready for qa'), 'leave'); assert.equal(decide('in progress', 'done'), 'leave');
});
test('a status further along counts as reached', () => {
  assert.equal(reached('ready for qa', 'dev review'), true); assert.equal(reached('in progress', 'dev review'), false); assert.equal(reached('qa failed', 'in progress'), false);
  assert.equal(reached('in progress', 'in progress'), true); assert.equal(reached('dev review', 'in progress'), true); assert.equal(reached('qa failed', 'dev review'), false); assert.equal(reached('backlog', 'dev review'), false);
  for (const s of ['deployed on qa', 'qa in progress', 'ready for release', 'done', 'closed']) assert.equal(reached(s, 'dev review'), true);
  assert.equal(reached('shipped', 'dev review'), false); assert.equal(reached('shipped', 'dev review', ['Shipped']), true);
});
test('owned: JB is an assignee and the list is a configured one', () => {
  const t = { assignees: [{ id: '7' }], listId: 'L1' }; assert.deepEqual(owned(t, { id: 7 }, CFG), { ok: true });
  assert.match(owned({ ...t, assignees: [{ id: '8' }] }, { id: '7' }, CFG).why, /no longer JB's/); assert.match(owned({ ...t, assignees: [] }, { id: '7' }, CFG).why, /no longer JB's/); assert.match(owned(t, null, CFG).why, /no longer JB's/);
  assert.match(owned({ ...t, listId: 'L9' }, { id: '7' }, CFG).why, /not on a configured list/); assert.match(owned({ ...t, listId: null }, { id: '7' }, CFG).why, /not on a configured list/); assert.equal(owned(t, { id: '7' }, { repos: [] }).ok, false);
});
test('a move is made, checked and read back', async () => { const c = await fake({ a: 'in progress' }); const r = await setStatus('a', 'dev review', c, CFG); assert.deepEqual(r.moved, [{ id: 'a', from: 'in progress', to: 'dev review' }]); assert.equal(r.ok, true); assert.deepEqual(c.mutations, [{ task_id: 'a', status: 'dev review' }]); assert.deepEqual(c.world.reads, ['a', 'a']); });
test('work that starts moves the ticket to in progress', async () => { for (const s of ['backlog', 'selected for development', 'paused', 'qa failed']) { const r = await setStatus('a', 'in progress', await fake({ a: s }), CFG); assert.deepEqual(r.moved, [{ id: 'a', from: s, to: 'in progress' }]); } });
test('a ticket QA already has is left and still counts', async () => { const c = await fake({ a: 'ready for qa' }); const r = await setStatus('a', 'dev review', c, CFG); assert.equal(r.ok, true); assert.deepEqual(r.moved, []); assert.equal(r.left[0].status, 'ready for qa'); assert.deepEqual(c.mutations, []); });
test('an update that did not take is not ok', async () => { const r = await setStatus('a', 'dev review', await fake({ a: 'in progress' }, { updateDoesNothing: true }), CFG); assert.equal(r.ok, false); assert.match(r.why, /still "in progress"/); });
test('a run that made no update call is not ok', async () => assert.equal((await setStatus('a', 'dev review', await fake({ a: 'in progress' }, { tries: [] }), CFG)).ok, false));
for (const [name, tries] of [['another task', [{ task_id: 'zzz', status: 'dev review' }]], ['an extra field', [{ task_id: 'a', status: 'dev review', name: 'x' }]], ['another status', [{ task_id: 'a', status: 'done' }]]])
  test(`an update with ${name} never reaches ClickUp`, async () => { const c = await fake({ a: 'in progress', zzz: 'in progress' }, { tries }); assert.equal((await setStatus('a', 'dev review', c, CFG)).ok, false); assert.deepEqual(c.mutations, []); });
test('the same update tried twice reaches ClickUp once', async () => { const c = await fake({ a: 'in progress' }, { tries: [{ task_id: 'a', status: 'dev review' }, { task_id: 'a', status: 'dev review' }] }); assert.equal((await setStatus('a', 'dev review', c, CFG)).ok, true); assert.equal(c.mutations.length, 1); });
test('a task reassigned since the list was read is not written', async () => { const c = await fake({ a: 'in progress' }, { assignees: { a: ['someone-else'] } }); assert.match((await setStatus('a', 'dev review', c, CFG)).why, /no longer JB's/); assert.deepEqual(c.mutations, []); });
test('a task on a list no repo names is not written', async () => { const c = await fake({ a: 'in progress' }, { list: { a: 'L9' } }); const r = await setStatus('a', 'dev review', c, CFG); assert.equal(r.ok, false); assert.match(r.why, /not on a configured list/); assert.deepEqual(c.mutations, []); });
test('a busy ClickUp slot is passed on as busy, not as a failure', async () => { const c = await fake({ a: 'in progress' }); await c.world.admission.admit({ kind: 'clickup' }); const r = await setStatus('a', 'dev review', c, CFG); assert.deepEqual([r.ok, r.busy], [false, true]); assert.deepEqual(c.mutations, []); });
test('a hold that lands between the read and the update: no update reaches ClickUp', async () => { const c = await fake({ a: 'in progress' }, { afterRead: (w) => w.admission.holdTicket('a', 'taken away') }); const r2 = await setStatus('a', 'dev review', c, CFG); assert.equal(r2.ok, false); assert.equal(r2.busy, true); assert.deepEqual(c.mutations, []); });
test('a status that is already reached is not written again', async () => { const c = await fake({ a: 'dev review' }); assert.equal((await setStatus('a', 'dev review', c, CFG)).ok, true); assert.deepEqual(c.mutations, []); });
test('a status name the list does not have is not ok', async () => { const c = await fake({ a: 'in progress' }, { statuses: ['in progress', 'done'] }); const r = await setStatus('a', 'dev review', c, CFG); assert.equal(r.ok, false); assert.match(r.why, /no status "dev review"/); assert.deepEqual(c.mutations, []); });
test('the status is written as the list spells it', async () => { const c = await fake({ a: 'in progress' }, { statuses: ['in progress', 'Dev Review', 'done'] }); const r = await setStatus('a', 'dev review', c, CFG); assert.equal(r.ok, true); assert.deepEqual(c.mutations, [{ task_id: 'a', status: 'Dev Review' }]); });
test('a status the company does not move from is not ok and is not written', async () => { const c = await fake({ a: 'blocked' }, { statuses: ['blocked', 'dev review'] }); const r = await setStatus('a', 'dev review', c, CFG); assert.equal(r.ok, false); assert.match(r.why, /"blocked"/); assert.deepEqual(c.mutations, []); });
test('a ticket that cannot be read is not ok', async () => { const c = await fake({}); assert.match((await setStatus('a', 'dev review', c, CFG)).why, /did not return the task/); });
test('a parent that is someone else\'s keeps its status', async () => {
  const c = await fake({ a: 'backlog', p: 'backlog', g: 'backlog' }, { parent: { a: 'p', p: 'g' }, assignees: { p: ['someone-else'] } }); const r = await setStatus('a', 'in progress', c, CFG);
  assert.equal(r.ok, true); assert.deepEqual(r.moved.map((m) => m.id), ['a']); assert.deepEqual(c.mutations, [{ task_id: 'a', status: 'in progress' }]); assert.match(r.left[0].why, /parent is no longer JB's/); assert.ok(!c.world.reads.includes('g')); // the walk stops there
});
test('a parent of JB\'s starts with its subtask, and so does the parent above it', async () => { const c = await fake({ a: 'backlog', p: 'selected for development', g: 'paused' }, { parent: { a: 'p', p: 'g' } }); const r = await setStatus('a', 'in progress', c, CFG); assert.deepEqual(r.moved.map((m) => [m.id, m.from, m.to]), [['a', 'backlog', 'in progress'], ['p', 'selected for development', 'in progress'], ['g', 'paused', 'in progress']]); });
test('a parent of JB\'s moves to dev review only when every subtask is there', async () => {
  const c = await fake({ a: 'in progress', b: 'in progress', p: 'in progress' }, { parent: { a: 'p', b: 'p' } }); const r = await setStatus('a', 'dev review', c, CFG);
  assert.equal(r.ok, true); assert.deepEqual(r.moved.map((m) => m.id), ['a']); assert.match(r.left[0].why, /not every subtask/); assert.equal(c.world.tasks.p.status, 'in progress');
  const r2 = await setStatus('b', 'dev review', c, CFG); assert.deepEqual(r2.moved.map((m) => m.id), ['b', 'p']); assert.equal(c.world.tasks.p.status, 'dev review');
});
test('a parent on a list no repo names keeps its status', async () => { const c = await fake({ a: 'backlog', p: 'backlog' }, { parent: { a: 'p' }, list: { p: 'L9' } }); const r = await setStatus('a', 'in progress', c, CFG); assert.deepEqual(r.moved.map((m) => m.id), ['a']); assert.equal(c.world.tasks.p.status, 'backlog'); });
test('a parent QA already has is left where it is', async () => { const c = await fake({ a: 'in progress', p: 'ready for qa' }, { parent: { a: 'p' } }); const r = await setStatus('a', 'dev review', c, CFG); assert.equal(r.ok, true); assert.deepEqual(c.mutations, [{ task_id: 'a', status: 'dev review' }]); assert.equal(c.world.tasks.p.status, 'ready for qa'); });
test('every call of a move names the ticket it is for', async () => { const c = await fake({ a: 'backlog', p: 'backlog' }, { parent: { a: 'p' } }); const seen = []; const start = c.world.admission.start; c.world.admission.start = (req, spawn) => { seen.push(req.ticket); return start(req, spawn); }; await setStatus('a', 'in progress', c, CFG); assert.ok(seen.length >= 5); assert.deepEqual([...new Set(seen.slice(1))], ['a']); assert.equal(seen[0], null); /* who JB is names no ticket */ });
test('the status run never sees ticket text', async () => { const c = await fake({ a: 'in progress' }); await setStatus('a', 'dev review', c, CFG); assert.ok(c.prompts.length >= 3); assert.ok(c.prompts.every((p) => !p.includes(c.description('a')))); });

// ---------- ready for qa, and the family of a ticket ----------
const ME_ = { id: '7' }; const REPO = CFG.repos[0];
test('with QA or past it, by one rule, and by the closed statuses of the task\'s own list', () => {
  for (const s of ['ready for qa', 'Ready for QA ', 'approved', 'deployed on qa', 'qa in progress', 'ready for release', 'done', 'closed']) assert.equal(withQa(s), true, s); for (const s of ['dev review', 'qa failed', 'in progress', 'backlog', 'shipped', '', null]) assert.equal(withQa(s), false, String(s)); assert.equal(withQa('Shipped', ['shipped']), true);
  assert.equal(reached('dev review', 'ready for qa'), false); assert.equal(reached('qa failed', 'ready for qa'), false); assert.equal(reached('deployed on qa', 'ready for qa'), true); assert.deepEqual(MERGED, ['ready for qa', 'approved', 'deployed on qa', 'qa in progress', 'ready for release', 'done', 'closed']);
});
test('a task is moved to ready for qa from where work ends, and never away from QA', async () => {
  for (const s of ['backlog', 'selected for development', 'paused', 'in progress', 'dev review', 'qa failed']) { const c = await fake({ a: s }); const r = await toQa((await c.ticket('a')).ticket, c, 'a'); assert.deepEqual(r, { ok: true, moved: { from: s, to: 'ready for qa' }, left: null }, s); }
  for (const s of ['ready for qa', 'deployed on qa', 'qa in progress', 'ready for release', 'done']) { const c = await fake({ a: s }); const r = await toQa((await c.ticket('a')).ticket, c, 'a'); assert.deepEqual(r, { ok: true, moved: null, left: null }, s); assert.equal(c.world.mutations.length, 0); }
  const own = await fake({ a: 'Shipped' }); assert.deepEqual(await toQa({ ...(await own.ticket('a')).ticket, closedStatuses: ['shipped'] }, own, 'a'), { ok: true, moved: null, left: null }); assert.equal(own.world.mutations.length, 0);
});
test('a list without the status, a status nobody moves from, and an update that did not take', async () => {
  const c = await fake({ a: 'dev review' }, { statuses: ['dev review', 'done'] }); const r = await toQa((await c.ticket('a')).ticket, c, 'a'); assert.equal(r.ok, true); assert.match(r.left, /no status "ready for qa"/); assert.equal(c.world.mutations.length, 0);
  const b = await fake({ a: 'blocked' }, { statuses: ['blocked', 'ready for qa'] }); assert.match((await toQa((await b.ticket('a')).ticket, b, 'a')).left, /blocked/);
  const n = await fake({ a: 'dev review' }, { updateDoesNothing: true }); const x = await toQa((await n.ticket('a')).ticket, n, 'a'); assert.equal(x.ok, false); assert.match(x.why, /still "dev review"/);
});
test('the family of a ticket is read at every level, whatever the status in between', async () => {
  const c = await fake({ r: 'dev review', a: 'ready for qa', b: 'backlog', g: 'backlog' }, { parent: { a: 'r', b: 'r', g: 'a' }, assignees: { b: ['someone-else'] } }); const f = await family('r', c, ME_, CFG); assert.equal(f.ok, true); assert.equal(f.whole, true);
  assert.deepEqual(f.tasks.map((t) => [t.id, t.own, t.line, needsQa(t)]), [['r', true, [], true], ['a', true, ['r'], false], ['b', false, ['r'], false], ['g', true, ['a', 'r'], true]]); assert.deepEqual(f.tasks[0].closed, ['done']);
});
test('a family that cannot be read to its end says so', async () => {
  const many = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`s${i}`, 'backlog'])); const parent = Object.fromEntries(Object.keys(many).map((k) => [k, 'r'])); const c = await fake({ r: 'dev review', ...many }, { parent }); const f = await family('r', c, ME_, CFG); assert.equal(f.whole, false); assert.equal(f.tasks.length, 60);
  const d = await fake({ r: 'dev review', a: 'backlog' }, { parent: { a: 'r' } }); const real = d.tasks; d.tasks = async (ids, ...more) => { const x = await real(ids, ...more); delete x.tickets.a; return x; }; const g = await family('r', d, ME_, CFG); assert.equal(g.whole, false); assert.deepEqual(g.missing, ['a']); assert.equal((await family('zz', c, ME_, CFG)).ok, false);
  const e = await fake({ r: 'dev review', a: 'backlog' }, { parent: { a: 'r', r: 'a' } }); assert.equal((await family('r', e, ME_, CFG)).tasks.length, 2); await c.world.admission.admit({ kind: 'clickup' }); assert.equal((await family('r', c, ME_, CFG)).busy, true);
});
test('a write is let through only for a task that is JB\'s, on a known list, in this very ticket', async () => {
  const at = { me: ME_, cfg: CFG, repo: REPO, forTicket: 'r' }; const set = () => fake({ r: 'dev review', a: 'dev review', g: 'dev review', z: 'dev review' }, { parent: { a: 'r', g: 'a' } }); const c = await set(); const may = (id, line, x = c) => mayWrite(id, { line, clickup: x, ...at });
  for (const [id, line] of [['r', []], ['a', ['r']], ['g', ['a', 'r']]]) { const r = await may(id, line); assert.equal(r.ok, true, id); assert.equal(r.task.id, id); assert.ok(r.task.statuses.includes('ready for qa')); }
  const no = async (change, re, id = 'g', line = ['a', 'r']) => { const x = await set(); change(x.world.tasks); const r = await may(id, line, x); assert.equal(r.ok, false); assert.equal(r.unread, undefined); assert.match(r.why, re); };
  await no((t) => { t.g.assignees = [{ id: 9 }]; }, /no longer JB's/); await no((t) => { t.g.list = { id: 'L9' }; }, /configured list/); await no((t) => { t.g.parent = 'z'; }, /another parent/); await no((t) => { t.a.parent = 'z'; }, /another parent/); await no((t) => { t.r.status = 'qa failed'; }, /qa failed/); await no((t) => { t.r.assignees = []; }, /no longer JB's/);
  await no((t) => { t.r.list = { id: 'L2' }; }, /another repository/); await no((t) => { t.r.list = { id: 'L2' }; }, /another repository/, 'r', []); await no((t) => { t.r.status = 'qa failed'; }, /qa failed/, 'r', []);
  const x = await set(); delete x.world.tasks.a; const r = await may('g', ['a', 'r'], x); assert.deepEqual([r.ok, r.unread], [false, true]); await c.world.admission.admit({ kind: 'clickup' }); assert.deepEqual([(await may('r', [])).busy, (await may('r', [])).unread], [true, true]);
});
