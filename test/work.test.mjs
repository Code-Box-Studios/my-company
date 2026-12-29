import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { git, tempRepo } from './helpers/repo.mjs';
import { createMerge } from '../src/merge.mjs';
import { createWork, isPrivate } from '../src/work.mjs';

const BRANCH = 'OE-1/made-up'; const KEY = `ghp_${'a1B2'.repeat(6)}`; // a made-up key, put together so no scanner takes it for a real one
const put = (dir, name, text) => { fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }); fs.writeFileSync(path.join(dir, name), text); };
const commit = (dir, files, msg = 'a change') => { for (const [n, text] of Object.entries(files)) if (text === null) fs.rmSync(path.join(dir, n)); else put(dir, n, text); git(dir, 'add', '-A', '-f'); git(dir, 'commit', '-q', '-m', msg); return git(dir, 'rev-parse', 'HEAD'); };
const PKG = JSON.stringify({ dependencies: { '@made-up/ui': '^1.0.0', left: '1' } }, null, 2);

// main at the address, development one commit further. on(fn): works on the ticket's branch in JB's checkout.
async function world(t, { files = {} } = {}) {
  const w = tempRepo({ 'a.txt': 'one\ntwo\nthree\n', 'package.json': PKG, ...files }); const { repo, remote, root } = w; t.after(w.remove); const base = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'switch', '-q', '-c', 'development'); commit(repo, { 'dev.txt': 'dev\n' }, 'on development'); git(repo, 'push', '-q', 'origin', 'development'); git(repo, 'switch', '-q', '-c', BRANCH, 'main');
  const m = createMerge({ stateDir: path.join(root, 'state') }); const { at } = await m.place(repo, { url: remote }); const work = createWork(m); const tipNow = () => git(repo, 'rev-parse', BRANCH);
  const facts = async (more = {}) => { const f = await m.fetchTips(at, BRANCH); assert.equal(f.ok, true, f.why); return { base, against: f.development, tip: tipNow(), trunk: f.trunk, ...more }; };
  return { ...w, m, at, work, base, facts, tipNow, problems: async (more) => work.problems(at, await facts(more)), gain: async (more) => work.gainOf(at, await facts(more)), own: async (more) => work.ownLine(at, await facts(more)) };
}

test('names, counts and order of what development gets', async (t) => {
  const odd = 'odd "name"\nwith é.txt'; const w = await world(t, { files: { 'gone.txt': 'x\ny\n', 'old name.txt': 'a\nb\nc\nd\ne\n', 'pic.bin': 'a\0b' } });
  const c1 = commit(w.repo, { 'a.txt': 'one\nTWO\nthree\nfour\n', 'gone.txt': null, [odd]: 'new\n', 'pic.bin': 'a\0c\0' }, 'first'); git(w.repo, 'mv', 'old name.txt', 'new name.txt'); const c2 = commit(w.repo, {}, 'second');
  const g = await w.gain(); const by = Object.fromEntries(g.files.map((f) => [f.name, f])); assert.deepEqual(Object.keys(by).sort(), [odd, 'a.txt', 'gone.txt', 'new name.txt', 'pic.bin'].sort()); assert.ok(g.files.every((f) => f.own)); assert.equal(g.more, 0);
  assert.deepEqual([by['a.txt'].added, by['a.txt'].removed, by['gone.txt'].removed, by[odd].added, by['pic.bin'].binary, by['new name.txt'].from], [2, 1, 2, 1, true, 'old name.txt']); assert.deepEqual([g.added, g.removed], [3, 3]);
  assert.deepEqual(await w.own(), [c2, c1]); assert.deepEqual((await w.work.commitsOf(w.at, [c2, c1])).map((c) => c.subject), ['second', 'first']); assert.deepEqual(await w.problems(), []);
  const f = await w.facts(); const d = await w.work.diffOf(w.at, { ...f, file: odd }); assert.match(d.text, /^\+new$/m); assert.equal(d.clipped, false); assert.equal((await w.work.diffOf(w.at, { ...f, file: '*' })).text, '', 'a name is a name and no pattern');
  const r = await w.work.diffOf(w.at, { ...f, file: 'new name.txt', from: 'old name.txt' }); assert.match(r.text, /^rename from old name\.txt$/m); assert.doesNotMatch(r.text, /^\+a$/m);
  commit(w.repo, { 'long.txt': 'é long line\n'.repeat(9000) }); const l = await w.work.diffOf(w.at, { ...(await w.facts()), file: 'long.txt' }); assert.equal(l.clipped, true); assert.ok(Buffer.byteLength(l.text) <= 60 * 1024); assert.ok(!l.text.includes('\uFFFD'));
});

