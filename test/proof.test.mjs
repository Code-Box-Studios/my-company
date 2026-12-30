import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { git, tempRepo } from './helpers/repo.mjs';
import { trust } from '../src/gitrun.mjs';
import { createProof } from '../src/proof.mjs';

function rig(t) {
  const r = tempRepo(); t.after(r.remove); const wt = path.join(r.root, 'wt'); git(r.repo, 'worktree', 'add', '-q', '-b', 'OE-1/x', wt); trust(wt, r.repo);
  const dir = path.join(wt, '.superpowers', 'company', 'OE-1'); const shots = path.join(dir, 'preview', 'out', 'contact'); fs.mkdirSync(shots, { recursive: true }); let clock = 1000;
  const p = createProof({ stateDir: path.join(r.root, 'state'), now: () => (clock += 1) }); const head = () => git(wt, 'rev-parse', 'HEAD');
  const put = (name, v) => fs.writeFileSync(path.join(dir, name), JSON.stringify(v)); const verdict = (more = {}) => put('check-verdict.json', { verdict: 'clean', head: head(), attempt: 'a1', points: [], ...more });
  const shot = (name, text = 'picture', later = 5) => { const f = path.join(shots, name); fs.writeFileSync(f, text); const at = Date.now() / 1000 + later; fs.utimesSync(f, at, at); };
  return { ...r, wt, dir, shots, p, head, put, verdict, shot, commit: () => { git(wt, 'commit', '-q', '--allow-empty', '-m', 'more'); return head(); }, t: { id: 't1', code: 'OE-1', worktree: wt, attempts: { check: 'a1' }, checked: { attempt: 'a1', summary: 'All good.' } }, root: path.join(r.root, 'state', 'proof', 't1') };
}

