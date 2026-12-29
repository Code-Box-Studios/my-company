// A merge with conflicts that were solved by a bot: what git says about the conflict, the solution as the company keeps
// it, and the one merge commit that may come out of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { git, tempRepo } from './helpers/repo.mjs';
import { createMerge, solutionId } from '../src/merge.mjs';
import { createWork } from '../src/work.mjs';
import { rig, MERGE } from './helpers/landing-rig.mjs';
import { cleanupWorlds } from './helpers/world.mjs';

test.after(cleanupWorlds);
const BRANCH = 'OE-1/made-up'; const KEY = `ghp_${'a1B2'.repeat(6)}`;
const write = (dir, files) => { for (const [n, v] of Object.entries(files)) { const f = path.join(dir, n); if (v === null) { fs.rmSync(f, { recursive: true, force: true }); continue; } fs.mkdirSync(path.dirname(f), { recursive: true }); if (typeof v === 'function') { v(f); continue; } fs.writeFileSync(f, v); } };
const commit = (dir, files, msg = 'a change') => { write(dir, files); git(dir, 'add', '-A', '-f'); git(dir, 'commit', '-q', '--allow-empty', '-m', msg); return git(dir, 'rev-parse', 'HEAD'); };
const START = { 'a.txt': 'one\ntwo\nthree\n', 'b.txt': 'one\ntwo\nthree\n', 'c.txt': 'c\n', 'd.txt': 'd\n' };

// `start` on main, `theirs` on development, `mine` on the ticket's branch.
async function world(t, { start = START, theirs = { 'a.txt': 'one\nTHEIRS\nthree\n' }, mine = { 'a.txt': 'one\nMINE\nthree\n', 'c.txt': 'c mine\n' } } = {}) {
  const w = tempRepo(Object.fromEntries(Object.entries(start).filter(([, v]) => typeof v !== 'function'))); const { repo, remote, root } = w; t.after(w.remove); const made = Object.fromEntries(Object.entries(start).filter(([, v]) => typeof v === 'function')); if (Object.keys(made).length) { commit(repo, made); git(repo, 'push', '-q', 'origin', 'main'); }
  git(repo, 'switch', '-q', '-c', 'development'); let development = commit(repo, theirs); git(repo, 'push', '-q', 'origin', 'development'); git(repo, 'switch', '-q', '-c', BRANCH, 'main'); const tip = commit(repo, mine);
  const said = []; const m = createMerge({ stateDir: path.join(root, 'state'), before: (args) => { said.push(args); } }); const { at } = await m.place(repo, { url: remote }); const work = createWork(m);
  const blob = async (text) => { const r = await m.git(at, ['hash-object', '-w', '--stdin'], { input: text }); assert.ok(r.ok, r.err); return { mode: '100644', blob: r.out.trim() }; };
  const see = () => m.preview(at, { development, tip }); assert.equal((await m.fetchTips(at, BRANCH)).ok, true);
  // The solution as the company will make it: the entries git named, and what stands there now.
  const solve = async (to, extra = {}) => { const p = await see(); return { files: Object.fromEntries(p.conflicts.map((n) => [n, { from: p.stages[n], to: to[n] }])), extra }; };
  const on = async (files) => { git(repo, 'switch', '-q', 'development'); development = commit(repo, files); git(repo, 'push', '-q', 'origin', 'development'); git(repo, 'switch', '-q', BRANCH); assert.equal((await m.fetchTips(at, BRANCH)).ok, true); return development; };
  const chmod = async (name) => { git(repo, 'switch', '-q', 'development'); fs.chmodSync(path.join(repo, name), 0o755); return on({}); };
  const approve = (solution) => ({ repo: at.repo, url: remote, branch: BRANCH, work: tip, commits: [tip], solution, sid: solutionId(solution) });
  return { ...w, m, at, work, tip, blob, see, solve, on, chmod, approve, said, get development() { return development; }, applied: (solution) => m.applied(at, { development, tip, solution }), show: async (tree, name) => (await m.git(at, ['cat-file', 'blob', `${tree}:${name}`])).out,
    why: async (depFiles = []) => work.unsolvable(at, { preview: await see(), development, depFiles }) };
}