test('private files and keys, in every commit and not only in the last', async (t) => {
  for (const n of ['.env', 'a/.env.local', '.envrc', '.env-production', '.ENV', '.npmrc', 'x.pem', 'k/My.KEY', 'id_ed25519', 'keys/id_ed25519_work', 'id_rsa-old', 'id_rsa.pub', 'id_rsa.bak', 'id_ed25519.backup', 'id_rsa.old.1', 'id_rsa~', 'id_rsa.txt', 'id_token.json', 'x.pem.backup', 'server.key.old', 'x.pem~', '.npmrc.bak', '.claude/settings.local.json', 'x/.superpowers/plan.md']) assert.equal(isPrivate(n), true, n); for (const n of ['.env.example', 'src/env.ts', 'keyboard.ts', 'id_card.tsx', 'id_card.test.tsx', 'id_card.test.tsx.snap', 'id_photo.png', 'src/query.key.ts', 'keyframes.css', '.claude/settings.json', 'monkey.md']) assert.equal(isPrivate(n), false, n);
  const w = await world(t); const c = commit(w.repo, { '.env': 'NAME=secret-value\n', 'ok.txt': `const k = "${KEY}"\n` }); commit(w.repo, { '.env': null, 'ok.txt': '++ fine\npassword: not a key\n' });
  const p = await w.problems(); assert.equal(p.length, 2, p.join('\n')); assert.match(p[0], new RegExp(`Commit ${c.slice(0, 7)} holds \\.env,`)); assert.match(p[1], new RegExp(`Commit ${c.slice(0, 7)} .*ok\\.txt`)); assert.ok(!p.join('').includes('secret-value') && !p.join('').includes(KEY));
});
test('taking a private file away is no problem', async (t) => { const w = await world(t, { files: { '.npmrc': 'x\n' } }); commit(w.repo, { '.npmrc': null }); assert.deepEqual(await w.problems(), []); });
test('an added line that looks like a heading of a diff is still read', async (t) => { const w = await world(t); commit(w.repo, { 'n.txt': `++ b/x ${KEY}\n` }); assert.match((await w.problems()).join(), /n\.txt/); });

