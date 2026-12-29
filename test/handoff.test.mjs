import os from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempRepo, git } from './helpers/repo.mjs';
import { setupWorktree } from '../src/git.mjs';
import { FILES, ticketDir, readFacts, sha, clear, insideWorktree, globToRegex, readCapped } from '../src/handoff.mjs';

const roots = [];
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

const CODE = 'OE-1';
async function world() {
  const t = tempRepo({ 'README.md': '# x\n', 'src/pages/Old.tsx': 'old\n' }); roots.push(t.root);
  const cfg = { name: 'scratch', path: t.repo, worktreeDir: path.join(t.root, 'wt'), setup: { env: { from: null, keep: [], install: [] }, depFiles: [], install: [], check: [] } };
  const r = await setupWorktree(cfg, { code: CODE, title: 'x' }, { stateDir: path.join(t.root, 'state'), recorded: () => null, record: () => {} });
  assert.equal(r.ok, true, r.why);
  const wt = r.worktree; const dir = ticketDir(wt, CODE); fs.mkdirSync(dir, { recursive: true });
  const file = (name) => path.join(dir, name);
  const write = (name, text) => { fs.mkdirSync(path.dirname(file(name)), { recursive: true }); fs.writeFileSync(file(name), text); };
  const commitFile = (name, text = 'x\n') => { fs.mkdirSync(path.dirname(path.join(wt, name)), { recursive: true }); fs.writeFileSync(path.join(wt, name), text); git(wt, 'add', '-A'); git(wt, 'commit', '-q', '-m', `add ${name}`); };
  return { ...t, wt, base: r.base, file, write, commitFile, head: () => git(wt, 'rev-parse', 'HEAD'), outside: t.root,
    facts: (opts = {}) => readFacts(wt, CODE, { base: r.base, uiGlobs: ['src/pages/**', 'src/components/**/*.tsx'], ...opts }) };
}