test('git says which file conflicts, with the entry of each side and the kind of the conflict', async (t) => {
  const w = await world(t); const p = await w.see(); assert.deepEqual([p.ok, p.clean, p.conflicts], [true, false, ['a.txt']]);
  assert.deepEqual(p.stages['a.txt'], ['main', w.development, w.tip].map((r) => ({ mode: '100644', blob: git(w.repo, 'rev-parse', `${r}:a.txt`) }))); assert.deepEqual(p.types.map((x) => x.type).sort(), ['Auto-merging', 'CONFLICT (contents)']); assert.deepEqual(p.types[0].paths, ['a.txt']);
  assert.match(await w.show(p.tree, 'a.txt'), /^<<<<<<< [\s\S]*THEIRS[\s\S]*=======[\s\S]*MINE[\s\S]*>>>>>>> /m); assert.equal(await w.why(), null);
  const both = await world(t, { theirs: { 'new.txt': 'theirs\n' }, mine: { 'new.txt': 'mine\n' } }); const q = await both.see(); assert.equal(q.stages['new.txt'][0], null); assert.equal(await both.why(), null, 'a file that both sides added is one to solve');
  const clean = await world(t, { theirs: { 'a.txt': 'ONE\ntwo\nthree\n' }, mine: { 'a.txt': 'one\ntwo\nTHREE\n' } }); const r = await clean.see(); assert.deepEqual([r.clean, r.conflicts, r.stages, r.types.map((x) => x.type)], [true, [], {}, ['Auto-merging']]);
});

test('a solution has one identity, whatever the order of its files; a clean merge has none', () => {
  const e = (c, mode = '100644') => ({ mode, blob: c.repeat(40) }); const f = (to) => ({ from: [e('a'), e('b'), e('c')], to }); const s = { files: { x: f(e('d')), y: f(null) }, extra: { z: { from: null, to: e('e') } } };
  assert.equal(solutionId(null), null); assert.equal(solutionId(undefined), null); const id = solutionId(s); assert.match(id, /^[0-9a-f]{64}$/); assert.equal(solutionId({ extra: s.extra, files: { y: s.files.y, x: s.files.x } }), id); assert.equal(solutionId(JSON.parse(JSON.stringify(s))), id);
  const others = [{ ...s, extra: {} }, { files: { x: s.files.x }, extra: s.extra }, { ...s, files: { ...s.files, x: f(e('d', '100755')) } }, { ...s, files: { ...s.files, x: { from: [null, e('b'), e('c')], to: e('d') } } }, { files: { ...s.files, z: f(e('e')) }, extra: {} }, { files: {}, extra: {} }];
  assert.equal(new Set([id, ...others.map(solutionId)]).size, others.length + 1);
});

test('a solution applies while its entries are the same, wherever development moved', async (t) => {
  const w = await world(t); const auto = (await w.see()).tree; const c = git(w.repo, 'rev-parse', `${w.tip}:c.txt`);
  const s = await w.solve({ 'a.txt': await w.blob('one\nBOTH\nthree\n') }, { 'c.txt': { from: { mode: '100644', blob: c }, to: await w.blob('c for both\n') }, 'sub/new.txt': { from: null, to: { ...(await w.blob('new\n')), mode: '100755' } }, 'd.txt': { from: { mode: '100644', blob: git(w.repo, 'rev-parse', 'main:d.txt') }, to: null } });
  const a = await w.applied(s); assert.equal(a.ok, true, a.why); assert.deepEqual([await w.show(a.tree, 'a.txt'), await w.show(a.tree, 'c.txt'), await w.show(a.tree, 'sub/new.txt')], ['one\nBOTH\nthree\n', 'c for both\n', 'new\n']);
  assert.deepEqual((await w.m.git(w.at, ['ls-tree', '-r', '--name-only', a.tree])).out.trim().split('\n'), ['a.txt', 'b.txt', 'c.txt', 'sub/new.txt']); assert.equal((await w.see()).tree, auto, 'the automatic merge is as it was');
  await w.on({ 'else.txt': 'x\n' }); const b = await w.applied(s); assert.equal(b.ok, true, b.why); assert.notEqual(b.tree, a.tree); assert.equal(await w.show(b.tree, 'else.txt'), 'x\n'); assert.equal(await w.show(b.tree, 'a.txt'), 'one\nBOTH\nthree\n');
  assert.deepEqual(fs.readdirSync(w.at.dir).filter((n) => /index/.test(n)), [], 'no index is left behind');
});

