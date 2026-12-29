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
  assert.ok(!second.prompt.includes('"repository"'), 'it is not sent on a second time by itself');
});

test('sent on once, a second wish is a question for JB, and so is a repository that does not take the ticket', async () => {
  const w = await two({ script: plays({ plan: [there(TWO), there('oxygenrx-frontend', { question: 'Is it here or there?' })] }) }); await w.d.queue(target('t1')); await w.drain();
  assert.equal(w.t().repo, TWO); assert.equal(waits(w).length, 1); assert.match(waits(w)[0].question, /Is it here or there/);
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
