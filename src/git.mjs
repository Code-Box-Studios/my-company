// Worktrees and commits. The Dispatcher makes the worktree, puts in a settings file with no secret, installs the
// dependencies from the base branch in a folder no bot can reach, gives the worktree a copy, and makes every
// commit. Project code (install, check) runs only inside sandboxed().
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { botEnv, plainEnv } from './runner/env.mjs';
import { PACKAGES, smallRoom, tooSmall } from './disk.mjs';
import { repoGit, worktreeGit, trust } from './gitrun.mjs';
import { insideWorktree, safeRead, globToRegex } from './handoff.mjs';

export { trust };

const fail = (why, extra = {}) => ({ ok: false, why, ...extra });
// Project code that Setup runs (the install, the check) starts from plainEnv only (src/runner/env.mjs), never from
// the whole environment of the Dispatcher: whatever else JB's shell holds is none of an install script's business.
const tail = (out, n = 20) => String(out ?? '').trim().split('\n').slice(-n).join('\n');
const lst = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
// Removes what is at a path. A link is unlinked, never followed.
export const rmNoFollow = (p) => { const st = lst(p); if (!st) return; if (st.isSymbolicLink()) fs.unlinkSync(p); else fs.rmSync(p, { recursive: true, force: true }); };

export function branchName(code, title) {
  const kebab = String(title ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48).replace(/-+$/, '');
  return kebab ? `${code}/${kebab}` : code;
}

// A branch belongs to a ticket when its name holds the code as a whole word: OE-1 is not in OE-10/x.
export const holdsCode = (name, code) => new RegExp(`(^|[^A-Za-z0-9])${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^A-Za-z0-9])`).test(name);

function worktrees(repo) {
  const out = repoGit(repo, ['worktree', 'list', '--porcelain']).out; const map = new Map(); let at = null;
  for (const line of out.split('\n')) {
    if (line.startsWith('worktree ')) at = line.slice(9);
    else if (line.startsWith('branch refs/heads/') && at) map.set(line.slice(18), at);
  }
  return map;
}

