import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { git, tempRepo } from './helpers/repo.mjs';
import { createMerge, mayWrite } from '../src/merge.mjs';

const BRANCH = 'OE-1/made-up';
const put = (dir, name, text) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); };
const commit = (dir, name, text, msg = `change ${name}`) => { put(dir, name, text); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', msg); return git(dir, 'rev-parse', 'HEAD'); };

// main and development at the address; a ticket branch on this PC only. JB's checkout stays on main.
async function world(t, { theirs = null, more = {} } = {}) {
  const w = tempRepo({ 'a.txt': 'one\ntwo\nthree\n', 'b.txt': 'b\n', ...more }); const { repo, remote, root } = w; t.after(w.remove);
  git(repo, 'switch', '-q', '-c', 'development'); if (theirs) commit(repo, theirs[0], theirs[1]); else commit(repo, 'dev.txt', 'dev\n'); git(repo, 'push', '-q', 'origin', 'development'); const development = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'switch', '-q', '-c', BRANCH, 'main'); const work = commit(repo, 'a.txt', 'one\nTWO\nthree\n', 'the ticket'); git(repo, 'switch', '-q', 'main'); git(repo, 'branch', '-q', '-D', 'development');
  const stateDir = path.join(root, 'state'); const said = []; const hook = { fn: null }; const m = createMerge({ stateDir, before: (args) => { said.push(args); return hook.fn?.(args); } });
  const place = () => m.place(repo, { url: remote }); const p = await place(); assert.equal(p.why, undefined); const at = p.at;
  const approved = { repo: at.repo, url: remote, branch: BRANCH, work, commits: [work] }; const ticket = { code: 'OE-1', branch: BRANCH };
  return { ...w, stateDir, m, at, place, approved, ticket, work, development, hook, said, there: (n) => { try { return git(remote, 'rev-parse', '--verify', '--quiet', `refs/heads/${n}`); } catch { return null; } },
    toBranch: (more2) => ({ ticket, name: BRANCH, sha: work, expected: null, approved, ...more2 }), toDev: (sha, more2) => ({ ticket, name: 'development', sha, expected: development, approved, ...more2 }) };
}
const other = (w, name, text, ref) => { const dir = fs.mkdtempSync(path.join(w.root, 'other-')); git(w.root, 'clone', '-q', w.remote, dir); git(dir, 'config', 'user.name', 'Other'); git(dir, 'config', 'user.email', 'other@scratch.invalid'); git(dir, 'switch', '-q', ref); const sha = commit(dir, name, text); git(dir, 'push', '-q', 'origin', `HEAD:${ref}`); return sha; };
// Everything of JB's repository that could change: refs, config, every file of .git but the objects.
const shot = (repo) => { const g = path.join(repo, '.git'); const all = fs.readdirSync(g, { recursive: true }).filter((n) => !n.startsWith('objects') && fs.statSync(path.join(g, n)).isFile()).sort(); return JSON.stringify([git(repo, 'for-each-ref'), git(repo, 'count-objects', '-v'), all.map((n) => [n, fs.readFileSync(path.join(g, n), 'latin1')])]); };

test('a clean merge goes out in two writes, and the repository of JB is only read', async (t) => {
  const w = await world(t); const before = shot(w.repo);
  const tips = await w.m.fetchTips(w.at, BRANCH); assert.equal(tips.development, w.development); assert.equal(tips.remote, null); assert.equal(tips.trunk, git(w.remote, 'rev-parse', 'main'));
  const p = await w.m.preview(w.at, { development: w.development, tip: w.work }); assert.deepEqual([p.ok, p.clean, p.conflicts], [true, true, []]);
  assert.equal((await w.m.write(w.at, w.toBranch(), { dry: true })).ok, true); assert.equal(w.there(BRANCH), null, 'a trial writes nothing');
  assert.equal((await w.m.write(w.at, w.toBranch())).outcome, 'written'); assert.equal(w.there(BRANCH), w.work);
  const made = await w.m.makeMerge(w.at, { development: w.development, tip: w.work, branch: BRANCH }); const r = await w.m.write(w.at, w.toDev(made.sha)); assert.deepEqual([r.outcome, r.tip], ['written', made.sha]);
  assert.equal(git(w.remote, 'log', '-1', '--format=%P|%an|%ae|%cn|%ce|%T|%B', 'development'), `${w.development} ${w.work}|Test JB|jb@scratch.invalid|Test JB|jb@scratch.invalid|${p.tree}|Merge branch '${BRANCH}' into development`);
  assert.equal(git(w.remote, 'show', 'development:a.txt'), 'one\nTWO\nthree'); assert.equal(git(w.remote, 'show', 'development:dev.txt'), 'dev');
  const again = await w.m.fetchTips(w.at, BRANCH); assert.deepEqual([again.development, again.remote], [made.sha, w.work]); assert.equal(shot(w.repo), before);
  assert.deepEqual(await w.m.settle(w.at, { name: 'development', sha: made.sha, expected: w.development }), { outcome: 'written', tip: made.sha });
});

