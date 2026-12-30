// The one way a finished ticket gets from this PC to GitHub: its branch, and its merge into `development`.
// Everything here runs in a small bare repository of the company's own that borrows the objects of JB's. So a setting,
// a hook, an attribute, a graft or a replacement object in JB's repository, or in git's global config, has no say in
// what is compared, merged and sent, and JB's repository is only read.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { holdsCode, rmNoFollow } from './git.mjs';

export const TARGET = 'development';
const REFUSED = /^(main|master|qa|head|development|production.*|release.*)$/i; // a ticket branch is never called this
const SHA = /^[0-9a-f]{40}$/;
const KEEP = ['HOME', 'PATH', 'LANG', 'LC_ALL', 'USER', 'LOGNAME', 'TMPDIR', 'XDG_RUNTIME_DIR', 'SSH_AUTH_SOCK']; // ssh finds JB's key with these
const CONFIG = '[core]\n\trepositoryformatversion = 0\n\tbare = true\n\thooksPath = /dev/null\n\tattributesFile = /dev/null\n\tcommitGraph = false\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n';
const no = (why, more = {}) => ({ ok: false, why, ...more });
const last = (text, n = 6) => String(text ?? '').trim().split('\n').slice(-n).join('\n').trim();
// The part of git's words that says something to JB: what the server said, else what git said.
const words = (err) => { const said = String(err).split('\n').filter((l) => l.startsWith('remote:')).map((l) => l.slice(7).trim()).filter(Boolean); return said.length ? said.join(' ').slice(0, 600) : last(err).slice(0, 600); };
const FILE = ['100644', '100755']; // the modes of a regular file
export const SOLVABLE = ['Auto-merging', 'CONFLICT (contents)']; // what git says of a merge that a bot may finish

// The solution of a merge's conflicts: which entries it was made for, and what stands there in the end. It is bound to
// JB's approval by its identity, so it names files by their content and never by where they lie on this PC.
// entry = { mode, blob } | null, not there. solution = { files: { [path]: { from: [base, development, ticket], to } },
// extra: { [path]: { from: the entry in the automatic merge, to } } }
const entry = (e) => (e ? [e.mode, e.blob] : null); const alike = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function solutionId(s) {
  if (!s) return null; const part = (all, of) => Object.keys(all ?? {}).sort().map((name) => [name, ...of(all[name])]);
  return crypto.createHash('sha256').update(JSON.stringify([part(s.files, (f) => [f.from.map(entry), entry(f.to)]), part(s.extra, (f) => [entry(f.from), entry(f.to)])])).digest('hex');
}
const goodName = (n) => typeof n === 'string' && n.length < 200 && /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(n) && !/\.\.|\/\/|\/\.|\.lock(\/|$)|[/.]$/.test(n);

// A name the branch of a ticket can have, and none of the branches the company keeps away from.
export const ticketBranch = (n) => goodName(n) && !REFUSED.test(n);

// The answer of `git merge-tree -z --messages`: the tree, then each conflicted path with its entries, then an empty
// field, then git's records, each with the paths it is about, its kind and its sentence. → null when it is not one
function readMerge(out) {
  const f = out.split('\0'); const tree = f[0]; if (!SHA.test(tree)) return null; const stages = new Map(); const types = []; let i = 1;
  for (; i < f.length && f[i] !== ''; i += 1) { const m = /^(\d{6}) ([0-9a-f]{40}) ([123])\t([\s\S]+)$/.exec(f[i]); if (!m) return null; if (!stages.has(m[4])) stages.set(m[4], [null, null, null]); stages.get(m[4])[m[3] - 1] = { mode: m[1], blob: m[2] }; }
  for (i += 1; i < f.length - 1;) { const n = Number(f[i]); if (!/^\d+$/.test(f[i]) || i + n + 2 >= f.length) return null; types.push({ type: f[i + n + 1], paths: f.slice(i + 1, i + n + 1) }); i += n + 3; }
  return { tree, conflicts: [...stages.keys()], stages: Object.fromEntries(stages), types };
}

