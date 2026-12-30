// The folder of the company's own where the Development Claude solves a merge: what is in it, what is read back from
// it, and the folder in which the result is checked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { git, tempRepo } from './helpers/repo.mjs';
import { createMerge, solutionId } from '../src/merge.mjs';
import { createMergeDir } from '../src/mergedir.mjs';

const BRANCH = 'OE-1/made-up';
const write = (dir, files) => { for (const [n, v] of Object.entries(files)) { const f = path.join(dir, n); if (v === null) { fs.rmSync(f, { recursive: true, force: true }); continue; } fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, v); } };
const commit = (dir, files, msg = 'a change') => { write(dir, files); git(dir, 'add', '-A', '-f'); git(dir, 'commit', '-q', '--allow-empty', '-m', msg); return git(dir, 'rev-parse', 'HEAD'); };
const LOCK = (n) => `lockfileVersion: ${n}\n`;
const START = { 'a.txt': 'one\ntwo\nthree\n', 'src/b.js': 'export const b = 1;\n', 'c.txt': 'c\n', 'package.json': '{"name":"x"}\n', 'pnpm-lock.yaml': LOCK(1), '.gitignore': 'node_modules\n.env.local\ngen/\n*.log\n', 'kept.log': 'tracked, though it matches an ignore rule\n' };
const CHECKS = [{ name: 'Types', run: ['sh', '-c', 'test -f node_modules/ok'] }, { name: 'Tests', run: ['sh', '-c', 'printf "%s|" "$@"', 'x', '{files}'] }];

// Where the project's own commands would run in the sandbox, here they run as they are; the install is made up and writes the lockfile it was given.
async function world(t, { start = START, theirs = { 'a.txt': 'one\nTHEIRS\nthree\n', 'pnpm-lock.yaml': LOCK(2) }, mine = { 'a.txt': 'one\nMINE\nthree\n', 'c.txt': 'c mine\n' }, checks = CHECKS, free } = {}) {
  const w = tempRepo(start); const { repo, remote, root } = w; t.after(w.remove); fs.writeFileSync(path.join(repo, '.env.local'), 'VITE_API=x\nSECRET=made-up\n');
  git(repo, 'switch', '-q', '-c', 'development'); const development = commit(repo, Object.fromEntries(Object.entries(theirs)), 'their change'); git(repo, 'rm', '-q', '--cached', '--ignore-unmatch', '.env.local'); git(repo, 'commit', '-q', '--amend', '--no-edit', '--allow-empty'); const dev = git(repo, 'rev-parse', 'HEAD'); assert.ok(development);
  git(repo, 'push', '-q', 'origin', 'development'); fs.writeFileSync(path.join(repo, '.env.local'), 'VITE_API=x\nSECRET=made-up\n');
  git(repo, 'switch', '-q', '-c', BRANCH, 'main'); write(repo, mine); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'my change'); const tip = git(repo, 'rev-parse', 'HEAD');
  const stateDir = path.join(root, 'state'); const m = createMerge({ stateDir }); const { at } = await m.place(repo, { url: remote }); assert.equal((await m.fetchTips(at, BRANCH)).ok, true);
  const ran = []; const hook = { run: null };
  const sandboxed = async (argv, o) => {
    ran.push({ argv, ...o, files: fs.readdirSync(o.cwd).sort() }); const own = await hook.run?.(argv, o); if (own) return own;
    if (argv[0] === 'fake-install') { fs.mkdirSync(path.join(o.cwd, 'node_modules')); fs.writeFileSync(path.join(o.cwd, 'node_modules/ok'), fs.readFileSync(path.join(o.cwd, 'pnpm-lock.yaml'), 'utf8')); return { code: 0, signal: null, out: '' }; }
    const r = spawnSync(argv[0], argv.slice(1), { cwd: o.cwd, env: o.env, encoding: 'utf8' }); return { code: r.status ?? 127, signal: null, out: `${r.stdout ?? ''}${r.stderr ?? r.error?.message ?? ''}` };
  };
  const repoCfg = { name: 'made-up', path: repo, setup: { env: { from: '.env.local', keep: ['VITE_*'], install: [] }, depFiles: ['package.json', 'pnpm-lock.yaml'], modules: [], install: ['fake-install'], check: [] }, land: { url: remote, published: [], checks } };
  const d = createMergeDir({ cfg: { stateDir, heavyLock: path.join(root, 'heavy.lock'), tools: { path: [], ro: [] } }, merge: m, sandboxed, env: { PATH: process.env.PATH, HOME: root }, ...(free ? { free } : {}) });
  const lay = (solve = 's1') => d.lay(at, { solve, code: 'OE-1', development: dev, tip, repoCfg, attempt: 'att-1' });
  return { ...w, m, d, at, tip, development: dev, repoCfg, ran, hook, stateDir, lay, installs: () => ran.filter((r) => r.argv[0] === 'fake-install').length, collect: (dir, named = []) => d.collect(at, { dir, development: dev, tip, named, repoCfg }), solve: 's1',
    check: (tree, files = ['a.txt'], more = {}) => d.check(at, { solve: 's1', tree, files, repoCfg, development: dev, attempt: 'att-1', ...more }), show: async (tree, name) => (await m.git(at, ['cat-file', 'blob', `${tree}:${name}`])).out };
}
const laid = async (w) => { const r = await w.lay(); assert.equal(r.ok, true, r.why); return r.dir; };