test('it is void when one of its files moved, also when only the mode did', async (t) => {
  for (const move of [(w) => w.on({ 'a.txt': 'one\nTHEIRS AGAIN\nthree\n' }), (w) => w.on({ 'c.txt': 'c theirs\n' }), (w) => w.on({ 'x.txt': 'there now\n' }), (w) => w.chmod('a.txt'), (w) => w.on({ 'a.txt': 'one\ntwo\nthree\n' })]) {
    const w = await world(t, { mine: { 'a.txt': 'one\nMINE\nthree\n' } }); const s = await w.solve({ 'a.txt': await w.blob('both\n') }, { 'c.txt': { from: { mode: '100644', blob: git(w.repo, 'rev-parse', 'main:c.txt') }, to: await w.blob('c2\n') }, 'x.txt': { from: null, to: await w.blob('x\n') } });
    assert.equal((await w.applied(s)).ok, true); await move(w); const r = await w.applied(s); assert.deepEqual([r.ok, r.stale, typeof r.why], [false, true, 'string'], String(move));
  }
});

test('it is void when another file conflicts too, and when what it says is not here any more', async (t) => {
  const w = await world(t, { mine: { 'a.txt': 'one\nMINE\nthree\n', 'b.txt': 'one\nMINE\nthree\n' } }); const s = await w.solve({ 'a.txt': await w.blob('both\n') }); assert.equal((await w.applied(s)).ok, true);
  const gone = await w.applied({ files: { 'a.txt': { ...s.files['a.txt'], to: { mode: '100644', blob: '1'.repeat(40) } } }, extra: {} }); assert.deepEqual([gone.ok, gone.stale], [false, true]);
  for (const to of [{ mode: '120000', blob: s.files['a.txt'].to.blob }, { mode: '160000', blob: w.tip }, { mode: '100644', blob: 'HEAD' }, undefined]) { const r = await w.applied({ files: { 'a.txt': { ...s.files['a.txt'], to } }, extra: {} }); assert.equal(r.ok, false, JSON.stringify(to)); }
  for (const name of ['../x', '.git/config', 'a/../../x', '/x', 'c.txt/below']) { const r = await w.applied({ ...s, extra: { [name]: { from: null, to: s.files['a.txt'].to } } }); assert.equal(r.ok, false, name); }
  await w.on({ 'b.txt': 'one\nTHEIRS\nthree\n' }); const r = await w.applied(s); assert.deepEqual([r.ok, r.stale], [false, true]);
});

test('a solution on a merge that has no conflict any more is void, and no solution on one that has is none', async (t) => {
  const w = await world(t); const none = await w.applied(null); assert.deepEqual([none.ok, none.stale ?? false, none.conflicts], [false, false, ['a.txt']]);
  const m = await w.m.makeMerge(w.at, { development: w.development, tip: w.tip, branch: BRANCH }); assert.deepEqual(m.conflicts, ['a.txt']);
  const s = await w.solve({ 'a.txt': await w.blob('both\n') }); await w.on({ 'a.txt': 'one\ntwo\nthree\n' }); const r = await w.m.makeMerge(w.at, { development: w.development, tip: w.tip, branch: BRANCH, solution: s }); assert.deepEqual([r.ok, r.stale], [false, true]);
});