test('commits that are not the ticket\'s hold it', async (t) => {
  const w = await world(t); git(w.repo, 'switch', '-q', '-c', 'OE-9/other', 'main'); commit(w.repo, { 'other.txt': 'o\n' }, 'work of another ticket'); git(w.repo, 'switch', '-q', BRANCH); const mine = commit(w.repo, { 'a.txt': 'mine\n' }, 'mine');
  git(w.repo, 'merge', '-q', '--no-edit', 'OE-9/other'); assert.match((await w.problems()).join(), /1 commit that came in from elsewhere: "work of another ticket"/); assert.equal((await w.own()).length, 2); assert.ok((await w.own()).includes(mine));
  // That the address has the other branch now is no reason to be silent about it: it can be gone in the moment of the write.
  git(w.repo, 'push', '-q', 'origin', 'OE-9/other'); assert.match((await w.problems()).join(), /came in from elsewhere/); git(w.repo, 'fetch', '-q', 'origin'); git(w.remote, 'update-ref', '-d', 'refs/heads/OE-9/other'); assert.match((await w.problems()).join(), /came in from elsewhere/);
});
test('a branch that began on another ticket\'s branch', async (t) => { const w = await world(t); commit(w.repo, { 'x.txt': 'x\n' }, 'below'); const base = w.tipNow(); commit(w.repo, { 'a.txt': 'mine\n' }); assert.match((await w.problems({ base })).join(), /1 commit that came in from elsewhere: "below"/); });
test('main merged into the branch is no problem, and what the merge itself adds is looked at', async (t) => {
  const w = await world(t); commit(w.repo, { 'a.txt': 'mine\n' }); git(w.repo, 'switch', '-q', 'main'); commit(w.repo, { 'm.txt': 'm\n', '.npmrc': 'known at the address\n' }, 'on main'); git(w.repo, 'push', '-q', 'origin', 'main'); git(w.repo, 'switch', '-q', BRANCH); git(w.repo, 'merge', '-q', '--no-edit', 'main');
  assert.deepEqual(await w.problems(), []); const g = await w.gain(); assert.equal(g.more, 1); assert.deepEqual(g.files.map((f) => [f.name, f.own]), [['a.txt', true], ['.npmrc', false], ['m.txt', false]]);
  put(w.repo, 'id_rsa', 'x\n'); put(w.repo, 'm.txt', `m\n${KEY}\n`); git(w.repo, 'add', '-A'); git(w.repo, 'commit', '-q', '--amend', '--no-edit'); const p = (await w.problems()).join('\n'); assert.match(p, /id_rsa/); assert.match(p, /into m\.txt/);
});
test('a commit at the address only through a branch of somebody: shown and looked at all the same', async (t) => {
  const w = await world(t); const c = commit(w.repo, { '.env': 'x\n' }); git(w.repo, 'push', '-q', 'origin', `${BRANCH}:refs/heads/temp`); assert.deepEqual(await w.own(), [c]); assert.match((await w.problems()).join(), /\.env/);
});
test('no base, or a base the branch no longer has', async (t) => { const w = await world(t); commit(w.repo, { 'a.txt': 'mine\n' }); assert.match((await w.problems({ base: null })).join(), /no longer starts/); assert.match((await w.problems({ base: git(w.remote, 'rev-parse', 'development') })).join(), /no longer starts/); });