test('the folder holds the automatic merge, one commit of its own, and no way to JB\'s repository', async (t) => {
  const w = await world(t); const dir = await laid(w); assert.equal(dir, path.join(w.stateDir, 'merges/s1/work')); assert.match(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), /^one\n<<<<<<< [\s\S]*THEIRS\n=======\nMINE\n>>>>>>> .*\nthree\n$/); assert.equal(fs.readFileSync(path.join(dir, 'c.txt'), 'utf8'), 'c mine\n');
  assert.ok(fs.lstatSync(path.join(dir, '.git')).isDirectory()); assert.ok(!fs.existsSync(path.join(dir, '.git/objects/info/alternates'))); assert.equal(git(dir, 'remote'), ''); assert.equal(git(dir, 'rev-list', '--count', '--all'), '1'); assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.ok(!fs.existsSync(path.join(dir, '.git/hooks'))); assert.ok(!fs.readFileSync(path.join(dir, '.git/config'), 'utf8').includes(w.repo)); assert.equal((fs.statSync(path.dirname(dir)).mode & 0o777).toString(8), '700');
  const own = path.join(dir, '.superpowers/OE-1'); const diff = (n) => fs.readFileSync(path.join(own, n), 'utf8'); assert.match(diff('ticket.diff'), /^\+MINE$/m); assert.match(diff('development.diff'), /^\+THEIRS$/m); assert.ok(!diff('ticket.diff').includes('c mine'), 'only the files that conflict'); assert.match(diff('log.txt'), /my change/); assert.match(diff('log.txt'), /their change/);
  assert.equal(git(w.repo, 'worktree', 'list').split('\n').length, 1); assert.equal(git(w.repo, 'status', '--porcelain'), '');
});

test('packages come from development\'s own lockfile, and only the safe keys of the settings file are in it', async (t) => {
  const w = await world(t); const dir = await laid(w); assert.equal(fs.readFileSync(path.join(dir, 'node_modules/ok'), 'utf8'), LOCK(2)); assert.equal(fs.readFileSync(path.join(dir, '.env.local'), 'utf8'), 'VITE_API=x\n'); assert.equal(w.ran[0].env.COMPANY_ATTEMPT, 'att-1');
  fs.writeFileSync(path.join(dir, 'node_modules/ok'), 'changed'); const again = await w.lay('s2'); assert.equal(again.ok, true, again.why); assert.equal(fs.readFileSync(path.join(again.dir, 'node_modules/ok'), 'utf8'), LOCK(2), 'a copy, no link'); assert.equal(w.installs(), 1, 'the cache is used again');
});

