import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sandboxArgs, sandboxed } from '../src/sandbox.mjs';

test('the sandbox hides the home folder and gives back only what is named', () => {
  const a = sandboxArgs({ cwd: '/w', rw: ['/store'], ro: ['/tools'], network: false }).join(' ');
  for (const part of ['--ro-bind / /', `--tmpfs ${os.homedir()}`, '--tmpfs /tmp', '--tmpfs /run/user', '--unshare-pid', '--proc /proc', '--bind /w /w', '--bind /store /store', '--ro-bind /tools /tools', '--unshare-net', '--die-with-parent']) assert.ok(a.includes(part), part);
  assert.ok(a.indexOf('--tmpfs') < a.indexOf('--bind /w /w'));
});
test('network on leaves the network in', () => assert.ok(!sandboxArgs({ cwd: '/w', rw: [], ro: [], network: true }).includes('--unshare-net')));
test('the working folder is where the command starts', () => { const a = sandboxArgs({ cwd: '/w', rw: [], ro: [], network: true }); assert.equal(a[a.indexOf('--chdir') + 1], '/w'); });

// The real thing, on folders under the home folder (the view replaces /tmp, so a scratch folder there would not do).
const base = path.join(os.homedir(), '.local', 'state', 'my-company', 'test-scratch');
fs.mkdirSync(base, { recursive: true, mode: 0o700 });
const root = fs.mkdtempSync(path.join(base, 'sandbox-'));
const work = path.join(root, 'work'); const other = path.join(root, 'other'); const tools = path.join(root, 'tools');
for (const d of [work, other, tools]) fs.mkdirSync(d);
fs.writeFileSync(path.join(other, 'key'), 'made-up-key'); fs.writeFileSync(path.join(tools, 'note'), 'tool-note');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const sh = (script, extra = {}) => sandboxed(['sh', '-c', script], { cwd: work, rw: [], ro: [tools], network: false, env: { PATH: process.env.PATH, HOME: os.homedir(), MADE_UP: 'seen' }, ...extra });

test('a command in the view can write its own folder and read what was put back', async () => {
  const r = await sh(`echo hi > made.txt && cat ${tools}/note && echo "$MADE_UP"`);
  assert.equal(r.code, 0, r.out); assert.match(r.out, /tool-note/); assert.match(r.out, /seen/); assert.equal(fs.readFileSync(path.join(work, 'made.txt'), 'utf8'), 'hi\n');
});
test('it cannot read a folder that was not named, or the rest of the home folder', async () => {
  const r = await sh(`cat ${other}/key; ls -A ${os.homedir()} | head -5; ls ${os.homedir()}/.ssh 2>&1; true`);
  assert.ok(!r.out.includes('made-up-key'), r.out); assert.ok(!r.out.includes('.bashrc'));
});
test('it cannot write what was put back read-only, or anything outside', async () => {
  const r = await sh(`(echo x > ${tools}/w.txt) 2>&1; (echo x > /etc/company-test) 2>&1; true`);
  assert.ok(!fs.existsSync(path.join(tools, 'w.txt'))); assert.ok(!fs.existsSync('/etc/company-test'));
});
test('it has no network when the network is off', async () => {
  const r = await sh(`node -e "require('net').connect(9, '127.0.0.1').on('error', e => console.log('ERR', e.code)).on('connect', () => console.log('CONNECTED'))"; ip -o link 2>/dev/null | wc -l`);
  assert.ok(!r.out.includes('CONNECTED'), r.out);
});
test('it cannot see another process\'s environment', async () => {
  const { spawn } = await import('node:child_process'); const p = spawn('sleep', ['30'], { env: { PATH: process.env.PATH, MADE_UP_SECRET: 'made-up-secret-9' } });
  try { const r = await sh('grep -l made-up-secret-9 /proc/*/environ 2>/dev/null | wc -l'); assert.equal(r.out.trim(), '0'); } finally { p.kill(); }
});
test('a failing command gives its code and its output', async () => { const r = await sh('echo oops >&2; exit 3'); assert.equal(r.code, 3); assert.match(r.out, /oops/); });
test('the environment is the one handed in, nothing more', async () => { const r = await sandboxed(['sh', '-c', 'echo "[$SECRET_FROM_PARENT]"'], { cwd: work, rw: [], ro: [], network: false, env: { PATH: process.env.PATH } }); assert.match(r.out, /\[\]/); });
