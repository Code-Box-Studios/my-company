// A conflict that is being solved, or is solved, while the world around it changes: development, the ticket, the
// settings, or the company itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cleanupWorlds, plays, target } from './helpers/world.mjs';
import { git } from './helpers/repo.mjs';
import { rig, solves, listen, MERGE, BACK, MINE, AGAIN } from './helpers/landing-rig.mjs';
import { answer } from '../src/door.mjs';
import { doubted } from '../src/landing.mjs';

test.after(cleanupWorlds);
const F = 'README.md'; const BOTH = 'mine and theirs\n'; const good = (files = { [F]: BOTH }, ...more) => solves(files, ...more);
const TYPES = [{ name: 'Types', run: ['sh', '-c', '! grep -q BROKEN README.md && ! grep -q GONE dev.txt'] }];
const mine = { before: (o) => fs.writeFileSync(path.join(o.cwd, F), 'mine\n') };
// A ticket that changed the same line as development. turns: what the Development Claude does, one after the other.
async function clash(turns = [good()], o = {}) {
  const w = await rig({ solve: true, script: plays({ implement: [mine, ...(o.implement ?? [])], correct: [], solve: turns }), ...o }); w.theirs(F, 'theirs\n'); if (!o.waits) await w.build(); return w;
}
const jobs = (w) => w.runner.calls.filter((c) => c.step === 'solve'); const land = (w, t) => w.t(t).land; const recs = (w) => Object.values(w.store.get().attempts).filter((a) => a.kind === 'job');
const merges = (w) => { try { return fs.readdirSync(path.join(w.stateDir, 'merges')); } catch { return []; } }; const onDev = (w, file) => git(w.r.remote, 'show', `development:${file}`);
// The Development Claude is in its turn, and stays there until the test ends it.
const HANG = { ...good(), hang: true }; const solving = (w, n = 1) => w.until(() => jobs(w).length === n && Boolean(w.d.working('dev-branch')), 'the bot is at work'); const put = async (w, t = 't1') => assert.deepEqual(await w.d.queue(target(t)), { ok: true });
const during = async (turns = [HANG], o) => { const w = await clash(turns, { ...o, waits: true }); await put(w); await solving(w); return w; };