test('what was laid for the same two is used again, and laid anew for others or when it was cut', async (t) => {
  const w = await world(t); const dir = await laid(w); fs.writeFileSync(path.join(dir, 'a.txt'), 'half done\n'); assert.equal(await laid(w), dir); assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'half done\n');
  const other = await w.d.lay(w.at, { solve: 's1', code: 'OE-1', development: git(w.repo, 'rev-parse', 'main'), tip: w.tip, repoCfg: w.repoCfg, attempt: 'a' }); assert.equal(other.ok, false); assert.equal(other.clean, true); assert.ok(!fs.existsSync(dir), 'nothing to solve, so there is no folder');
  w.hook.run = (argv) => (argv[0] === 'fake-install' ? { code: 1, signal: null, out: 'no net' } : null); fs.rmSync(path.join(w.stateDir, 'deps'), { recursive: true }); const cut = await w.lay(); assert.equal(cut.ok, false); assert.match(cut.why, /install failed[\s\S]*no net/); assert.equal(cut.retry, true); assert.ok(!fs.existsSync(path.dirname(dir)), 'nothing half made is left'); w.hook.run = null; await laid(w); assert.match(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), /<<<<<<</);
  // A folder with settings that JB does not allow any more is not used again.
  w.hook.run = null; const env = (d) => fs.readFileSync(path.join(d, '.env.local'), 'utf8'); w.repoCfg.setup.env.keep.push('SECRET'); const wide = await laid(w); assert.match(env(wide), /SECRET/); w.repoCfg.setup.env.keep.pop(); assert.equal(env(await laid(w)), 'VITE_API=x\n'); fs.writeFileSync(path.join(w.repo, '.env.local'), 'VITE_API=y\n'); assert.equal(env(await laid(w)), 'VITE_API=y\n');
  fs.writeFileSync(path.join(w.repo, '.env.other'), 'VITE_B=1\n'); w.repoCfg.setup.env.from = '.env.other'; const moved = await laid(w); assert.ok(!fs.existsSync(path.join(moved, '.env.local'))); assert.equal(fs.readFileSync(path.join(moved, '.env.other'), 'utf8'), 'VITE_B=1\n'); fs.writeFileSync(path.join(moved, 'a.txt'), 'mine\n'); assert.equal(fs.readFileSync(path.join(await laid(w), 'a.txt'), 'utf8'), 'mine\n', 'the same settings: used again');
  for (const solve of ['../x', '', 'a/b', '.', null]) await assert.rejects(w.lay(solve), /not a name/);
});

test('a solved folder gives the solution, and the tree that comes of it', async (t) => {
  const w = await world(t); const dir = await laid(w); write(dir, { 'a.txt': 'one\nBOTH\nthree\n', 'c.txt': 'c for both\n', 'new.txt': 'new\n', 'gen/out.js': 'x', 'src/debug.log': 'x', '.superpowers/OE-1/solve.json': '{}' });
  const r = await w.collect(dir, ['c.txt', './new.txt']); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual([Object.keys(r.solution.files), Object.keys(r.solution.extra)], [['a.txt'], ['c.txt', 'new.txt']]); assert.equal(r.solution.extra['new.txt'].from, null); assert.equal(await w.show(r.tree, 'a.txt'), 'one\nBOTH\nthree\n');
  const names = (await w.m.git(w.at, ['ls-tree', '-r', '--name-only', r.tree])).out.trim().split('\n'); assert.ok(names.includes('kept.log'), 'a tracked file stays, whatever an ignore rule says'); assert.ok(!names.some((n) => /gen|debug|superpowers|node_modules|env/.test(n)), names.join());
  const a = await w.m.applied(w.at, { development: w.development, tip: w.tip, solution: r.solution }); assert.deepEqual([a.ok, a.tree], [true, r.tree]); assert.match(solutionId(r.solution), /^[0-9a-f]{64}$/); assert.deepEqual(fs.readdirSync(w.at.dir).filter((n) => /index/.test(n)), []);
});

