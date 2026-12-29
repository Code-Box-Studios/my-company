// A finished ticket that conflicts with development: the Development Claude solves it, the company looks through the
// result and checks it, and JB says yes to exactly that.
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

test('a conflict is solved, shown with its checks, and one press merges exactly that', async () => {
  const w = await clash([good()], { checks: TYPES }); const card = w.card(); assert.equal(card.kind, 'solved'); assert.deepEqual(w.errors, []); assert.match(card.question, /OK to merge this into development\? 1 conflict is solved\./); const { of } = card.ask;
  assert.deepEqual([of.checks.map(({ name, ok }) => [name, ok]), of.report.files, of.report.summary, card.ask.recommended], [[['Types', true]], [{ file: F, how: 'Kept both.' }], 'Both are in.', MERGE]); assert.deepEqual(card.choices, [MERGE, AGAIN, BACK, MINE]); assert.match(card.ask.lines.join('\n'), /Types: ok\./); assert.match(card.ask.lines.join('\n'), /It changes 2 files in development: 2 lines added, 1 removed\./, 'the solved files are counted, not the ones with markers');
  const [job] = jobs(w); assert.equal(job.bot.id, 'dev-branch'); assert.ok(job.cwd.startsWith(path.join(w.stateDir, 'merges'))); assert.ok(job.prompt.includes(F)); assert.deepEqual(recs(w), [], 'the receipt is used up'); assert.equal(w.ref(w.t().branch), null, 'nothing was sent');
  const dev = w.ref('development'); await w.press(MERGE); assert.equal(onDev(w, F), BOTH.trim()); assert.equal(w.merges(), 1); assert.equal(git(w.r.remote, 'rev-parse', 'development^1'), dev); assert.equal(git(w.r.remote, 'rev-parse', 'development^2'), w.t().merged.tip); assert.equal(git(w.r.remote, 'rev-parse', 'development^{tree}'), of.tree);
  assert.equal(land(w).state, 'done'); assert.equal(land(w).solve, undefined); assert.deepEqual(merges(w), [], 'its folder is gone'); assert.equal(jobs(w).length, 1); assert.deepEqual(w.errors, []);
});
test('no check in the settings: nothing is said to be checked, and nothing is recommended', async () => { const w = await clash(); const card = w.card(); assert.equal(card.ask.recommended, null); assert.match(card.ask.lines.join('\n'), /nothing was run/); await w.press(MERGE); assert.equal(w.merges(), 1); });
test('a wrong result goes back to the same conversation, three times at most, then JB has the conflict with the reason', async () => {
  const w = await clash([solves({}, null), solves({ [F]: '<<<<<<< a\nx\n=======\ny\n>>>>>>> b\n' }), solves({ [F]: BOTH, 'src/hello.mjs': 'changed\n' }, { files: [{ file: F, how: 'x' }] })]); const card = w.card(); const j = jobs(w); assert.equal(j.length, 3); assert.equal(card.kind, 'conflict'); assert.deepEqual([j[0].resume, j[1].resume, j[2].resume], [false, true, true]); assert.equal(new Set(j.map((c) => c.cwd)).size, 1);
  assert.match(j[1].prompt, /no answer in the form/); assert.match(j[2].prompt, /conflict marker in line/); assert.match(card.ask.lines.join('\n'), /tried 3 times.*src\/hello\.mjs was changed/); assert.deepEqual(card.choices, ['Try again', MINE, BACK]); await w.listed(); await w.rest(); assert.equal(jobs(w).length, 3, 'and it does not begin by itself again');
  await w.press('Try again', 'Keep both lines.'); assert.equal(jobs(w).length >= 4, true); assert.match(jobs(w)[3].prompt, /Keep both lines\./); assert.equal(land(w).solve.round, 1);
});
test('a file it said nothing about, and one it gave no reason for, go back to it', async () => {
  const w = await clash([solves({ [F]: BOTH }, { files: [] }), solves({ [F]: BOTH, 'dev.txt': 'x\n' }, { files: [{ file: F, how: 'x' }], extra: [{ file: 'dev.txt', why: ' ' }] }), solves({}, { files: [{ file: F, how: 'x' }], extra: [{ file: 'dev.txt', why: 'It names the line.' }] })]); const j = jobs(w);
  assert.equal(j.length, 3); assert.match(j[1].prompt, /Say in "files" how you solved README\.md\./); assert.match(j[2].prompt, /Say in "extra" why the merge needs dev\.txt\./); assert.deepEqual([w.card().kind, w.card().ask.of.report.extra], ['solved', [{ file: 'dev.txt', why: 'It names the line.' }]]);
});
test('a red check goes back with what it said; red to the end is shown red, and not recommended', async () => {
  const bad = good({ [F]: 'BROKEN\n' }); const w = await clash([bad, good()], { checks: TYPES }); assert.equal(w.card().kind, 'solved'); assert.match(jobs(w)[1].prompt, /check "Types" on the merged files, and it failed/); assert.equal(w.card().ask.of.checks[0].ok, true);
  const v = await clash([1, 2, 3].map((n) => good({ [F]: `BROKEN ${n}\n` })), { checks: TYPES }); const card = v.card(); assert.deepEqual([card.kind, jobs(v).length, card.ask.of.checks[0].ok, card.ask.recommended], ['solved', 3, false, null]); assert.match(card.ask.lines.join('\n'), /Types: failed\./);
  const y = await clash([bad, bad], { checks: TYPES }); assert.deepEqual([y.card().kind, jobs(y).length, y.card().ask.of.checks[0].ok], ['solved', 2, false], 'the bot leaves it as it is, because the check is red without it too: JB sees it');
  const x = await clash([bad, solves({}, null), solves({}, null)], { checks: TYPES }); assert.deepEqual([x.card().kind, x.card().ask.of.checks[0].ok], ['solved', false], 'the last one that only failed a check is better than none');
});
test('a check that could not be run is no pass', async () => {
  const w = await clash([good()], { checks: TYPES, waits: true }); w.inBox = async () => ({ code: 127, signal: null, out: 'not found' }); await w.build(); const card = w.card(); assert.deepEqual([card.kind, card.ask.of.checks[0].ok, card.ask.recommended, jobs(w).length], ['solved', null, null, 1]); assert.match(card.ask.lines.join('\n'), /could not be run/);
});
test('"Solve it differently": his words, the same folder and conversation, and a new card', async () => {
  const w = await clash([good(), good({ [F]: 'only theirs\n' })]); const first = w.card(); await w.press(AGAIN, 'Take theirs.'); const card = w.card(); assert.notEqual(card.id, first.id); const j = jobs(w); assert.deepEqual([j.length, j[1].resume, j[1].cwd === j[0].cwd], [2, true, true]); assert.match(j[1].prompt, /Take theirs\./);
  assert.notEqual(card.ask.of.sid, first.ask.of.sid); await answer(w.store, first.id, { choice: MERGE, text: null }).catch(() => {}); await w.rest(); assert.equal(w.merges(), 0, 'the first card is over'); await w.press(MERGE); assert.equal(onDev(w, F), 'only theirs');
});
test('the bot asks: JB answers with an option or in his own words, and it goes on without a try counted', async () => {
  const q = solves({}, { outcome: 'question', question: 'Which name stays?', why: 'Both sides renamed it.', options: [{ label: 'Ours', means: 'The ticket\'s name.' }, { label: MERGE, means: 'x' }], recommended: 'Ours', because: 'it is newer' }); const w = await clash([q, q, good()]);
  const card = w.card(); assert.equal(card.kind, 'merge-question'); assert.match(card.question, /OE-1: Which name stays\?/); assert.ok(card.choices.includes('Ours') && card.choices.includes(MINE) && !card.choices.includes(MERGE)); assert.ok(card.ask.options.every((o) => !o.act || o.label === MINE)); assert.equal(card.ask.box, 'answer');
  await w.press('Ours'); assert.match(jobs(w)[1].prompt, /Which name stays\?.*Ours/); assert.equal(land(w).solve.tries, 0); await w.press(null, 'Call it both.'); assert.match(jobs(w)[2].prompt, /Call it both\./); assert.equal(w.card().kind, 'solved'); assert.equal(w.merges(), 0);
});
test('"I merge it myself" and "Send it back" end the solving, its folder and its record', async () => {
  const w = await clash(); await w.press(MINE); assert.equal(land(w).state, 'mine'); assert.equal(land(w).solve, null); assert.deepEqual([merges(w), recs(w)], [[], []]);
  const v = await clash([good(), good()]); await v.press(BACK, 'Another way.'); assert.deepEqual([v.card().kind, jobs(v).length], ['solved', 2]); assert.notEqual(jobs(v)[1].cwd, jobs(v)[0].cwd); assert.equal(merges(v).length, 1);
});
test('JB takes it away in the middle of a turn: the turn ends, and what it left makes no card', async () => {
  const w = await during(); const [rec] = recs(w); const { id } = land(w).solve; assert.ok(rec.solve === id && merges(w).includes(id)); git(w.dev, 'fetch', '-q', w.r.repo, w.t().branch); git(w.dev, 'switch', '-q', '-C', 'tmp', 'origin/development');
  assert.throws(() => git(w.dev, '-c', 'user.name=O', '-c', 'user.email=o@scratch.invalid', 'merge', '-q', 'FETCH_HEAD')); fs.writeFileSync(path.join(w.dev, F), 'by hand\n'); git(w.dev, 'add', '-A'); git(w.dev, '-c', 'user.name=O', '-c', 'user.email=o@scratch.invalid', 'commit', '-q', '-m', 'by hand'); git(w.dev, 'push', '-q', 'origin', 'tmp:development');
  await w.listed(); await w.until(() => land(w).state === 'done' && !recs(w).length); await w.rest(); assert.equal(w.t().merged.by, 'hand'); assert.deepEqual([recs(w), merges(w), w.cards()], [[], [], []]); assert.equal(w.admission.active().length, 0);
});
test('stopped after a good result was written: that is no try, and no card comes of it, also not after a restart', async () => {
  const w = await during(); const [c] = jobs(w); fs.writeFileSync(path.join(c.cwd, F), BOTH); fs.writeFileSync(path.join(c.cwd, '.superpowers', 'OE-1', `solve-${c.attempt}.json`), JSON.stringify({ outcome: 'solved', summary: 's', files: [{ file: F, how: 'x' }], extra: [] }));
  await w.d.pause(true); await w.d.stopJob(land(w).solve.id); await w.rest(); assert.deepEqual([w.cards().length, land(w).state, land(w).solve.tries], [0, 'solve', 0]); await w.again(plays({ solve: [HANG] })); await w.rest(); assert.equal(w.cards().length, 0);
  await w.d.pause(false); await solving(w); assert.equal(w.cards().length, 0); assert.equal(land(w).solve.tries, 0); assert.equal(jobs(w).length, 1); assert.notEqual(jobs(w)[0].attempt, c.attempt);
});
test('the company ends in the middle of a turn: the turn is begun again, and no try is counted', async () => {
  const w = await during(); const { id } = land(w).solve; await w.again(plays({ solve: [good()] })); await w.rest(); assert.equal(w.card().kind, 'solved'); assert.equal(land(w).solve.id, id); assert.equal(land(w).solve.tries, 0); assert.equal(jobs(w).length, 1);
});
test('the company ends after the turn and before its result is read: the result is used, once', async () => {
  const w = await during(); await w.land.stop(); w.runner.finish(); await w.d.idle(); assert.equal(recs(w)[0].receipt?.ok, true); await w.again(plays({})); await w.rest(); assert.equal(w.card().kind, 'solved'); assert.equal(jobs(w).length, 0); assert.deepEqual(recs(w), []);
});
test('an answer that is a link, or too long, is not read', async () => {
  const link = solves({ [F]: BOTH }, null, { meanwhile: (o) => { const out = path.join(o.cwd, 'elsewhere.json'); fs.writeFileSync(path.join(path.dirname(o.cwd), 'x.json'), JSON.stringify({ outcome: 'solved', summary: 's', files: [{ file: F, how: 'x' }], extra: [] })); fs.symlinkSync(path.join(path.dirname(o.cwd), 'x.json'), path.join(o.cwd, '.superpowers', 'OE-1', `solve-${o.attempt}.json`)); assert.ok(out); } });
  const w = await clash([link, solves({ [F]: BOTH }, { summary: 'x'.repeat(70_000) }), good()]); assert.equal(jobs(w).length, 3); for (const i of [1, 2]) assert.match(jobs(w)[i].prompt, /no answer in the form/); assert.equal(w.card().kind, 'solved');
});