test('the merge with its approved solution is written, and nothing else under that approval', async (t) => {
  const w = await world(t); const s = await w.solve({ 'a.txt': await w.blob('one\nBOTH\nthree\n') }); const other = await w.solve({ 'a.txt': await w.blob('one\nBOTH!\nthree\n') }); const approved = w.approve(s);
  const to = (sha, more = {}) => ({ ticket: { code: 'OE-1', branch: BRANCH }, name: 'development', sha, expected: w.development, approved, ...more }); const at = () => git(w.remote, 'rev-parse', 'development'); const was = at(); const make = async (solution) => { const r = await w.m.makeMerge(w.at, { development: w.development, tip: w.tip, branch: BRANCH, solution }); assert.equal(r.ok, true, r.why); return r.sha; };
  const own = { ...to(w.tip), name: BRANCH, expected: null }; assert.equal((await w.m.write(w.at, own)).outcome, 'written');
  const good = await make(s); const byte = await make(other); w.said.length = 0; const id = ['-c', 'user.name=x', '-c', 'user.email=x@scratch.invalid'];
  const auto = (await w.m.git(w.at, [...id, 'commit-tree', (await w.see()).tree, '-p', w.development, '-p', w.tip, '-m', 'markers'])).out.trim();
  const refused = { 'one byte more in the solved file': to(byte), 'the markers left in': to(auto), 'another solution under the approved identity': to(byte, { approved: { ...approved, solution: other } }), 'another identity': to(good, { approved: { ...approved, sid: solutionId(other) } }), 'no identity': to(good, { approved: { ...approved, sid: null } }), 'no solution': to(good, { approved: { ...approved, solution: null, sid: null } }) };
  for (const [name, plan] of Object.entries(refused)) { const r = await w.m.write(w.at, plan); assert.deepEqual([r.outcome, r.refused, at()], ['not written', true, was], name); } assert.ok(!w.said.some((a) => a.includes('push')), 'nothing was even tried');
  assert.equal((await w.m.write(w.at, { ...own, approved: { ...approved, solution: other } })).refused, true, 'the branch does not go out under it either');
  const r = await w.m.write(w.at, to(good)); assert.deepEqual([r.outcome, at()], ['written', good]); assert.equal(git(w.remote, 'show', 'development:a.txt'), 'one\nBOTH\nthree'); assert.equal(git(w.remote, 'show', 'development:c.txt'), 'c mine');
  assert.equal(git(w.remote, 'log', '-1', '--format=%P|%an|%s%b', 'development'), `${was} ${w.tip}|Test JB|Merge branch '${BRANCH}' into development`);
});

test('a card with another solution than the press was for sends nothing', async () => {
  const e = { mode: '100644', blob: 'a'.repeat(40) }; const s = { files: { 'a.txt': { from: [e, e, e], to: e } }, extra: {} };
  for (const change of [(of) => { of.solution = s; of.sid = solutionId(s); }, (of) => { of.sid = 'f'.repeat(64); }, (of) => { of.solution = s; }]) {
    const w = await rig(); const t = await w.build(); const card = w.card().id; let done = false;
    w.hook.fn = async (a) => { if (!done && a[0] === 'ls-remote' && w.t().land.state === 'go') { done = true; await w.store.update((st) => { change(st.door.find((d) => d.id === card).ask.of); }); } return null; };
    await w.say(MERGE); await w.rest(); assert.ok(done); assert.deepEqual([w.ref(t.branch), w.merges(), w.t().land.state], [null, 0, 'go'], String(change)); assert.ok(!w.hook.said.includes('push'));
  }
});