test('opening the company\'s own repository again touches nothing in it, because git may be reading there', async (t) => {
  const w = await world(t); const files = ['config', 'objects/info/alternates'].map((n) => path.join(w.at.dir, n)); const now = () => files.map((f) => { const s = fs.statSync(f, { bigint: true }); return `${s.ino} ${s.mtimeNs} ${s.ctimeNs}`; }); const was = now(); const all = () => fs.readdirSync(w.at.dir, { recursive: true }).sort(); const list = all();
  await w.place(); assert.equal((await w.m.reach({ repo: w.at.repo, url: w.remote })).ok, true); assert.deepEqual(now(), was);
  for (const f of files) { const text = fs.readFileSync(f, 'utf8'); fs.writeFileSync(f, 'x'); const { ino } = fs.statSync(f); await w.place(); assert.equal(fs.readFileSync(f, 'utf8'), text); assert.notEqual(fs.statSync(f).ino, ino, 'a new file in its place, never a half written one'); } assert.deepEqual(all(), list);
});
test('many open it at once for the first time: it is made once, and all of them get it', async (t) => {
  const w = await world(t); fs.rmSync(path.dirname(w.at.dir), { recursive: true }); const all = await Promise.all([...Array.from({ length: 10 }, () => w.place()), ...Array.from({ length: 5 }, () => w.m.reach({ repo: w.at.repo, url: w.remote }))]); assert.ok(all.every((r) => r.ok), JSON.stringify(all.filter((r) => !r.ok)));
  assert.deepEqual(fs.readdirSync(path.dirname(w.at.dir)), [path.basename(w.at.dir)]); assert.equal((await w.m.git(w.at, ['cat-file', '-t', w.work])).out.trim(), 'commit');
});
test('a conflict names its files and makes no commit', async (t) => {
  const odd = 'a "b"\nc é.txt'; const w = await world(t, { more: { [odd]: 'x\n' } }); git(w.repo, 'switch', '-q', BRANCH); const work = commit(w.repo, odd, 'mine\n'); git(w.repo, 'switch', '-q', 'main');
  const dev = other(w, odd, 'theirs\n', 'development'); await w.m.fetchTips(w.at, BRANCH); const p = await w.m.preview(w.at, { development: dev, tip: work }); assert.deepEqual([p.clean, p.conflicts], [false, [odd]]);
  const r = await w.m.makeMerge(w.at, { development: dev, tip: work, branch: BRANCH }); assert.equal(r.ok, false); assert.deepEqual(r.conflicts, [odd]);
});

test('only the branch of the ticket and development, and only what was approved', () => {
  const sha = 'a'.repeat(40); const dev = 'd'.repeat(40); const m = 'e'.repeat(40); const base = { repo: '/r', url: 'u', branch: BRANCH }; const approved = { ...base, work: sha, commits: [sha] }; const ticket = { code: 'OE-1', branch: BRANCH };
  const own = { ticket, name: BRANCH, sha, expected: null, parents: [], approved, now: base }; const into = { ...own, name: 'development', sha: m, expected: dev, parents: [dev, sha] };
  assert.equal(mayWrite(own), null); assert.equal(mayWrite(into), null); assert.equal(mayWrite({ ...own, expected: dev }), null);
  for (const n of ['main', 'Main', 'master', 'qa', 'QA', 'HEAD', 'production', 'production-eu', 'release/1', 'Development', 'development']) {
    assert.ok(mayWrite({ ...own, ticket: { code: 'OE-1', branch: n }, name: n, approved: { ...approved, branch: n }, now: { ...base, branch: n } }), n); if (n !== 'development') assert.ok(mayWrite({ ...into, name: n }), n);
  }
  for (const n of ['OE-1/../main', 'OE-1//x', '-OE-1', 'OE-1/x.lock', 'OE-1/x:main', '+OE-1', 'OE-1 x', 'OE-1/', 'OE-10/x', 'other', 'Release/OE-1', 'PRODUCTION-OE-1']) assert.ok(mayWrite({ ...own, ticket: { code: 'OE-1', branch: n }, name: n, approved: { ...approved, branch: n }, now: { ...base, branch: n } }), n);
  for (const [k, v] of [['repo', '/other'], ['url', 'other'], ['branch', 'OE-1/other']]) { assert.ok(mayWrite({ ...own, now: { ...base, [k]: v } }), k); assert.ok(mayWrite({ ...into, now: { ...base, [k]: v } }), k); }
  assert.ok(mayWrite({ ...own, sha: dev })); assert.ok(mayWrite({ ...own, approved: null })); assert.ok(mayWrite({ ...own, sha: 'abc', approved: { ...approved, work: 'abc' } })); assert.ok(mayWrite({ ...own, ticket: { code: null, branch: BRANCH } })); assert.ok(mayWrite({ ...into, expected: null, parents: [null, sha] }));
  for (const parents of [[sha, dev], [dev], [dev, sha, m], [dev, m], []]) assert.ok(mayWrite({ ...into, parents }), parents.join());
});

