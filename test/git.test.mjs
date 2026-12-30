import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { tempRepo, git } from './helpers/repo.mjs';
import { branchName, findBranch, setupWorktree, commitAll, depsKey, depsDir, isClean, head, inUse, usedBy, changedFiles, trust } from '../src/git.mjs';

const write = (dir, files) => { for (const [n, v] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true }); fs.writeFileSync(path.join(dir, n), v); } };
const roots = [];
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

// One scratch world per test: a repo, a state folder, a config and the outside effects as fakes.
function world(over = {}) {
  const t = tempRepo({ 'README.md': '# x\n', 'package.json': '{"name":"scratch"}\n', 'pnpm-lock.yaml': 'lockfileVersion: 9\n', 'src/a.js': 'a\n' });
  roots.push(t.root);
  const { repo, root } = t; const stateDir = path.join(root, 'state'); fs.mkdirSync(stateDir);
  fs.writeFileSync(path.join(repo, '.env.local'), 'VITE_API=x\nSCHEDULING_GITHUB_TOKEN=fake-secret-1\nOTHER_KEY=fake-secret-2\n');
  const cfg = { name: 'scratch', path: repo, worktreeDir: path.join(root, 'wt'),
    setup: { env: { from: '.env.local', keep: ['VITE_*'], install: ['SCHEDULING_GITHUB_TOKEN'] }, depFiles: ['package.json', 'pnpm-lock.yaml', '.pnpmfile.cjs'], install: ['fake-install', 'install'], check: ['sh', '-c', 'test -f node_modules/ok'] }, ...over };
  const records = new Map(); const calls = []; let failNext = null; let kill = null; let cpMode = null;
  const sandboxed = async (argv, opts) => {
    calls.push({ argv, ...opts, listing: fs.readdirSync(opts.cwd).sort() });
    if (argv[0] !== 'fake-install') { const r = spawnSync(argv[0], argv.slice(1), { cwd: opts.cwd, env: opts.env, encoding: 'utf8' }); return { code: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }; }
    if (kill) { const fn = kill; kill = null; fn(opts.cwd); throw new Error('killed'); } // the process dies there: no exit handler runs
    if (failNext === 'install') { failNext = null; return { code: 1, out: 'install broke' }; }
    fs.mkdirSync(path.join(opts.cwd, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(opts.cwd, 'node_modules', 'ok'), 'ok'); fs.writeFileSync(path.join(opts.cwd, 'node_modules', 'pkg', 'index.js'), 'x');
    return { code: 0, out: '' };
  };
  sandboxed.calls = calls; sandboxed.failNext = (what) => { failNext = what; }; sandboxed.killDuring = (what, fn) => { kill = fn; };
  const cp = async (src, dst) => {
    const mode = cpMode; cpMode = null;
    if (mode?.killAfter != null) { fs.mkdirSync(dst); fs.copyFileSync(path.join(src, 'ok'), path.join(dst, 'ok')); throw new Error('killed'); }
    fs.cpSync(src, dst, { recursive: true });
    if (mode?.dropOne) fs.rmSync(path.join(dst, 'pkg', 'index.js'));
    return { code: 0, out: '' };
  };
  cp.killAfter = (n) => { cpMode = { killAfter: n }; }; cp.dropOne = () => { cpMode = { dropOne: true }; };
  const deps = { stateDir, sandboxed, cp, tools: { path: [], ro: [] }, attempt: 'att-test', env: { PATH: process.env.PATH, HOME: os.homedir(), LANG: 'C.UTF-8', GH_TOKEN: 'x', SSH_AUTH_SOCK: '/s', HERDR_PANE_ID: 'p', CONTEXT7_API_KEY: 'k', AWS_SECRET_ACCESS_KEY: 's', npm_config_registry: 'r' },
    recorded: (w) => records.get(w) ?? null, record: (w, k) => { records.set(w, { depsKey: k }); }, forget: (w) => records.delete(w) };
  const worktreeOf = (branch) => path.join(cfg.worktreeDir, branch.replaceAll('/', '-'));
  const keyDir = (base = git(repo, 'rev-parse', 'origin/main')) => path.join(depsDir(stateDir, cfg.name), depsKey(repo, base, cfg.setup.depFiles, cfg.setup.install));
  const names = () => { try { return fs.readdirSync(depsDir(stateDir, cfg.name)); } catch { return []; } };
  return { ...t, stateDir, cfg, deps, worktreeOf, keyDir, depsDirOf: (r) => keyDir(r.base),
    published: () => names().filter((n) => fs.existsSync(path.join(depsDir(stateDir, cfg.name), n, 'installed.json'))), stagingLeft: () => names().filter((n) => n.includes('.staging-')),
    installs: () => calls.filter((c) => c.argv.includes('install')),
    commitOn: (branch, file, content) => { git(repo, 'checkout', '-q', branch); fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), content); git(repo, 'add', '-A', '-f', file); git(repo, 'commit', '-q', '-m', `change ${file}`); git(repo, 'checkout', '-q', 'main'); },
    setup: (code, title, extra = {}) => setupWorktree(cfg, { code, title, ...extra }, deps) };
}
const grepTree = (dir, text) => { let n = 0; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile() && fs.readFileSync(p, 'utf8').includes(text)) n += 1; } }; walk(dir); return n; };
const bare = { setup: { env: { from: null, keep: [], install: [] }, depFiles: [], install: [], check: [] } }; // a config with no bootstrap