test('the ticket folder and its file names', () => {
  assert.equal(ticketDir('/w', 'BR-9'), '/w/.superpowers/company/BR-9');
  assert.deepEqual(FILES, { plan: 'plan.md', planVerdict: 'plan-verdict.json', commitMsg: 'commit-message.txt', review: 'review.json', check: 'check-verdict.json', instructions: 'instructions.md', answers: 'answers.md', pictures: 'preview/out/contact' });
});
test('an empty ticket folder gives no proof of anything', async () => {
  const w = await world(); const f = w.facts({ step: 'plan', headAtStart: w.head() });
  assert.deepEqual({ ...f, head: null }, { head: null, planSha: null, planVerdict: null, planChanged: false, changed: false, commitMsg: false, headMoved: false, clean: true, review: null, check: null, visible: false, pictures: false, noPictures: '', jbSaid: '', workTaken: false, planPoints: 0, checkPoints: 0, instructions: false, answers: false, result: null });
});
test('a verdict for an older plan does not count', async () => {
  const w = await world(); w.write('plan.md', '# v1'); w.write('plan-verdict.json', JSON.stringify({ verdict: 'APPROVED', planSha: sha(w.file('plan.md')), attempt: 'a1' }));
  assert.equal(w.facts({ attempt: 'a1' }).planVerdict, 'APPROVED'); assert.equal(w.facts({ attempt: 'a1' }).planSha, sha(w.file('plan.md')));
  w.write('plan.md', '# v2'); assert.equal(w.facts({ attempt: 'a1' }).planVerdict, null);
});
test('a revision is seen only when the plan is not the one the turn started with', async () => {
  const w = await world(); w.write('plan.md', '# v1'); const v1 = sha(w.file('plan.md')); assert.equal(w.facts({ planShaAtStart: v1 }).planChanged, false);
  w.write('plan.md', '# v2'); assert.equal(w.facts({ planShaAtStart: v1 }).planChanged, true);
});
test('a verdict from another attempt does not count, one from the recorded attempt does', async () => {
  const w = await world(); w.write('plan.md', '# v1'); w.write('plan-verdict.json', JSON.stringify({ verdict: 'CHANGES', planSha: sha(w.file('plan.md')), attempt: 'a1' }));
  assert.equal(w.facts({ attempt: 'a2' }).planVerdict, null); assert.equal(w.facts({}).planVerdict, null);
  assert.equal(w.facts({ proven: { planReview: 'a1' } }).planVerdict, 'CHANGES');
});
test('a verdict with no attempt, or a word that is not a verdict, does not count', async () => {
  const w = await world(); w.write('plan.md', '# v1'); const planSha = sha(w.file('plan.md'));
  w.write('plan-verdict.json', JSON.stringify({ verdict: 'APPROVED', planSha })); assert.equal(w.facts({}).planVerdict, null); assert.equal(w.facts({ attempt: undefined, proven: { planReview: undefined } }).planVerdict, null);
  w.write('plan-verdict.json', JSON.stringify({ verdict: 'LGTM', planSha, attempt: 'a1' })); assert.equal(w.facts({ attempt: 'a1' }).planVerdict, null);
});
test('a review of an older commit does not count', async () => {
  const w = await world(); w.write('review.json', JSON.stringify({ verdict: 'accepted', head: w.head(), attempt: 'r1' }));
  assert.equal(w.facts({ attempt: 'r1' }).review, 'accepted'); w.commitFile('a.txt'); assert.equal(w.facts({ attempt: 'r1' }).review, null);
});
test('a review left by a failed attempt does not count at the same commit', async () => {
  const w = await world(); w.write('review.json', JSON.stringify({ verdict: 'accepted', head: w.head(), attempt: 'r1' }));
  assert.equal(w.facts({ attempt: 'r2', proven: {} }).review, null); assert.equal(w.facts({ attempt: 'r2', proven: { review: 'r1' } }).review, 'accepted');
});
test('a clean check of an older commit does not count, and neither does one of another attempt', async () => {
  const w = await world(); w.write('check-verdict.json', JSON.stringify({ verdict: 'clean', head: w.head(), attempt: 'c1' }));
  assert.equal(w.facts({ attempt: 'c1' }).check, 'clean'); assert.equal(w.facts({ attempt: 'c2' }).check, null); assert.equal(w.facts({ proven: { check: 'c1' } }).check, 'clean');
  w.commitFile('a.txt'); assert.equal(w.facts({ attempt: 'c1' }).check, null);
  w.write('check-verdict.json', JSON.stringify({ verdict: 'issues', head: w.head(), attempt: 'c1' })); assert.equal(w.facts({ attempt: 'c1' }).check, 'issues');
});
test('a verdict file that is a symlink out of the worktree counts as absent', async () => {
  const w = await world(); const secret = path.join(w.outside, 'secret.txt'); fs.writeFileSync(secret, JSON.stringify({ verdict: 'accepted', head: w.head(), attempt: 'r1' }));
  fs.symlinkSync(secret, w.file('review.json')); assert.equal(w.facts({ attempt: 'r1' }).review, null);
});
test('a ticket folder that is itself a link counts as absent', async () => {
  const w = await world(); const elsewhere = path.join(w.outside, 'elsewhere'); fs.mkdirSync(elsewhere); fs.writeFileSync(path.join(elsewhere, 'review.json'), JSON.stringify({ verdict: 'accepted', head: w.head(), attempt: 'r1' }));
  fs.rmSync(ticketDir(w.wt, CODE), { recursive: true }); fs.symlinkSync(elsewhere, ticketDir(w.wt, CODE));
  assert.equal(w.facts({ attempt: 'r1' }).review, null); assert.equal(insideWorktree(w.wt, w.file('review.json')), false);
  clear(w.wt, CODE, 'review'); assert.ok(fs.existsSync(path.join(elsewhere, 'review.json'))); // nothing is removed through the link
});
test('a path outside the worktree is never inside it', async () => { const w = await world(); assert.equal(insideWorktree(w.wt, path.join(w.wt, '..', 'x')), false); assert.equal(insideWorktree(w.wt, `${w.wt}-other/x`), false); assert.equal(insideWorktree(w.wt, path.join(w.wt, 'a', 'b')), true); });
test('a malformed verdict is null', async () => { const w = await world(); w.write('review.json', 'not json'); w.write('check-verdict.json', '[1]'); w.write('plan.md', 'p'); w.write('plan-verdict.json', '"APPROVED"'); const f = w.facts({ attempt: 'a' }); assert.deepEqual([f.review, f.check, f.planVerdict], [null, null, null]); });
test('a change in the tree and a commit message are seen', async () => {
  const w = await world(); const start = w.head(); assert.equal(w.facts({ headAtStart: start }).changed, false);
  fs.writeFileSync(path.join(w.wt, 'a.txt'), 'x'); let f = w.facts({ headAtStart: start }); assert.deepEqual([f.changed, f.clean, f.commitMsg, f.headMoved], [true, false, false, false]);
  w.write('commit-message.txt', '  \n'); assert.equal(w.facts({}).commitMsg, false); w.write('commit-message.txt', 'feat: a\n'); assert.equal(w.facts({}).commitMsg, true);
  git(w.wt, 'add', '-A'); git(w.wt, 'commit', '-q', '-m', 'a'); f = w.facts({ headAtStart: start }); assert.deepEqual([f.changed, f.clean, f.headMoved], [false, true, true]);
});
test('a visible change is seen from the file list', async () => {
  const w = await world(); w.commitFile('src/lib/a.ts'); assert.equal(w.facts().visible, false);
  w.commitFile('src/pages/A.tsx'); assert.equal(w.facts().visible, true);
});
test('a visible change that is not committed yet is seen too', async () => { const w = await world(); fs.mkdirSync(path.join(w.wt, 'src/components/x'), { recursive: true }); fs.writeFileSync(path.join(w.wt, 'src/components/x/B.tsx'), 'x'); assert.equal(w.facts().visible, true); });
test('globs match whole paths', () => {
  assert.ok(globToRegex('src/pages/**').test('src/pages/a/B.tsx')); assert.ok(!globToRegex('src/pages/**').test('src/pagesx/B.tsx'));
  assert.ok(globToRegex('src/**/*.tsx').test('src/B.tsx')); assert.ok(globToRegex('src/**/*.tsx').test('src/a/b/B.tsx')); assert.ok(!globToRegex('src/**/*.tsx').test('src/a/b/B.ts'));
  assert.ok(globToRegex('*.css').test('a.css')); assert.ok(!globToRegex('*.css').test('a/b.css')); assert.ok(!globToRegex('a.b').test('axb'));
});
test('pictures older than the commit do not count', async () => {
  const w = await world(); w.commitFile('src/pages/A.tsx'); const committed = Number(git(w.wt, 'log', '-1', '--format=%ct'));
  w.write('preview/out/contact/phone.png', 'png'); fs.utimesSync(w.file('preview/out/contact/phone.png'), committed - 60, committed - 60); assert.equal(w.facts().pictures, false);
  fs.utimesSync(w.file('preview/out/contact/phone.png'), committed + 5, committed + 5); assert.equal(w.facts().pictures, true);
});
test('a picture that is a link, or a file that is no picture, does not count', async () => {
  const w = await world(); const committed = Number(git(w.wt, 'log', '-1', '--format=%ct')); const real = path.join(w.outside, 'real.png'); fs.writeFileSync(real, 'png'); fs.utimesSync(real, committed + 5, committed + 5);
  fs.mkdirSync(w.file('preview/out/contact'), { recursive: true }); fs.symlinkSync(real, w.file('preview/out/contact/a.png')); w.write('preview/out/contact/notes.txt', 'x'); fs.utimesSync(w.file('preview/out/contact/notes.txt'), committed + 5, committed + 5);
  assert.equal(w.facts().pictures, false);
});
test('instructions and answers count only when written in this turn', async () => {
  const w = await world(); w.write('instructions.md', 'do'); w.write('answers.md', 'yes'); const at = fs.statSync(w.file('instructions.md')).mtimeMs;
  assert.deepEqual([w.facts({ startedAt: at - 1000 }).instructions, w.facts({ startedAt: at - 1000 }).answers], [true, true]);
  assert.deepEqual([w.facts({ startedAt: at + 60000 }).instructions, w.facts({ startedAt: at + 60000 }).answers], [false, false]);
});
test('the result file gives a result, a summary and a question, and nothing else', async () => {
  const w = await world(); assert.equal(w.facts({ step: 'plan' }).result, null);
  w.write('plan.json', JSON.stringify({ result: 'blocked', summary: 'two ways', question: 'which?', verdict: 'APPROVED', extra: 1 })); assert.deepEqual(w.facts({ step: 'plan' }).result, { result: 'blocked', summary: 'two ways', question: 'which?' });
  w.write('code.json', JSON.stringify({ result: 'done' })); assert.deepEqual(w.facts({ step: 'code' }).result, { result: 'done', summary: '' });
  w.write('check.json', JSON.stringify({ result: 'great' })); assert.equal(w.facts({ step: 'check' }).result, null); assert.equal(w.facts({}).result, null);
});
test('sha is of a regular file only, and clear removes one file', async () => {
  const w = await world(); w.write('plan.md', 'p'); assert.match(sha(w.file('plan.md')), /^[0-9a-f]{64}$/); assert.equal(sha(w.file('nope')), null);
  fs.symlinkSync(w.file('plan.md'), w.file('link.md')); assert.equal(sha(w.file('link.md')), null);
  w.write('preview/out/contact/a.png', 'x'); clear(w.wt, CODE, 'plan'); clear(w.wt, CODE, 'pictures'); assert.ok(!fs.existsSync(w.file('plan.md'))); assert.ok(!fs.existsSync(w.file('preview/out/contact')));
});

