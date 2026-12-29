import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openState } from '../src/state.mjs';
import { open } from '../src/door.mjs';
import { diffTickets, route, listenOnce, resolveTarget, whyStop, codeOf, titleOf, TAG } from '../src/listener.mjs';

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const CFG = { repos: [{ name: 'oxygenrx-frontend', office: 'browns', clickupLists: ['L1', 'SHARED'] }, { name: 'oxygenrx-scheduling', office: 'browns', clickupLists: ['L2', 'SHARED'] }, { name: 'cbs-site', office: 'cbs', clickupLists: ['L1', 'C1'] }] };
const ME = { id: '7', username: 'JB' };
const row = (id, status, tags = []) => ({ id, status, priority: '', name: `[OE-${id}] t`, tags, listId: 'L1', parentId: null });
const full = (id, o = {}) => ({ id, name: `[OE-${id}] The title`, status: 'in progress', assignees: [{ id: '7', username: 'JB' }], listId: 'L1', list: 'Enhancements', closedStatuses: ['done'], description: 'Do the thing.', comments: [], ...o });

test('the first read seeds and reports nothing', () => assert.deepEqual(diffTickets(null, [row('1', 'in progress')]), []));
test('new, status, tag and gone are each seen', () => {
  const ev = diffTickets([row('1', 'in progress'), row('2', 'ready for qa'), row('3', 'paused')], [row('1', 'qa failed'), row('2', 'ready for qa', [TAG]), row('4', 'selected for development')]);
  assert.deepEqual(ev.map((e) => e.type).sort(), ['gone', 'new', 'status', 'tag']);
  assert.deepEqual(ev.find((e) => e.type === 'status'), { type: 'status', id: '1', from: 'in progress', to: 'qa failed' }); assert.deepEqual(ev.find((e) => e.type === 'tag'), { type: 'tag', id: '2', tag: TAG });
});
test('a tag that was already there is not news', () => assert.deepEqual(diffTickets([row('2', 'ready for qa', [TAG])], [row('2', 'ready for qa', [TAG])]), []));
test('a new ticket that already carries the approval is both', () => assert.deepEqual(diffTickets([], [row('5', 'ready for qa', [TAG])]).map((e) => e.type), ['new', 'tag']));
test('a status that only differs in case is no change', () => assert.deepEqual(diffTickets([row('1', 'In Progress')], [row('1', 'in progress')]), []));

const st = { tickets: { 1: { team: 1, stage: 'plan' }, 9: { team: null, stage: 'built' } } };
test('routes', () => {
  assert.deepEqual(route({ type: 'new', id: '5' }, st), { do: 'announce', id: '5' });
  assert.equal(route({ type: 'status', id: '9', from: 'ready for qa', to: 'qa failed' }, st).do, 'rework');
  assert.equal(route({ type: 'status', id: '7', from: 'ready for qa', to: 'qa failed' }, st).do, 'announce');
  assert.equal(route({ type: 'status', id: '1', from: 'in progress', to: 'paused' }, st).do, 'check-held');
  assert.equal(route({ type: 'gone', id: '1' }, st).do, 'check-held'); assert.equal(route({ type: 'gone', id: '7' }, st).do, 'update');
  assert.match(route({ type: 'tag', id: '7', tag: TAG }, st).question, /approved for qa/i); // the merge itself is phase 3
  assert.equal(route({ type: 'status', id: '1', from: 'selected for development', to: 'in progress' }, st).do, 'update'); assert.equal(route({ type: 'status', id: '9', from: 'dev review', to: 'ready for qa' }, st).do, 'update');
  assert.equal(route({ type: 'status', id: '9', from: 'in progress', to: 'paused' }, st).do, 'update'); // nobody holds it: nothing to stop
});
test('why a held ticket stops', () => {
  assert.equal(whyStop(full('1'), ME, CFG), null); assert.match(whyStop(full('1', { assignees: [{ id: '8' }] }), ME, CFG), /reassigned/); assert.match(whyStop(full('1', { listId: 'L9' }), ME, CFG), /list no repo/);
  assert.match(whyStop(full('1', { status: 'Paused' }), ME, CFG), /moved to paused/); assert.match(whyStop(full('1', { status: 'backlog' }), ME, CFG), /moved to backlog/); assert.match(whyStop(full('1', { status: 'done' }), ME, CFG), /closed/); assert.match(whyStop(full('1', { status: 'shipped', closedStatuses: ['shipped'] }), ME, CFG), /closed/);
  for (const s of ['selected for development', 'in progress', 'dev review', 'ready for qa', 'qa failed']) assert.equal(whyStop(full('1', { status: s }), ME, CFG), null);
});