test('clean, accepted, missing', (t) => {
  const w = rig(t); const kind = (more = {}) => { fs.rmSync(w.root, { recursive: true, force: true }); return w.p.keepProof({ ...w.t, ...more }, {}).check; };
  assert.equal(kind(), 'missing'); w.verdict(); assert.equal(kind(), 'clean'); assert.equal(kind({ attempts: { check: 'a2' } }), 'missing'); assert.equal(kind({ attempts: {} }), 'missing');
  w.verdict({ verdict: 'issues', points: ['one', { what: 'two', where: 'here' }] }); assert.equal(kind(), 'missing'); assert.equal(kind({ taken: { work: 'f'.repeat(40) } }), 'missing'); assert.equal(kind({ taken: { work: w.head() } }), 'accepted'); assert.deepEqual(w.p.proofOf('t1', w.head()).points, ['one', 'two — here']);
  w.verdict(); const old = w.head(); w.commit(); assert.equal(kind(), 'missing', 'a verdict on another commit'); assert.equal(w.p.proofOf('t1', old), null);
});
test('pictures: taken, waived, not needed', (t) => {
  const w = rig(t); w.verdict({ noPictures: 'no browser' }); assert.equal(w.p.keepProof(w.t, { visible: false }).pictures, 'not needed'); w.commit(); w.verdict({ noPictures: 'no browser' }); const p = w.p.keepProof(w.t, { visible: true }); assert.deepEqual([p.pictures, p.why], ['waived', 'no browser']);
  w.commit(); w.shot('old.png', 'x', -60); w.shot('new.png'); w.shot('.hidden.png'); fs.symlinkSync('/etc/hostname', path.join(w.shots, 'link.png')); fs.mkdirSync(path.join(w.shots, 'folder.png')); const q = w.p.keepProof(w.t, { visible: true }); assert.deepEqual([q.pictures, q.names], ['taken', ['new.png']]);
  assert.equal(fs.readFileSync(w.p.pictureOf('t1', q.work, 'new.png'), 'utf8'), 'picture'); for (const n of ['old.png', 'link.png', '../proof.json', '../../x', '']) assert.equal(w.p.pictureOf('t1', q.work, n), null, n); assert.equal(w.p.pictureOf('../t1', q.work, 'new.png'), null); assert.equal(w.p.pictureOf('t1', 'HEAD', 'new.png'), null);
});
test('a folder of pictures that is a link is not followed', (t) => { const w = rig(t); w.shot('a.png'); const out = path.join(w.wt, '..', 'outside'); fs.renameSync(w.shots, out); fs.symlinkSync(out, w.shots); assert.deepEqual(w.p.keepProof(w.t, { visible: true }).names, []); });
test('a later turn changes nothing in it, and a stop half way leaves nothing', (t) => {
  const w = rig(t); w.verdict(); w.put('double-check.json', { result: 'done', summary: 'All good.' }); w.shot('a.png', 'first'); const one = w.p.keepProof(w.t, { visible: true }); assert.equal(one.summary, 'All good.');
  w.verdict({ verdict: 'issues' }); w.put('double-check.json', { summary: 'other' }); w.shot('a.png', 'second'); w.shot('b.png'); assert.deepEqual(w.p.keepProof(w.t, { visible: true }), one); assert.equal(fs.readFileSync(w.p.pictureOf('t1', one.work, 'a.png'), 'utf8'), 'first');
  const half = path.join(w.root, `${'c'.repeat(40)}.x.new`); fs.mkdirSync(half); assert.equal(w.p.proofOf('t1', 'c'.repeat(40)), null); w.commit(); w.p.keepProof(w.t, {}); assert.equal(fs.existsSync(half), false);
});
test('the newest two commits keep their proof, a released ticket the last one', (t) => { const w = rig(t); const made = [0, 1, 2].map(() => { const c = w.commit(); w.p.keepProof(w.t, {}); return c; }); assert.deepEqual(made.map((c) => Boolean(w.p.proofOf('t1', c))), [false, true, true]); w.p.keep('t1', 1); assert.deepEqual(made.map((c) => Boolean(w.p.proofOf('t1', c))), [false, false, true]); });
test('what the TA/QA said belongs to the commit it checked', (t) => {
  const w = rig(t); const say = (summary) => { w.t.checked = { attempt: 'a1', summary }; w.put('double-check.json', { result: 'blocked', summary: 'of another turn' }); }; w.verdict({ points: ['one'], noPictures: 'no browser' }); say('The first commit is good.'); assert.equal(w.p.keepProof(w.t, { visible: true }).summary, 'The first commit is good.');
  w.commit(); const later = w.p.keepProof(w.t, { visible: true }); assert.deepEqual([later.check, later.summary, later.points, later.why], ['missing', '', [], '']);
  w.commit(); w.verdict({ attempt: 'another', points: ['not taken'], noPictures: 'not taken' }); const other = w.p.keepProof(w.t, { visible: true }); assert.deepEqual([other.check, other.summary, other.points, other.why], ['missing', '', [], ''], 'a verdict of a turn the company did not take'); assert.deepEqual(w.p.keepProof(w.t, { visible: true }), other, 'and it is not made again and again'); w.commit(); w.verdict({ verdict: 'issues', points: ['open'] }); say('One is open.'); const taken = w.p.keepProof({ ...w.t, taken: { work: w.head() } }, {}); assert.deepEqual([taken.check, taken.summary, taken.points], ['accepted', 'One is open.', ['open']]);
});
test('a commit without a check that is checked afterwards gets its proof', (t) => {
  const w = rig(t); assert.equal(w.p.keepProof(w.t, {}).check, 'missing'); w.verdict(); w.shot('a.png'); const p = w.p.keepProof(w.t, { visible: true }); assert.deepEqual([p.check, p.names], ['clean', ['a.png']]); assert.deepEqual(w.p.proofOf('t1', w.head()), p); fs.rmSync(path.join(w.dir, 'check-verdict.json')); assert.deepEqual(w.p.keepProof(w.t, {}), p, 'and keeps it');
});
test('a summary of another turn is nobody\'s proof', (t) => {
  const w = rig(t); w.verdict(); w.put('double-check.json', { result: 'blocked', summary: 'The retry stopped.' }); w.t.checked = { attempt: 'a0', summary: 'of an older check' }; assert.deepEqual([w.p.keepProof(w.t, {}).check, w.p.proofOf('t1', w.head()).summary], ['clean', '']);
  w.commit(); w.verdict({ verdict: 'issues', attempt: 'never taken', points: ['not taken'] }); const p = w.p.keepProof({ ...w.t, taken: { work: w.head() } }, {}); assert.deepEqual([p.check, p.points, p.summary], ['accepted', [], '']);
});
test('the company\'s own pictures: only what its record names, whatever lies in the worktree', (t) => {
  const w = rig(t); w.verdict({}); w.shot('mine.png'); const dir = path.join(w.wt, '..', 'record'); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'one.png'), 'sheet'); fs.writeFileSync(path.join(dir, 'other.png'), 'x'); fs.utimesSync(path.join(dir, 'one.png'), 1, 1);
  const p = w.p.keepProof(w.t, { visible: true }, { attempt: 'a', head: 'h', sheets: [{ id: 'one', file: path.join(dir, 'one.png') }] }); assert.deepEqual([p.pictures, p.names], ['taken', ['one.png']]); w.commit(); w.verdict({}); w.shot('mine.png'); assert.deepEqual(w.p.keepProof(w.t, { visible: true }, null).names, []);
});
test('when other pictures of the commit count, or none do any more, the proof follows; what the check said stays', (t) => {
  const w = rig(t); w.verdict({ points: ['one'] }); const work = w.head(); const taken = (attempt, text) => { const dir = path.join(w.wt, '..', attempt); fs.mkdirSync(dir); const file = path.join(dir, 'one.png'); fs.writeFileSync(file, text); w.t.shots = { attempt, head: work }; return { attempt, head: work, sheets: [{ id: 'one', file }] }; };
  const first = taken('shot-1', 'first'); const p = w.p.keepProof(w.t, { visible: true }, first); assert.deepEqual([p.names, p.summary], [['one.png'], 'All good.']); assert.deepEqual(w.p.keepProof(w.t, { visible: true }, null), p, 'its own are gone from the record, and nothing took their place');
  fs.rmSync(path.join(w.dir, 'check-verdict.json')); w.t.attempts = {}; const q = w.p.keepProof(w.t, { visible: true }, taken('shot-2', 'second')); assert.equal(fs.readFileSync(w.p.pictureOf('t1', work, 'one.png'), 'utf8'), 'second'); assert.deepEqual([q.check, q.points, q.summary, q.attempt], ['clean', ['one'], 'All good.', 'a1']);
  w.verdict({ noPictures: 'the tool broke' }); w.t.attempts = { check: 'a1' }; w.t.shots = null; const r = w.p.keepProof(w.t, { visible: true }, null); assert.deepEqual([r.check, r.pictures, r.names, r.why], ['clean', 'waived', [], 'the tool broke']); assert.equal(w.p.pictureOf('t1', work, 'one.png'), null);
});
