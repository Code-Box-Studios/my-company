import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPulls, slugOf } from '../src/pulls.mjs';
import { fakeGh } from './helpers/fake-gh.mjs';

const A = 'a'.repeat(40); const B = 'b'.repeat(40); const SLUG = 'made-up/office-app'; const at = { slug: SLUG, as: 'made-up-account' };
const dirs = []; test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const made = (state = {}, o = {}) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-gh-')); dirs.push(dir); const f = fakeGh(dir, { branches: { 'AA-1/list': A }, ...state }); return { f, pulls: createPulls({ gh: f.gh, ...o }) }; };
const ask = { branch: 'AA-1/list', tip: A, title: 'AA-1: feat(list): show the list', body: '## What does this PR do?\n\nIt shows the list.\n', labels: ['bug', 'new feature'] };
const pull = (more = {}) => ({ number: 7, url: `https://github.com/${SLUG}/pull/7`, state: 'OPEN', headRefName: 'AA-1/list', headRefOid: A, baseRefName: 'main', isCrossRepository: false, ...more });
const creates = (f) => f.calls().filter((c) => c.args[1] === 'create');

test('the name of a repository on GitHub comes from its address, and only from that form', () => {
  assert.equal(slugOf('git@github-o2ht:o2healthtech/oxygenrx-frontend.git'), 'o2healthtech/oxygenrx-frontend'); assert.equal(slugOf('git@github.com:made-up/app'), 'made-up/app');
  for (const bad of ['https://github.com/a/b.git', 'git@github.com:a/b/c.git', 'git@github.com:a', '/tmp/a.git', 'git@github.com:-a/b', 'git@github.com:a/..', '', null]) assert.equal(slugOf(bad), null, String(bad));
});
test('a pull request is opened with exactly these words, into main, for JB', async () => {
  const { f, pulls } = made(); const r = await pulls.open(at, ask); assert.deepEqual(r, { ok: true, pull: { number: 1, url: `https://github.com/${SLUG}/pull/1`, state: 'OPEN', head: A } });
  const [c] = creates(f); const file = c.args[c.args.indexOf('--body-file') + 1]; assert.deepEqual(c.args, ['pr', 'create', '--repo', SLUG, '--base', 'main', '--head', 'AA-1/list', '--title', ask.title, '--body-file', file, '--assignee', '@me', '--label', 'bug', '--label', 'new feature']);
  assert.equal(c.body, ask.body); assert.equal(c.mode, '600'); assert.equal(fs.existsSync(file), false); assert.equal(fs.existsSync(path.dirname(file)), false); assert.equal(c.cwd, fs.realpathSync(os.tmpdir()));
});
test('one that is open at this commit is taken, and one that was merged at it; at another commit it says so; none is created', async () => {
  for (const state of ['OPEN', 'MERGED']) { const { f, pulls } = made({ pulls: [pull({ state })] }); const r = await pulls.open(at, ask); assert.equal(r.ok, true); assert.equal(r.pull.number, 7); assert.equal(r.pull.state, state); assert.equal(creates(f).length, 0); }
  const { f, pulls } = made({ pulls: [pull({ headRefOid: B })] }); const r = await pulls.open(at, ask); assert.equal(r.ok, false); assert.equal(r.moved, true); assert.equal(r.pull.number, 7); assert.equal(r.pull.head, B); assert.match(r.why, /another commit/); assert.equal(creates(f).length, 0);
});
test('the branch moved while it was opened: that is told, with the pull request', async () => {
  const { f, pulls } = made({ create: { moveTo: B } }); const r = await pulls.open(at, ask); assert.equal(r.ok, false); assert.equal(r.moved, true); assert.equal(r.pull.number, 1); assert.equal(r.pull.head, B); assert.equal(creates(f).length, 1);
});
test('a branch that is no ticket\'s is refused before anything is asked', async () => {
  for (const branch of ['main', 'development', 'qa', 'production-x', 'release/1', '-x', 'a..b', '', null]) { const { f, pulls } = made(); const r = await pulls.open(at, { ...ask, branch }); assert.equal(r.ok, false); assert.equal(r.refused, true); assert.deepEqual(f.calls(), [], String(branch)); }
  const { f, pulls } = made(); assert.equal((await pulls.open(at, { ...ask, tip: 'abc' })).refused, true); assert.deepEqual(f.calls(), []);
});
test('a call that failed or was cut off, and the pull request is there: it is that one', async () => {
  const a = made({ create: { code: 1, err: 'HTTP 502: Bad Gateway' } }); assert.equal((await a.pulls.open(at, ask)).ok, true);
  const b = made({ create: { hang: true } }, { limitMs: 1500 }); const t = Date.now(); assert.equal((await b.pulls.open(at, ask)).ok, true); assert.ok(Date.now() - t < 6000);
});
test('what GitHub refuses is told from what is worth another try', async () => {
  const why = async (err) => { const { pulls } = made({ create: { only: 'say', code: 1, err } }); const r = await pulls.open(at, ask); assert.equal(r.ok, false); assert.equal(r.moved, undefined); return [Boolean(r.refused), r.why]; };
  for (const err of ['HTTP 422: Validation Failed', 'HTTP 403: Resource not accessible', 'pull request create failed: GraphQL: No commits between main and AA-1/list (createPullRequest)', "could not add label: 'x' not found"]) { const [refused, said] = await why(err); assert.equal(refused, true, err); assert.ok(said.includes(err.slice(0, 20)), said); }
  for (const err of ['HTTP 502: Bad Gateway', 'HTTP 429: too many', 'HTTP 408: timeout', 'HTTP 403: API rate limit exceeded', 'GraphQL: Something went wrong while executing your query', 'error connecting to api.github.com']) assert.equal((await why(err))[0], false, err);
});
test('one from a fork, or into another branch, is not this one', async () => {
  const { f, pulls } = made({ pulls: [pull({ isCrossRepository: true }), pull({ number: 8, baseRefName: 'development' })] }); assert.deepEqual(await pulls.find(at, 'AA-1/list'), { ok: true, pulls: [] }); assert.equal((await pulls.open(at, ask)).pull.number, 9); assert.equal(creates(f).length, 1);
  const list = f.calls().find((c) => c.args[1] === 'list').args; assert.equal(list[list.indexOf('--base') + 1], 'main'); assert.equal(list[list.indexOf('--state') + 1], 'all');
});
test('the token goes to gh in its environment, and into no word of ours', async () => {
  const { f, pulls } = made({ down: true }); const r = await pulls.labels(at); assert.equal(r.ok, false); assert.match(r.why, /error connecting/); assert.equal(r.why.includes('gho_madeUpToken123'), false);
  const [token, call] = f.calls(); assert.deepEqual(token.args, ['auth', 'token', '--user', 'made-up-account']); assert.equal(token.token, null); assert.equal(call.token, 'gho_madeUpToken123'); assert.ok(!call.args.join(' ').includes('gho_'));
  const own = (c) => c.env.filter((n) => !['PATH', 'HOME', 'GH_TOKEN', 'GH_PROMPT_DISABLED', 'NO_COLOR'].includes(n)); assert.deepEqual(own(call), []); assert.deepEqual(own(token).filter((n) => !['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'].includes(n)), []);
});
test('the labels are the ones of the repository, and an account that is signed out says so', async () => {
  const { f, pulls } = made({ labels: ['bug', 'a, b', 'new feature'] }); assert.deepEqual(await pulls.labels(at), { ok: true, names: ['bug', 'new feature'] });
  f.set({ signedOut: true }); const r = await pulls.labels(at); assert.equal(r.ok, false); assert.match(r.why, /made-up-account.*not signed in|not signed in.*made-up-account/); assert.equal(r.refused, undefined);
});
