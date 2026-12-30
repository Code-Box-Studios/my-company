// The folder of the company's own in which a bot solves the conflicts of a merge, what the company reads back from it,
// and the second folder in which the result is checked.
//
//   <stateDir>/merges/<solve>/work       the automatic merge with its conflict markers. A bot works here.
//   <stateDir>/merges/<solve>/check      the solved merge and nothing else, for as long as its checks run
//   <stateDir>/merges/<solve>/laid.json  what `work` was laid for, written when it is whole
//
// No git command of the company reads the `.git` in the bot's folder: the bot could have written into it. The company
// compares with the objects and the settings of its own bare repository (src/merge.mjs).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { PACKAGES, smallRoom, tooSmall } from './disk.mjs';
import { copyModules, depsDir, installed, packagesOf, rmNoFollow, safeSettings, settingsOf, withFlock } from './git.mjs';
import { botEnv, plainEnv } from './runner/env.mjs';
import { sandboxed as realSandboxed } from './sandbox.mjs';
import { DEPS, MANIFESTS, called, isPrivate } from './work.mjs';

const GB = 1024 ** 3; const FILE = ['100644', '100755'];
const NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,80}$/; const NONE = /^0+$/;
const tail = (text, n = 20) => String(text ?? '').trim().split('\n').slice(-n).join('\n').slice(-3000);
const no = (why, more = {}) => ({ ok: false, why, ...more });
const lst = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
const gb = (bytes) => `${(bytes / GB).toFixed(1).replace(/\.0$/, '')} GB`;
// size: how many signs a marker has in that file.
const isMarker = (line, size) => { const n = /^(?:<+|\|+|>+|=+)/.exec(line)?.[0].length ?? 0; return line[0] === '=' ? n === size && line.length === n : n >= size; };
const entry = (mode, blob) => (NONE.test(mode) ? null : { mode, blob });

// What the disk says about the folder the merges lie in.
function diskOf(dir) {
  let shares = null; const here = () => { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); return dir; };
  return {
    bytes: () => { const s = fs.statfsSync(here()); return s.bavail * s.bsize; },
    small: () => smallRoom(here()),
    // Does a copy here share its blocks with the original? Tried once, with one small file.
    shares: () => {
      if (shares !== null) return shares; const a = path.join(here(), `.try-${crypto.randomUUID()}`);
      try { fs.writeFileSync(a, 'x'.repeat(8192)); shares = spawnSync('cp', ['--reflink=always', a, `${a}.copy`], { stdio: 'ignore' }).status === 0; } finally { for (const f of [a, `${a}.copy`]) fs.rmSync(f, { force: true }); }
      return shares;
    },
    // The size of the packages, from what is installed already.
    size: (deps) => { const r = spawnSync('du', ['-sb', deps], { encoding: 'utf8' }); return Number(/^\d+/.exec(r.stdout ?? '')?.[0]) || 2 * GB; },
  };
}