// One listener world: a store seeded with rows and tickets, a ClickUp that answers from a script, a Dispatcher that records.
async function world({ rows = [row('1', 'in progress')], tickets = { 1: { team: 1, stage: 'plan' } }, next, fresh = {}, pending = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'company-listener-')); dirs.push(dir); const store = await openState(dir);
  await store.update((s) => { s.listener = { rows, at: 1000, error: null, pending, news: {} }; s.tickets = tickets; });
  const w = { store, holds: [], reworks: [], reads: [], notes: [], order: [] };
  w.clickup = { list: async () => (typeof next === 'function' ? next() : { ok: true, rows: next ?? rows }), me: async () => ({ ok: true, me: ME }), ticket: async (id) => { w.reads.push(id); w.order.push(`read ${id}`); const f = fresh[id]; return f === undefined ? { ok: false, why: 'ClickUp did not return the task' } : typeof f === 'function' ? f() : { ok: true, ticket: f }; } };
  w.releases = []; w.dispatcher = { release: async (id, why) => { w.releases.push([id, why]); }, hold: async (id, what) => { w.holds.push([id, what]); w.order.push(`hold ${id}`); }, rework: async (id, note) => { w.reworks.push([id, note]); w.order.push(`rework ${id}`); } };
  w.run = () => listenOnce({ store, clickup: w.clickup, dispatcher: w.dispatcher, cfg: CFG, now: () => 5000, notify: (item) => w.notes.push(item) });
  return w;
}