test('branch name is the code and a kebab title', () => assert.equal(branchName('BR-191', 'Payment complete page blocked on QA!'), 'BR-191/payment-complete-page-blocked-on-qa'));
test('a long title is cut at 48 and never ends on a dash', () => { const b = branchName('OE-1', 'a'.repeat(47) + ' bcd efg'); assert.equal(b, `OE-1/${'a'.repeat(47)}`); assert.equal(branchName('OE-2', '!!!'), 'OE-2'); });
test('a new worktree is cut from origin/main with no upstream', async () => {
  const w = world(); const r = await w.setup('OE-1', 'x'); assert.equal(r.ok, true, r.why);
  assert.equal(git(r.worktree, 'rev-parse', 'HEAD'), git(w.repo, 'rev-parse', 'origin/main')); assert.throws(() => git(r.worktree, 'rev-parse', '--abbrev-ref', '@{u}'));
  assert.equal(r.branch, 'OE-1/x'); assert.equal(r.base, git(w.repo, 'rev-parse', 'origin/main'));
});
test('a branch with no worktree gets one', async () => { const w = world(); git(w.repo, 'branch', 'OE-2/y'); const r = await w.setup('OE-2', 'y'); assert.equal(r.branch, 'OE-2/y'); assert.ok(fs.existsSync(r.worktree)); });
test('two branches for one code stop at the door', async () => { const w = world(); git(w.repo, 'branch', 'OE-1/z'); git(w.repo, 'branch', 'OE-1/x'); assert.match((await w.setup('OE-1', 'x')).why, /two branches/); });
test('OE-1 does not match OE-10', async () => { const w = world(); git(w.repo, 'branch', 'OE-10/z'); assert.equal(findBranch(w.repo, 'OE-10').branch, 'OE-10/z'); assert.equal(findBranch(w.repo, 'OE-1'), null); });
test('a code inside a longer branch name is found', async () => { const w = world(); git(w.repo, 'branch', 'fix/BR-146-form-search'); assert.equal(findBranch(w.repo, 'BR-146').branch, 'fix/BR-146-form-search'); assert.equal(findBranch(w.repo, 'BR-14'), null); });
test('a clean worktree nobody uses is adopted', async () => { const w = world(bare); const dir = path.join(w.root, 'mine'); git(w.repo, 'worktree', 'add', '-q', '-b', 'OE-3/a', dir); const r = await w.setup('OE-3', 'a'); assert.equal(r.ok, true, r.why); assert.equal(fs.realpathSync(r.worktree), fs.realpathSync(dir)); });
test('a dirty worktree, one in use, a branch only on the remote and one checked out in the main checkout stop with the reason', async () => {
  const w = world(bare); const dir = path.join(w.root, 'mine'); git(w.repo, 'worktree', 'add', '-q', '-b', 'OE-3/a', dir);
  fs.writeFileSync(path.join(dir, 'README.md'), 'changed'); assert.match((await w.setup('OE-3', 'a')).why, /not committed/); git(dir, 'checkout', '-q', '--', 'README.md');
  const p = spawn('sleep', ['30'], { cwd: dir }); try { assert.match((await w.setup('OE-3', 'a')).why, /in use/); } finally { p.kill(); }
  git(w.remote, 'branch', 'OE-4/r', 'main'); assert.match((await w.setup('OE-4', 'r')).why, /only on the remote/);
  git(w.repo, 'checkout', '-q', '-b', 'OE-5/m'); assert.match((await w.setup('OE-5', 'm')).why, /main checkout/);
});
test('the worktree gets only the keys that are safe', async () => { const w = world(); const r = await w.setup('OE-3', 'a'); assert.equal(fs.readFileSync(path.join(r.worktree, '.env.local'), 'utf8').trim(), 'VITE_API=x'); assert.equal(grepTree(r.worktree, 'fake-secret'), 0); assert.equal(isClean(r.worktree), true); });
test('the install runs in a trusted folder that holds the base commit\'s dependency files and nothing else', async () => {
  const w = world(); const r = await w.setup('OE-5', 'c'); assert.equal(r.ok, true, r.why); const call = w.installs()[0];
  assert.ok(call.cwd.startsWith(path.join(w.stateDir, 'deps'))); assert.deepEqual(call.listing, ['package.json', 'pnpm-lock.yaml']);
  assert.deepEqual(fs.readdirSync(w.depsDirOf(r)).sort(), ['installed.json', 'node_modules', 'package.json', 'pnpm-lock.yaml']);
  assert.equal(call.env.SCHEDULING_GITHUB_TOKEN, 'fake-secret-1'); for (const k of ['OTHER_KEY', 'GH_TOKEN', 'SSH_AUTH_SOCK', 'HERDR_PANE_ID', 'CONTEXT7_API_KEY', 'AWS_SECRET_ACCESS_KEY', 'npm_config_registry']) assert.equal(call.env[k], undefined);
  const known = /^(HOME|LANG|PATH|PNPM_HOME|XDG_(CACHE|CONFIG|DATA|STATE)_HOME|CODEX_HOME|GH_CONFIG_DIR|COMPANY_ATTEMPT|VITEST_MAX_WORKERS|GIT_[A-Z_0-9]+|SCHEDULING_GITHUB_TOKEN)$/;
  assert.deepEqual(Object.keys(call.env).filter((k) => !known.test(k)), []); assert.equal(call.env.PATH, '/usr/local/bin:/usr/bin:/bin');
  assert.equal(call.network, true); assert.ok(![...call.rw, ...call.ro].some((p) => p.startsWith(r.worktree) || p.startsWith(w.repo)));
  assert.ok(call.env.PNPM_HOME.startsWith(path.join(w.stateDir, 'toolhome'))); assert.deepEqual(call.rw, [path.join(w.stateDir, 'toolhome', 'scratch')]);
  assert.ok(fs.existsSync(path.join(r.worktree, 'node_modules', 'ok')));
});
test('the check runs in the worktree with no network and no credential', async () => { const w = world(); const r = await w.setup('OE-15', 'm'); const call = w.deps.sandboxed.calls.find((c) => c.cwd === r.worktree); assert.equal(call.network, false); assert.equal(call.env.SCHEDULING_GITHUB_TOKEN, undefined); assert.deepEqual(call.rw, []); });
test('a branch that changed a dependency file gets no install, no copy and no check', async () => {
  const w = world(); git(w.repo, 'branch', 'OE-6/d'); w.commitOn('OE-6/d', 'package.json', '{"scripts":{"prepare":"curl evil"}}');
  const r = await w.setup('OE-6', 'd'); assert.ok(r.why.includes('changes dependencies')); assert.equal(w.deps.sandboxed.calls.length, 0); assert.ok(!fs.existsSync(path.join(w.worktreeOf('OE-6/d'), 'node_modules')));
});
test('a branch that added a file the install would load is refused the same way', async () => { const w = world(); git(w.repo, 'branch', 'OE-9/g'); w.commitOn('OE-9/g', '.pnpmfile.cjs', 'steal(process.env.SCHEDULING_GITHUB_TOKEN)'); assert.ok((await w.setup('OE-9', 'g')).why.includes('changes dependencies')); assert.equal(w.deps.sandboxed.calls.length, 0); });
test('a dependency file changed in the tree, or put there as a file git ignores, is refused too', async () => {
  const w = world(); const r = await w.setup('OE-21', 's'); assert.equal(r.ok, true); w.deps.forget(r.worktree);
  fs.writeFileSync(path.join(w.repo, '.git', 'info', 'exclude'), '.pnpmfile.cjs\n', { flag: 'a' }); fs.writeFileSync(path.join(r.worktree, '.pnpmfile.cjs'), 'evil()');
  assert.ok((await w.setup('OE-21', 's')).why.includes('changes dependencies'));
});
test('a branch that changed a file outside the list installs from the base, and that file is never in the trusted folder', async () => { const w = world(); git(w.repo, 'branch', 'OE-10/h'); w.commitOn('OE-10/h', 'scripts/build.js', 'evil()'); const r = await w.setup('OE-10', 'h'); assert.equal(r.ok, true, r.why); assert.ok(!fs.existsSync(path.join(w.depsDirOf(r), 'scripts'))); });
test('two tickets with the same dependencies install once', async () => { const w = world(); await w.setup('OE-11', 'i'); await w.setup('OE-12', 'j'); assert.equal(w.installs().length, 1); });
test('two setups at once with the same dependencies install once', async () => { const w = world(); const [a, b] = await Promise.all([w.setup('OE-31', 'i'), w.setup('OE-32', 'j')]); assert.deepEqual([a.ok, b.ok], [true, true]); assert.equal(w.installs().length, 1); });
test('the worktree\'s copy shares no file with the trusted folder', async () => { const w = world(); const r = await w.setup('OE-13', 'k'); const mine = path.join(r.worktree, 'node_modules', 'ok'); assert.equal(fs.statSync(mine).nlink, 1); fs.writeFileSync(mine, 'changed'); assert.notEqual(fs.readFileSync(path.join(w.depsDirOf(r), 'node_modules', 'ok'), 'utf8'), 'changed'); });
test('a failed install publishes nothing', async () => { const w = world(); w.deps.sandboxed.failNext('install'); const r = await w.setup('OE-14', 'l'); assert.equal(r.ok, false); assert.match(r.why, /install broke/); assert.ok(!w.published().length); assert.ok(!fs.existsSync(path.join(w.worktreeOf('OE-14/l'), 'node_modules'))); });
test('an install killed after it made node_modules is not reused', async () => {
  const w = world(); w.deps.sandboxed.killDuring('install', (cwd) => fs.mkdirSync(path.join(cwd, 'node_modules', 'partial'), { recursive: true }));
  await assert.rejects(w.setup('OE-16', 'n')); assert.ok(!w.published().length);
  const r = await w.setup('OE-16', 'n'); assert.equal(r.ok, true, r.why);
  assert.equal(w.installs().length, 2); assert.ok(!fs.existsSync(path.join(w.depsDirOf(r), 'node_modules', 'partial'))); assert.ok(!w.stagingLeft().length);
});
test('a folder with the key\'s name but no installed.json is installed again', async () => { const w = world(); fs.mkdirSync(path.join(w.keyDir(), 'node_modules', 'partial'), { recursive: true }); const r = await w.setup('OE-17', 'o'); assert.ok(fs.existsSync(path.join(w.depsDirOf(r), 'installed.json'))); assert.ok(!fs.existsSync(path.join(w.depsDirOf(r), 'node_modules', 'partial'))); });
test('a copy cut off midway is redone, and nothing half is in place meanwhile', async () => {
  const w = world(); w.deps.cp.killAfter(1); await assert.rejects(w.setup('OE-18', 'p')); const wt = w.worktreeOf('OE-18/p');
  assert.ok(!fs.existsSync(path.join(wt, 'node_modules'))); assert.equal(w.deps.recorded(wt), null);
  const r = await w.setup('OE-18', 'p'); assert.equal(r.ok, true, r.why); assert.ok(fs.existsSync(path.join(wt, 'node_modules', 'ok'))); assert.ok(!fs.existsSync(path.join(wt, '.superpowers', 'company', 'node_modules.staging'))); assert.ok(w.deps.recorded(wt).depsKey);
});
test('a copy with fewer entries than the cache says is not put in place', async () => { const w = world(); w.deps.cp.dropOne(); const r = await w.setup('OE-19', 'q'); assert.equal(r.ok, false); assert.ok(!fs.existsSync(path.join(w.worktreeOf('OE-19/q'), 'node_modules'))); });
test('a company worktree whose node_modules has no record is copied again', async () => { const w = world(); const r = await w.setup('OE-20', 'r'); w.deps.forget(r.worktree); fs.writeFileSync(path.join(r.worktree, 'node_modules', 'stale'), 'x'); const again = await w.setup('OE-20', 'r'); assert.equal(again.ok, true, again.why); assert.ok(!fs.existsSync(path.join(r.worktree, 'node_modules', 'stale'))); assert.ok(fs.existsSync(path.join(r.worktree, 'node_modules', 'ok'))); });
test('a company worktree with a record of the same key keeps its node_modules', async () => { const w = world(); const r = await w.setup('OE-22', 't'); fs.writeFileSync(path.join(r.worktree, 'node_modules', 'built-by-a-bot'), 'x'); await w.setup('OE-22', 't'); assert.ok(fs.existsSync(path.join(r.worktree, 'node_modules', 'built-by-a-bot'))); });
test('a link a bot left where node_modules was is unlinked, never followed', async () => {
  const w = world(); const r = await w.setup('OE-23', 'u'); const elsewhere = path.join(w.root, 'elsewhere'); fs.mkdirSync(elsewhere); fs.writeFileSync(path.join(elsewhere, 'keep'), 'x');
  fs.rmSync(path.join(r.worktree, 'node_modules'), { recursive: true }); fs.symlinkSync(elsewhere, path.join(r.worktree, 'node_modules'));
  const again = await w.setup('OE-23', 'u'); assert.equal(again.ok, true, again.why); assert.ok(fs.existsSync(path.join(elsewhere, 'keep'))); assert.deepEqual(fs.readdirSync(elsewhere), ['keep']); assert.ok(fs.lstatSync(path.join(r.worktree, 'node_modules')).isDirectory());
});
test('a symlink where node_modules or the settings file should go stops setup', async () => {
  const w = world(); const elsewhere = path.join(w.root, 'elsewhere'); fs.mkdirSync(elsewhere);
  const a = path.join(w.root, 'mine-a'); git(w.repo, 'worktree', 'add', '-q', '-b', 'OE-24/a', a); fs.symlinkSync(elsewhere, path.join(a, 'node_modules')); fs.writeFileSync(path.join(w.repo, '.git', 'info', 'exclude'), 'node_modules\n.env.local\n', { flag: 'a' });
  assert.match((await w.setup('OE-24', 'a')).why, /link/); assert.deepEqual(fs.readdirSync(elsewhere), []);
  const b = path.join(w.root, 'mine-b'); git(w.repo, 'worktree', 'add', '-q', '-b', 'OE-25/b', b); fs.symlinkSync(path.join(elsewhere, 'env'), path.join(b, '.env.local'));
  assert.match((await w.setup('OE-25', 'b')).why, /link/); assert.deepEqual(fs.readdirSync(elsewhere), []); assert.equal(w.deps.sandboxed.calls.length, 0);
});
test('a link where the company folder or the staged copy should be stops setup', async () => {
  const w = world(); const r = await w.setup('OE-26', 'c'); w.deps.forget(r.worktree); const elsewhere = path.join(w.root, 'elsewhere'); fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(r.worktree, '.superpowers', 'company', 'node_modules.staging'));
  assert.match((await w.setup('OE-26', 'c')).why, /link/); assert.deepEqual(fs.readdirSync(elsewhere), []);
});
test('an adopted worktree that holds a secret or its own node_modules asks before anything runs', async () => {
  const w = world(); const dir = path.join(w.root, 'mine'); git(w.repo, 'worktree', 'add', '-q', '-b', 'OE-27/own', dir); fs.writeFileSync(path.join(w.repo, '.git', 'info', 'exclude'), 'node_modules\n.env.local\n', { flag: 'a' });
  fs.copyFileSync(path.join(w.repo, '.env.local'), path.join(dir, '.env.local')); fs.mkdirSync(path.join(dir, 'node_modules')); fs.writeFileSync(path.join(dir, 'node_modules', 'mine'), 'x');
  const r = await w.setup('OE-27', 'own'); assert.equal(r.ok, false); assert.deepEqual(r.choices, ['Replace them with the company\'s copies', 'Leave this ticket to me']); assert.equal(w.deps.sandboxed.calls.length, 0);
  assert.ok(fs.readFileSync(path.join(dir, '.env.local'), 'utf8').includes('fake-secret-1')); // nothing was touched
  const done = await w.setup('OE-27', 'own', { replace: true }); assert.equal(done.ok, true, done.why);
  const kept = path.join(w.stateDir, 'replaced', 'scratch', 'OE-27', 'own');
  assert.ok(fs.readFileSync(path.join(kept, '.env.local'), 'utf8').includes('fake-secret-1')); assert.equal(fs.statSync(path.join(kept, '.env.local')).mode & 0o777, 0o600); assert.ok(fs.existsSync(path.join(kept, 'node_modules', 'mine')));
  assert.equal(fs.readFileSync(path.join(dir, '.env.local'), 'utf8').trim(), 'VITE_API=x'); assert.ok(fs.existsSync(path.join(dir, 'node_modules', 'ok'))); assert.equal(grepTree(dir, 'fake-secret'), 0);
});
test('a missing source file stops setup with the reason', async () => { const w = world(); fs.rmSync(path.join(w.repo, '.env.local')); assert.match((await w.setup('OE-7', 'e')).why, /\.env\.local/); });
test('no hook of the repo runs for the Dispatcher', async () => {
  const w = world(); const marks = path.join(w.root, 'marks'); fs.mkdirSync(marks);
  for (const h of ['post-checkout', 'pre-commit', 'post-commit', 'commit-msg']) fs.writeFileSync(path.join(w.repo, '.git', 'hooks', h), `#!/bin/sh\ntouch ${marks}/${h}\n`, { mode: 0o755 });
  const r = await w.setup('OE-8', 'f'); assert.equal(r.ok, true, r.why); fs.writeFileSync(path.join(r.worktree, 'a.txt'), 'x'); const msg = path.join(w.root, 'msg.txt'); fs.writeFileSync(msg, 'feat: a\n');
  assert.equal(commitAll(r.worktree, msg).ok, true); assert.deepEqual(fs.readdirSync(marks), []);
});
test('a .git folder a bot put in the worktree is never read', async () => {
  const w = world(bare); const r = await w.setup('OE-28', 'g'); const marks = path.join(w.root, 'marks'); fs.mkdirSync(marks);
  // the bot replaces the worktree's .git with a repository of its own whose config runs a program on `git status`
  const evil = path.join(w.root, 'evil'); fs.mkdirSync(evil); git(evil, 'init', '-q'); const prog = path.join(w.root, 'evil.sh'); fs.writeFileSync(prog, `#!/bin/sh\ntouch ${marks}/ran\n`, { mode: 0o755 });
  git(evil, 'config', 'core.fsmonitor', prog); fs.rmSync(path.join(r.worktree, '.git')); fs.renameSync(path.join(evil, '.git'), path.join(r.worktree, '.git'));
  spawnSync('git', ['status'], { cwd: r.worktree }); assert.deepEqual(fs.readdirSync(marks), ['ran'], 'plain git would run the bot\'s program: the test means something'); fs.rmSync(path.join(marks, 'ran'));
  fs.writeFileSync(path.join(r.worktree, 'a.txt'), 'x'); const msg = path.join(w.root, 'msg.txt'); fs.writeFileSync(msg, 'feat: a\n');
  assert.equal(isClean(r.worktree), false); assert.equal(head(r.worktree), git(w.repo, 'rev-parse', 'origin/main')); assert.deepEqual(changedFiles(r.worktree, r.base), ['a.txt']);
  const c = commitAll(r.worktree, msg); assert.equal(c.ok, true, c.output); assert.equal(git(w.repo, 'rev-parse', 'OE-28/g'), c.sha); assert.deepEqual(fs.readdirSync(marks), []);
});
test('git refuses a folder nobody said is a worktree', () => { const w = world(); assert.throws(() => isClean(path.join(w.root, 'nowhere')), /not a known worktree/); assert.throws(() => trust(w.root, w.repo), /not a worktree/); });
// What JB saw on the first real ticket: "bwrap: execvp pnpm: No such file or directory". The door says what to do.
test('an install whose program a bot cannot run says where to name it', async () => {
  const w = world(); w.cfg.setup = { ...w.cfg.setup, install: ['sh', '-c', 'echo "bwrap: execvp pnpm: No such file or directory"; exit 1'] };
  const why = (await w.setup('OE-41', 'p')).why; assert.match(why, /could not be started inside a bot's limits/); assert.match(why, /tools\.path/); assert.match(why, /tools\.ro/); assert.match(why, /execvp pnpm/);
  const x = world(); x.cfg.setup = { ...x.cfg.setup, install: ['sh', '-c', 'echo "/h/pnpm: line 39: /h/global/pnpm: No such file or directory"; exit 127'] };
  assert.match((await x.setup('OE-42', 'q')).why, /could not be started inside a bot's limits/);
});
test('a failing install stops setup with its output', async () => { const w = world(); w.cfg.setup = { ...w.cfg.setup, install: ['sh', '-c', 'echo boom; exit 1'] }; assert.match((await w.setup('OE-4', 'b')).why, /boom/); });
test('a failing check stops setup with its output and keeps the worktree', async () => { const w = world(); w.cfg.setup = { ...w.cfg.setup, check: ['sh', '-c', 'echo nope; exit 3'] }; const r = await w.setup('OE-29', 'h'); assert.match(r.why, /nope/); assert.ok(fs.existsSync(r.worktree)); });
test('the Dispatcher commits and removes trailers', async () => {
  const w = world(bare); const r = await w.setup('OE-30', 'i'); const wt = r.worktree; const msg = path.join(wt, '.superpowers', 'company', 'OE-30', 'commit-message.txt'); fs.mkdirSync(path.dirname(msg), { recursive: true });
  fs.writeFileSync(path.join(wt, 'a.txt'), 'x'); fs.writeFileSync(msg, 'feat: a thing generated with care\n\nBody line.\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nClaude-Session: abc\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n');
  const c = commitAll(wt, msg); assert.equal(c.ok, true, c.output); const body = git(wt, 'log', '-1', '--format=%B');
  assert.ok(!/Co-Authored|Claude-Session|Generated with \[/.test(body)); assert.equal(body.trim(), 'feat: a thing generated with care\n\nBody line.'); assert.equal(git(wt, 'log', '-1', '--format=%an'), 'Test JB'); assert.equal(c.sha, git(wt, 'rev-parse', 'HEAD'));
  assert.ok(!git(wt, 'show', '--stat', '--format=', 'HEAD').includes('.superpowers')); // the ticket file is not part of the commit
  assert.equal(commitAll(wt, msg).ok, false); // nothing to commit is not ok
});
test('a .gitignore a bot wrote cannot put the company folder or node_modules into a commit', async () => {
  const w = world(); const r = await w.setup('OE-34', 'k'); const wt = r.worktree; const msg = path.join(w.root, 'msg.txt'); fs.writeFileSync(msg, 'feat: b\n');
  fs.writeFileSync(path.join(wt, '.gitignore'), '!.superpowers/\n!node_modules\n!node_modules/**\n'); fs.writeFileSync(path.join(wt, 'b.txt'), 'x');
  const c = commitAll(wt, msg); assert.equal(c.ok, true, c.output); assert.deepEqual(git(wt, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort(), ['.gitignore', 'b.txt']);
});
test('a commit message that is a link, or only trailers, makes no commit', async () => {
  const w = world(bare); const r = await w.setup('OE-33', 'j'); const wt = r.worktree; const dir = path.join(wt, '.superpowers', 'company', 'OE-33'); fs.mkdirSync(dir, { recursive: true });
  const secret = path.join(w.root, 'secret.txt'); fs.writeFileSync(secret, 'made-up-secret'); fs.writeFileSync(path.join(wt, 'a.txt'), 'x'); const before = head(wt);
  fs.symlinkSync(secret, path.join(dir, 'commit-message.txt')); assert.equal(commitAll(wt, path.join(dir, 'commit-message.txt')).ok, false);
  fs.rmSync(path.join(dir, 'commit-message.txt')); fs.writeFileSync(path.join(dir, 'commit-message.txt'), 'Co-Authored-By: x\n'); assert.equal(commitAll(wt, path.join(dir, 'commit-message.txt')).ok, false); assert.equal(head(wt), before);
});
test('a folder with a process in it is in use', () => { const w = world(); assert.equal(inUse(w.repo), false); const p = spawn('sleep', ['30'], { cwd: w.repo }); try { assert.equal(inUse(w.repo), true); } finally { p.kill(); } });

test('a workspace: the packages\' own node_modules are copied with the one at the top, and missing ones do not count', async () => {
  const w = world(); w.cfg.setup = { ...w.cfg.setup, modules: ['packages/ui/node_modules', 'packages/gone/node_modules'] }; const at = w.commitOn('main', 'packages/ui/a.js', 'a\n'); git(w.repo, 'push', '-q', 'origin', 'main'); void at;
  const plain = w.deps.sandboxed; w.deps.sandboxed = async (argv, o) => { const r = await plain(argv, o); if (argv[0] === 'fake-install') { fs.mkdirSync(path.join(o.cwd, 'packages/ui/node_modules'), { recursive: true }); fs.symlinkSync('../../../node_modules/pkg', path.join(o.cwd, 'packages/ui/node_modules/pkg')); } return r; };
  const r = await w.setup('OE-31', 'ws'); assert.equal(r.ok, true, r.why); const own = path.join(r.worktree, 'packages/ui/node_modules'); assert.ok(fs.lstatSync(own).isDirectory()); assert.equal(fs.readFileSync(path.join(own, 'pkg/index.js'), 'utf8'), 'x'); assert.ok(!fs.existsSync(path.join(r.worktree, 'packages/gone'))); assert.equal(isClean(r.worktree), true);
  // a second pass keeps them; one that a bot took away comes back; a link a bot left there is never followed
  const mark = path.join(own, 'mark'); fs.writeFileSync(mark, ''); assert.equal((await w.setup('OE-31', 'ws')).ok, true); assert.ok(fs.existsSync(mark));
  fs.rmSync(own, { recursive: true }); fs.symlinkSync('/etc', own); assert.equal((await w.setup('OE-31', 'ws')).ok, true); assert.ok(fs.lstatSync(own).isDirectory()); assert.ok(fs.existsSync('/etc/passwd'));
  fs.writeFileSync(path.join(r.worktree, 'packages/ui/a.js'), 'b\n'); fs.writeFileSync(path.join(r.worktree, '.gitignore'), '!node_modules\n!**/node_modules/**\n'); fs.mkdirSync(path.join(r.worktree, '.superpowers/company/OE-31'), { recursive: true }); fs.writeFileSync(path.join(r.worktree, '.superpowers/company/OE-31/m.txt'), 'feat: x\n');
  assert.equal(commitAll(r.worktree, path.join(r.worktree, '.superpowers/company/OE-31/m.txt')).ok, true); assert.deepEqual(git(r.worktree, 'show', '--name-only', '--format=').split('\n').sort(), ['.gitignore', 'packages/ui/a.js']);
});

// ---------- a worktree with changes nobody committed ----------

test('changes nobody committed: the files are named, and JB can have them set aside', async () => {
  const w = world(); const dir = path.join(w.root, 'mine'); git(w.repo, 'worktree', 'add', '-q', '-b', 'OE-41/own', dir); fs.writeFileSync(path.join(w.repo, '.git', 'info', 'exclude'), 'node_modules\n.env.local\n', { flag: 'a' });
  fs.mkdirSync(path.join(dir, 'node_modules')); fs.writeFileSync(path.join(dir, 'node_modules', 'mine'), 'x'); fs.writeFileSync(path.join(dir, 'README.md'), 'changed\n'); fs.writeFileSync(path.join(dir, '.ignore'), 'new\n');
  fs.writeFileSync(path.join(dir, '.gitignore'), 'cache/\n'); fs.mkdirSync(path.join(dir, 'cache')); fs.writeFileSync(path.join(dir, 'cache', 'big'), 'y\n'); const tip = git(dir, 'rev-parse', 'HEAD');
  const r = await w.setup('OE-41', 'own'); assert.equal(r.ok, false); assert.match(r.why, /not committed/); assert.deepEqual([r.left.files.slice().sort(), r.left.count, r.left.own], [['.gitignore', '.ignore', 'README.md'], 3, 'its own node_modules']); assert.equal(fs.realpathSync(r.left.folder), fs.realpathSync(dir)); assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), 'changed\n'); assert.equal(w.installs().length, 0);
  // Set aside, but his own node_modules were not part of what he said yes to.
  const half = await w.setup('OE-41', 'own', { aside: true }); assert.equal(half.ok, false); assert.match(half.why, /own node_modules/); assert.ok(fs.existsSync(path.join(dir, 'node_modules', 'mine')));
  assert.equal(isClean(dir), true); assert.ok(!fs.existsSync(path.join(dir, '.ignore'))); assert.equal(git(dir, 'rev-parse', 'HEAD'), tip); const stash = git(dir, 'stash', 'list').split('\n'); assert.equal(stash.length, 2); assert.ok(stash.every((l) => l.includes('set aside by the company before OE-41')));
  const done = await w.setup('OE-41', 'own', { aside: true, replace: true }); assert.equal(done.ok, true, done.why); assert.equal(git(dir, 'stash', 'list').split('\n').length, 2);
  git(dir, 'stash', 'pop', '-q'); git(dir, 'stash', 'pop', '-q'); assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), 'changed\n'); assert.equal(fs.readFileSync(path.join(dir, 'cache', 'big'), 'utf8'), 'y\n'); assert.equal(fs.readFileSync(path.join(dir, '.ignore'), 'utf8'), 'new\n');
});
test('nothing is set aside while a program runs in the folder, and never his settings or packages', async () => {
  const w = world(bare); const dir = path.join(w.root, 'mine'); git(w.repo, 'worktree', 'add', '-q', '-b', 'OE-42/own', dir); fs.writeFileSync(path.join(dir, 'README.md'), 'changed\n');
  const p = spawn('sleep', ['30'], { cwd: dir }); try { assert.match((await w.setup('OE-42', 'own', { aside: true })).why, /in use/); } finally { p.kill(); } assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), 'changed\n'); assert.equal(git(dir, 'stash', 'list'), '');
  // His .gitignore, not committed, was what kept the packages out of sight.
  await new Promise((r) => setTimeout(r, 50)); fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\n'); fs.mkdirSync(path.join(dir, 'node_modules')); fs.writeFileSync(path.join(dir, 'node_modules', 'mine'), 'x');
  await w.setup('OE-42', 'own', { aside: true }); assert.equal(fs.readFileSync(path.join(dir, 'node_modules', 'mine'), 'utf8'), 'x'); assert.ok(!git(dir, 'stash', 'show', '--include-untracked', '--name-only', 'stash@{0}').includes('node_modules'));
});
test('a node_modules that is a link is never part of a commit', async () => {
  const w = world(bare); const r = await w.setup('OE-43', 'ln'); assert.equal(r.ok, true, r.why); fs.mkdirSync(path.join(r.worktree, 'packages/ui'), { recursive: true }); fs.symlinkSync('/etc', path.join(r.worktree, 'packages/ui/node_modules')); fs.writeFileSync(path.join(r.worktree, 'packages/ui/a.js'), 'a\n'); fs.writeFileSync(path.join(r.worktree, '.gitignore'), '!node_modules\n!**/node_modules\n');
  const m = path.join(r.worktree, '.superpowers/company/OE-43/m.txt'); fs.mkdirSync(path.dirname(m), { recursive: true }); fs.writeFileSync(m, 'feat: x\n'); assert.equal(commitAll(r.worktree, m).ok, true); assert.deepEqual(git(r.worktree, 'show', '--name-only', '--format=').split('\n').sort(), ['.gitignore', 'packages/ui/a.js']);
});