test('an unnamed change, a link, a repository inside, a dependency file, a path that leads out: each is named in the answer', async (t) => {
  const w = await world(t); w.repoCfg.setup.depFiles.push('tools/patch.cjs'); const cases = [
    [(d) => write(d, { 'c.txt': 'c changed\n' }), [], /c\.txt.*did not name/], [(d) => write(d, { 'c.txt': null }), [], /c\.txt.*did not name/], [(d) => { fs.symlinkSync('/etc/hostname', path.join(d, 'l')); }, ['l'], /l is a link/],
    [(d) => { fs.rmSync(path.join(d, 'a.txt')); fs.symlinkSync('c.txt', path.join(d, 'a.txt')); }, [], /a\.txt is a link/], [(d) => { fs.mkdirSync(path.join(d, 'in')); git(path.join(d, 'in'), 'init', '-q'); git(path.join(d, 'in'), 'config', 'user.name', 'x'); git(path.join(d, 'in'), 'config', 'user.email', 'x@example.invalid'); commit(path.join(d, 'in'), { x: 'x' }); }, ['in'], /in is a repository/],
    [(d) => { fs.renameSync(path.join(d, 'src'), path.join(w.root, `src-${Math.random()}`)); fs.symlinkSync(w.root, path.join(d, 'src')); }, ['src', 'src/b.js'], /src is a link/], [(d) => write(d, { 'pnpm-lock.yaml': LOCK(3) }), ['pnpm-lock.yaml'], /pnpm-lock\.yaml.*packages/], [(d) => write(d, { 'packages/x/package.json': '{}' }), ['packages/x/package.json'], /package\.json.*packages/],
    [() => {}, ['../out.txt'], /\.\.\/out\.txt.*not a file of this folder/], [() => {}, ['/etc/passwd'], /\/etc\/passwd.*not a file of this folder/], [() => {}, ['.git/config'], /\.git\/config.*not a file of this folder/],
    [(d) => fs.rmSync(path.join(d, 'a.txt')), [], /a\.txt is gone, and it is one of the files that conflict/], [(d) => write(d, { 'tools/patch.cjs': 'x\n' }), ['tools/patch.cjs'], /tools\/patch\.cjs decides what packages/], [(d) => fs.chmodSync(path.join(d, 'a.txt'), 0o755), [], /a\.txt.*may be run/], [(d) => write(d, { '.env.test': 'A=1\n' }), ['.env.test'], /\.env\.test.*this PC/]];
  for (const [i, [change, named, want]] of cases.entries()) { const l = await w.lay(`c${i}`); assert.equal(l.ok, true, l.why); write(l.dir, { 'a.txt': 'solved\n' }); change(l.dir); const r = await w.collect(l.dir, named); assert.equal(r.ok, false, String(want)); assert.equal(r.wrong.length, 1, JSON.stringify(r.wrong)); assert.match(r.wrong[0], want); }
});

test('a marker left behind is found, also with another label, and a line that stood there before is none', async (t) => {
  const rule = 'Title\n=======\n'; const w = await world(t, { start: { ...START, 'a.txt': `${rule}two\n` }, theirs: { 'a.txt': `${rule}THEIRS\n` }, mine: { 'a.txt': `${rule}MINE\n` } }); const dir = await laid(w); let r = await w.collect(dir); assert.equal(r.ok, false); assert.match(r.wrong.join(' '), /a\.txt.*conflict marker/);
  for (const left of ['<<<<<<< mine\n', '>>>>>>>\n', '||||||| base\n', '=======\r\n', '<<<<<<<HEAD\n']) { write(dir, { 'a.txt': `${rule}BOTH\n${left}` }); r = await w.collect(dir); assert.equal(r.ok, left.startsWith('=') ? r.ok : false, left); if (!left.startsWith('=')) assert.match(r.wrong[0], /marker/); }
  write(dir, { 'a.txt': `${rule}BOTH\n` }); r = await w.collect(dir); assert.equal(r.ok, true, JSON.stringify(r.wrong)); write(dir, { 'c.txt': 'c\n=======\n' }); r = await w.collect(dir, ['c.txt']); assert.match(r.wrong[0], /c\.txt.*marker/);
});