test('what the bot does not take is left to JB, each with its reason', async (t) => {
  const same = 'same\n'.repeat(30); const link = (to) => (f) => { fs.rmSync(f, { force: true }); fs.symlinkSync(to, f); }; const twice = (name) => ({ start: { ...START, [name]: '{\n "a": 1\n}\n' }, theirs: { [name]: '{\n "a": 2\n}\n' }, mine: { [name]: '{\n "a": 3\n}\n' } });
  const cases = {
    'renamed on both sides': [{ start: { ...START, 'old.txt': same }, theirs: { 'old.txt': null, 'theirs.txt': same }, mine: { 'old.txt': null, 'mine.txt': same } }, /old\.txt.*renamed, moved or deleted/],
    'deleted on one side': [{ theirs: { 'a.txt': null }, mine: { 'a.txt': 'mine\n' } }, /a\.txt.*renamed, moved or deleted/],
    'a binary file': [{ start: { ...START, 'p.bin': 'a\0b' }, theirs: { 'p.bin': 'a\0c' }, mine: { 'p.bin': 'a\0d' } }, /p\.bin is not a text file/],
    'a link': [{ start: { ...START, 'l': link('a.txt') }, theirs: { l: link('b.txt') }, mine: { l: link('c.txt') } }, /l is a link/],
    'a mode': [{ theirs: { 'a.txt': (f) => { fs.writeFileSync(f, 'theirs\n'); fs.chmodSync(f, 0o755); } }, mine: { 'a.txt': 'mine\n' } }, /a\.txt.*may be run/],
    'a private file': [twice('.env.local'), /\.env\.local.*this PC only/],
    'a manifest': [twice('packages/ui/package.json'), /packages\/ui\/package\.json.*dependencies/],
    'a lock file': [twice('pnpm-lock.yaml'), /pnpm-lock\.yaml.*dependencies/],
    'a directory where a file is': [{ theirs: { 'a.txt': null, 'a.txt/x': 'x\n' }, mine: { 'a.txt': 'mine\n' } }, /a\.txt/],
  };
  for (const [name, [o, want]] of Object.entries(cases)) { const w = await world(t, o); const why = await w.why(); assert.match(String(why), want, name); assert.match(why, /^[^\n]+\.$/, name); }
  const w = await world(t, { theirs: { 'a.txt': 'theirs\n' }, mine: { 'a.txt': 'mine\n', 'tool.cfg': 'x\n' } }); assert.equal(await w.why(['none.cfg']), null); assert.match(await w.why(['tool.cfg']), /tool\.cfg.*packages/);
});

test('what would be sent is looked at once more: keys, private files, dependencies', async (t) => {
  const pkg = (v) => JSON.stringify({ dependencies: { '@made-up/ui': v } }, null, 2); const start = { ...START, 'packages/x/package.json': pkg('^1.0.0'), 'k.ts': `const a = '${KEY}';\n` };
  const w = await world(t, { start, theirs: { 'a.txt': 'theirs\n' }, mine: { 'a.txt': 'mine\n' } }); const main = (n) => ({ mode: '100644', blob: git(w.repo, 'rev-parse', `main:${n}`) });
  const look = async (to, extra = {}) => { const s = await w.solve({ 'a.txt': await w.blob(to) }, extra); const r = await w.applied(s); assert.equal(r.ok, true, r.why); return w.work.candidate(w.at, { development: w.development, tree: r.tree, solution: s, published: ['@made-up/ui'] }); };
  assert.deepEqual(await look('both\n'), []);
  const key = await look(`const k = '${KEY}';\n`); assert.equal(key.length, 1); assert.match(key[0], /secret key.*a\.txt/); assert.ok(!key[0].includes(KEY));
  assert.deepEqual(await look('both\n', { 'k.ts': { from: main('k.ts'), to: await w.blob(`// a word\nconst a = '${KEY}';\n`) } }), [], 'a line that stood there before is not new');
  assert.match((await look('both\n', { 'n.ts': { from: null, to: await w.blob(`x('${KEY}')\n`) } }))[0], /n\.ts/);
  assert.match((await look('both\n', { '.env.local': { from: null, to: await w.blob('A=1\n') } })).join(), /\.env\.local.*this PC only/);
  const dep = await look('both\n', { 'packages/x/package.json': { from: main('packages/x/package.json'), to: await w.blob(pkg('link:../ui')) } }); assert.match(dep.join(' '), /changes dependencies \(packages\/x\/package\.json\)/); assert.match(dep.join(' '), /takes @made-up\/ui from a folder on this PC/);
});