test('development moves while the card is open: elsewhere keeps the card, the same place brings a new round', async () => {
  const w = await clash([good(), good({ [F]: 'all three\n' })], { checks: TYPES }); const first = w.card(); w.theirs('other.txt', 'x\n'); await w.listed(); await w.rest(); assert.equal(w.card().id, first.id); w.theirs(F, 'theirs again\n'); await w.listed(); await w.rest(); const card = w.card(); assert.notEqual(card.id, first.id); assert.equal(card.kind, 'solved'); assert.equal(jobs(w).length, 2); assert.notEqual(jobs(w)[1].cwd, jobs(w)[0].cwd);
  await w.press(MERGE); assert.equal(onDev(w, F), 'all three'); assert.equal(onDev(w, 'other.txt'), 'x'); assert.equal(w.merges(), 1);
});
test('development moved before the press: the merged files are checked anew before anything is sent', async () => {
  const w = await clash([good()], { checks: TYPES }); w.theirs('other.txt', 'x\n'); w.boxed.length = 0; await w.press(MERGE); assert.equal(w.boxed.length, 1); assert.equal(w.merges(), 1); assert.equal(onDev(w, 'other.txt'), 'x');
  const v = await clash([good()], { checks: TYPES }); const first = v.card(); v.theirs('dev.txt', 'GONE\n'); const dev = v.ref('development'); await v.press(MERGE); assert.deepEqual([v.ref('development'), v.ref(v.t().branch)], [dev, null], 'nothing was written'); const card = v.card(); assert.notEqual(card.id, first.id); assert.deepEqual([card.kind, card.ask.of.checks[0].ok, card.ask.recommended], ['solved', false, null]);
});
test('development changes a file the bot changed beside them, while the card is open: a new round', async () => {
  const beside = (n) => good({ [F]: BOTH, 'dev.txt': `${n}\n` }, { files: [{ file: F, how: 'x' }], extra: [{ file: 'dev.txt', why: 'It names the line.' }] }); const w = await clash([beside(1), beside(2)]); const first = w.card(); w.theirs('dev.txt', 'theirs\n'); await w.listed(); await w.rest(); assert.notEqual(w.card().id, first.id); assert.equal(jobs(w).length, 2); await w.press(MERGE); assert.equal(onDev(w, 'dev.txt'), '2');
});
test('development moves into the same place while the bot is at work: its turn ends, and it begins with what is there now', async () => {
  const w = await during([HANG, good({ [F]: 'all three\n' })]); const [first] = recs(w); w.theirs(F, 'theirs again\n'); await w.listed(); await w.until(() => jobs(w).length === 2); await w.rest(); assert.equal(w.card().kind, 'solved'); assert.ok(!recs(w).some((r) => r.solve === first.solve)); assert.equal(merges(w).length, 1); await w.press(MERGE); assert.equal(onDev(w, F), 'all three');
});
test('a check is red because of what came into development later: the bot begins with development as it is now', async () => {
  const w = await clash([good(), good({ [F]: BOTH, 'dev.txt': 'fixed\n' }, { files: [{ file: F, how: 'x' }], extra: [{ file: 'dev.txt', why: 'the merge needs it' }] })], { checks: TYPES }); w.theirs('dev.txt', 'GONE\n'); await w.press(MERGE); assert.equal(w.card().ask.of.checks[0].ok, false);
  await w.press(AGAIN, 'Make it work.'); const j = jobs(w); assert.equal(j.length, 2); assert.notEqual(j[1].cwd, j[0].cwd); assert.match(j[1].prompt, /Make it work\./); assert.deepEqual([w.card().kind, w.card().ask.of.checks[0].ok], ['solved', true]); await w.press(MERGE); assert.equal(onDev(w, 'dev.txt'), 'fixed');
});
test('development moved while the bot was at work, and the check of the two together is red: it begins with development as it is now', async () => {
  const w = await during([HANG, good({ [F]: BOTH, 'dev.txt': 'fixed\n' }, { files: [{ file: F, how: 'x' }], extra: [{ file: 'dev.txt', why: 'the merge needs it' }] })], { checks: TYPES }); w.theirs('dev.txt', 'GONE\n'); w.runner.finish(); await w.rest(); const j = jobs(w); assert.equal(j.length, 2); assert.notEqual(j[1].cwd, j[0].cwd); assert.match(j[1].prompt, /check "Types"/); assert.equal(w.card().ask.of.checks[0].ok, true);
});
test('development moves into the same place after the press, between the two writes: JB is asked again', async () => {
  const w = await clash([good(), good({ [F]: 'all three\n' })]); w.between(() => { w.theirs(F, 'theirs again\n'); }); await w.press(MERGE); assert.equal(w.merges(), 0); assert.equal(w.card().kind, 'solved'); assert.equal(jobs(w).length, 2); await w.press(MERGE); assert.equal(onDev(w, F), 'all three');
});
test('a commit made by hand after the card, and one that takes the conflict away', async () => {
  const w = await clash([good(), good()]); const { worktree } = w.t(); fs.writeFileSync(path.join(worktree, 'more.txt'), 'x\n'); git(worktree, 'add', 'more.txt'); git(worktree, 'commit', '-q', '-m', 'more'); await w.press(MERGE); assert.equal(w.merges(), 0); assert.equal(w.card().ask.of.work, w.tip()); assert.equal(jobs(w).length, 1, 'the solution fits the new commit too'); await w.press(MERGE); assert.equal(onDev(w, 'more.txt'), 'x');
  const v = await during(); v.theirs(F, '# scratch\n'); await v.listed(); await v.until(() => v.cards().length && !recs(v).length); await v.rest(); assert.equal(v.card().kind, 'review'); assert.deepEqual([recs(v), v.admission.active().length], [[], 0]);
});
test('a commit made by hand after the card: the checks on the new card are of the files with it', async () => {
  const w = await clash([good(), good()], { checks: [{ name: 'Tests', run: ['sh', '-c', '! test -e more.txt'] }] }); assert.equal(w.card().ask.of.checks[0].ok, true); const { worktree } = w.t(); fs.writeFileSync(path.join(worktree, 'more.txt'), 'x\n'); git(worktree, 'add', 'more.txt'); git(worktree, 'commit', '-q', '-m', 'more'); await w.press(MERGE); assert.equal(w.merges(), 0); assert.deepEqual([w.card().ask.of.checks[0].ok, w.card().ask.recommended], [false, null]);
});
test('what a bot cannot decide is JB\'s from the start: a deleted file, a dependency file, too little disk', async () => {
  const w = await clash([], { waits: true }); w.theirs('package.json', '{"name":"theirs"}\n'); w.r.keep = true; await w.build(); assert.ok(w.card());
  const v = await clash([], { waits: true }); v.free = 1; await v.build(); const card = v.card(); assert.deepEqual([card.kind, jobs(v).length], ['conflict', 0]); assert.match(card.ask.lines.join('\n'), /The disk has/); assert.ok(!/\?/.test(card.ask.need)); assert.ok(card.choices.includes('Try again'));
  const x = await rig({ solve: true, script: plays({ implement: [mine] }) }); git(x.dev, 'fetch', '-q'); git(x.dev, 'switch', '-q', '-C', 'tmp', 'origin/development'); git(x.dev, 'rm', '-q', F); git(x.dev, '-c', 'user.name=O', '-c', 'user.email=o@scratch.invalid', 'commit', '-q', '-m', 'gone'); git(x.dev, 'push', '-q', 'origin', 'tmp:development'); await x.build();
  assert.deepEqual([x.card().kind, x.card().choices, jobs(x).length], ['conflict', [MINE, BACK], 0]); assert.match(x.card().ask.lines.join('\n'), /README\.md/);
});
test('a conflict card from before there was a bot for it is looked at once more', async () => {
  const w = await rig({ script: plays({ implement: [mine] }) }); w.theirs(F, 'theirs\n'); await w.build(); assert.equal(w.card().kind, 'conflict'); w.solveNow(); await w.again(plays({ solve: [good()] })); await w.rest(); assert.equal(w.card().kind, 'solved'); assert.equal(jobs(w).length, 1);
});
test('another ticket is asked about while the bot solves the first one', async () => {
  const w = await during(); await put(w, 't2'); await w.until(() => w.cards().length); assert.deepEqual(w.cards().map((c) => [c.ticket, c.kind]), [['t2', 'review']]); await w.say(MERGE); await w.until(() => land(w, 't2').state === 'done'); assert.equal(w.merges(), 1); assert.equal(land(w).state, 'solve'); w.runner.finish(); await w.rest(); assert.equal(w.cards()[0].ticket, 't1'); assert.equal(w.card().kind, 'solved'); await w.press(MERGE); assert.equal(w.merges(), 2);
});
test('two conflicts wait for the one bot: one after the other', async () => {
  const w = await rig({ solve: true, script: plays({ implement: [mine, mine], solve: [good(), solves({ [F]: 'two\n' }, null, { meanwhile: (o) => fs.writeFileSync(path.join(o.cwd, '.superpowers', 'OE-2', `solve-${o.attempt}.json`), JSON.stringify({ outcome: 'solved', summary: 's', files: [{ file: F, how: 'x' }], extra: [] })) })] }) }); w.theirs(F, 'theirs\n'); await w.build('t1'); await w.build('t2'); assert.deepEqual(w.cards().map((c) => c.kind), ['solved', 'solved']); assert.equal(merges(w).length, 2);
});
test('an error in the turn counts as a try and is told; one that never spoke begins a new conversation', async () => {
  const w = await clash([{ ok: false, error: 'the model failed', events: [{ kind: 'say', text: 'Reading.' }] }, { ok: false, error: 'no such conversation', silent: true }, good()]); const j = jobs(w); assert.equal(j.length, 3); assert.match(j[1].prompt, /ended with an error: the model failed/); assert.equal(w.card().kind, 'solved'); assert.equal(land(w).solve.tries, 2); assert.deepEqual(j.map((c) => c.resume), [false, true, false]);
});
test('the state came from its copy: a press on a solved card counts no more, and the solution is still there', async () => {
  const w = await clash(); await w.d.pause(true); await w.say(MERGE); await w.rest(); assert.equal(land(w).state, 'go'); await w.store.update((st) => { doubted(st); st.paused = false; }); await w.rest(); const card = w.card(); assert.equal(card.kind, 'solved'); assert.match(card.ask.lines[0], /You approved this before/); assert.equal(jobs(w).length, 1); assert.equal(w.merges(), 0);
});
test('ClickUp takes the ticket away after the press on a solved card: nothing is sent', async () => { const w = await clash(); w.cu.set?.('t1', { status: 'in progress' }); await listen(w, 'ready for qa'); assert.equal(w.merges(), 0); assert.equal(w.card().kind, 'solved'); });