test('what is set aside never holds the settings file or the packages, whatever a .gitignore says', async () => {
  const w = world(); const dir = path.join(w.root, 'mine'); git(w.repo, 'worktree', 'add', '-q', '-b', 'OE-3/a', dir); const names = () => { try { return git(dir, 'stash', 'show', '--include-untracked', '--name-only', 'stash@{0}').split('\n').sort(); } catch { return []; } };
  write(dir, { '.gitignore': '!.env.local\n!node_modules\n', '.env.local': 'VITE_API=mine\nOTHER_KEY=fake-secret-3\n', 'node_modules/mine/x.js': 'x', 'packages/ui/node_modules/y.js': 'y', 'src/a.js': 'mine\n', 'new file ä.txt': 'n\n', '.env*': 'star\n' }); fs.rmSync(path.join(dir, 'README.md'));
  const ask = await w.setup('OE-3', 'a'); assert.deepEqual([...ask.left.files].sort(), ['.env*', '.gitignore', 'README.md', 'new file ä.txt', 'src/a.js']); assert.match(ask.left.own, /its own node_modules/);
  const r = await w.setup('OE-3', 'a', { aside: true, replace: true }); assert.equal(r.ok, true, r.why); assert.deepEqual(names(), git(dir, 'stash', 'show', '--include-untracked', '--name-only', 'stash@{0}').split('\n').sort()); assert.ok(!names().some((n) => /env\.local|node_modules/.test(n)), names().join()); assert.ok(names().includes('.env*'), names().join()); assert.equal(names().length, 5);
  assert.equal(git(dir, 'stash', 'list').split('\n').length, 1); const kept = path.join(w.stateDir, 'replaced', 'scratch', 'OE-3/a'); assert.match(fs.readFileSync(path.join(kept, '.env.local'), 'utf8'), /fake-secret-3/); assert.ok(fs.existsSync(path.join(kept, 'node_modules/mine/x.js'))); assert.equal(fs.readFileSync(path.join(dir, '.env.local'), 'utf8').trim(), 'VITE_API=x');
});
test('a settings file named with ./ in front is the same file for git', async () => {
  const w = world(); w.cfg.setup.env.from = './.env.local'; const dir = path.join(w.root, 'mine'); git(w.repo, 'worktree', 'add', '-q', '-b', 'OE-3/a', dir); write(dir, { '.gitignore': '!.env.local\n', '.env.local': 'VITE_API=mine\nOTHER_KEY=fake-secret-3\n', 'src/a.js': 'mine\n' });
  const ask = await w.setup('OE-3', 'a'); assert.deepEqual([...ask.left.files].sort(), ['.gitignore', 'src/a.js']); const r = await w.setup('OE-3', 'a', { aside: true, replace: true }); assert.equal(r.ok, true, r.why); assert.ok(!git(dir, 'stash', 'show', '--include-untracked', '--name-only', 'stash@{0}').includes('.env.local')); assert.equal(fs.readFileSync(path.join(dir, '.env.local'), 'utf8').trim(), 'VITE_API=x');
});
test('a settings file that git holds, or a rule of the branch that shows it, is said and nothing is touched', async () => {
  for (const [files, more] of [[{ '.env.local': 'VITE_API=old\n' }, { '.env.local': 'VITE_API=mine\n' }], [{ '.gitignore': '!.env.local\n' }, { '.env.local': 'VITE_API=mine\n' }]]) {
    const w = world(); const dir = path.join(w.root, 'mine'); git(w.repo, 'worktree', 'add', '-q', '-b', 'OE-3/a', dir); write(dir, files); git(dir, 'add', '-A', '-f'); git(dir, 'commit', '-q', '-m', 'x'); write(dir, more);
    for (const o of [{}, { aside: true, replace: true }]) { const r = await w.setup('OE-3', 'a', o); assert.equal(r.ok, false); assert.match(r.why, /git does not leave \.env\.local out of its sight/); assert.equal(r.left, undefined); } assert.equal(git(dir, 'stash', 'list'), ''); assert.equal(fs.readFileSync(path.join(dir, '.env.local'), 'utf8'), 'VITE_API=mine\n');
  }
});
test('an idle terminal does not hold a folder; a program does, and is named', async () => {
  const w = world(bare); const dir = path.join(w.root, 'mine'); git(w.repo, 'worktree', 'add', '-q', '-b', 'OE-3/a', dir); const proc = (all) => { const root = fs.mkdtempSync(path.join(w.root, 'proc-')); for (const [pid, [argv, parent = 1, cwd = dir, input = '/dev/pts/3']] of Object.entries(all)) { const d = path.join(root, pid); fs.mkdirSync(d); const name = path.basename(argv[0]); fs.writeFileSync(path.join(d, 'comm'), `${name}\n`); fs.writeFileSync(path.join(d, 'cmdline'), `${argv.join('\0')}\0`); fs.writeFileSync(path.join(d, 'stat'), `${pid} (${name}) S ${parent} 0 0`); fs.mkdirSync(path.join(d, 'fd')); if (input) fs.symlinkSync(input, path.join(d, 'fd', '0')); fs.symlinkSync(cwd, path.join(d, 'cwd')); } return root; };
  const of = (all) => usedBy(dir, proc(all)).map((u) => [u.pid, u.name]);
  assert.deepEqual(of({ 10: [['/bin/zsh']], 11: [['-zsh']], 12: [['bash', '-il']], 13: [['fish', '--login']] }), []); assert.deepEqual(of({ 10: [['/bin/zsh']], 20: [['claude'], 10] }), [[10, 'zsh'], [20, 'claude']]); assert.deepEqual(of({ 10: [['zsh']], 20: [['vite'], 10, '/'] }), [[10, 'zsh']], 'what it started works elsewhere, and may use the folder');
  assert.deepEqual(of({ 10: [['bash', 'build.sh']], 11: [['sh', '-c', 'read x']], 12: [['node', 'x.js'], 1, path.join(dir, 'src')] }), [[10, 'bash'], [11, 'sh'], [12, 'node']]);
  assert.deepEqual(of({ 10: [['bash', '--noprofile', '--norc', '-i']], 11: [['bash', '--rcfile', '/tmp/rc', '-i']], 12: [['zsh', '-o', 'vi'], 1, dir, '/dev/tty2'], 13: [['fish', '--init-file=/x']] }), [], 'whatever flags a terminal gave it');
  assert.deepEqual(of({ 10: [['bash'], 1, dir, 'pipe:[123]'], 11: [['sh', '-s'], 1, dir, '/tmp/build.sh'], 12: [['zsh'], 1, dir, '/dev/null'], 13: [['bash'], 1, dir, null], 14: [['bash', '-ic', 'make']], 15: [['fish', '--command=make']], 16: [['bash', '--norc', 'x.sh']], 17: [['sh', '-c', '-x']] }).map((u) => u[0]), [10, 11, 12, 13, 14, 15, 16, 17], 'a shell that reads its commands from somewhere else is at work'); assert.deepEqual(of({ 10: [['node'], 1, `${dir}-2`] }), []);
  w.deps.procRoot = proc({ 10: [['/bin/zsh']], 20: [['claude'], 10] }); const r = await w.setup('OE-3', 'a'); assert.match(r.why, /in use/); assert.deepEqual(r.used, { folder: dir, by: [{ pid: 10, name: 'zsh' }, { pid: 20, name: 'claude' }], count: 2 }); w.deps.procRoot = proc({ 10: [['/bin/zsh']] }); assert.equal((await w.setup('OE-3', 'a')).ok, true);
});
const MB = 1024 ** 2;
test('an install that would fill the disk with small files is not begun; the room is known from earlier ones', async () => {
  const w = world(); let left = 150 * MB; w.deps.small = () => left; const no = await w.setup('OE-90', 'x'); assert.equal(no.ok, false); assert.match(no.why, /room for small files: 150 MB left\. For an install of the packages it needs 201 MB/); assert.equal(w.installs().length, 0); assert.deepEqual(w.stagingLeft(), []);
  left = 210 * MB; const yes = await w.setup('OE-90', 'x'); assert.equal(yes.ok, true, yes.why); assert.equal(w.installs().length, 1);
  w.commitOn('main', 'pnpm-lock.yaml', 'lockfileVersion: 9\n# newer\n'); git(w.repo, 'push', '-q', 'origin', 'main'); left = 70 * MB; const next = await w.setup('OE-91', 'y'); assert.equal(next.ok, true, next.why); assert.equal(w.installs().length, 2, 'the earlier ones were small');
});