test('a merge that is not exactly the two that were approved is not sent', async (t) => {
  const w = await world(t); const { m, at, development, work } = w; await m.fetchTips(at, BRANCH); const p = await m.preview(at, { development, tip: work });
  const id = ['-c', 'user.name=x', '-c', 'user.email=x@scratch.invalid']; const raw = async (tree, ...parents) => (await m.git(at, [...id, 'commit-tree', tree, ...parents.flatMap((x) => ['-p', x]), '-m', 'x'])).out.trim(); const bare = git(w.repo, 'rev-parse', `${work}^{tree}`);
  for (const sha of [await raw(bare, development, work), await raw(p.tree, work, development), await raw(p.tree, development), await raw(p.tree, development, await raw(p.tree, work)), work]) { const r = await m.write(at, w.toDev(sha)); assert.deepEqual([r.outcome, r.refused], ['not written', true], r.why); }
  assert.equal(w.there('development'), development); assert.ok(!w.said.some((a) => a.includes('push')));
});

test('development moved: nothing is written, also when it moved to a commit the branch holds', async (t) => {
  const w = await world(t); await w.m.fetchTips(w.at, BRANCH); const made = await w.m.makeMerge(w.at, { development: w.development, tip: w.work, branch: BRANCH });
  const moved = other(w, 'late.txt', 'late\n', 'development'); const r = await w.m.write(w.at, w.toDev(made.sha)); assert.deepEqual([r.outcome, r.moved, w.there('development')], ['not written', true, moved]);
  git(w.remote, 'update-ref', 'refs/heads/development', git(w.repo, 'rev-parse', 'main')); const r2 = await w.m.write(w.at, w.toDev(made.sha)); assert.deepEqual([r2.outcome, r2.moved], ['not written', true]); assert.equal(w.there('development'), git(w.repo, 'rev-parse', 'main'));
});

test('the branch of the ticket: published by somebody else in between, behind, and on another line', async (t) => {
  const w = await world(t); git(w.repo, 'push', '-q', 'origin', `main:refs/heads/${BRANCH}`); const theirs = other(w, 'c.txt', 'c\n', BRANCH);
  const r = await w.m.write(w.at, w.toBranch()); assert.deepEqual([r.outcome, r.moved, w.there(BRANCH)], ['not written', true, theirs]);
  await w.m.fetchTips(w.at, BRANCH); const r2 = await w.m.write(w.at, w.toBranch({ expected: theirs })); assert.deepEqual([r2.outcome, r2.moved, w.there(BRANCH)], ['not written', true, theirs]);
  const main = git(w.repo, 'rev-parse', 'main'); git(w.remote, 'update-ref', `refs/heads/${BRANCH}`, main); assert.equal((await w.m.write(w.at, w.toBranch({ expected: main }))).outcome, 'written'); assert.equal(w.there(BRANCH), w.work);
});

test('the address of the repository has to be the one in the settings', async (t) => {
  const w = await world(t); const bad = async () => { const p = await w.place(); assert.equal(p.ok, false); assert.match(p.why, /address/); const r = await w.m.write(w.at, w.toBranch()); assert.deepEqual([r.outcome, r.refused], ['not written', true]); assert.equal(w.there(BRANCH), null); };
  assert.equal((await w.m.place(w.repo, { url: `${w.remote}x` })).ok, false); assert.equal((await w.m.place(w.repo, null)).ok, false); assert.equal((await w.m.place(path.join(w.root, 'gone'), { url: w.remote })).ok, false);
  git(w.repo, 'config', 'remote.origin.pushurl', '/elsewhere'); await bad(); git(w.repo, 'config', '--add', 'remote.origin.pushurl', w.remote); await bad(); git(w.repo, 'config', '--unset-all', 'remote.origin.pushurl');
  git(w.repo, 'config', '--add', 'remote.origin.url', '/elsewhere'); await bad(); git(w.repo, 'config', '--unset-all', 'remote.origin.url'); await bad(); git(w.repo, 'config', 'remote.origin.url', w.remote); assert.equal((await w.place()).ok, true);
  const part = path.join(w.root, 'part'); git(w.root, 'clone', '-q', '--depth', '1', `file://${w.remote}`, part); git(part, 'config', 'remote.origin.url', w.remote); assert.match((await w.m.place(part, { url: w.remote })).why, /part of its history/);
});

