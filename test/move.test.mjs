// A ticket that was put into the wrong repository goes to the right one: by its Senior, who saw where the code is, or
// by JB. The same bots take it there, with what JB said and with the papers they made.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { world, plays, target, dirOf, cleanupWorlds } from './helpers/world.mjs';
import { tempRepo, git } from './helpers/repo.mjs';
import { open, answer } from '../src/door.mjs';

const made = []; test.after(() => { cleanupWorlds(); for (const r of made) r.remove(); });
const TWO = 'oxygenrx-scheduling';
// Two repositories that take tickets of the same list, and a third that does not.
async function two(o = {}) {
  const b = tempRepo({ 'README.md': '# the other one\n', 'src/box.mjs': 'box\n' }); made.push(b); await o.on?.(b);
  const extra = [{ name: TWO, path: b.repo, worktreeDir: path.join(b.root, 'worktrees'), clickupLists: ['L1'], about: 'the booking service' }, { name: 'elsewhere', path: b.repo, worktreeDir: path.join(b.root, 'w2'), clickupLists: ['L9'] }];
  const w = await world({ ...o, more: extra }); w.b = b; w.turns = () => w.runner.calls.map((s) => s.step); return w;
}
// The Senior wrote no plan: it says where the code is.
const there = (name, more = {}) => ({ noProof: true, result: 'blocked', ...more, after: (o) => { const f = path.join(dirOf(o), `${o.step}.json`); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), repository: name, why: 'The box is in the package of that repository.' })); fs.writeFileSync(path.join(dirOf(o), 'found.md'), 'the box is in src/box.mjs\n'); fs.writeFileSync(path.join(dirOf(o), 'fix.patch'), 'a patch\n'); return more.after?.(o); } });
const waits = (w) => open(w.store.get()).filter((d) => d.blocking);