// The settings are read when the company starts.
const settings = (w, checks) => { w.cfg.repos[0].land.checks = checks; };
test('the settings name another check than the card shows: it runs first, and JB is asked anew', async () => {
  const w = await clash(); const first = w.card(); assert.deepEqual(first.ask.of.checks, []); settings(w, TYPES); await w.again(plays({})); await w.rest(); const card = w.card();
  assert.notEqual(card.id, first.id); assert.deepEqual(card.ask.of.checks.map((c) => [c.name, c.ok]), [['Types', true]]); assert.equal(card.ask.recommended, MERGE); await w.rest(); assert.equal(w.card().id, card.id, 'and once only'); await w.press(MERGE); assert.equal(w.merges(), 1);
});
test('a check of the same name runs something else now, and JB pressed before the company started again: nothing is sent', async () => {
  const w = await clash([good()], { checks: TYPES }); await w.say(MERGE); settings(w, [{ name: 'Types', run: ['false'] }]); await w.again(plays({ solve: [good(), good(), good()] })); await w.rest();
  const card = w.card(); assert.deepEqual(card.ask.of.checks.map((c) => [c.name, c.ok]), [['Types', false]]); assert.equal(card.ask.recommended, null); assert.equal(w.merges(), 0); assert.equal(w.ref(w.t().branch), null);
});
test('one more check stands in the settings after he pressed: he sees its result before anything is sent', async () => {
  const w = await clash([good()], { checks: TYPES }); await w.say(MERGE); settings(w, [...TYPES, { name: 'Tests', run: ['false'] }]); await w.again(plays({ solve: [good(), good(), good()] })); await w.rest();
  assert.deepEqual(w.card().ask.of.checks.map((c) => [c.name, c.ok]), [['Types', true], ['Tests', false]]); assert.equal(w.merges(), 0);
});
const ASKS = solves({}, { outcome: 'question', question: 'Which name stays?', why: 'Both renamed it.', options: [{ label: 'Ours', means: 'x' }, { label: 'Theirs', means: 'y' }], recommended: 'Ours', because: 'z' }); const past = /earlier state of the two sides[\s\S]*Which name stays\?[\s\S]*Ours/;
test('what a bot asked about has changed: the question goes, and it begins with what is there now', async () => {
  const w = await clash([ASKS, good()]); const card = w.card(); assert.equal(card.kind, 'merge-question'); w.theirs('other.txt', 'x\n'); await w.listed(); await w.rest(); assert.equal(w.card().id, card.id, 'elsewhere keeps it');
  w.theirs(F, 'theirs again\n'); await w.listed(); await w.rest(); assert.equal(w.card().kind, 'solved'); assert.equal(jobs(w).length, 2); assert.notEqual(jobs(w)[1].cwd, jobs(w)[0].cwd); assert.ok(!jobs(w)[1].prompt.includes('Which name stays?'));
});
test('JB answers a question whose files have changed meanwhile: a new folder, and his answer is history there', async () => {
  const w = await clash([ASKS, good()]); w.theirs(F, 'theirs again\n'); await w.press('Ours'); assert.equal(w.card().kind, 'solved'); assert.notEqual(jobs(w)[1].cwd, jobs(w)[0].cwd); const { prompt } = jobs(w)[1]; assert.match(prompt, past); assert.ok(!/What JB said about this merge\n/.test(prompt), 'it is no instruction for these files');
});
test('an answer that was followed is history once the files change; what he said about the merge itself stays', async () => {
  const w = await clash([ASKS, good(), good(), good({ [F]: 'all\n' })]); await w.press('Ours'); assert.match(jobs(w)[1].prompt, /What JB said about this merge\n[\s\S]*My answer: Ours/); await w.press(AGAIN, 'Keep both lines.'); w.theirs(F, 'theirs again\n'); await w.listed(); await w.rest();
  const { prompt } = jobs(w)[3]; assert.match(prompt, past); assert.match(prompt, /What JB said about this merge\n[\s\S]*Keep both lines\./); assert.ok(prompt.split('My answer: Ours').length === 2, 'once');
});
test('what he said is kept when it was saved in the form before this one', async () => {
  const w = await clash([good(), good()]); await w.store.update((st) => { st.tickets.t1.land.solve.said = ['You asked: "Which name stays?" My answer: Ours', 'You asked: "May the bar go?" Keep it.', 'Keep the blue line.']; delete st.tickets.t1.land.solve.past; }); await w.again(plays({ solve: [good()] })); await w.press(AGAIN, 'And the red one.');
  const { prompt } = jobs(w).at(-1); assert.match(prompt, past); assert.match(prompt, /What JB said about this merge\n[\s\S]*May the bar go\?" Keep it\.[\s\S]*Keep the blue line\.[\s\S]*And the red one\./); assert.ok(prompt.indexOf('My answer: Ours') > prompt.indexOf('earlier state of the two sides'), 'the old answer is history: it is not known which files it was about');
});
const FULL = /^Your disk is full\. The Development Claude/;
test('too little room on the disk: JB is not asked who merges, and the bot begins by itself once there is room', async () => {
  const w = await clash([good()], { waits: true }); w.free = 1; await w.build(); const first = w.card(); assert.match(first.ask.need, FULL); assert.deepEqual([first.ask.type, first.ask.full, first.ask.recommended, first.choices, jobs(w).length], ['room', true, null, ['Try again', MINE, BACK], 0]);
  await w.rest(); assert.equal(w.card().id, first.id, 'the card stays while there is no room'); w.free = 1e12; w.later(1); await w.rest(); const card = w.card(); assert.deepEqual([card.kind, jobs(w).length], ['solved', 1]); assert.match(w.store.get().door.find((d) => d.id === first.id).answer.gone, /room/); await w.press(MERGE); assert.equal(onDev(w, F), 'mine and theirs');
});
test('too little room, and he presses before there is any: he is told the same again, and nothing is lost', async () => {
  const w = await clash([good()], { waits: true }); w.free = 1; await w.build(); const first = w.card(); await w.press('Try again'); const card = w.card(); assert.notEqual(card.id, first.id); assert.match(card.ask.need, FULL); assert.equal(jobs(w).length, 0); w.free = 1e12; w.later(1); await w.rest(); assert.equal(w.card().kind, 'solved');
  const v = await clash([good()], { waits: true }); v.free = 1; await v.build(); v.free = 1e12; v.later(1); await v.press(MINE); assert.equal(v.t().land.state, 'mine', 'his answer counts, also when there is room by then'); assert.equal(jobs(v).length, 0);
});
test('a card about the disk from before it had its own form is written anew', async () => {
  const w = await clash([good()], { waits: true }); w.free = 1; await w.build(); await w.store.update((st) => { delete st.tickets.t1.land.solve.full; const d = st.door.find((x) => x.id === st.tickets.t1.land.card); delete d.ask.full; d.ask.run = 'sudo x'; d.ask.need = 'This conflicts with development in 1 file. Who merges it?'; }); await w.rest(); assert.match(w.card().ask.need, FULL); assert.equal(w.cards().length, 1);
  await w.store.update((st) => { st.door.find((x) => x.id === st.tickets.t1.land.card).ask.run = 'sudo x'; }); const { id } = w.card(); await w.rest(); assert.notEqual(w.card().id, id, 'and one with a command that says nothing of what has to be deleted first'); assert.equal(w.card().ask.run, undefined);
});