test('a list that is not ok changes nothing', async () => {
  const w = await world({ next: () => ({ ok: false, why: 'QA group: page 1 missing' }) }); const before = w.store.get().listener; const r = await w.run();
  assert.equal(r.events, 0); assert.deepEqual(w.store.get().listener.rows, before.rows); assert.equal(w.store.get().listener.at, 1000); assert.deepEqual(w.store.get().listener.error, { why: 'QA group: page 1 missing', at: 5000 }); assert.deepEqual(w.holds, []);
});
test('a busy list read changes nothing at all', async () => { const w = await world({ next: () => ({ ok: false, busy: true, why: 'a ClickUp run is already going' }) }); const before = structuredClone(w.store.get().listener); await w.run(); assert.deepEqual(w.store.get().listener, before); });
test('a good read after a failed one clears the reason and keeps the new rows with their age', async () => { const w = await world({ next: [row('1', 'in progress'), row('2', 'paused')] }); await w.store.update((s) => { s.listener.error = { why: 'x', at: 1 }; }); const r = await w.run(); assert.equal(r.events, 1); const l = w.store.get().listener; assert.equal(l.error, null); assert.equal(l.at, 5000); assert.equal(l.rows.length, 2); });
test('a new ticket is marked new and JB is told once', async () => { const w = await world({ next: [row('1', 'in progress'), row('2', 'selected for development')] }); await w.run(); assert.deepEqual(w.store.get().listener.news, { 2: { at: 5000, why: 'new' } }); assert.equal(w.notes.length, 1); assert.match(w.notes[0].question, /new ticket.*\[OE-2\]/i); await w.run(); assert.equal(w.notes.length, 1); });
test('a held ticket that is reassigned is stopped', async () => {
  const w = await world({ next: [], fresh: { 1: full('1', { assignees: [{ id: '8', username: 'someone' }] }) } }); await w.run();
  assert.equal(w.holds.length, 1); assert.equal(w.holds[0][0], '1'); assert.equal(w.holds[0][1].kind, 'taken-away'); assert.match(w.holds[0][1].question, /reassigned/); assert.deepEqual(w.order, ['read 1', 'hold 1']);
});
test('a held ticket is stopped before any other event is worked on', async () => {
  const w = await world({ rows: [row('1', 'in progress'), row('9', 'ready for qa')], tickets: { 1: { team: 1, stage: 'plan' }, 9: { team: null, stage: 'built', builtAt: 10 } }, next: [row('9', 'qa failed')], fresh: { 1: full('1', { status: 'done' }), 9: full('9', { status: 'qa failed', comments: [{ by: 'QA', at: 20, text: 'Broken.' }] }) } });
  await w.run(); assert.deepEqual(w.order, ['read 1', 'hold 1', 'read 9', 'rework 9']);
});
test('a held ticket closed during a turn is stopped', async () => { const w = await world({ next: [], fresh: { 1: full('1', { status: 'done' }) } }); await w.run(); assert.match(w.holds[0][1].question, /closed in ClickUp \(done\)/); assert.equal(w.store.get().tickets[1].clickupStatus, 'done'); });
test('a held ticket moved to backlog during a turn is stopped', async () => { const w = await world({ next: [], fresh: { 1: full('1', { status: 'backlog' }) } }); await w.run(); assert.match(w.holds[0][1].question, /moved to backlog/); });
test('a held ticket paused in ClickUp is stopped', async () => { const w = await world({ next: [row('1', 'paused')], fresh: { 1: full('1', { status: 'paused' }) } }); await w.run(); assert.match(w.holds[0][1].question, /moved to paused/); });
test('a held ticket whose fresh read fails is left for the next round', async () => {
  const w = await world({ next: [] }); await w.run(); assert.deepEqual(w.holds, []); assert.deepEqual(w.store.get().listener.pending, ['1']);
  w.clickup.ticket = async () => ({ ok: true, ticket: full('1', { status: 'done' }) }); await w.run(); assert.equal(w.holds.length, 1); assert.deepEqual(w.store.get().listener.pending, []);
});
test('a held ticket that only fell off a page is left alone', async () => { const w = await world({ next: [], fresh: { 1: full('1') } }); await w.run(); assert.deepEqual(w.holds, []); assert.deepEqual(w.reads, ['1']); assert.deepEqual(w.store.get().listener.pending, []); });
test('a failed ticket comes back with QA\'s newest comment', async () => {
  const comments = [{ by: 'QA', at: 5, text: 'An old remark.' }, { by: 'QA', at: 30, text: 'The total is wrong on mobile.' }, { by: 'QA', at: 20, text: 'Earlier note.' }, { by: 'JB', at: 40, text: 'QA brief: how to test.' }];
  const w = await world({ rows: [row('9', 'ready for qa')], tickets: { 9: { team: null, stage: 'built', builtAt: 10 } }, next: [row('9', 'qa failed')], fresh: { 9: full('9', { status: 'qa failed', comments }) } });
  await w.run(); assert.deepEqual(w.reworks, [['9', 'The total is wrong on mobile.']]);
});
test('a failed ticket with no comment of QA goes to the door and not to a team', async () => {
  const w = await world({ rows: [row('9', 'ready for qa')], tickets: { 9: { team: null, stage: 'built', builtAt: 10 } }, next: [row('9', 'qa failed')], fresh: { 9: full('9', { status: 'qa failed', comments: [{ by: 'QA', at: 5, text: 'Before the build.' }, { by: 'JB', at: 40, text: 'Mine.' }] }) } });
  await w.run(); assert.deepEqual(w.reworks, []); const item = open(w.store.get())[0]; assert.equal(item.blocking, false); assert.match(item.question, /no comment of QA/);
});
test('a failed ticket whose read fails is tried again next round', async () => {
  const w = await world({ rows: [row('9', 'ready for qa')], tickets: { 9: { team: null, stage: 'built', builtAt: 10 } }, next: [row('9', 'qa failed')] }); await w.run(); assert.deepEqual(w.reworks, []); assert.deepEqual(w.store.get().listener.pending, ['9']);
  w.clickup.ticket = async () => ({ ok: true, ticket: full('9', { status: 'qa failed', comments: [{ by: 'QA', at: 20, text: 'Broken.' }] }) }); await w.run(); assert.deepEqual(w.reworks, [['9', 'Broken.']]); assert.deepEqual(w.store.get().listener.pending, []);
});
test('a hand-made ticket that fails is marked and JB is told', async () => { const w = await world({ rows: [row('7', 'ready for qa')], tickets: {}, next: [row('7', 'qa failed')] }); await w.run(); assert.deepEqual(w.reworks, []); assert.equal(w.store.get().listener.news[7].why, 'qa failed'); assert.match(w.notes[0].question, /QA failed/); });
test('an approval for qa is shown at the door and nothing is merged', async () => { const w = await world({ rows: [row('7', 'ready for qa')], tickets: {}, next: [row('7', 'ready for qa', [TAG])] }); await w.run(); const item = open(w.store.get())[0]; assert.equal(item.blocking, false); assert.match(item.question, /approved for qa/); assert.deepEqual([w.holds, w.reworks], [[], []]); });
test('any other change of a ticket the company knows is written down', async () => { const w = await world({ rows: [row('9', 'dev review')], tickets: { 9: { team: null, stage: 'built' } }, next: [row('9', 'ready for qa')] }); await w.run(); assert.equal(w.store.get().tickets[9].clickupStatus, 'ready for qa'); assert.deepEqual(w.reads, []); });
test('a new mark goes when the ticket leaves the list', async () => { const w = await world({ next: [row('1', 'in progress'), row('2', 'paused')] }); await w.run(); w.clickup.list = async () => ({ ok: true, rows: [row('1', 'in progress')] }); await w.run(); assert.deepEqual(w.store.get().listener.news, {}); });