test('the Senior sees that the code is in the other repository: the ticket goes there by itself', async () => {
  const w = await two({ script: plays({ plan: [there(TWO)] }) }); await w.d.queue(target('t1')); await w.drain(); const t = w.t(); const [first, second] = w.runner.calls;
  assert.deepEqual([t.stage, t.repo, t.kept, waits(w).length], ['built', TWO, 1, 0]); assert.ok(t.worktree.startsWith(path.join(w.b.root, 'worktrees'))); assert.equal(t.base, git(w.b.repo, 'rev-parse', 'origin/main'));
  assert.deepEqual([first.step, second.step, second.resume, second.bot.id === first.bot.id, second.cwd === t.worktree], ['plan', 'plan', false, true, true]);
  assert.match(first.prompt, /oxygenrx-scheduling`: the booking service/); assert.ok(!first.prompt.includes('elsewhere')); assert.match(second.prompt, /in the repository oxygenrx-scheduling/); assert.match(second.prompt, /The box is in the package of that repository\./);
  const papers = path.join(t.worktree, '.superpowers/company/OE-1/from-oxygenrx-frontend'); assert.deepEqual(fs.readdirSync(papers).sort(), ['fix.patch', 'found.md']); assert.match(second.prompt, /from-oxygenrx-frontend/);
  assert.deepEqual([t.moved.from, t.moved.by], ['oxygenrx-frontend', 'senior-1']); assert.ok(fs.existsSync(first.cwd), 'the first folder stays');
  assert.match(first.prompt, /This is no question to JB/); assert.match(second.prompt, /The company then asks JB whether it goes there/, 'it is not sent on a second time by itself');
});

test('sent on once, a second wish is a question for JB, and so is a repository that does not take the ticket', async () => {
  const w = await two({ script: plays({ plan: [there(TWO), there('oxygenrx-frontend', { question: 'Is it here or there?' })] }) }); await w.d.queue(target('t1')); await w.drain();
  assert.equal(w.t().repo, TWO); assert.equal(waits(w).length, 1); assert.deepEqual([waits(w)[0].kind, waits(w)[0].ask.to, waits(w)[0].choices], ['move', 'oxygenrx-frontend', ['Move it to oxygenrx-frontend', `Keep it in ${TWO}`, 'Drop it']]);
  const v = await two({ script: plays({ plan: [there('elsewhere', { question: 'Where does it go?' })] }) }); await v.d.queue(target('t1')); await v.drain(); assert.equal(v.t().repo, 'oxygenrx-frontend'); assert.match(waits(v)[0].question, /Where does it go/);
});

test('JB moves a ticket while a bot works on it: the bot stops, and what JB said goes along', async () => {
  const w = await two({ script: plays({ plan: [{ result: 'blocked', question: 'Which limit?' }, null, null], implement: ['hang'] }) }); await w.d.queue({ ...target('t1'), instructions: 'Keep it small.' }); await w.drain();
  await answer(w.store, waits(w)[0].id, { choice: null, text: 'Use 999' }); await w.d.tick(); for (let i = 0; i < 200 && w.t().step !== 'implement' ; i += 1) { await w.d.tick(); await new Promise((r) => setTimeout(r, 10)); }
  for (let i = 0; i < 200 && !w.t().turn; i += 1) await new Promise((r) => setTimeout(r, 10)); const old = w.t(); assert.equal(old.step, 'implement'); assert.ok(old.turn);
  assert.deepEqual(await w.d.move('t1', TWO), { ok: true, repo: TWO }); await w.drain(); const t = w.t(); const next = w.runner.calls[w.runner.calls.findIndex((s) => s.step === 'implement') + 1];
  assert.deepEqual([t.repo, t.stage, t.moved.by, t.instructions.text, Object.keys(w.store.get().attempts).length], [TWO, 'built', 'JB', 'Keep it small.', 0]); assert.equal(next.step, 'plan'); assert.match(next.prompt, /Use 999/); assert.match(next.prompt, /Keep it small/); assert.match(next.prompt, /JB moved this ticket/);
  assert.ok(git(old.worktree, 'rev-parse', 'HEAD'), 'the old folder is still a worktree');
});

test('a card that waits goes with the move, and a card nobody can answer any more is never left behind', async () => {
  const w = await two({ script: plays({ plan: [{ result: 'blocked', question: 'Which one?' }] }) }); await w.d.queue(target('t1')); await w.drain(); const card = waits(w)[0]; assert.ok(card);
  assert.equal((await w.d.move('t1', TWO)).ok, true); await w.drain(); assert.equal(waits(w).length, 0); assert.match(w.store.get().door.find((d) => d.id === card.id).answer.gone, /another repository/); assert.deepEqual([w.t().repo, w.t().stage], [TWO, 'built']);
});

test('a ticket in the queue changes its repository and keeps its place', async () => {
  const w = await two(); await w.d.pause(true); await w.d.queue(target('t1')); await w.d.queue(target('t2')); assert.equal((await w.d.move('t1', TWO)).ok, true); assert.deepEqual(w.store.get().queue, ['t1', 't2']); assert.deepEqual([w.t().stage, w.t().repo, w.t().team], ['queued', TWO, null]);
  await w.d.pause(false); await w.drain(); assert.equal(w.t().stage, 'built'); assert.ok(w.t().worktree.startsWith(w.b.root));
});

test('what cannot be moved says why, and nothing changes', async () => {
  const w = await two({ script: plays({ plan: [{ result: 'blocked', question: 'q' }] }) }); await w.d.queue(target('t1')); await w.drain(); const was = JSON.stringify(w.t());
  for (const [to, why] of [['oxygenrx-frontend', /already/], ['elsewhere', /do not take/], ['nowhere', /do not take/], [undefined, /do not take/]]) { const r = await w.d.move('t1', to); assert.equal(r.ok, false); assert.match(r.why, why); }
  assert.match((await w.d.move('t9', TWO)).why, /do not have/); assert.equal(JSON.stringify(w.t()), was);
  await w.d.takeOver('t1'); assert.match((await w.d.move('t1', TWO)).why, /own terminal/); await w.d.giveBack('t1');
  await w.d.hold('t1', { kind: 'taken-away', question: 'x', choices: ['Carry on with it'] }); assert.match((await w.d.move('t1', TWO)).why, /on hold/);
  const b = await two(); await b.go(); assert.equal(b.t().stage, 'built'); assert.match((await b.d.move('t1', TWO)).why, /do not have/);
});

test('the company stops in the middle of a move: the start after it finishes the move', async () => {
  const w = await two({ script: plays({ plan: [{ result: 'blocked', question: 'q' }] }) }); await w.d.queue(target('t1')); await w.drain();
  await w.store.update((st) => { st.tickets.t1.moveTo = { repo: TWO, by: 'JB', why: null }; st.tickets.t1.waiting = { ...st.tickets.t1.waiting, hold: 'it goes to another repository' }; });
  await w.restart(plays()); await w.drain(); assert.deepEqual([w.t().repo, w.t().stage, waits(w).length], [TWO, 'built', 0]);
});

test('put on again for another repository, a ticket begins there with nothing of the first folder', async () => {
  const w = await two({ script: plays({ plan: [there('elsewhere', { question: 'q' })] }) }); await w.d.queue(target('t1')); await w.drain(); await answer(w.store, waits(w)[0].id, { choice: null, text: 'x' }); await w.drain();
  await w.store.update((st) => { Object.assign(st.tickets.t1, { stage: 'dropped', team: null, kept: null }); }); const n = w.runner.calls.length; await w.d.pause(true);
  assert.deepEqual(await w.d.queue({ ...target('t1'), repo: TWO }), { ok: true }); assert.deepEqual([w.t().worktree, w.t().branch, w.t().base], [null, null, null]); await w.d.pause(false); await w.drain(); assert.ok(w.t().worktree.startsWith(w.b.root)); assert.deepEqual([w.t().stage, w.runner.calls[n].resume], ['built', false]);
});

test('the work is on the branch already: the plan says so, and the review comes next', async () => {
  const on = (b) => { git(b.repo, 'switch', '-q', '-c', 'OE-1/earlier', 'main'); fs.writeFileSync(path.join(b.repo, 'src/box.mjs'), 'a better box\n'); git(b.repo, 'commit', '-qam', 'fix: the box'); git(b.repo, 'switch', '-q', 'main'); };
  const built = { after: (o) => { const f = path.join(dirOf(o), `${o.step}.json`); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), built: true })); } };
  const w = await two({ on, script: plays({ plan: [there(TWO), built] }) }); await w.d.queue(target('t1')); await w.drain(); assert.deepEqual(w.turns(), ['plan', 'plan', 'review-plan', 'review-code', 'double-check']); assert.equal(w.t().stage, 'built'); assert.match(w.runner.calls[1].prompt, /holds 1 commit that is not on main/); assert.equal(git(w.t().worktree, 'log', '-1', '--format=%s'), 'fix: the box');
  // Said of a branch that holds nothing, it is only a word: the Junior writes the code.
  const v = await two({ script: plays({ plan: [built] }) }); await v.d.queue(target('t1')); await v.drain(); assert.ok(v.turns().includes('implement')); assert.ok(!v.runner.calls[0].prompt.includes('not on main'));
});

// ---------- two that want the same ticket at the same moment ----------

const MOVING = 'it goes to another repository';
const THREE = 'oxygenrx-api';
// Runs `fn` after the move has the ticket and before it is done.
const during = (w, fn) => { const real = w.admission.holdTicket; w.admission.holdTicket = async (id, why, check) => { const r = await real(id, why, check); if (why === MOVING && r) { w.admission.holdTicket = real; await fn(); } return r; }; };
const waiting = async (o = {}) => { const w = await two({ script: plays({ plan: [{ result: 'blocked', question: 'q' }] }), ...o }); await w.d.queue(target('t1')); await w.drain(); return w; };
const free = (w, id = 't1') => assert.ok(!w.t(id)?.moveTo && w.t(id)?.waiting?.hold !== MOVING, JSON.stringify(w.t(id)?.waiting));

test('a hold that comes during a move counts: the ticket stays, and what JB drops is not built elsewhere', async () => {
  const w = await waiting(); const n = w.runner.calls.length; let held = null; during(w, async () => { held = await w.d.hold('t1', { kind: 'taken-away', question: 'x', choices: ['Carry on with it', 'Drop it'] }); });
  const r = await w.d.move('t1', TWO); assert.equal(held.ok, true); assert.equal(r.ok, false); assert.match(r.why, /on hold/); free(w); assert.deepEqual([w.t().repo, w.t().waiting.hold, w.t().waiting.door], ['oxygenrx-frontend', 'taken-away', held.door]);
  await answer(w.store, held.door, { choice: 'Drop it' }); await w.drain(); assert.equal(w.t().stage, 'dropped'); assert.equal(w.runner.calls.length, n); assert.equal(w.t().repo, 'oxygenrx-frontend');
});

test('a take-over and a second move during a move are refused, and the first one arrives', async () => {
  const w = await waiting({ list: 1 }); w.cfg.repos.push({ ...w.cfg.repos.find((r) => r.name === TWO), name: THREE }); let over = null; let second = null;
  during(w, async () => { over = await w.d.takeOver('t1'); second = await w.d.move('t1', THREE); }); assert.deepEqual(await w.d.move('t1', TWO), { ok: true, repo: TWO });
  assert.equal(over.ok, false); assert.match(over.why, /on its way to oxygenrx-scheduling/); assert.equal(second.ok, false); assert.match(second.why, /on its way to oxygenrx-scheduling/); free(w); await w.drain(); assert.deepEqual([w.t().repo, w.t().stage], [TWO, 'built']);
  const v = await waiting(); v.cfg.repos.push({ ...v.cfg.repos.find((r) => r.name === TWO), name: THREE }); const both = await Promise.all([v.d.move('t1', TWO), v.d.move('t1', THREE)]); assert.deepEqual(both.map((r) => r.ok), [true, false]); free(v); await v.drain(); assert.deepEqual([v.t().repo, v.t().stage], [TWO, 'built']);
});

test('a ticket that is taken back from the queue, or dropped at its card, during a move is not moved', async () => {
  const w = await two(); await w.d.pause(true); await w.d.queue(target('t1')); let out = null; during(w, async () => { out = await w.d.unqueue('t1'); });
  const r = await w.d.move('t1', TWO); assert.equal(out.ok, true); assert.equal(r.ok, false); assert.equal(w.t(), undefined); assert.deepEqual(w.store.get().queue, []);
  const v = await two({ script: plays({ plan: ['nothing', 'nothing'] }) }); await v.d.queue(target('t1')); await v.drain(); const n = v.runner.calls.length; during(v, () => answer(v.store, waits(v)[0].id, { choice: 'Drop it' }));
  const s = await v.d.move('t1', TWO); assert.equal(s.ok, false); assert.match(s.why, /dropped/); await v.drain(); assert.deepEqual([v.t().stage, v.t().repo, v.runner.calls.length], ['dropped', 'oxygenrx-frontend', n]);
});

test('a ticket goes only where its own ClickUp list is taken', async () => {
  const more = (w) => { w.cfg.repos[0].clickupLists = ['L1', 'L2']; w.cfg.repos.find((r) => r.name === TWO).clickupLists = ['L2']; };
  const w = await two({ script: plays({ plan: [there(TWO, { question: 'Where?' })] }) }); more(w); await w.d.queue(target('t1')); await w.drain(); assert.equal(w.t().repo, 'oxygenrx-frontend'); assert.ok(!w.runner.calls[0].prompt.includes(TWO)); assert.match((await w.d.move('t1', TWO)).why, /do not take/);
  // The list JB reads now counts more than the one the ticket was on when he gave it to them.
  await w.store.update((st) => { st.listener = { rows: [{ id: 't1', listId: 'L2' }], at: Date.now() + 1000 }; }); assert.equal((await w.d.move('t1', TWO)).ok, true); assert.equal(w.t().repo, TWO);
  // It leaves that list while it is on its way: it stays where it is, and nothing is held.
  const v = await waiting(); during(v, () => { v.cfg.repos.find((r) => r.name === TWO).clickupLists = ['L9']; }); const r = await v.d.move('t1', TWO); assert.equal(r.ok, false); assert.match(r.why, /do not take/); free(v); assert.ok(v.t().waiting.door); assert.equal(waits(v).length, 1);
});

test('a move of a queued ticket that a stop cut off is finished before the teams are given out', async () => {
  const w = await two(); await w.d.pause(true); await w.d.queue(target('t1')); await w.d.queue(target('t2'));
  await w.store.update((st) => { st.tickets.t1.moveTo = { repo: TWO, by: 'JB', why: null }; st.tickets.t1.waiting = { hold: MOVING }; });
  await w.restart(plays()); await w.d.tick(); assert.deepEqual([w.t().repo, w.t().stage, w.t().waiting, w.store.get().queue], [TWO, 'queued', null, ['t1', 't2']]); await w.d.pause(false); await w.drain(); assert.equal(w.t().stage, 'built');
});

// ---------- who says where a ticket belongs ----------

test('JB chose the office himself: the Senior asks him before the ticket leaves it, and goes by his answer', async () => {
  const w = await two({ script: plays({ plan: [there(TWO)] }) }); await w.d.queue({ ...target('t1'), placed: 'JB' }); await w.drain();
  const [card] = waits(w); assert.equal(w.t().repo, 'oxygenrx-frontend'); assert.match(card.question, /Move it there/); assert.match(card.ask.why, /The box is in the package/); assert.equal(card.ask.recommended, `Move it to ${TWO}`); assert.match(w.runner.calls[0].prompt, /JB chose this repository himself/);
  await answer(w.store, card.id, { choice: `Move it to ${TWO}`, text: 'Keep the old one too.' }); await w.drain(); assert.deepEqual([w.t().repo, w.t().stage, waits(w).length, w.t().moved.by], [TWO, 'built', 0, 'JB']); assert.match(w.runner.calls[1].prompt, /Keep the old one too/); assert.equal(w.t().kept, 1);
});
test('JB keeps the ticket in the office he chose: no answer but the button moves it, however often its Senior wants to', async () => {
  const w = await two({ script: plays({ plan: [there(TWO), there(TWO)] }) }); await w.d.queue({ ...target('t1'), placed: 'JB' }); await w.drain(); const [first] = waits(w);
  await answer(w.store, first.id, { choice: 'Keep it in oxygenrx-frontend', text: 'Wrap the box here.' }); await w.drain(); assert.equal(w.t().repo, 'oxygenrx-frontend'); assert.match(w.runner.calls[1].prompt, /Wrap the box here/); const [second] = waits(w); assert.equal(second.kind, 'move'); assert.notEqual(second.id, first.id);
  await answer(w.store, second.id, { choice: 'Keep it in oxygenrx-frontend' }); await w.drain(); assert.deepEqual([w.t().repo, w.t().stage, waits(w).length], ['oxygenrx-frontend', 'built', 0]);
});
test('ClickUp moved the ticket to another list since JB looked: nothing is set up in an office that does not take it', async () => {
  const w = await two({ clickup: { list: { t1: 'L2' } } }); w.cfg.repos.find((r) => r.name === TWO).clickupLists = ['L2']; await w.d.queue(target('t1')); await w.drain(); const [card] = waits(w); assert.deepEqual([card.kind, card.choices, w.t().stage, w.t().worktree, w.runner.calls.length], ['move', [`Move it to ${TWO}`, 'Drop it'], 'setup', null, 0]); assert.match(card.question, /a list that oxygenrx-frontend does not take/);
  await w.store.update((st) => { st.listener = { rows: [{ id: 't1', listId: 'L1' }], at: 5 }; }); // what JB's list said before that
  await answer(w.store, card.id, { choice: `Move it to ${TWO}` }); await w.drain(); assert.deepEqual([w.t().repo, w.t().stage, waits(w).length], [TWO, 'built', 0]);
  const v = await two({ clickup: { list: { t1: 'L7' } } }); await v.d.queue(target('t1')); await v.drain(); assert.deepEqual([waits(v)[0].kind, v.t().worktree, v.runner.calls.length], ['setup', null, 0]); assert.match(waits(v)[0].question, /not on a configured list/);
});

test('the bots decide: it begins where they had it, else where its branch is, else in the first repository', async () => {
  const w = await two(); const all = w.cfg.repos.filter((r) => ['oxygenrx-frontend', TWO].includes(r.name)); assert.equal(w.d.homeOf('t1', 'OE-1', all).name, 'oxygenrx-frontend');
  git(w.b.repo, 'branch', 'OE-1/earlier'); assert.equal(w.d.homeOf('t1', 'OE-1', all).name, TWO); assert.equal(w.d.homeOf('t1', 'OE-10', all).name, 'oxygenrx-frontend'); git(w.b.repo, 'branch', 'OE-1/second'); assert.equal(w.d.homeOf('t1', 'OE-1', all).name, TWO, 'two branches are work too');
  await w.d.pause(true); await w.d.queue({ ...target('t1'), placed: 'bots' }); assert.equal(w.d.homeOf('t1', 'OE-1', all).name, 'oxygenrx-frontend'); assert.equal(w.t().placed, 'bots');
});