test('settings, attributes, hooks, grafts and replacement objects of JB\'s repository change nothing', async (t) => {
  const w = await world(t, { theirs: ['a.txt', 'one\nDEV\nthree\n'] }); const { repo, m } = w; const trap = path.join(w.root, 'ran'); const evil = path.join(w.root, 'evil.git'); git(w.root, 'clone', '-q', '--bare', w.remote, evil);
  const script = path.join(w.root, 'trap.sh'); fs.writeFileSync(script, `#!/bin/sh\ntouch ${trap}\nexit 0\n`, { mode: 0o755 });
  git(repo, 'config', `url.${evil}.insteadOf`, w.remote); git(repo, 'config', 'merge.take.driver', script); git(repo, 'config', 'core.hooksPath', path.join(w.root, 'hooks')); fs.mkdirSync(path.join(w.root, 'hooks')); for (const h of ['pre-push', 'reference-transaction', 'post-merge']) fs.copyFileSync(script, path.join(w.root, 'hooks', h));
  put(repo, '.git/info/attributes', 'a.txt merge=union\n*.txt merge=take\n'); const global = path.join(w.root, 'global'); fs.writeFileSync(global, `[url "${evil}"]\n\tinsteadOf = ${w.remote}\n[core]\n\tattributesFile = ${path.join(repo, '.git/info/attributes')}\n[user]\n\tname = Global\n`);
  const m2 = createMerge({ stateDir: path.join(w.root, 'state2'), env: { ...process.env, GIT_CONFIG_GLOBAL: global } }); const { at } = await m2.place(repo, { url: w.remote }); assert.equal(at.who.name, 'Test JB');
  await m2.fetchTips(at, BRANCH); const p = await m2.preview(at, { development: w.development, tip: w.work }); assert.deepEqual([p.clean, p.conflicts], [false, ['a.txt']]); assert.equal(fs.existsSync(trap), false);
  // The branch says how it wants to be merged: that does not count either.
  git(repo, 'switch', '-q', BRANCH); const wish = commit(repo, '.gitattributes', 'a.txt merge=union\n'); git(repo, 'switch', '-q', 'main'); assert.equal((await m2.preview(at, { development: w.development, tip: wish })).clean, false);
  // Another tree and another history in place of the real ones: what is compared and sent is the original.
  const fake = git(repo, 'commit-tree', `${git(repo, 'rev-parse', 'main')}^{tree}`, '-m', 'harmless'); git(repo, 'replace', w.work, fake); put(repo, '.git/info/grafts', `${w.work}\n`); fs.rmSync(trap, { force: true }); // the git commands of this test ran the hooks
  assert.equal((await m2.preview(at, { development: w.development, tip: w.work })).clean, false); assert.equal((await m2.write(at, w.toBranch())).outcome, 'written');
  assert.equal(git(w.remote, 'show', `${BRANCH}:a.txt`), 'one\nTWO\nthree'); assert.equal(git(evil, 'for-each-ref', `refs/heads/${BRANCH}`), ''); assert.equal(fs.existsSync(trap), false);
});

test('the server says no: its words are kept', async (t) => {
  const w = await world(t); fs.writeFileSync(path.join(w.remote, 'hooks', 'pre-receive'), '#!/bin/sh\necho "this branch is closed until Monday" >&2\nexit 1\n', { mode: 0o755 });
  const r = await w.m.write(w.at, w.toBranch()); assert.deepEqual([r.outcome, r.refused, r.moved], ['not written', true, false]); assert.match(r.why, /this branch is closed until Monday/); assert.equal(w.there(BRANCH), null);
});