// May this write happen at all? Only a ticket's own branch, and `development`, and only what JB approved.
// → null | why not
export function mayWrite({ ticket, name, sha, expected, parents, approved, now }) {
  if (!approved || !now) return 'there is no approval for this';
  for (const [key, what] of [['repo', 'the repository'], ['url', 'the address on GitHub'], ['branch', 'the branch']]) if (!approved[key] || approved[key] !== now[key]) return `${what} is not the one you approved`;
  const branch = ticket?.branch;
  if (branch !== approved.branch) return 'the branch is not the one you approved';
  if (!ticketBranch(branch)) return `the company never writes to a branch called ${branch}`;
  if (!ticket.code || !holdsCode(branch, ticket.code)) return `the branch ${branch} does not carry the code ${ticket.code}`;
  if (solutionId(approved.solution) !== (approved.sid ?? null)) return 'the solution of the conflicts is not the one you approved';
  if (!SHA.test(approved.work ?? '') || !SHA.test(sha ?? '') || (expected !== null && !SHA.test(expected ?? ''))) return 'a commit is not named in full';
  if (name === branch) return sha === approved.work ? null : 'the commit is not the one you approved';
  if (name !== TARGET) return `the company never writes to a branch called ${name}`;
  if (!expected) return `${TARGET} is not there`;
  return parents?.length === 2 && parents[0] === expected && parents[1] === approved.work ? null : `the merge is not made of ${TARGET} and the commit you approved`;
}

