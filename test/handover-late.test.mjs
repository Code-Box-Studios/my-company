// What changes while a merged ticket is on its way to QA: its subtasks, its place, what JB says, and later rounds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cleanupWorlds } from './helpers/world.mjs';
import { brief, handed, MERGE, merged, MYSELF } from './helpers/handover-rig.mjs';
import { STATUSES } from '../src/clickup-fake.mjs';
import { say } from '../src/chat.mjs';
import { closeServers, serve } from './helpers/serve.mjs';

test.after(async () => { await closeServers(); cleanupWorlds(); });
const done = (w) => { assert.equal(w.q()?.state, 'done', JSON.stringify([w.q(), w.held().map((c) => c.ask?.lines)])); assert.deepEqual([w.held().length, w.t().kept, w.errors], [0, null, []]); };
const FAMILY = { statuses: { t1: 'selected for development', a: 'in progress', b: 'backlog', c: 'ready for qa', g: 'backlog' }, clickup: { parent: { a: 't1', b: 't1', c: 't1', g: 'c' }, assignees: { b: [9] } } };
const left = (w) => w.q().left.map((x) => [x.id, x.why]);

test('a pause and a hold stop it before the next write, and it goes on after', async () => {
  let w; w = await handed({ over: {} }); w.after = { open: async () => { await w.d.pause(true); } }; await w.build(); await w.press(MERGE); assert.deepEqual([w.creates(), w.posts().length, w.held().length], [1, 0, 0]); w.later(30); await w.rest(); assert.equal(w.posts().length, 0); w.after = {}; await w.d.pause(false); await w.rest(); done(w);
  let v; v = await handed(); const waits = (x) => v.store.update((st) => { st.tickets.t1.waiting = x; }); v.after = { comment: async () => { v.after = {}; await waits({ hold: 'x', door: 'y' }); } }; await v.build(); await v.press(MERGE); assert.deepEqual([v.posts().length, v.status(), v.held().length], [1, 'dev review', 0]); await waits(null); await v.rest(); done(v); assert.equal(v.posts().length, 1);
});
test('a colleague merges the pull request into main between the brief and the status, also with the branch taken away', async () => {
  for (const gone of [false, true]) { let w; w = await handed(); w.after = { comment: async () => { w.mergePr({ gone }); } }; await w.build(); await w.press(MERGE); done(w); assert.deepEqual([w.creates(), w.prs().length, w.posts().length, w.status()], [1, 1, 1, 'ready for qa']); }
});
test('JB talks to its bots while the Senior writes: the texts are not thrown away', async () => {
  const w = await handed({ over: { write: [{ hang: true }] } }); await w.build(); await w.say(MERGE); await w.until(() => w.q()?.attempt); await say(w.d, w.store, { ticket: 't1', text: 'How is it going?' }); for (let i = 0; i < 5; i += 1) { await w.d.tick(); w.land.tick(); await w.land.idle(); } assert.ok(!w.asked()[0].ended); w.runner.finish(); await w.rest(); done(w); assert.equal(w.asked().length, 1);
});
test('stop waits for a write that is on its way', async () => {
  let w; let open; const gate = new Promise((r) => { open = r; }); w = await handed(); let at = false; w.before = { comment: async () => { at = true; await gate; } }; await w.build(); await w.say(MERGE); const going = w.rest().catch(() => {}); for (let i = 0; i < 400 && !at; i += 1) await new Promise((r) => { setTimeout(r, 10); }); assert.ok(at); let over = false; const stop = w.land.stop().then(() => { over = true; }); await new Promise((r) => { setTimeout(r, 50); }); assert.equal(over, false); open(); await stop; assert.equal(w.posts().length, 1); assert.equal(w.q().writing, null); assert.equal(w.status(), 'dev review'); await going;
});
test('no paper and no text of a ticket outlives its hand-over, and the writer reads JB\'s own rules', async () => {
  let seen; const w = await handed({ over: { write: [{ before: (o) => { seen = { dir: o.ctx.papers, names: fs.readdirSync(o.ctx.papers), ticket: fs.readFileSync(path.join(o.ctx.papers, 'ticket.md'), 'utf8') }; } }] } }); w.cu.comments = [{ id: '2', comment_text: 'The second.', user: { id: 9, username: 'Tess' }, date: '2000' }, { id: '1', comment_text: 'The first.', user: { id: 9, username: 'Tess' }, date: '1000' }]; await w.build(); await w.press(MERGE); done(w);
  for (const n of ['ticket.md', 'check.md', 'commits.txt', 'changes.diff', 'pr-rules.md', 'brief-rules.md', 'plan.md']) assert.ok(seen.names.includes(n), n); assert.ok(seen.ticket.indexOf('The first.') < seen.ticket.indexOf('The second.')); assert.equal(fs.existsSync(seen.dir), false); assert.ok(!JSON.stringify(w.q()).includes('What does this PR do'));
});