test('a file a bot wrote is read to its limit and no further, and a link is not followed', () => {
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'capped-')); const big = path.join(wt, 'big.md'); const small = path.join(wt, 'small.md');
  fs.writeFileSync(big, 'x'.repeat(1_000_000)); fs.writeFileSync(small, 'made-up words'); fs.writeFileSync(path.join(wt, 'empty.md'), ''); fs.symlinkSync('/etc/hostname', path.join(wt, 'link.md')); fs.mkdirSync(path.join(wt, 'dir.md'));
  const cut = readCapped(wt, big, 5000); assert.equal(cut.clipped, true); assert.equal(cut.text.length, 5000);
  assert.deepEqual(readCapped(wt, small, 5000), { text: 'made-up words', clipped: false }); assert.deepEqual(readCapped(wt, path.join(wt, 'empty.md'), 5000), { text: '', clipped: false });
  assert.equal(readCapped(wt, path.join(wt, 'link.md'), 5000), null); assert.equal(readCapped(wt, path.join(wt, 'dir.md'), 5000), null); assert.equal(readCapped(wt, path.join(wt, 'none.md'), 5000), null);
  assert.equal(readCapped(wt, '/etc/hostname', 5000), null); // outside the worktree
  fs.rmSync(wt, { recursive: true, force: true });
});
