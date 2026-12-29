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
const goodName = (n) => typeof n === 'string' && n.length < 200 && /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(n) && !/\.\.|\/\/|\/\.|\.lock(\/|$)|[/.]$/.test(n);

// May this write happen at all? Only a ticket's own branch, and `development`, and only what JB approved.
// → null | why not
export function mayWrite({ ticket, name, sha, expected, parents, approved, now }) {
  if (!approved || !now) return 'there is no approval for this';
  for (const [key, what] of [['repo', 'the repository'], ['url', 'the address on GitHub'], ['branch', 'the branch']]) if (!approved[key] || approved[key] !== now[key]) return `${what} is not the one you approved`;
  const branch = ticket?.branch;
  if (branch !== approved.branch) return 'the branch is not the one you approved';
  if (!goodName(branch) || REFUSED.test(branch)) return `the company never writes to a branch called ${branch}`;
  if (!ticket.code || !holdsCode(branch, ticket.code)) return `the branch ${branch} does not carry the code ${ticket.code}`;
  if (!SHA.test(approved.work ?? '') || !SHA.test(sha ?? '') || (expected !== null && !SHA.test(expected ?? ''))) return 'a commit is not named in full';
  if (name === branch) return sha === approved.work ? null : 'the commit is not the one you approved';
  if (name !== TARGET) return `the company never writes to a branch called ${name}`;
  if (!expected) return `${TARGET} is not there`;
  return parents?.length === 2 && parents[0] === expected && parents[1] === approved.work ? null : `the merge is not made of ${TARGET} and the commit you approved`;
}

// before(args): for the tests, called before each git command; what it returns, if anything, is the command's result.
export function createMerge({ stateDir, limitMs = 120_000, before = null, env: given = process.env }) {
  const clean = { ...Object.fromEntries(KEEP.filter((k) => given[k] != null).map((k) => [k, given[k]])), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -oBatchMode=yes', LC_ALL: 'C' };
  const run = (dir, args, { env = clean, max = 64 * 1024 * 1024 } = {}) => new Promise((resolve) => {
    const kid = spawn('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.attributesFile=/dev/null', ...args], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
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
  async function make(at, objects) {
    fs.mkdirSync(path.dirname(at.dir), { recursive: true, mode: 0o700 });
    if (!fs.existsSync(path.join(at.dir, 'HEAD'))) {
      const fresh = `${at.dir}.${process.pid}.new`; rmNoFollow(fresh); rmNoFollow(at.dir);
      const r = await run(path.dirname(at.dir), ['init', '--quiet', '--bare', '--template=', fresh]); if (!r.ok) return last(r.err);
      fs.mkdirSync(path.join(fresh, 'objects', 'info'), { recursive: true }); fs.renameSync(fresh, at.dir);
    }
    fs.writeFileSync(path.join(at.dir, 'config'), CONFIG); fs.writeFileSync(path.join(at.dir, 'objects', 'info', 'alternates'), `${objects}\n`);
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

  // trunk: the tip of main, which a ticket's branch may hold commits of.
  async function fetchTips(at, branch) {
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
    const r = await git(at, [`--attr-source=${development}`, 'merge-tree', '--write-tree', '-z', '--name-only', '--no-messages', development, tip]);
    const [tree, ...names] = r.out.split('\0'); if ((r.code !== 0 && r.code !== 1) || !SHA.test(tree)) return no(`the merge could not be tried: ${last(r.err)}`);
    return { ok: true, clean: r.code === 0, tree, conflicts: r.code === 0 ? [] : names.filter(Boolean) };
  }

  async function makeMerge(at, { development, tip, branch }) {
    const p = await preview(at, { development, tip }); if (!p.ok) return p; if (!p.clean) return no('it does not merge without conflicts', { conflicts: p.conflicts });
    const by = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap((k) => [[`GIT_${k}_NAME`, at.who.name], [`GIT_${k}_EMAIL`, at.who.email]]));
    const r = await git(at, ['commit-tree', p.tree, '-p', development, '-p', tip, '-m', `Merge branch '${branch}' into ${TARGET}`], { env: { ...clean, ...by } });
    return r.ok ? { ok: true, sha: r.out.trim() } : no(`the merge commit could not be made: ${last(r.err)}`);
  }

  // Is the commit exactly the merge of these two, with nothing added? → null | why not
  async function impure(at, { sha, expected, work }) {
    const said = await line(at, ['rev-list', '--parents', '-1', sha]); if (said !== `${sha} ${expected} ${work}`) return `the merge is not made of ${TARGET} and the commit you approved`;
    const p = await preview(at, { development: expected, tip: work }); const tree = await line(at, ['rev-parse', `${sha}^{tree}`]);
    return p.ok && p.clean && p.tree === tree ? null : 'the merge holds something else than the two that were merged';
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
    const why = mayWrite({ ticket, name, sha, expected, parents, approved, now: { repo: at.repo, url: at.url, branch: ticket?.branch } }) ?? (name === TARGET ? await impure(at, { sha, expected, work: approved.work }) : null); if (why) return stop(why);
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

  return { place, reach, fetchTips, tipOf, preview, makeMerge, impure, settle, write, git };
}