test('JB does it himself: the papers go, and the team is free once ClickUp shows it', async () => {
  const w = await merged({ over: { write: [{ question: 'Which of the two?' }] } }); assert.ok(fs.readdirSync(path.join(w.stateDir, 'handover')).length); await w.tell(MYSELF); assert.deepEqual([w.q().state, w.t().kept, fs.readdirSync(path.join(w.stateDir, 'handover')).length], ['mine', 1, 0]); w.later(60); await w.list(); assert.deepEqual([w.t().kept, w.creates(), w.asked().length], [1, 0, 1]); w.cu.tasks.t1.status = 'ready for qa'; await w.list(); assert.equal(w.t().kept, null);
});
test('what the page gets of it: the step, the Senior at work on it, what came of it, and never the texts or their folder', async () => {
  const w = await handed({ ...FAMILY, over: { write: ['hang'] } }); await serve(w); await w.build(); assert.match(w.card().ask.options.find((o) => o.label === MERGE).means, /Then the company opens the pull request, posts the QA brief and sets ready for qa\./); await w.say(MERGE); await w.until(() => w.q()?.attempt); const read = async () => (await w.read('/api/state')).json(); let s = await read(); const t = s.tickets.t1.qa;
  assert.deepEqual([t.state, t.writes, t.pr, t.posted, t.card], ['write', true, null, [], null]); const jc = s.staff.find((b) => b.id === 'senior-1'); assert.deepEqual([jc.status, jc.ticketId, jc.step], ['working', 't1', 'write']);
  // Also while its team has the next ticket already: the Senior is shown with the one it writes about.
  await w.store.update((st) => { st.tickets.t9 = { ...structuredClone(st.tickets.t1), id: 't9', code: 'OE-9', stage: 'steps', team: 1, kept: 1, qa: null, land: null, merged: null, waiting: { hold: 'x', door: 'y' } }; }); assert.equal((await read()).staff.find((b) => b.id === 'senior-1').ticketId, 't1'); assert.equal((await read()).staff.find((b) => b.id === 'junior-1').ticketId, 't9'); await w.store.update((st) => { delete st.tickets.t9; });
  w.runner.finish(); await w.rest(); await w.d.stopJob(w.q().id); await w.rest(); done(w); s = await read(); const e = s.tickets.t1.qa;
  assert.deepEqual([e.state, e.pr.number, e.posted.map((x) => x.id).sort(), e.moved.map((x) => x.id), e.left.map((x) => x.id)], ['done', 1, ['a', 'g', 't1'], ['a', 'g', 't1'], ['b']]); const raw = JSON.stringify(s); for (const no of ['QA manual testing', 'handover', w.q().id]) assert.ok(!raw.includes(no), no);
  const v = await merged({ off: true }); assert.match(JSON.stringify(v.store.get().door), /Its bots stay on the ticket until ClickUp shows it as ready for qa/); const u = await merged({ over: { write: [{ question: 'Which?' }] } }); await serve(u); const x = (await u.read('/api/state')).json(); assert.deepEqual([x.tickets.t1.qa.card, x.staff.find((b) => b.id === 'senior-1').status], [u.one().id, 'door']);
});
test('the answers the office takes: the card of now, a button or words where words may stand, and no bots at work', async () => {
  const w = await merged({ over: { write: [{ question: 'Which of the two?' }] } }); await serve(w); const c = w.one(); assert.equal(c.kind, 'qa-question'); assert.equal((await w.answer(c.id, null, ' ')).status, 400); assert.equal((await w.answer(c.id, 'Merge')).status, 400);
  await w.store.update((st) => { st.tickets.t1.qa.card = 'door-other'; }); const { pokes } = w; const r = await w.answer(c.id, MYSELF); assert.equal(r.status, 409); assert.match(r.json().why, /has changed/); assert.ok(w.pokes > pokes); await w.store.update((st) => { st.tickets.t1.qa.card = c.id; });
  await w.store.update((st) => { st.tickets.t1.team = 1; }); assert.equal((await w.answer(c.id, MYSELF)).json().why, 'The bots are working on it now.'); await w.store.update((st) => { st.tickets.t1.team = null; }); assert.equal((await w.answer(c.id, null, 'The first.')).status, 200); await w.rest(); done(w); assert.match(w.asked()[1].prompt, /My answer: The first\./);
  const v = await merged({ clickup: { statuses: STATUSES.filter((s) => s !== 'ready for qa') } }); await serve(v); const d = v.one(); assert.equal((await v.answer(d.id, null, 'words')).status, 400); assert.equal((await v.answer(d.id, MYSELF)).status, 200); await v.rest(); assert.deepEqual([v.q().state, v.held().length, v.t().kept], ['mine', 0, 1]);
});