const ctxWith = ({ list = 'L1', assignees = ['7'], name = '[OE-1] [OXY] The title', read } = {}) => ({ cfg: CFG, me: ME, snapshot: [row('a', 'selected for development')],
  clickup: { ticket: async (id) => read ?? { ok: true, ticket: full(id, { name, listId: list, assignees: assignees.map((id2) => ({ id: id2, username: 'u' })), comments: [{ by: 'PO', at: 2, text: 'Second.' }, { by: 'PO', at: 1, text: 'First.' }] }) } } });
test('a ticket is mapped to its repo by its list', async () => { const r = await resolveTarget('a', ctxWith({ list: 'L1' })); assert.equal(r.target.repo, 'oxygenrx-frontend'); assert.deepEqual([r.target.id, r.target.code, r.target.title], ['a', 'OE-1', 'The title']); assert.ok(r.target.text.startsWith('Do the thing.')); assert.ok(r.target.text.indexOf('First.') < r.target.text.indexOf('Second.')); });
test('a ticket on an unknown list is refused', async () => assert.match((await resolveTarget('a', ctxWith({ list: 'L9' }))).why, /no repo/));
test('a list only a Code Box Studios repo names is no Browns Office ticket', async () => assert.match((await resolveTarget('a', ctxWith({ list: 'C1' }))).why, /no repo/));
test('a list two repos share asks which one', async () => { const r = await resolveTarget('a', ctxWith({ list: 'SHARED' })); assert.deepEqual(r.choices, ['oxygenrx-frontend', 'oxygenrx-scheduling']); assert.equal((await resolveTarget('a', { ...ctxWith({ list: 'SHARED' }), repo: 'oxygenrx-scheduling' })).ok, true); assert.equal((await resolveTarget('a', { ...ctxWith({ list: 'SHARED' }), repo: 'nope' })).ok, false); });
test('a list two repos share: the bots say where it begins when JB does not, and his choice is written down', async () => {
  const asked = []; const home = (id, code, repos) => { asked.push([id, code, repos.map((r) => r.name)]); return repos[1]; }; const c = { ...ctxWith({ list: 'SHARED' }), home }; const r = await resolveTarget('a', c); assert.deepEqual([r.target.repo, r.target.placed, r.target.list], ['oxygenrx-scheduling', 'bots', 'SHARED']); assert.deepEqual(asked, [['a', 'OE-1', ['oxygenrx-frontend', 'oxygenrx-scheduling']]]);
  const j = await resolveTarget('a', { ...c, repo: 'oxygenrx-frontend' }); assert.deepEqual([j.target.repo, j.target.placed], ['oxygenrx-frontend', 'JB']); assert.equal((await resolveTarget('a', { ...ctxWith({ list: 'L1' }), home })).target.placed, null); assert.equal(asked.length, 1);
});
test('a repo that is not the ticket\'s is refused', async () => assert.equal((await resolveTarget('a', { ...ctxWith({ list: 'L1' }), repo: 'oxygenrx-scheduling' })).ok, false));
test('a ticket that is not in JB\'s list is refused', async () => { const r = await resolveTarget('zzz', ctxWith({})); assert.equal(r.ok, false); assert.match(r.why, /not in JB's list/); });
test('a ticket reassigned since the last list read is refused', async () => assert.match((await resolveTarget('a', ctxWith({ assignees: ['someone-else'] }))).why, /no longer JB's/));
test('a name with no ticket code is refused', async () => assert.match((await resolveTarget('a', ctxWith({ name: 'No code here' }))).why, /code/));
test('a read that is busy or failed is passed on', async () => { assert.deepEqual(await resolveTarget('a', ctxWith({ read: { ok: false, busy: true, why: 'a ClickUp run is already going' } })), { ok: false, busy: true, why: 'a ClickUp run is already going' }); assert.deepEqual(await resolveTarget('a', ctxWith({ read: { ok: false, why: 'x' } })), { ok: false, why: 'x' }); });
test('the code and the title come from the name', () => { assert.equal(codeOf('[BR-382] [OXY] Booking page keeps loading'), 'BR-382'); assert.equal(titleOf('[BR-382] [OXY] Booking page keeps loading'), 'Booking page keeps loading'); assert.equal(codeOf('[OE-223-FE-1] Add reminder state'), 'OE-223-FE-1'); assert.equal(codeOf('[OXY] nothing'), null); assert.equal(codeOf('OE-1 no brackets'), null); assert.equal(titleOf('Plain name'), 'Plain name'); });

test('a kept ticket that left the list is read by itself: past the merge it lets its bots go, else it is asked again hours later', async () => {
  const kept = (id) => ({ id, team: null, kept: Number(id), stage: 'built' });
  const w = await world({ rows: [], next: [], tickets: { 1: kept('1'), 2: kept('2'), 3: kept('3') }, fresh: { 1: full('1', { status: 'done' }), 2: full('2', { status: 'dev review' }), 3: full('3', { status: 'ready for release' }) } });
  await w.run(); assert.deepEqual(w.reads, ['1', '2'], 'two in a round'); assert.deepEqual(w.releases, [['1', 'ClickUp shows it as done']]);
  await w.store.update((s) => { s.tickets[1].kept = null; }); await w.run(); assert.deepEqual(w.reads, ['1', '2', '3']); assert.equal(w.releases.length, 2); await w.store.update((s) => { s.tickets[3].kept = null; });
  await w.run(); assert.equal(w.reads.length, 3, 'not at every round'); await w.store.update((s) => { s.tickets[2].goneReadAt = 5000 - 7 * 3_600_000; }); w.clickup.ticket = async () => ({ ok: false, why: 'x' }); await w.run(); assert.equal(w.releases.length, 2);
  w.clickup.ticket = async () => ({ ok: true, ticket: full('2', { status: 'closed' }) }); await w.run(); assert.deepEqual(w.releases.at(-1), ['2', 'ClickUp shows it as closed']);
});
test('kept tickets that cannot be read do not keep the others from their turn', async () => {
  const kept = (id) => ({ id, team: null, kept: Number(id), stage: 'built' }); const w = await world({ rows: [], next: [], tickets: { 1: kept('1'), 2: kept('2'), 3: kept('3') }, fresh: { 3: full('3', { status: 'done' }) } });
  await w.run(); assert.deepEqual(w.reads, ['1', '2']); await w.run(); assert.deepEqual(w.reads.slice(2), ['3', '1']); assert.deepEqual(w.releases, [['3', 'ClickUp shows it as done']]);
});
test('a finished ticket that ClickUp shows past the development merge lets its bots go', async () => {
  const tickets = { 1: { id: '1', team: null, kept: 1, stage: 'built' }, 2: { id: '2', team: null, kept: 2, stage: 'built' }, 3: { id: '3', team: 3, kept: 3, stage: 'steps' }, 4: { id: '4', team: null, kept: null, stage: 'built' } };
  const rows = [row('1', 'ready for qa'), row('2', 'dev review'), row('3', 'ready for qa'), row('4', 'deployed on qa')];
  const w = await world({ rows, tickets }); await w.run();
  assert.deepEqual(w.releases, [['1', 'ClickUp shows it as ready for qa']]); // not the one still in dev review, not the one in work, not one that keeps no team
});
