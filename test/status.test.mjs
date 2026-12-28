import test from 'node:test';
import assert from 'node:assert/strict';
import { decide, reached, owned, setStatus } from '../src/status.mjs';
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