// → { branch, worktree, local } | null | 'ambiguous'
export function findBranch(repo, code) {
  const names = (ref) => repoGit(repo, ['for-each-ref', '--format=%(refname:short)', ref]).out.split('\n').filter(Boolean);
  const local = names('refs/heads').filter((n) => holdsCode(n, code));
  if (local.length > 1) return 'ambiguous';
  if (local.length === 1) return { branch: local[0], worktree: worktrees(repo).get(local[0]) ?? null, local: true };
  const remote = names('refs/remotes/origin').map((n) => n.replace(/^origin\//, '')).filter((n) => n !== 'HEAD' && holdsCode(n, code));
  if (remote.length > 1) return 'ambiguous';
  return remote.length === 1 ? { branch: remote[0], worktree: null, local: false } : null;
}

export const isClean = (dir) => { const r = worktreeGit(dir, ['status', '--porcelain']); return r.ok && r.out === ''; };
export const head = (dir) => { const r = worktreeGit(dir, ['rev-parse', 'HEAD']); return r.ok ? r.out : null; };
export function changedFiles(dir, base) {
  const tracked = worktreeGit(dir, ['diff', '--name-only', base]).out; const untracked = worktreeGit(dir, ['ls-files', '--others', '--exclude-standard']).out;
  return [...new Set(`${tracked}\n${untracked}`.split('\n').filter(Boolean))];
}

// Is a process (not this one) working in the folder? JB's own hand-run session counts.
// The programs that run in a folder. A terminal that only stands there, a shell with no script and nothing started from
// it, does no work in the folder and is none of them. → [{ pid, name }]
export function usedBy(dir, procRoot = '/proc') {
  const target = real(dir); const pids = fs.readdirSync(procRoot).filter((n) => /^\d+$/.test(n)); const read = (pid, name) => { try { return fs.readFileSync(path.join(procRoot, pid, name), 'utf8'); } catch { return ''; } };
  const here = pids.filter((pid) => { if (Number(pid) === process.pid) return false; try { const cwd = fs.readlinkSync(path.join(procRoot, pid, 'cwd')); return cwd === target || cwd.startsWith(target + path.sep); } catch { return false; } });
  if (!here.length) return [];
  const parents = new Set(pids.map((pid) => { const s = read(pid, 'stat'); return s.slice(s.lastIndexOf(')') + 2).split(' ')[1]; }));
  // Its input is a terminal, and no argument names a script or a command: whatever other flags it was started with.
  const typed = (pid) => { try { return /^\/dev\/(pts\/\d+|tty\d*)$/.test(fs.readlinkSync(path.join(procRoot, pid, 'fd', '0'))); } catch { return false; } };
  const idle = (pid) => {
    const [cmd = '', ...args] = read(pid, 'cmdline').split('\0').filter(Boolean); if (!/^-?(zsh|bash|fish|sh|dash)$/.test(path.basename(cmd)) || parents.has(pid) || !typed(pid)) return false;
    const rest = args.filter((a, i) => !/^(--rcfile|--init-file|[-+][oO])$/.test(args[i - 1] ?? '')); return rest.every((a) => /^\+[A-Za-z]+$|^--[a-z][a-z-]*(=.*)?$|^-[A-Za-z]+$/.test(a) && !/^--command|^-[A-Za-z]*c/.test(a));
  };
  return here.filter((pid) => !idle(pid)).map((pid) => ({ pid: Number(pid), name: read(pid, 'comm').trim() || 'a program' }));
}
export const inUse = (dir, procRoot) => usedBy(dir, procRoot).length > 0;

// The key of an install: the dependency files as they are at the trusted commit, and the install command.
export function depsKey(repo, trusted, depFiles, install, modules = []) {
  const h = crypto.createHash('sha256');
  for (const f of depFiles) { const r = repoGit(repo, ['rev-parse', '--verify', '--quiet', `${trusted}:${f}`]); h.update(`${f}\0${r.ok ? r.out : 'absent'}\n`); }
  h.update(JSON.stringify(install)); if (modules.length) h.update(JSON.stringify(modules));
  return h.digest('hex');
}

// The packages of a commit, when they are installed already: the node_modules folder of the cache, or null.
export function modulesAt(repoCfg, commit, stateDir) {
  const { depFiles, install, modules } = repoCfg.setup; const cache = path.join(depsDir(stateDir, repoCfg.name), depsKey(repoCfg.path, commit, depFiles, install, modules));
  return fs.existsSync(path.join(cache, 'installed.json')) ? path.join(cache, 'node_modules') : null;
}

export function countEntries(dir) {
  let n = 0;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { n += 1; if (e.isDirectory()) walk(path.join(d, e.name)); } };
  walk(dir);
  return n;
}

// `setpriv --pdeathsig` ends the copy when this process ends, so a copy never goes on behind a Dispatcher that
// was killed and then races with the next one.
const realCp = (src, dst) => new Promise((resolve) => {
  const c = spawn('setpriv', ['--pdeathsig', 'KILL', 'cp', '-a', '--reflink=auto', src, dst], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
  c.on('error', (e) => resolve({ code: 127, out: String(e) })); c.on('close', (code) => resolve({ code: code ?? 1, out }));
});

const keyOf = (line) => line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1] ?? null;
const matches = (key, patterns) => patterns.some((p) => globToRegex(p).test(key));
// The settings file of a repository, spelled the way git spells it: "./.env.local" and ".env.local" are one file. → null, there is none
export const settingsOf = (repoCfg) => (repoCfg.setup.env.from ? path.posix.normalize(repoCfg.setup.env.from) : null);
// Of a settings file only the lines whose key is safe.
export const safeSettings = (text, keep) => `${text.split('\n').filter((line) => { const k = keyOf(line); return k && matches(k, keep); }).join('\n')}\n`;
const valueOf = (text, key) => {
  for (const line of text.split('\n')) if (keyOf(line) === key) { const v = line.slice(line.indexOf('=') + 1).trim(); return /^(['"]).*\1$/.test(v) ? v.slice(1, -1) : v; }
  return undefined;
};

function move(src, dst) {
  fs.mkdirSync(path.dirname(dst), { recursive: true, mode: 0o700 });
  try { fs.renameSync(src, dst); } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    const r = spawnSync('cp', ['-a', src, dst]); if (r.status !== 0) throw new Error(`could not move ${src}`);
    rmNoFollow(src);
  }
}

// Makes sure git ignores the company's own files in this repository, through .git/info/exclude and never
// through a tracked .gitignore.
function ensureIgnored(repo, worktree, patterns) {
  const exclude = path.join(real(repo), '.git', 'info', 'exclude');
  for (const pattern of patterns) {
    const probe = pattern.endsWith('/') ? `${pattern}x` : pattern;
    if (worktreeGit(worktree, ['check-ignore', '-q', probe]).ok) continue;
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.appendFileSync(exclude, `${fs.existsSync(exclude) && !fs.readFileSync(exclude, 'utf8').endsWith('\n') ? '\n' : ''}${pattern}\n`);
  }
}

// What the company never puts into the stash, whatever git ignores or not: its own papers, the packages, and the settings
// file (from). git is given the very names of the files to take, so nothing else can go along.
const isLocal = (name, from) => name.split('/').includes('node_modules') || name === '.superpowers' || name.startsWith('.superpowers/') || (Boolean(from) && name === from);
function uncommitted(worktree) {
  const of = (args) => { const r = worktreeGit(worktree, args); if (!r.ok) throw new Error(`git could not list the changes in ${worktree}: ${tail(r.err, 3)}`); return r.out.split('\0').filter(Boolean); };
  return [...new Set([...of(['diff', '--name-only', '--no-renames', '-z', 'HEAD']), ...of(['ls-files', '--others', '--exclude-standard', '-z'])])];
}
const loose = (worktree, from) => uncommitted(worktree).filter((n) => !isLocal(n, from));

// Puts what nobody committed into git's stash, where `git stash pop` finds it. When a changed .gitignore goes back, files
// it kept out of sight can show up, so it is done again until nothing is left. → { ok } | { ok: false, why }
function setAside(worktree, name, from, hide) {
  for (let i = 1; i <= 3 && (hide(), loose(worktree, from).length); i += 1) { const r = worktreeGit(worktree, ['--literal-pathspecs', 'stash', 'push', '--quiet', '--include-untracked', '-m', i === 1 ? name : `${name} (${i})`, '--pathspec-from-file=-', '--pathspec-file-nul'], { input: loose(worktree, from).map((n) => `${n}\0`).join('') }); if (!r.ok) return { ok: false, why: tail(r.err, 3) || 'git stash failed' }; }
  return loose(worktree, from).length ? { ok: false, why: 'there are still changes after three times' } : { ok: true };
}

// The company's own folder in a worktree. Every part of the path must be a real folder.
function companyDir(worktree) {
  let at = worktree;
  for (const part of ['.superpowers', 'company']) {
    at = path.join(at, part); const st = lst(at);
    if (!st) fs.mkdirSync(at); else if (!st.isDirectory()) return null;
  }
  return at;
}

// One install per key at a time, across processes too: a small `flock` child holds the lock for as long as its
// stdin is open, so the lock goes when this process ends for any reason.
export function withFlock(file, fn) {
  return new Promise((resolve, reject) => {
    const holder = spawn('flock', ['-x', file, 'sh', '-c', 'echo locked; exec cat >/dev/null'], { stdio: ['pipe', 'pipe', 'ignore'] });
    let held = false; let settle = null;
    holder.stdin.on('error', () => {});
    holder.on('error', (e) => { if (!held) reject(e); });
    holder.on('close', () => { if (settle) settle(); else if (!held) reject(new Error(`the lock ${file} could not be taken`)); });
    holder.stdout.once('data', () => {
      held = true;
      Promise.resolve().then(fn).then((v) => { settle = () => resolve(v); }, (e) => { settle = () => reject(e); }).finally(() => { if (holder.exitCode != null || holder.signalCode) settle(); else holder.stdin.end(); });
    });
  });
}

export const depsDir = (stateDir, repoName) => path.join(stateDir, 'deps', repoName);

// The packages of a commit, installed once for each set of dependency files, in a folder no bot can reach. use(cache) runs
// while the lock is held: cache = { dir, key, folders: [[path of a node_modules folder, how many entries it has]] }.
// The packages of a commit, as small files on the disk. → { entries: in one folder of them, install: what installing them
// would add, 0 when they are here already }. The first install of a repository fills the package manager's own store too.
export function packagesOf({ repoCfg, git, base, stateDir }) {
  const { depFiles, install, modules = [] } = repoCfg.setup; const root = depsDir(stateDir, repoCfg.name);
  const count = (key) => { try { const v = JSON.parse(fs.readFileSync(path.join(root, key, 'installed.json'), 'utf8')); return v.entries + Object.values(v.own ?? {}).reduce((n, x) => n + x, 0); } catch { return null; } };
  const here = count(depsKey(git, base, depFiles, install, modules)); if (here !== null) return { entries: here, install: 0 };
  let names = []; try { names = fs.readdirSync(root); } catch { /* nothing was installed yet */ } const others = names.map(count).filter((n) => n !== null);
  return others.length ? { entries: Math.max(...others), install: Math.max(...others) } : { entries: PACKAGES, install: 2 * PACKAGES };
}

// repo: JB's checkout, for the settings the install may see. git: the directory whose objects hold `base`; that is another
// one for a merge. → what use() gives | { ok: false, why }
export async function installed({ repoCfg, repo, git = repo, base, deps }, use) {
  const { depFiles, install, modules: more = [] } = repoCfg.setup; const stateDir = deps.stateDir; const tools = deps.tools ?? { path: [], ro: [] };
  const key = depsKey(git, base, depFiles, install, more);
  const root = depsDir(stateDir, repoCfg.name); const cache = path.join(root, key);
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });

  return withFlock(path.join(root, `${key}.lock`), async () => {
    if (!fs.existsSync(path.join(cache, 'installed.json'))) {
      // Anything left under this key is from an install that did not finish.
      for (const name of fs.readdirSync(root)) if (name === key || name.startsWith(`${key}.staging-`)) rmNoFollow(path.join(root, name));
      const full = tooSmall(packagesOf({ repoCfg, git, base, stateDir }).install, (deps.small ?? smallRoom)(root), 'an install'); if (full) return fail(full);
      const staging = path.join(root, `${key}.staging-${deps.attempt ?? crypto.randomUUID()}`);
      fs.mkdirSync(staging, { mode: 0o700 });
      // Only the dependency files, each from the object store at the trusted commit, never from a working tree.
      const present = depFiles.filter((f) => repoGit(git, ['cat-file', '-e', `${base}:${f}`]).ok);
      if (present.length) {
        const tar = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', 'archive', '--format=tar', base, '--', ...present], { cwd: git, maxBuffer: 512 * 1024 * 1024 });
        if (tar.status !== 0) return fail(`the dependency files could not be read from ${base.slice(0, 8)}`);
        if (spawnSync('tar', ['-x', '-C', staging], { input: tar.stdout }).status !== 0) return fail('the dependency files could not be unpacked');
      }
      const toolHome = path.join(stateDir, 'toolhome', repoCfg.name);
      fs.mkdirSync(toolHome, { recursive: true, mode: 0o700 });
      const source = repoCfg.setup.env.from ? fs.readFileSync(path.join(repo, repoCfg.setup.env.from), 'utf8') : '';
      const credentials = Object.fromEntries(repoCfg.setup.env.install.map((k) => [k, valueOf(source, k)]).filter(([, v]) => v !== undefined));
      const env = {
        ...botEnv(plainEnv(deps.env ?? process.env), { stateDir, attempt: deps.attempt }), ...credentials,
        PATH: [...tools.path, '/usr/local/bin', '/usr/bin', '/bin'].join(':'),
        PNPM_HOME: path.join(toolHome, 'pnpm'), XDG_CACHE_HOME: path.join(toolHome, 'cache'), XDG_CONFIG_HOME: path.join(toolHome, 'config'),
        XDG_DATA_HOME: path.join(toolHome, 'data'), XDG_STATE_HOME: path.join(toolHome, 'state'),
      };
      const r = await deps.sandboxed(install.map((a) => a.replaceAll('{toolHome}', toolHome)), { cwd: staging, rw: [toolHome], ro: tools.ro, network: true, env });
      if (r.code !== 0) {
        // The sandbox could not start the program, or its launcher could not reach the file it starts: both lie
        // outside what a bot sees. JB gets the way out, not only the sandbox's own words.
        const lost = r.code === 127 || /execvp [^\n]*: No such file or directory/.test(String(r.out ?? ''));
        return fail(lost
          ? `the install could not be started inside a bot's limits: \`${install[0]}\`, or a file it starts, is not where a bot can run it. Name its folders in the config file under tools.path and tools.ro (docs/setup.md), start the company again, then try again.\n${tail(r.out)}`
          : `the install failed:\n${tail(r.out)}`);
      }
      const modules = path.join(staging, 'node_modules');
      if (!lst(modules)?.isDirectory()) return fail('the install made no node_modules folder');
      // Publishing is one rename: a folder of this name that holds installed.json is always a finished install.
      const own = Object.fromEntries(more.filter((m) => lst(path.join(staging, m))?.isDirectory() && insideWorktree(staging, path.join(staging, m))).map((m) => [m, countEntries(path.join(staging, m))]));
      fs.writeFileSync(path.join(staging, 'installed.json'), `${JSON.stringify({ depsKey: key, entries: countEntries(modules), ...(more.length ? { own } : {}) })}\n`);
      fs.renameSync(staging, cache);
    }
    const { entries, own = {} } = JSON.parse(fs.readFileSync(path.join(cache, 'installed.json'), 'utf8'));
    return use({ dir: cache, key, folders: [['node_modules', entries], ...Object.entries(own)] });
  });
}

// One node_modules folder of the cache, copied into a worktree. A copy, never a link: nothing a bot writes there reaches
// the cache or another worktree. staging: where the copy is made; it moves to its place when it is whole. keep: a folder
// that is there already is the right one. → null | { ok: false, why }
export async function copyModules({ cache, rel, entries, worktree, staging, keep = false, cp = realCp, small = smallRoom }) {
  const nm = path.join(worktree, rel); const parent = path.dirname(nm);
  if (!insideWorktree(worktree, parent)) return fail(`a link is on the way to ${rel}`); if (!lst(parent)?.isDirectory()) return null; // a package that is not in this folder needs none
  const cur = lst(nm); if (cur?.isDirectory() && keep) return null;
  if (cur) rmNoFollow(nm); // no record, or another key: the company's own earlier copy, or a link a bot left
  const left = lst(staging);
  if (left?.isSymbolicLink()) return fail('a link is where the copy of node_modules is staged');
  if (left) rmNoFollow(staging);
  const full = tooSmall(entries, small(parent)); if (full) return fail(full);
  const copied = await cp(path.join(cache, rel), staging);
  if (copied.code !== 0) return fail(`the copy of node_modules failed:\n${tail(copied.out)}`);
  if (countEntries(staging) !== entries) return fail('the copy of node_modules is not complete');
  if (lst(nm)) return fail('something is where node_modules should go');
  fs.renameSync(staging, nm);
  return null;
}

async function dependencies({ repoCfg, repo, worktree, base, cdir, deps }) {
  // The branch must not have touched what the install reads: not in a commit, not in the tree, not as a file
  // git ignores. Otherwise nothing is installed, copied or checked.
  const { depFiles } = repoCfg.setup; const diff = worktreeGit(worktree, ['diff', '--quiet', base, '--', ...depFiles]);
  const stray = worktreeGit(worktree, ['status', '--porcelain', '--ignored', '--untracked-files=all', '--', ...depFiles]);
  if (diff.code !== 0 || !stray.ok || stray.out !== '') return fail('this branch changes dependencies. Nothing was installed: JB installs by hand');
  return installed({ repoCfg, repo, base, deps }, async ({ dir, key, folders }) => {
    // The one at the top, and in a workspace those of its packages, whose links lead into the one at the top.
    const keep = deps.recorded(worktree)?.depsKey === key;
    for (const [rel, entries] of folders) { const bad = await copyModules({ cache: dir, rel, entries, worktree, staging: path.join(cdir, 'node_modules.staging'), keep, cp: deps.cp, small: deps.small }); if (bad) return bad; }
    await deps.record(worktree, key);
    return { ok: true, key };
  });
}

// ticket = { code, title, replace? }. deps = { stateDir, sandboxed, recorded, record, tools?, env?, attempt?, cp?, procRoot? }.
// aside: JB said that changes nobody committed go into git's stash.
export async function setupWorktree(repoCfg, { code, title, replace = false, aside = false }, deps) {
  const repo = repoCfg.path; const setup = repoCfg.setup; const from = settingsOf(repoCfg);
  const fetched = repoGit(repo, ['fetch', '--quiet', 'origin']);
  if (!fetched.ok) return fail(`the fetch failed: ${tail(fetched.err, 5)}`);

  const found = findBranch(repo, code);
  let branch; let worktree; let made = false; let dirty = [];
  const folderFor = (b) => path.join(repoCfg.worktreeDir, b.replaceAll('/', '-'));
  if (found === 'ambiguous') return fail(`there are two branches for ${code}`);
  if (!found) {
    branch = branchName(code, title); worktree = folderFor(branch);
    if (lst(worktree)) return fail(`the folder ${worktree} is already there`);
    fs.mkdirSync(repoCfg.worktreeDir, { recursive: true });
    const add = repoGit(repo, ['worktree', 'add', '--quiet', '--no-track', '-b', branch, worktree, 'origin/main']);
    if (!add.ok) return fail(`the worktree could not be made: ${tail(add.err, 5)}`);
    made = true; trust(worktree, repo);
  } else if (!found.local) {
    return fail(`the branch ${found.branch} is only on the remote`);
  } else if (found.worktree) {
    branch = found.branch; worktree = found.worktree;
    if (real(worktree) === real(repo)) return fail(`the branch ${branch} is checked out in the main checkout`);
    trust(worktree, repo);
    const used = usedBy(worktree, deps.procRoot); if (used.length) return fail(`the worktree ${worktree} is in use`, { used: { folder: worktree, by: used.slice(0, 8), count: used.length } });
    if (!isClean(worktree)) { dirty = loose(worktree, from); if (!uncommitted(worktree).length) return fail(`git does not say what has changed in the worktree ${worktree}`); }
  } else {
    branch = found.branch; worktree = folderFor(branch);
    if (lst(worktree)) return fail(`the folder ${worktree} is already there`);
    fs.mkdirSync(repoCfg.worktreeDir, { recursive: true });
    const add = repoGit(repo, ['worktree', 'add', '--quiet', worktree, branch]);
    if (!add.ok) return fail(`the worktree could not be made: ${tail(add.err, 5)}`);
    made = true; trust(worktree, repo);
  }
  const where = { worktree, branch };
  const base = worktreeGit(worktree, ['merge-base', 'HEAD', 'origin/main']).out;
  if (!base) return fail('the branch has no commit in common with origin/main', where);

  let source = null;
  if (from) {
    const src = path.join(repo, from);
    if (!lst(src)?.isFile()) return fail(`${from} is missing in ${repo}`, where);
    source = fs.readFileSync(src, 'utf8');
  }
  const envFile = from ? path.join(worktree, from) : null; const folders = ['node_modules', ...(setup.modules ?? [])];
  const marker = path.join(worktree, '.superpowers', 'company', 'setup.json');
  const companyMade = made || (insideWorktree(worktree, marker) && Boolean(lst(marker)?.isFile()));

  if (envFile && lst(envFile)?.isSymbolicLink()) return fail(`a link is where ${from} should go`, where);
  if (envFile && lst(envFile) && !lst(envFile).isFile()) return fail(`${from} in the worktree is not a file`, where);
  if (!companyMade && folders.some((f) => !insideWorktree(worktree, path.join(worktree, f)))) return fail('a link is where node_modules should go', where);

  // A worktree JB made by hand may hold his secrets and his own install. Nothing runs before he has said so.
  const extraKeys = envFile && lst(envFile) ? fs.readFileSync(envFile, 'utf8').split('\n').map(keyOf).filter((k) => k && !matches(k, setup.env.keep)) : [];
  const ownModules = companyMade ? [] : folders.filter((f) => lst(path.join(worktree, f)));
  const has = [extraKeys.length ? `a ${from} with keys the bots must not see` : null, ownModules.length ? 'its own node_modules' : null].filter(Boolean).join(' and '); const local = ['.superpowers/', 'node_modules', ...(from ? [from] : [])];
  if (dirty.length) {
    const ask = { ...where, left: { folder: worktree, files: dirty.slice(0, 50), count: dirty.length, own: companyMade ? '' : has } };
    if (!aside) return fail(`the worktree ${worktree} has changes that are not committed`, ask);
    const put = setAside(worktree, `set aside by the company before ${code}`, from, () => ensureIgnored(repo, worktree, local)); if (!put.ok) return fail(`the changes in ${worktree} could not be set aside: ${put.why}`, ask);
  }
  // A rule of the branch that shows git the settings file or the packages, or a settings file that is part of the
  // repository: the company's copies would end up in a commit.
  ensureIgnored(repo, worktree, local); const seen = found?.worktree && !isClean(worktree) ? uncommitted(worktree).filter((n) => isLocal(n, from)) : [];
  if (seen.length) return fail(`git does not leave ${seen[0].split('/').includes('node_modules') ? 'node_modules' : seen[0]} out of its sight in ${worktree}: it is part of the repository, or a rule in a .gitignore brings it back. The company does not set it aside. Change that in the folder first`, where);
  if (!companyMade && (extraKeys.length || ownModules.length)) {
    if (!replace) return fail(`this worktree has ${has}`, { ...where, choices: ['Replace them with the company\'s copies', 'Leave this ticket to me'] });
    const keep = path.join(deps.stateDir, 'replaced', repoCfg.name, branch);
    const to = lst(keep) ? `${keep}.${Date.now()}` : keep;
    if (extraKeys.length) { move(envFile, path.join(to, path.basename(from))); fs.chmodSync(path.join(to, path.basename(from)), 0o600); }
    for (const f of ownModules) move(path.join(worktree, f), path.join(to, f));
  }

  ensureIgnored(repo, worktree, local);
  const cdir = companyDir(worktree);
  if (!cdir) return fail('a link is where .superpowers/company should be', where);
  if (!lst(marker)) fs.writeFileSync(marker, `${JSON.stringify({ madeBy: 'company', branch, at: new Date().toISOString() })}\n`, { flag: 'wx' });

  // The settings file: only the lines whose key is safe. Every other key stays out of the worktree.
  if (envFile && !lst(envFile)) {
    fs.writeFileSync(envFile, safeSettings(source, setup.env.keep), { mode: 0o600, flag: 'wx' });
  }

  if (setup.install.length) {
    const d = await dependencies({ repoCfg, repo, worktree, base, cdir, deps });
    if (!d.ok) return { ...d, ...where };
  }
  if (setup.check.length) {
    const tools = deps.tools ?? { path: [], ro: [] };
    const env = { ...botEnv(plainEnv(deps.env ?? process.env), { stateDir: deps.stateDir, attempt: deps.attempt }), PATH: [...tools.path, '/usr/local/bin', '/usr/bin', '/bin'].join(':') };
    const r = await deps.sandboxed(setup.check, { cwd: worktree, rw: [], ro: tools.ro, network: false, env });
    if (r.code !== 0) return fail(`the check failed:\n${tail(r.out)}`, where);
  }
  return { ok: true, worktree, branch, base };
}

const TRAILER = /^\s*(?:[^\w\s]+\s*)?(?:co-authored-by|claude-session|generated with)\b/i;

// Stages everything git does not ignore and commits it with JB's git identity. The message comes from a file;
// a line that names a co-author, a session or a generator is removed.
export function commitAll(worktree, messageFile) {
  const inside = path.resolve(messageFile).startsWith(path.resolve(worktree) + path.sep);
  let text; try { text = inside ? safeRead(worktree, messageFile) : fs.readFileSync(messageFile, 'utf8'); } catch { text = null; }
  if (text == null) return { ok: false, output: 'the commit message file cannot be read' };
  const message = text.split('\n').filter((line) => !TRAILER.test(line)).join('\n').trim();
  if (!message) return { ok: false, output: 'the commit message is empty' };
  // The company's own files and the installed dependencies are never part of a commit, whatever a bot wrote
  // into a .gitignore.
  const add = worktreeGit(worktree, ['add', '-A']);
  if (!add.ok) return { ok: false, output: add.err };
  const unstage = worktreeGit(worktree, ['reset', '-q', '--', '.superpowers', 'node_modules', ':(glob)**/node_modules', ':(glob)**/node_modules/**']);
  if (!unstage.ok) return { ok: false, output: unstage.err };
  if (worktreeGit(worktree, ['diff', '--cached', '--quiet']).code === 0) return { ok: false, output: 'nothing to commit' };
  const commit = worktreeGit(worktree, ['commit', '--quiet', '--no-verify', '-F', '-'], { input: `${message}\n` });
  if (!commit.ok) return { ok: false, output: commit.err || commit.out };
  return { ok: true, sha: head(worktree) };
}