test('a marker is as long as development says, also when that is not seven signs', async (t) => {
  const w = await world(t, { start: { ...START, '.gitattributes': 'a.txt conflict-marker-size=5\nc.txt conflict-marker-size=20\n' } }); const dir = await laid(w); assert.match(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), /^<{5} /m); let r = await w.collect(dir); assert.equal(r.ok, false, 'as git left it'); assert.match(r.wrong[0], /a\.txt.*conflict marker in line 2/);
  write(dir, { 'a.txt': 'one\nBOTH\n=====\n' }); assert.match((await w.collect(dir)).wrong[0], /marker in line 3/); write(dir, { 'a.txt': 'one\nBOTH\n=======\n===== x\n', 'c.txt': 'c\n<<<<<<< an example\n=======\n' }); r = await w.collect(dir, ['c.txt']); assert.equal(r.ok, true, JSON.stringify(r.wrong));
  write(dir, { 'c.txt': `c\n${'>'.repeat(20)} x\n` }); assert.match((await w.collect(dir, ['c.txt'])).wrong[0], /c\.txt.*line 2/);
});

test('settings that development holds itself are not handed to a bot: the merge is left to JB', async (t) => {
  const w = await world(t); git(w.repo, 'switch', '-q', 'development'); const held = commit(w.repo, { '.env.local': 'VITE_API=x\nTOKEN=made-up\n' }, 'settings in git'); git(w.repo, 'push', '-q', 'origin', 'development'); await w.m.fetchTips(w.at, BRANCH);
  const r = await w.d.lay(w.at, { solve: 's9', code: 'OE-1', development: held, tip: w.tip, repoCfg: w.repoCfg, attempt: 'a' }); assert.deepEqual([r.ok, r.retry, r.clean], [false, undefined, undefined]); assert.match(r.why, /\.env\.local is in git there/); assert.ok(!fs.existsSync(path.join(w.stateDir, 'merges/s9'))); assert.equal(w.ran.length, 0);
  const tree = git(w.repo, 'rev-parse', `${held}^{tree}`); const c = await w.check(tree, ['a.txt'], { development: held }); assert.deepEqual(c.list.map((x) => x.ok), [null, null]); assert.match(c.list[0].said, /in git there/); assert.equal(w.ran.length, 0);
});

test('a file may have any name, also one that every object in a program knows', async (t) => {
  for (const name of ['constructor', '__proto__', 'toString']) {
    const w = await world(t); const dir = await laid(w); write(dir, { 'a.txt': 'solved\n', [name]: 'new\n' }); const r = await w.collect(dir, [name]); assert.equal(r.ok, true, `${name}: ${JSON.stringify(r.wrong)}`); assert.deepEqual(Object.keys(r.solution.extra), [name]);
    const kept = JSON.parse(JSON.stringify(structuredClone(r.solution))); assert.equal((await w.m.applied(w.at, { development: w.development, tip: w.tip, solution: kept })).tree, r.tree); assert.equal(solutionId(kept), solutionId(r.solution));
  }
  const two = (v) => ({ 'a.txt': `one\n${v}\nthree\n`, constructor: `${v}\n` }); const w = await world(t, { start: { ...START, constructor: 'x\n' }, theirs: two('THEIRS'), mine: two('MINE') }); const dir = await laid(w); write(dir, { 'a.txt': 'solved\n', constructor: 'solved\n' }); const r = await w.collect(dir); assert.equal(r.ok, true, JSON.stringify(r.wrong)); assert.deepEqual(Object.keys(r.solution.files).sort(), ['a.txt', 'constructor']);
});