// cfg: { stateDir, heavyLock, tools }. merge: createMerge(). `at` is what merge.place() gives.
export function createMergeDir({ cfg, merge, sandboxed = realSandboxed, env: given = process.env, free = null, limitMs = 15 * 60_000 }) {
  const { stateDir } = cfg; const tools = cfg.tools ?? { path: [], ro: [] }; const all = path.join(stateDir, 'merges'); const disk = free ?? diskOf(all); const small = () => disk.small?.() ?? null;
  const home = (solve) => { if (typeof solve !== 'string' || !NAME.test(solve)) throw new Error(`"${solve}" is not a name of a merge folder`); return path.join(all, solve); };

  // git, base: the commit whose packages are needed. When they are not on this PC yet they have to be installed first.
  // → null | why there is not enough room for a folder and its packages
  function room(repoCfg, { git = null, base = null } = {}) {
    const has = disk.bytes(); const wants = disk.shares() ? 3 * GB : 2 * disk.size(depsDir(stateDir, repoCfg.name)) + GB;
    if (has < wants) return `The disk has ${gb(has)} free, and solving a merge needs ${gb(wants)}.`;
    if (!repoCfg.setup?.install?.length) return null; const p = base ? packagesOf({ repoCfg, git, base, stateDir }) : { entries: PACKAGES, install: 0 };
    return tooSmall(p.install + 2 * p.entries, small(), p.install ? 'an install and two copies' : 'two copies'); // one to work in, one to check in
  }

  // git with the company's bare repository and a folder as its work tree. It takes attributes from `attrs`, a commit, and
  // never from the folder: they decide how a file is written and read.
  const inDir = (at, dir, attrs, index, args, more = {}) => merge.git(at, [`--attr-source=${attrs}`, ...args], { ...more, env: { ...merge.env, GIT_DIR: at.dir, GIT_WORK_TREE: dir, GIT_INDEX_FILE: index } });
  async function withIndex(at, fn) {
    const index = path.join(at.dir, `index.${crypto.randomUUID()}`);
    try { return await fn(index); } finally { for (const f of [index, `${index}.lock`]) fs.rmSync(f, { force: true }); }
  }
  // How long git makes a conflict marker in each of these files: `development` may say something else than seven.
  async function markers(at, attrs, names) {
    const r = await merge.git(at, [`--attr-source=${attrs}`, 'check-attr', '-z', 'conflict-marker-size', '--', ...names]); if (!r.ok) return null;
    const f = r.out.split('\0'); const sizes = new Map(); for (let i = 0; i + 2 < f.length; i += 3) sizes.set(f[i], Number.parseInt(f[i + 2], 10) > 0 ? Number.parseInt(f[i + 2], 10) : 7); return sizes;
  }
  // The settings file with all its keys, held by git itself: a folder with that tree would show it to a bot whole.
  async function open(at, tree, repoCfg) { const from = settingsOf(repoCfg); const there = from ? await merge.entriesOf(at, tree, [from]) : [null]; return !there ? 'The files of the merge could not be read.' : there[0] ? `${from} is in git there, with every key in it. A bot sees only the keys the settings allow, so this merge is not for a bot.` : null; }
  // The files of a tree in a folder that is made for them. → null | why not
  const checkout = (at, { dir, tree, attrs }) => withIndex(at, async (index) => {
    fs.mkdirSync(dir, { mode: 0o700 });
    for (const args of [['read-tree', tree], ['checkout-index', '--all', '--quiet']]) { const r = await inDir(at, dir, attrs, index, args); if (!r.ok) return `the files of the merge could not be laid out: ${tail(r.err, 4)}`; }
    return null;
  });
  // The settings file as a bot may see it. → { from, text } | {} without one | { bad: why }
  function settingsFor(repoCfg) {
    const from = settingsOf(repoCfg); if (!from) return {}; const source = path.join(repoCfg.path, from); if (!lst(source)?.isFile()) return { bad: `${from} is missing in ${repoCfg.path}` };
    return { from, text: safeSettings(fs.readFileSync(source, 'utf8'), repoCfg.setup.env.keep) };
  }
  // What is no part of the merge and still needed to work in it: the packages of `development`, and the safe settings.
  async function furnish(at, { dir, development, repoCfg, attempt }) {
    const { install } = repoCfg.setup; const own = settingsFor(repoCfg); if (own.bad) return own.bad;
    if (own.from) { const settings = path.join(dir, own.from); fs.mkdirSync(path.dirname(settings), { recursive: true }); fs.writeFileSync(settings, own.text, { mode: 0o600, flag: 'wx' }); }
    if (!install.length) return null;
    const r = await installed({ repoCfg, repo: repoCfg.path, git: at.dir, base: development, deps: { stateDir, tools, sandboxed, env: given, attempt, small } }, async (cache) => {
      for (const [rel, entries] of cache.folders) { const bad = await copyModules({ cache: cache.dir, rel, entries, worktree: dir, staging: path.join(path.dirname(dir), 'node_modules.staging'), small }); if (bad) return bad; }
      return { ok: true };
    });
    return r.ok ? null : r.why;
  }

  // Both sides of what conflicts, each against the commit where they parted.
  async function papers(at, { dir, code, development, tip, files }) {
    const own = path.join(dir, '.superpowers', code); if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(code)) return `"${code}" is not a ticket code`; fs.mkdirSync(own, { recursive: true });
    const base = (await merge.git(at, ['merge-base', development, tip])).out.trim(); if (!base) return 'the two have no commit in common';
    const parts = []; for (const [name, sha, title] of [['ticket.diff', tip, 'On the branch of the ticket'], ['development.diff', development, 'On development']]) {
      const d = await merge.git(at, ['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', base, sha, '--', ...files]); const l = await merge.git(at, ['--literal-pathspecs', 'log', '--no-merges', '--format=%h %an, %as: %s%n%w(0,4,4)%b', `${base}..${sha}`, '--', ...files]); if (!d.ok || !l.ok) return `the two sides could not be written down: ${tail(d.ok ? l.err : d.err, 3)}`;
      fs.writeFileSync(path.join(own, name), d.out); parts.push(`${title}:\n\n${l.out.trim() || 'no commit'}\n`);
    }
    fs.writeFileSync(path.join(own, 'log.txt'), parts.join('\n')); return null;
  }

  // The bot's folder. One that was laid for the same two commits is used again, with what the bot did in it.
  // → { ok, dir } | { ok: false, why, clean?, retry? }. clean: there is nothing to solve.
  async function lay(at, { solve, code, development, tip, repoCfg, attempt }) {
    const top = home(solve); const dir = path.join(top, 'work'); const file = path.join(top, 'laid.json'); const own = settingsFor(repoCfg); if (own.bad) return no(own.bad, { retry: true });
    // The settings belong to it: a key JB does not allow any more must not stay in a folder that is used again. They are not
    // written over in there, because the bot may have put a link in their place.
    const want = JSON.stringify({ code, development, tip, settings: own.text == null ? null : crypto.createHash('sha256').update(`${own.from}\0${own.text}`).digest('hex') });
    let laid = null; try { laid = fs.readFileSync(file, 'utf8'); } catch { /* none, or one that was cut */ }
    if (laid === want && lst(top)?.isDirectory() && lst(dir)?.isDirectory()) return { ok: true, dir };
    rmNoFollow(top); const p = await merge.preview(at, { development, tip }); if (!p.ok) return no(p.why, { retry: true }); if (p.clean) return no('it merges without conflicts', { clean: true }); const seen = await open(at, p.tree, repoCfg); if (seen) return no(seen);
    fs.mkdirSync(top, { recursive: true, mode: 0o700 }); const g = (...args) => merge.git(at, ['-C', dir, ...args]);
    let bad = await checkout(at, { dir, tree: p.tree, attrs: development });
    if (!bad) {
      // A repository of its own, so the bot can see what it changed. It knows no other one. Nothing of the bot is here yet.
      const from = settingsOf(repoCfg); const inside = () => { fs.mkdirSync(path.join(dir, '.git', 'info'), { recursive: true }); fs.writeFileSync(path.join(dir, '.git', 'info', 'exclude'), ['.superpowers/', 'node_modules', ...(from ? [`/${from}`] : [])].join('\n') + '\n'); return { ok: true }; };
      for (const step of [() => g('init', '--quiet', '--template='), () => g('add', '--all', '--force'), () => g('-c', 'user.name=the company', '-c', 'user.email=company@localhost', 'commit', '--quiet', '--allow-empty', '-m', 'The merge with its conflicts, before anybody solved them'), inside]) { const r = await step(); if (!r.ok) { bad = `the folder could not be made ready: ${tail(r.err, 4)}`; break; } }
    }
    bad ??= await papers(at, { dir, code, development, tip, files: p.conflicts }); bad ??= await furnish(at, { dir, development, repoCfg, attempt });
    if (bad) { rmNoFollow(top); return no(bad, { retry: true }); }
    fs.writeFileSync(file, want); return { ok: true, dir };
  }

  // What the bot left, as a solution JB can approve. named: the files it says it changed beside the ones that conflicted.
  // → { ok, solution, tree } | { ok: false, wrong: [a sentence for the bot] }
  async function collect(at, { dir, development, tip, named = [], repoCfg }) {
    const wrong = []; const p = await merge.preview(at, { development, tip }); if (!p.ok) return no(p.why, { wrong: [p.why] }); if (!lst(dir)?.isDirectory()) return { ok: false, wrong: ['The folder is gone.'] };
    const said = new Set(); for (const n of named) { const x = path.posix.normalize(String(n)); if (!x || x === '.' || path.posix.isAbsolute(x) || x.startsWith('..') || x.includes('\0') || x.split('/').includes('.git')) wrong.push(`${n} is not a file of this folder.`); else said.add(x); }
    const outside = path.join(at.dir, `exclude.${crypto.randomUUID()}`); const from = settingsOf(repoCfg);
    // It starts as the exact automatic merge, so a file git holds stays in sight whatever an ignore rule says of it.
    const read = await withIndex(at, async (index) => {
      fs.writeFileSync(outside, ['.superpowers/', 'node_modules', ...(from ? [`/${from}`] : [])].join('\n') + '\n');
      try {
        for (const args of [['read-tree', p.tree], ['-c', `core.excludesFile=${outside}`, '-c', 'advice.addEmbeddedRepo=false', 'add', '--all', '--', '.']]) { const r = await inDir(at, dir, development, index, args); if (!r.ok) return no(`git cannot read the folder: ${tail(r.err, 4)}`); }
        const w = await inDir(at, dir, development, index, ['write-tree']); return w.ok ? { ok: true, tree: w.out.trim() } : no(`git cannot write the files down: ${tail(w.err, 4)}`);
      } finally { fs.rmSync(outside, { force: true }); }
    });
    if (!read.ok) return { ok: false, wrong: [...wrong, read.why] };
    const d = await merge.git(at, ['diff-tree', '-r', '-z', '--raw', '--no-renames', '--no-abbrev', p.tree, read.tree]); if (!d.ok) return { ok: false, wrong: [`git cannot compare the files: ${tail(d.err, 4)}`] };
    const f = d.out.split('\0'); const changed = new Map(); for (let i = 0; i + 1 < f.length; i += 2) { const [was, is, before, after] = f[i].slice(1).split(' '); changed.set(f[i + 1], { from: entry(was, before), to: entry(is, after) }); }
    const files = new Map(); const extra = new Map(); const sizes = await markers(at, development, [...new Set([...p.conflicts, ...changed.keys()])]); if (!sizes) return { ok: false, wrong: ['git cannot say how it marks a conflict.'] }; const locks = new Set(repoCfg.setup.depFiles ?? []);
    const text = async (e) => (e && FILE.includes(e.mode) ? (await merge.git(at, ['cat-file', 'blob', e.blob])).out.split('\n') : []);
    // One sentence for each file, the one that matters most.
    const look = async (name, to, sides, conflicts) => {
      if (name.split('/').includes('node_modules') || name.split('/')[0] === '.superpowers' || name === from || (to && isPrivate(name))) return `${name} belongs on this PC only. Take it out again.`;
      if (to?.mode === '120000') return `${name} is a link. A merge takes only files.`; if (to?.mode === '160000') return `${name} is a repository of its own. A merge takes only files.`; if (to && !FILE.includes(to.mode)) return `${name} is not a file.`;
      if (locks.has(name) || called([...DEPS, ...MANIFESTS], name)) return `${name} decides what packages are installed. Leave it as the merge has it.`;
      if (!to && conflicts && !said.has(name)) return `${name} is gone, and it is one of the files that conflict. If that is meant, name it.`;
      if (to && sides.filter(Boolean).length && !sides.some((e) => e?.mode === to.mode)) return `${name} changed in whether it may be run as a program. Set that back.`;
      if (!conflicts && !said.has(name)) return `${name} was changed, and you did not name it. Name it with a reason, or set it back.`;
      const known = new Set(); for (const e of sides) for (const l of await text(e)) known.add(l); const at7 = (await text(to)).findIndex((l) => { const x = l.replace(/\r$/, ''); return isMarker(x, sizes.get(name) ?? 7) && !known.has(l) && !known.has(x); });
      return at7 < 0 ? null : `${name} still has a conflict marker in line ${at7 + 1}.`;
    };
    for (const name of p.conflicts) { const now = changed.has(name) ? changed.get(name).to : (await merge.entriesOf(at, read.tree, [name]))?.[0] ?? null; const to = Array.isArray(now) ? entry(...now) : now; const bad = await look(name, to, p.stages[name].slice(1), true); if (bad) wrong.push(bad); files.set(name, { from: p.stages[name], to }); }
    for (const [name, c] of changed) if (!files.has(name)) { const bad = await look(name, c.to, [c.from], false); if (bad) wrong.push(bad); extra.set(name, c); }
    if (wrong.length) return { ok: false, wrong }; const solution = { files: Object.fromEntries(files), extra: Object.fromEntries(extra) };
    // Built again the way it will be built for the merge: only what comes out of that is the result.
    const a = await merge.applied(at, { development, tip, solution }); return a.ok && a.tree === read.tree ? { ok: true, solution, tree: a.tree } : { ok: false, wrong: [a.ok ? 'The files do not fit into the merge.' : `${a.why}.`] };
  }

  // One program in the box of a bot: no network, no home folder, and an end.
  async function runs(argv, dir, attempt) {
    let late = false; let clock = null; const env = { ...botEnv(plainEnv(given), { stateDir, attempt }), PATH: [...tools.path, '/usr/local/bin', '/usr/bin', '/bin'].join(':') };
    try {
      const r = await sandboxed(argv, { cwd: dir, rw: [], ro: tools.ro, network: false, env, onStart: (kid) => { clock = setTimeout(() => { late = true; kid.kill('SIGKILL'); }, limitMs); } }); const out = tail(r.out);
      if (late || r.late || r.signal) return { ok: null, said: `${late || r.late ? `It did not end in ${Math.round(limitMs / 60_000)} minutes.` : 'It was stopped.'}\n${out}`.trim() };
      return r.code === 127 || /^bwrap: /m.test(out) ? { ok: null, said: `It could not be started.\n${out}`.trim() } : { ok: r.code === 0, said: out };
    } catch (e) { return { ok: null, said: `It could not be started: ${e.message}` }; } finally { clearTimeout(clock); }
  }

  // The checks of the settings, on exactly that tree: laid into a new folder, which goes afterwards. ok: null is "could not
  // be run", and never counts as passed. files: the ones the merge was solved in, for `{files}`.
  // → { tree, list: [{ name, ok, said }] }
  async function check(at, { solve, tree, files = [], repoCfg, development, attempt }) {
    const checks = repoCfg.land?.checks ?? []; if (!checks.length) return { tree, list: [] };
    const dir = path.join(home(solve), 'check'); const failed = (why) => ({ tree, list: checks.map((c) => ({ name: c.name, ok: null, said: why })) });
    return withFlock(cfg.heavyLock, async () => {
      try {
        const seen = await open(at, tree, repoCfg); if (seen) return failed(seen); rmNoFollow(dir); fs.mkdirSync(path.dirname(dir), { recursive: true, mode: 0o700 });
        const bad = await checkout(at, { dir, tree, attrs: development }) ?? await furnish(at, { dir, development, repoCfg, attempt }); if (bad) return failed(bad);
        const there = await merge.entriesOf(at, tree, files); if (!there) return failed('The files of the merge could not be read.'); const args = files.filter((n, i) => there[i]).map((n) => `./${n}`); const list = [];
        for (const c of checks) {
          if (c.run.includes('{files}') && !args.length) { list.push({ name: c.name, ok: null, said: 'There is no file it could look at.' }); continue; }
          list.push({ name: c.name, ...await runs(c.run.flatMap((a) => (a === '{files}' ? args : [a])), dir, attempt) });
        }
        return { tree, list };
      } catch (e) { return failed(`The folder for the checks could not be made: ${e.message}`); } finally { rmNoFollow(dir); }
    });
  }

  // Removes every folder whose merge nobody works on any more.
  function sweep(live) { let names = []; try { names = fs.readdirSync(all); } catch { return; } for (const n of names) if (!live.has(n)) rmNoFollow(path.join(all, n)); }

  return { room, lay, check, collect, sweep, dirOf: (solve) => path.join(home(solve), 'work') };
}
