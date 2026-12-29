// A view of the PC for code the company does not trust with its own rights: project install and check commands,
// and the whole of a TA/QA's run. Built with bubblewrap.
import fs from 'node:fs';
import os from 'node:os';
import { spawn } from 'node:child_process';

// Folders that are replaced by an empty one. Home holds JB's keys and logins; /run/user holds the session bus and
// the keyring's sockets; the rest are other people's files and plugged-in drives.
const HIDDEN = ['/tmp', '/var/tmp', '/run/user', '/run/media', '/mnt', '/media'];

// The folders a view empties, whether or not they are there: what lies in one is only seen through `ro` or `rw`.
export const hiddenDirs = (home = os.homedir()) => [home, ...HIDDEN];

export function sandboxArgs({ cwd, rw = [], ro = [], network = false }) {
  const args = ['--ro-bind', '/', '/', '--dev', '/dev', '--unshare-pid', '--proc', '/proc', '--die-with-parent'];
  for (const dir of [os.homedir(), ...HIDDEN.filter((d) => fs.existsSync(d))]) args.push('--tmpfs', dir);
  for (const p of ro) args.push('--ro-bind', p, p);
  for (const p of rw) args.push('--bind', p, p);
  args.push('--bind', cwd, cwd, '--chdir', cwd);
  if (!network) args.push('--unshare-net');
  return args;
}

// Runs argv inside the view. `env` is the whole environment of the command: nothing of the caller's is added.
// A read-only path that does not exist is left out; a writable one is made.
export function sandboxed(argv, { cwd, rw = [], ro = [], network = false, env = {}, onStart } = {}) {
  for (const p of rw) fs.mkdirSync(p, { recursive: true });
  const view = { cwd, rw, ro: ro.filter((p) => fs.existsSync(p)), network };
  return new Promise((resolve, reject) => {
    const child = spawn('bwrap', [...sandboxArgs(view), '--', ...argv], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', reject);
    child.on('close', (code, signal) => resolve({ code: code ?? 1, signal: signal ?? null, out }));
    if (onStart) onStart(child);
  });
}