test('a hook, a filter or a setting the bot wrote into the folder\'s own .git does not run when the company reads it back', async (t) => {
  const w = await world(t); const dir = await laid(w); const ran = path.join(w.root, 'ran'); const sh = `sh -c 'echo x >> ${ran}; cat'`;
  git(dir, 'config', 'filter.f.clean', sh); git(dir, 'config', 'core.fsmonitor', sh); git(dir, 'config', 'core.hooksPath', path.join(w.root, 'hooks')); write(dir, { '.gitattributes': '*.txt filter=f text\n', 'a.txt': 'solved\r\n', '.git/hooks/post-index-change': `#!/bin/sh\necho x >> ${ran}\n` });
  const r = await w.collect(dir, ['.gitattributes']); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(await w.show(r.tree, 'a.txt'), 'solved\r\n', 'read as development says, whatever attributes the folder has'); assert.ok(!fs.existsSync(ran)); fs.rmSync(path.join(dir, '.git'), { recursive: true }); assert.equal((await w.collect(dir, ['.gitattributes'])).tree, r.tree, 'its .git is not needed');
});

test('the result is checked in a new folder with that tree only, and the folder goes', async (t) => {
  const w = await world(t); const dir = await laid(w); write(dir, { 'a.txt': 'solved\n', 'gen/made.js': 'x' }); const { tree } = await w.collect(dir); const n = w.ran.length; const r = await w.check(tree, ['a.txt', 'src/b.js', 'gone.txt']);
  assert.deepEqual(r, { tree, list: [{ name: 'Types', ok: true, said: '' }, { name: 'Tests', ok: true, said: './a.txt|./src/b.js|' }] }); const [one] = w.ran.slice(n); assert.equal(path.dirname(one.cwd), path.dirname(dir)); assert.notEqual(one.cwd, dir); assert.deepEqual([one.network, one.rw, one.env.COMPANY_ATTEMPT], [false, [], 'att-1']); assert.ok(!one.files.includes('gen') && !one.files.includes('.superpowers'));
  assert.deepEqual(fs.readdirSync(path.dirname(dir)).sort(), ['laid.json', 'work']); assert.equal(w.installs(), 1);
});

test('a module the bot generated, ignored by git and missing from the tree, does not make the check pass', async (t) => {
  const w = await world(t, { checks: [{ name: 'Tests', run: ['node', '{files}'] }], start: { ...START, 'src/b.js': 'console.log(1);\n' }, theirs: { 'src/b.js': 'console.log(2);\n' }, mine: { 'src/b.js': 'console.log(3);\n' } }); const dir = await laid(w);
  write(dir, { 'src/b.js': 'require("../gen/x.js");\n', 'gen/x.js': 'module.exports = 1;\n' }); assert.equal(spawnSync('node', ['src/b.js'], { cwd: dir }).status, 0, 'it works where the bot is'); const { tree } = await w.collect(dir); const [c] = (await w.check(tree, ['src/b.js'])).list; assert.equal(c.ok, false); assert.match(c.said, /gen\/x\.js/);
});

test('a check that cannot run is never a passed one', async (t) => {
  const w = await world(t, { checks: [{ name: 'Lost', run: ['no-such-program'] }, { name: 'Slow', run: ['slow'] }, { name: 'Red', run: ['sh', '-c', 'seq 1 200; exit 3'] }, { name: 'None', run: ['x', '{files}'] }, { name: 'Gone', run: ['sh', '-c', 'exit 127'] }] }); const dir = await laid(w); write(dir, { 'a.txt': 'solved\n' }); const { tree } = await w.collect(dir);
  w.hook.run = (argv) => (argv[0] === 'slow' ? { code: 137, signal: 'SIGKILL', out: 'half', late: true } : argv.includes('exit 127') ? { code: 127, signal: null, out: 'node_modules/.bin/tsc: not found' } : argv[0] === 'no-such-program' ? { code: 1, signal: null, out: 'bwrap: execvp no-such-program: No such file or directory' } : null);
  const { list } = await w.check(tree, ['gone.txt']); assert.deepEqual(list.map((c) => c.ok), [null, null, false, null, null]); assert.match(list[0].said, /could not be started/); assert.match(list[2].said, /200$/); assert.ok(!/^1$/m.test(list[2].said), 'the last lines only'); assert.match(list[3].said, /no file/);
  w.repoCfg.setup.install = ['other-install']; w.hook.run = () => ({ code: 1, signal: null, out: 'no net' }); const r = await w.check(tree, ['a.txt']); assert.deepEqual([r.tree, r.list.every((c) => c.ok === null), r.list.length], [tree, true, 5]); assert.match(r.list[0].said, /no net/); assert.deepEqual(fs.readdirSync(path.dirname(dir)).sort(), ['laid.json', 'work']);
  w.repoCfg.land.checks = []; assert.deepEqual(await w.check(tree), { tree, list: [] });
});