// before(args): for the tests, called before each git command; what it returns, if anything, is the command's result.
export function createMerge({ stateDir, limitMs = 120_000, before = null, env: given = process.env }) {
  const clean = { ...Object.fromEntries(KEEP.filter((k) => given[k] != null).map((k) => [k, given[k]])), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -oBatchMode=yes', LC_ALL: 'C' };
  const run = (dir, args, { env = clean, max = 64 * 1024 * 1024, input = null } = {}) => new Promise((resolve) => {
    const kid = spawn('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.attributesFile=/dev/null', ...args], { cwd: dir, env, stdio: [input == null ? 'ignore' : 'pipe', 'pipe', 'pipe'], detached: true });
    if (input != null) { kid.stdin.on('error', () => { /* git ended first, and its exit status says why */ }); kid.stdin.end(input); }
    const out = []; const err = []; let size = 0; let cut = null;
    const stop = (why) => { cut ??= why; try { process.kill(-kid.pid, 'SIGKILL'); } catch { /* it ended by itself */ } };
    const clock = setTimeout(() => stop(`no answer in ${Math.round(limitMs / 1000)} seconds`), limitMs);
    kid.stdout.on('data', (d) => { size += d.length; if (size > max) stop('the answer is too long'); else out.push(d); }); kid.stderr.on('data', (d) => { if (err.length < 2000) err.push(d); });
    kid.on('error', (e) => { clearTimeout(clock); resolve({ ok: false, code: 127, out: '', err: e.message }); });
    kid.on('close', (code) => { clearTimeout(clock); resolve({ ok: code === 0 && !cut, code: cut ? 124 : code ?? 1, out: Buffer.concat(out).toString('utf8'), err: cut ?? Buffer.concat(err).toString('utf8') }); });
  });
  const git = async (at, args, opts) => (await before?.(args)) ?? run(at.dir, args, opts);
  const line = async (at, args) => { const r = await git(at, args); return r.ok ? r.out.trim() : null; };

  // What JB's repository says about itself. Its config is read as text: nothing in it is followed.
  async function origin(repo) {
    const of = async (key) => { const r = await run(repo, ['config', '--local', '--includes', '-z', '--get-all', key]); return r.ok ? r.out.split('\0').slice(0, -1) : []; };
    return { fetch: await of('remote.origin.url'), push: await of('remote.origin.pushurl') };
  }
  const elsewhere = ({ fetch, push }, url) => (fetch.length !== 1 || fetch[0] !== url || push.some((u) => u !== url) ? 'the address of `origin` in the repository is not the one in the company\'s settings' : null);

  const atOf = (repo, url, who, objects) => ({ repo, url, who, objects, dir: path.join(stateDir, 'land', `${crypto.createHash('sha256').update(`${repo}\0${url}`).digest('hex').slice(0, 16)}.git`) });
  // One after the other for each of them: two that open it for the first time would take each other's files away.
  const making = new Map();
  function make(at, objects) { const p = (making.get(at.dir) ?? Promise.resolve()).then(() => made(at, objects)); making.set(at.dir, p.catch(() => {})); return p; }
  async function made(at, objects) {
    fs.mkdirSync(path.dirname(at.dir), { recursive: true, mode: 0o700 });
    if (!fs.existsSync(path.join(at.dir, 'HEAD'))) {
      const fresh = `${at.dir}.${crypto.randomUUID()}.new`; const there = () => fs.existsSync(path.join(at.dir, 'HEAD'));
      try {
        const r = await run(path.dirname(at.dir), ['init', '--quiet', '--bare', '--template=', fresh]); if (!r.ok) return last(r.err);
        fs.mkdirSync(path.join(fresh, 'objects', 'info'), { recursive: true });
        // Another one of these may have made it meanwhile: then that one is used. What has no HEAD is no repository.
        if (!there()) { rmNoFollow(at.dir); try { fs.renameSync(fresh, at.dir); } catch (e) { if (!there()) throw e; } }
      } finally { rmNoFollow(fresh); }
    }
    // Written only when it says something else, and put in its place whole: another git may be reading here right now, and
    // one that finds the file empty does not know the objects of JB's repository.
    for (const [file, text] of [[path.join(at.dir, 'config'), CONFIG], [path.join(at.dir, 'objects', 'info', 'alternates'), `${objects}\n`]]) {
      let now = null; try { now = fs.readFileSync(file, 'utf8'); } catch { /* it is not there yet */ } if (now === text) continue;
      const tmp = `${file}.${crypto.randomUUID()}`; fs.writeFileSync(tmp, text); fs.renameSync(tmp, file);
    }
    return null;
  }

  // → { ok, at } | { ok: false, why }. `at` is what every other function here takes: which repository, which address.
  async function place(repo, land) {
    let real; try { real = fs.realpathSync(repo); } catch { return no(`the repository ${repo} is not there`); }
    if (!land?.url) return no('the company\'s settings name no address for this repository');
    const facts = await run(real, ['rev-parse', '--path-format=absolute', '--is-shallow-repository', '--show-object-format', '--git-common-dir']); if (!facts.ok) return no(`the repository cannot be read: ${last(facts.err)}`);
    const [shallow, format, common] = facts.out.trim().split('\n');
    if (shallow !== 'false') return no('the repository has only a part of its history'); if (format !== 'sha1') return no(`the repository uses ${format}, which the company does not know`);
    const wrong = elsewhere(await origin(real), land.url); if (wrong) return no(wrong);
    const who = {}; for (const k of ['name', 'email']) { const r = await run(real, ['config', `user.${k}`], { env: given }); who[k] = r.out.trim(); if (!r.ok || !who[k]) return no(`git knows no user.${k} here`); }
    const at = atOf(real, land.url, who, path.join(common, 'objects'));
    const bad = await make(at, at.objects); return bad ? no(`the company's own repository could not be made: ${bad}`) : { ok: true, at };
  }

  // The same place, only to ask what became of a write that was sent there: `origin` may be another one by now. Nothing
  // can be written with it, because write() reads the address of `origin` again.
  async function reach({ repo, url }) {
    const common = await run(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']).catch((e) => ({ ok: false, err: e.message })); if (!common.ok) return no(`the repository cannot be read: ${last(common.err)}`);
    const at = atOf(repo, url, {}, path.join(common.out.trim(), 'objects')); const bad = await make(at, at.objects); return bad ? no(bad) : { ok: true, at };
  }

  const heads = async (at, ...only) => {
    const r = await git(at, ['ls-remote', '--heads', at.url, ...only.map((n) => `refs/heads/${n}`)]); if (!r.ok) return no(words(r.err), { offline: true });
    return { ok: true, map: new Map(r.out.split('\n').filter(Boolean).map((l) => l.split('\t')).filter(([sha, ref]) => SHA.test(sha) && ref?.startsWith('refs/heads/')).map(([sha, ref]) => [ref.slice(11), sha])) };
  };
  const fetch = (at, pairs) => git(at, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', '--no-auto-maintenance', at.url, ...pairs.map(([from, to]) => `+refs/heads/${from}:refs/land/${to}`)]);

  // An address that cannot be read is never "there is no such branch".
  async function tipOf(at, name) { const r = await heads(at, name); return r.ok ? { ok: true, tip: r.map.get(name) ?? null } : no(r.why); }

  // trunk: the tip of main, which a ticket's branch may hold commits of. One after the other in each repository: the landing
  // and the hand-over both ask, about other branches, and the refs they fetch to have the same names.
  const reading = new Map();
  function fetchTips(at, branch) { const p = (reading.get(at.dir) ?? Promise.resolve()).then(() => tipsNow(at, branch)); reading.set(at.dir, p.catch(() => {})); return p; }
  async function tipsNow(at, branch) {
    let why = ''; let anew = false;
    for (let i = 0; i < 3; i += 1) {
      const now = await heads(at); if (!now.ok) return now;
      const development = now.map.get(TARGET); const remote = now.map.get(branch) ?? null; const main = ['main', 'master'].find((n) => now.map.has(n)) ?? null; const trunk = main && now.map.get(main); if (!development) return no(`there is no branch ${TARGET} at the address`);
      const r = await fetch(at, [[TARGET, 'development'], ...(remote ? [[branch, 'branch']] : []), ...(main ? [[main, 'main']] : [])]);
      if (r.ok && (await line(at, ['rev-parse', 'refs/land/development'])) === development && (!remote || (await line(at, ['rev-parse', 'refs/land/branch'])) === remote) && (!main || (await line(at, ['rev-parse', 'refs/land/main'])) === trunk)) return { ok: true, development, remote, trunk };
      why = r.ok ? 'the branches at the address keep moving' : words(r.err);
      // JB's repository was cleaned up, and an object this one borrowed is gone: made anew, once.
      if (!r.ok && !anew) { anew = true; rmNoFollow(at.dir); const bad = await make(at, at.objects); if (bad) return no(bad); }
    }
    return no(why, { offline: true });
  }

  // The attributes come from `development` alone, so the branch does not choose how it is merged.
  async function preview(at, { development, tip }) {
    const r = await git(at, [`--attr-source=${development}`, 'merge-tree', '--write-tree', '-z', '--messages', development, tip]);
    const said = r.code === 0 || r.code === 1 ? readMerge(r.out) : null; if (!said) return no(`the merge could not be tried: ${last(r.err)}`);
    return { ok: true, clean: r.code === 0, ...said };
  }

  // What stands at these paths of a tree. A name is a name and no pattern.
  async function entriesOf(at, tree, names) {
    const r = names.length ? await git(at, ['--literal-pathspecs', 'ls-tree', '-z', tree, '--', ...names]) : { ok: true, out: '' }; if (!r.ok) return null;
    const there = new Map(r.out.split('\0').filter(Boolean).map((l) => { const m = /^(\d{6}) \w+ ([0-9a-f]{40})\t([\s\S]*)$/.exec(l); return [m[3], [m[1], m[2]]]; })); return names.map((n) => there.get(n) ?? null);
  }

  // The files of the merge: the automatic ones, and in the place of its conflicts the solution, when there is one.
  // → { ok, tree } | { ok: false, why, conflicts } without a solution | { ok: false, stale: true, why }, the solution
  // was made for something else than what is merged now
  async function applied(at, { development, tip, solution = null }) {
    const p = await preview(at, { development, tip }); if (!p.ok) return p; if (!solution) return p.clean ? { ok: true, tree: p.tree } : no('it does not merge without conflicts', { conflicts: p.conflicts });
    const stale = (why) => no(why, { stale: true }); const files = Object.entries(solution.files ?? {}); const extra = Object.entries(solution.extra ?? {}); const all = [...files, ...extra]; const names = all.map(([n]) => n);
    if (p.types.some((x) => !SOLVABLE.includes(x.type)) || !alike(files.map(([n]) => n).sort(), [...p.conflicts].sort())) return stale('other files conflict now');
    for (const [n, f] of files) if (!alike(f.from.map(entry), p.stages[n].map(entry))) return stale(`${n} has changed since it was solved`);
    const auto = await entriesOf(at, p.tree, extra.map(([n]) => n)); if (!auto) return no('the merged files could not be read'); for (const [i, [n, f]] of extra.entries()) if (!alike(entry(f.from), auto[i])) return stale(`${n} has changed since the conflicts were solved`);
    if (all.some(([, f]) => f.to !== null && !(FILE.includes(f.to?.mode) && SHA.test(f.to.blob ?? '')))) return no('the solution holds something that is not a file');
    for (const [n, f] of all) if (f.to && (await line(at, ['cat-file', '-t', f.to.blob])) !== 'blob') return stale(`the solved ${n} is not on this PC any more`);
    // Laid over the automatic merge in an index of its own, and read back: these paths, and no other one.
    const index = path.join(at.dir, `index.${crypto.randomUUID()}`); const env = { ...clean, GIT_INDEX_FILE: index };
    try {
      for (const [args, input] of [[['read-tree', p.tree]], [['update-index', '-z', '--index-info'], all.map(([n, f]) => `${f.to?.mode ?? '0'} ${f.to?.blob ?? '0'.repeat(40)}\t${n}\0`).join('')]]) { const r = await git(at, args, { env, input }); if (!r.ok) return no(`the solution could not be laid over the merge: ${last(r.err)}`); }
      const w = await git(at, ['write-tree'], { env }); const tree = w.out.trim(); if (!w.ok) return no(`the merged files could not be written down: ${last(w.err)}`);
      const moved = await git(at, ['diff-tree', '-r', '-z', '--no-renames', '--name-only', p.tree, tree]); const now = await entriesOf(at, tree, names);
      return moved.ok && now && moved.out.split('\0').filter(Boolean).every((n) => names.includes(n)) && alike(now, all.map(([, f]) => entry(f.to))) ? { ok: true, tree } : no('the solution does not fit into the merged files');
    } finally { for (const f of [index, `${index}.lock`]) fs.rmSync(f, { force: true }); }
  }

  async function makeMerge(at, { development, tip, branch, solution = null }) {
    const p = await applied(at, { development, tip, solution }); if (!p.ok) return p;
    const by = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((k) => [[`GIT_${k}_NAME`, at.who.name], [`GIT_${k}_EMAIL`, at.who.email]]));
    const r = await git(at, ['commit-tree', p.tree, '-p', development, '-p', tip, '-m', `Merge branch '${branch}' into ${TARGET}`], { env: { ...clean, ...by } });
    return r.ok ? { ok: true, sha: r.out.trim() } : no(`the merge commit could not be made: ${last(r.err)}`);
  }

  // Is the commit exactly the merge of these two, with the approved solution of its conflicts and nothing added? → null | why not
  async function impure(at, { sha, expected, work, solution = null }) {
    const said = await line(at, ['rev-list', '--parents', '-1', sha]); if (said !== `${sha} ${expected} ${work}`) return `the merge is not made of ${TARGET} and the commit you approved`;
    const p = await applied(at, { development: expected, tip: work, solution }); const tree = await line(at, ['rev-parse', `${sha}^{tree}`]);
    return p.ok && p.tree === tree ? null : solution ? 'the merge holds something else than the two that were merged and the solution you approved' : 'the merge holds something else than the two that were merged';
  }

  // What became of a write? Only the address can say. unknown: nothing may be concluded, ask again.
  async function settle(at, { name, sha, expected }) {
    const t = await tipOf(at, name); if (!t.ok) return { outcome: 'unknown', why: t.why, tip: null };
    if (t.tip === sha) return { outcome: 'written', tip: t.tip };
    if (!t.tip || t.tip === expected) return { outcome: 'not written', tip: t.tip };
    // Somebody pushed since. Does the new tip hold the commit? Its history is walked, so a commit that is not here is no obstacle.
    if (!(await git(at, ['cat-file', '-e', `${t.tip}^{commit}`])).ok) await fetch(at, [[name, 'settle']]);
    const all = await git(at, ['rev-list', t.tip]); if (!all.ok) return { outcome: 'unknown', why: last(all.err), tip: t.tip };
    return { outcome: all.out.split('\n').includes(sha) ? 'written' : 'not written', tip: t.tip };
  }

  // plan = { ticket: { code, branch }, name, sha, expected, approved }. → { outcome, why, tip, refused, moved }
  // refused: nothing was sent, or the server said no. moved: the branch at the address is another one than expected.
  async function write(at, plan, { dry = false } = {}) {
    const { name, sha, expected, approved, ticket } = plan; const stop = (why) => ({ outcome: 'not written', why, tip: null, refused: true, moved: false });
    const wrong = elsewhere(await origin(at.repo), at.url); if (wrong) return stop(wrong);
    const parents = (await line(at, ['rev-list', '--parents', '-1', sha]))?.split(' ').slice(1) ?? [];
    const why = mayWrite({ ticket, name, sha, expected, parents, approved, now: { repo: at.repo, url: at.url, branch: ticket?.branch } }) ?? (name === TARGET ? await impure(at, { sha, expected, work: approved.work, solution: approved.solution }) : null); if (why) return stop(why);
    if (expected && !(await git(at, ['merge-base', '--is-ancestor', expected, sha])).ok) return { ...stop('it would write over commits at the address'), moved: true };
    // The lease makes the server compare the old tip in the moment of the change; the line above makes the new one hold it.
    // The merge goes out only while the ticket's branch at the address is the commit it is made of. For a branch that
    // needs no change git compares when the push begins, not in the moment of the change: landing looks once more after.
    const both = name === TARGET ? ['--atomic', `--force-with-lease=refs/heads/${approved.branch}:${approved.work}`] : []; const too = name === TARGET ? [`${approved.work}:refs/heads/${approved.branch}`] : [];
    const push = await git(at, ['push', '--porcelain', '--no-verify', '--no-follow-tags', '--recurse-submodules=no', ...(dry ? ['--dry-run'] : []), ...both, `--force-with-lease=refs/heads/${name}:${expected ?? ''}`, at.url, `${sha}:refs/heads/${name}`, ...too]);
    if (dry) return { outcome: 'dry', ok: push.ok, why: push.ok ? null : words(push.err), tip: null };
    const end = await settle(at, { name, sha, expected }); if (end.outcome !== 'not written') return { why: null, refused: false, moved: false, ...end };
    const moved = end.tip !== expected || /\(stale info\)|\(fetch first\)|\(non-fast-forward\)/.test(push.out);
    return { outcome: 'not written', tip: end.tip, moved, refused: !moved && /^!\t.*\[(remote )?rejected\]/m.test(push.out), why: moved ? 'the branch moved in the meantime' : push.ok ? 'the push was taken, but the branch did not change' : words(push.err) };
  }

  return { place, reach, fetchTips, tipOf, preview, applied, entriesOf, makeMerge, impure, settle, write, git, env: clean };
}