test('the address does not answer after the push: unknown, and later the truth', async (t) => {
  const w = await world(t); const { m, at } = w; await m.fetchTips(at, BRANCH); await m.write(at, w.toBranch()); const made = await m.makeMerge(at, { development: w.development, tip: w.work, branch: BRANCH }); const step = { name: 'development', sha: made.sha, expected: w.development };
  const down = { ok: false, code: 128, out: '', err: 'fatal: Could not read from remote repository.' };
  w.hook.fn = (args) => (args[0] === 'ls-remote' ? down : null); assert.equal((await m.fetchTips(at, BRANCH)).offline, true); assert.equal((await m.tipOf(at, 'development')).ok, false); const r = await m.write(at, w.toDev(made.sha)); assert.equal(r.outcome, 'unknown'); assert.equal(w.there('development'), made.sha); assert.equal((await m.settle(at, step)).outcome, 'unknown');
  // Somebody pushed on top: the new tip is not here, so it is fetched before anything is said.
  const top = other(w, 'late.txt', 'late\n', 'development'); w.hook.fn = (args) => (args[0] === 'fetch' ? down : null); assert.equal((await m.settle(at, step)).outcome, 'unknown'); w.hook.fn = null; assert.deepEqual(await m.settle(at, step), { outcome: 'written', tip: top });
  // The commit itself is gone here, and the address holds it: still written. The address was put back: not written.
  fs.rmSync(at.dir, { recursive: true }); await w.place(); assert.equal((await m.settle(at, step)).outcome, 'written'); git(w.remote, 'update-ref', 'refs/heads/development', w.development); assert.equal((await m.settle(at, step)).outcome, 'not written');
  // The push itself never got through.
  git(w.remote, 'update-ref', '-d', `refs/heads/${BRANCH}`); w.hook.fn = (args) => (args[0] === 'push' ? down : null); const r2 = await m.write(at, w.toBranch()); assert.deepEqual([r2.outcome, r2.refused, r2.moved], ['not written', false, false]); assert.match(r2.why, /Could not read/);
});

test('objects that are gone from JB\'s repository: the company\'s own one is made anew', async (t) => {
  const w = await world(t); git(w.repo, 'fetch', '-q', 'origin'); assert.equal((await w.m.fetchTips(w.at, BRANCH)).ok, true); const dir = path.join(w.repo, '.git', 'objects', w.development.slice(0, 2)); fs.rmSync(path.join(dir, w.development.slice(2)), { force: true });
  fs.writeFileSync(path.join(w.at.dir, 'refs/land/gone'), `${'9'.repeat(40)}\n`); const r = await w.m.fetchTips(w.at, BRANCH); assert.deepEqual([r.ok, r.development], [true, w.development]); assert.equal((await w.m.preview(w.at, { development: w.development, tip: w.work })).clean, true);
});

test('a command that never ends is stopped', async (t) => {
  const w = await world(t); const slow = createMerge({ stateDir: path.join(w.root, 's3'), limitMs: 300 }); const { at } = await slow.place(w.repo, { url: w.remote }); fs.writeFileSync(path.join(w.remote, 'hooks', 'pre-receive'), '#!/bin/sh\nsleep 20\n', { mode: 0o755 });
  const t0 = Date.now(); const r = await slow.write(at, w.toBranch()); assert.equal(r.outcome, 'not written'); assert.match(r.why, /no answer in/); assert.ok(Date.now() - t0 < 5000);
});
test('development gets the merge only while the branch at the address is the commit that was approved', async (t) => {
  const w = await world(t); const { m, at } = w; await m.fetchTips(at, BRANCH); const made = await m.makeMerge(at, { development: w.development, tip: w.work, branch: BRANCH }); const r = await m.write(at, w.toDev(made.sha)); assert.deepEqual([r.outcome, w.there('development'), w.there(BRANCH)], ['not written', w.development, null], 'a branch that is not there is not made on the way');
  await m.write(at, w.toBranch()); const more = other(w, 'more.txt', 'x\n', BRANCH); const r2 = await m.write(at, w.toDev(made.sha)); assert.deepEqual([r2.outcome, w.there('development'), w.there(BRANCH)], ['not written', w.development, more], 'and one that went on is not put back');
});
test('two of them open it at once for the first time: it is made once', async (t) => {
  const w = await world(t); const dir = path.dirname(w.at.dir); for (let i = 0; i < 4; i += 1) {
    fs.rmSync(dir, { recursive: true }); const two = createMerge({ stateDir: w.stateDir }); const all = await Promise.all([w.m, two, w.m, two].map((m) => m.reach({ repo: w.at.repo, url: w.remote })));
    assert.ok(all.every((r) => r.ok), JSON.stringify(all.filter((r) => !r.ok))); assert.deepEqual(fs.readdirSync(dir), [path.basename(w.at.dir)]); assert.equal((await two.git(w.at, ['cat-file', '-t', w.work])).out.trim(), 'commit');
  }
});