test('{files} becomes one argument for each file, also with a space or a leading dash in its name', async (t) => {
  const w = await world(t, { checks: [{ name: 'T', run: ['sh', '-c', 'printf "%s|" "$@"', 'x', '--', '{files}', '--x={files}'] }], start: { ...START, '-rf': '1\n', 'a b.txt': '1\n' }, theirs: { '-rf': '2\n', 'a b.txt': '2\n' }, mine: { '-rf': '3\n', 'a b.txt': '3\n' } });
  const dir = await laid(w); write(dir, { '-rf': 'x\n', 'a b.txt': 'x\n' }); const r = await w.collect(dir); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal((await w.check(r.tree, ['-rf', 'a b.txt'])).list[0].said, '--|./-rf|./a b.txt|--x={files}|');
});

test('sweep keeps the folders in use and follows no link out of the others', async (t) => {
  const w = await world(t); await laid(w); assert.equal((await w.lay('s2')).ok, true); const out = path.join(w.root, 'outside'); write(out, { keep: 'x' }); const all = path.join(w.stateDir, 'merges'); fs.symlinkSync(out, path.join(all, 's2/work/way-out')); fs.symlinkSync(out, path.join(all, 's3'));
  w.d.sweep(new Set(['s1'])); assert.deepEqual(fs.readdirSync(all), ['s1']); assert.equal(fs.readFileSync(path.join(out, 'keep'), 'utf8'), 'x'); w.d.sweep(new Set()); assert.deepEqual(fs.readdirSync(all), []);
});

test('too little room for small files says so too, when packages have to be copied', async (t) => {
  const GB = 1024 ** 3; const MB = 1024 ** 2; const of = async (small, install) => (await world(t, { free: { bytes: () => 50 * GB, shares: () => true, size: () => 2 * GB, small: () => small } })).d.room({ name: 'made-up', setup: { install } });
  assert.match(await of(150 * MB, ['pnpm']), /room for small files: 150 MB left.*needs 201 MB/s); assert.equal(await of(250 * MB, ['pnpm']), null); assert.equal(await of(null, ['pnpm']), null); assert.equal(await of(150 * MB, []), null, 'without packages there is nothing to copy');
});
test('too little room says so before anything is laid', async (t) => {
  const GB = 1024 ** 3; const of = async (bytes, shares) => (await world(t, { free: { bytes: () => bytes, shares: () => shares, size: () => 2 * GB } })).d.room({ name: 'made-up' });
  assert.equal(await of(3.1 * GB, true), null); assert.match(await of(2.9 * GB, true), /2\.9 GB.*3 GB/); assert.equal(await of(5.1 * GB, false), null); assert.match(await of(4.9 * GB, false), /4\.9 GB.*5 GB/); const w = await world(t); assert.ok([null].includes(w.d.room({ name: 'made-up' })) || /GB/.test(w.d.room({ name: 'made-up' })));
});
test('packages that are not on this PC yet need room too, beside the two copies', async (t) => {
  const GB = 1024 ** 3; const MB = 1024 ** 2; let small = 210 * MB; const w = await world(t, { free: { bytes: () => 50 * GB, shares: () => true, size: () => 2 * GB, small: () => small } }); const room = () => w.d.room(w.repoCfg, { git: w.at.dir, base: w.development });
  assert.match(room(), /For an install and two copies of the packages it needs 338 MB/); small = 340 * MB; assert.equal(room(), null); const dir = await w.lay(); assert.equal(dir.ok, true, dir.why); small = 66 * MB; assert.equal(room(), null, 'they are there now, and are small');
});
