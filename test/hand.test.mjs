import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handSessions, transcriptOf } from '../src/hand.mjs';
import { officesOf } from '../src/offices.mjs';

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'company-hand-')); dirs.push(d); return d; };
const now = 1_800_000_000_000;

// A made-up /proc: each process is a folder with comm, cmdline, environ, stat and a cwd link.
function proc(entries) {
  const root = tmp();
  for (const [pid, p] of Object.entries(entries)) {
    const d = path.join(root, pid); fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'comm'), `${p.comm}\n`); fs.writeFileSync(path.join(d, 'cmdline'), `${(p.argv ?? [p.comm]).join('\0')}\0`);
    fs.writeFileSync(path.join(d, 'environ'), `${Object.entries({ PATH: '/usr/bin', ...p.env }).map(([k, v]) => `${k}=${v}`).join('\0')}\0`);
    fs.writeFileSync(path.join(d, 'stat'), `${pid} (${p.comm}) S ${p.parent ?? 1} 0 0`);
    if (p.cwd !== null) fs.symlinkSync(p.cwd ?? '/home/jb/Documents/Github/app', path.join(d, 'cwd'));
  }
  fs.mkdirSync(path.join(root, 'self')); fs.writeFileSync(path.join(root, 'meminfo'), 'x');
  return root;
}
const fake = proc({ 10: { comm: 'claude', argv: ['claude', '--resume', 'abc'] }, 20: { comm: 'codex', argv: ['codex', '--no-daemon'] }, 30: { comm: 'claude', env: { COMPANY_ATTEMPT: 'att-1' } }, 40: { comm: 'bash' }, 50: { comm: 'node', argv: ['node', '/x/claude-helper.js'] } });

test('finds Claude and Codex, skips the company\'s own runs', () => { const s = handSessions({ procRoot: fake, now, transcriptOf: () => now - 5000 }); assert.deepEqual(s.map((x) => [x.pid, x.kind, x.working]), [[10, 'claude', true], [20, 'codex', true]]); }); // pid 30 has COMPANY_ATTEMPT
test('a quiet transcript means not working', () => { assert.equal(handSessions({ procRoot: fake, now, transcriptOf: () => now - 90000 })[0].working, false); assert.equal(handSessions({ procRoot: fake, now, transcriptOf: () => null })[0].working, false); assert.equal(handSessions({ procRoot: fake, now, transcriptOf: () => { throw new Error('gone'); } })[0].working, false); });
test('a process that vanishes mid-read is skipped', () => { const root = proc({ 10: { comm: 'claude' }, 11: { comm: 'claude', cwd: null } }); fs.rmSync(path.join(root, '10', 'environ')); assert.deepEqual(handSessions({ procRoot: root, now, transcriptOf: () => now }), []); });
test('a helper a session started for itself is not a second session', () => { const root = proc({ 10: { comm: 'claude' }, 11: { comm: 'claude', parent: 10 }, 12: { comm: 'codex', parent: 10 } }); assert.deepEqual(handSessions({ procRoot: root, now, transcriptOf: () => now }).map((x) => x.pid), [10, 12]); });
test('a program run through a wrapper is still seen by its name', () => { const root = proc({ 10: { comm: 'MainThread', argv: ['/home/jb/.local/bin/claude'] } }); assert.equal(handSessions({ procRoot: root, now, transcriptOf: () => now })[0].kind, 'claude'); });
test('a proc folder that is not there gives nothing', () => assert.deepEqual(handSessions({ procRoot: '/nowhere/at/all' }), []));
test('the office and the repo office come from where the session works', () => {
  const home = '/home/jb'; const offices = officesOf({}, { repos: [{ name: 'app', path: '/srv/app', worktreeDir: '/home/jb/.herdr/worktrees/app', office: 'browns' }] }, home);
  const at = (cwd, o = offices) => { const [s] = handSessions({ procRoot: proc({ 10: { comm: 'claude', cwd } }), now, home, offices: o, transcriptOf: () => now }); return [s.office, s.repo]; };
  assert.deepEqual(at('/home/jb/Documents/Github/other/src'), ['browns', null]); assert.deepEqual(at('/home/jb/Documents/cbs/my-company'), ['cbs', null]);
  assert.deepEqual(at('/srv/app'), ['browns', 'browns/app']); assert.deepEqual(at('/home/jb/.herdr/worktrees/app/oe-1'), ['browns', 'browns/app']);
  assert.deepEqual(at('/home/jb'), [null, null]); assert.deepEqual(at('/home/jb/Documents/cbsx'), [null, null]); assert.deepEqual(at('/srv/app-other'), [null, null]);
  const s = handSessions({ procRoot: proc({ 10: { comm: 'claude', cwd: '/home/jb/Documents/cbs/x' } }), now, home, transcriptOf: () => now }); assert.deepEqual([s[0].office, s[0].repo, s[0].cwd], ['cbs', null, '/home/jb/Documents/cbs/x']); // with no offices given: the two built-in companies
});
test('a Claude session\'s transcript is the one it resumed, or the newest of its folder', () => {
  const home = tmp(); const cwd = '/work/my.app'; const dir = path.join(home, '.claude', 'projects', '-work-my-app'); fs.mkdirSync(dir, { recursive: true }); const id = '11111111-2222-3333-4444-555555555555';
  const put = (name, secs) => { fs.writeFileSync(path.join(dir, name), '{}'); fs.utimesSync(path.join(dir, name), secs, secs); };
  put(`${id}.jsonl`, 1000); put('other.jsonl', 2000); put('notes.txt', 3000);
  assert.equal(transcriptOf({ pid: 1, kind: 'claude', cwd, argv: ['claude', '--resume', id], home }), 1000_000);
  assert.equal(transcriptOf({ pid: 1, kind: 'claude', cwd, argv: ['claude'], home }), 2000_000);
  assert.equal(transcriptOf({ pid: 1, kind: 'claude', cwd, argv: ['claude', '--resume', '../../etc'], home }), 2000_000);
  assert.equal(transcriptOf({ pid: 1, kind: 'claude', cwd: '/nowhere', argv: ['claude'], home }), null);
});
test('a Codex session\'s transcript is the file it holds open', () => {
  const root = proc({ 20: { comm: 'codex' } }); const fds = path.join(root, '20', 'fd'); fs.mkdirSync(fds); const t = path.join(tmp(), 'rollout-x.jsonl'); fs.writeFileSync(t, '{}'); fs.utimesSync(t, 5000, 5000);
  fs.symlinkSync(t, path.join(fds, '7')); fs.symlinkSync('/dev/null', path.join(fds, '0')); fs.symlinkSync('/gone/file.jsonl', path.join(fds, '8'));
  assert.equal(transcriptOf({ pid: 20, kind: 'codex', cwd: '/x', argv: ['codex'], procRoot: root }), 5000_000); assert.equal(transcriptOf({ pid: 21, kind: 'codex', cwd: '/x', argv: ['codex'], procRoot: root }), null);
});