test('dependencies are judged by what development would get', async (t) => {
  const w = await world(t); const lock = { 'pnpm-lock.yaml': 'lock: 2\n' };
  // main goes ahead with a new lockfile, and the ticket leaves main there.
  git(w.repo, 'switch', '-q', 'main'); commit(w.repo, lock, 'lock on main'); git(w.repo, 'push', '-q', 'origin', 'main'); git(w.repo, 'switch', '-q', '-C', BRANCH, 'main'); const base = w.tipNow(); const mine = commit(w.repo, { 'a.txt': 'mine\n' });
  assert.match((await w.problems({ base })).join(), /changes dependencies \(pnpm-lock\.yaml\)/); assert.deepEqual(await w.own({ base }), [mine]); assert.equal((await w.gain({ base })).more, 1);
  git(w.repo, 'switch', '-q', 'development'); commit(w.repo, lock, 'the same lock on development'); git(w.repo, 'push', '-q', 'origin', 'development'); git(w.repo, 'switch', '-q', BRANCH); assert.deepEqual(await w.problems({ base }), []);
});
test('a package that comes from a folder on this PC, whichever side brought it', async (t) => {
  const link = PKG.replace('^1.0.0', 'link:../ui'); const published = ['@made-up/ui']; const w = await world(t); commit(w.repo, { 'a.txt': 'mine\n' }); assert.deepEqual(await w.problems({ published }), []);
  git(w.repo, 'switch', '-q', 'development'); commit(w.repo, { 'package.json': link }); git(w.repo, 'push', '-q', 'origin', 'development'); git(w.repo, 'switch', '-q', BRANCH); assert.match((await w.problems({ published })).join(), /package\.json takes @made-up\/ui from a folder on this PC \(link:\)/); assert.deepEqual(await w.problems(), []);
});
test('a package of the repository\'s own workspace is read like the one at its top', async (t) => {
  const file = 'packages/made-up/package.json'; const published = ['@made-up/ui']; const w = await world(t, { files: { [file]: PKG, 'node_modules/x/package.json': '{ "@made-up/ui": "link:x" }' } }); commit(w.repo, { 'a.txt': 'mine\n' }); assert.deepEqual(await w.problems({ published }), []);
  commit(w.repo, { [file]: PKG.replace('^1.0.0', 'link:../local') }); const p = (await w.problems({ published })).join('\n'); assert.match(p, /changes dependencies \(packages\/made-up\/package\.json\)/); assert.match(p, /packages\/made-up\/package\.json takes @made-up\/ui from a folder on this PC \(link:\)/);
});
test('development has some of the commits already: all are the ticket\'s, only the rest is new', async (t) => {
  const w = await world(t); const c1 = commit(w.repo, { 'one.txt': '1\n' }); git(w.repo, 'switch', '-q', 'development'); git(w.repo, 'merge', '-q', '--no-edit', BRANCH); git(w.repo, 'push', '-q', 'origin', 'development'); git(w.repo, 'switch', '-q', BRANCH); const c2 = commit(w.repo, { 'two.txt': '2\n' });
  assert.deepEqual(await w.own(), [c2, c1]); const g = await w.gain(); assert.deepEqual([g.files.map((f) => f.name), g.more], [['two.txt'], 0]);
});
test('a write sends what was shown, and the merge commit only to development', async (t) => {
  const w = await world(t); const c = commit(w.repo, { 'a.txt': 'mine\n' }); const f = await w.facts(); const approved = { commits: [c], against: f.against, trunk: f.trunk }; const extra = (name, sha, ap = approved) => w.work.extraOf(w.at, { name, branch: BRANCH, sha, expected: f.against, approved: ap });
  const { sha } = await w.m.makeMerge(w.at, { development: f.against, tip: c, branch: BRANCH }); assert.deepEqual([await extra(BRANCH, c), await extra('development', sha)], [[], []]); assert.deepEqual(await extra(BRANCH, sha), [sha]); assert.deepEqual(await extra('development', sha, { ...approved, commits: [] }), [c]);
  // Development went on since the card: what it got meanwhile is not something this write sends.
  git(w.repo, 'switch', '-q', '--detach', f.against); const later = commit(w.repo, { 'more.txt': 'm\n' }); git(w.repo, 'push', '-q', 'origin', 'HEAD:development'); git(w.repo, 'switch', '-q', BRANCH); await w.facts(); const two = await w.m.makeMerge(w.at, { development: later, tip: c, branch: BRANCH }); assert.deepEqual(await w.work.extraOf(w.at, { name: 'development', branch: BRANCH, sha: two.sha, expected: later, approved }), []); assert.deepEqual(await extra('development', two.sha), [later]);
});
test('what the branch at the address had before is not known to JB by that alone', async (t) => {
  const w = await world(t); const c1 = commit(w.repo, { 'one.txt': '1\n' }); git(w.repo, 'push', '-q', 'origin', BRANCH); const c2 = commit(w.repo, { 'two.txt': '2\n' }); const f = await w.facts(); assert.equal(await w.work.extraOf(w.at, { name: BRANCH, branch: BRANCH, sha: c2, expected: c1, approved: { commits: [c2], against: f.against, trunk: f.trunk } }).then((x) => x.join()), c1);
});
test('a textconv and an external diff of the repository run nothing', async (t) => {
  const w = await world(t, { files: { '.gitattributes': '*.txt diff=trap\n' } }); const ran = path.join(w.root, 'ran'); const s = path.join(w.root, 't.sh'); fs.writeFileSync(s, `#!/bin/sh\ntouch ${ran}\ncat "$1"\n`, { mode: 0o755 }); commit(w.repo, { 'a.txt': 'mine\n' }); git(w.repo, 'config', 'diff.trap.textconv', s); git(w.repo, 'config', 'diff.external', s);
  await w.problems(); await w.gain(); await w.work.diffOf(w.at, { ...(await w.facts()), file: 'a.txt' }); assert.equal(fs.existsSync(ran), false);
});
