// The box JB's screenshot tool runs in. The scenes file is code a bot wrote, so the box is a view of its own and not the
// PC read-only: programs, fonts, the tool, a browser, the packages, and the files of one commit straight from git. It has no
// home folder, no worktree, no settings file, no socket and no network. Everything it writes stays in memory, and the
// kernel holds what it may use of that. The pictures come out of it as a stream.
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { SCENE } from './pictures-box.mjs';
import { isPng } from './png.mjs';

const here = path.dirname(fileURLToPath(import.meta.url)); const INSIDE = path.join(here, 'pictures-box.mjs'); const ETC = path.join(here, 'box');
export const NODE = '/usr/bin/node'; const FILES = 2 * 1024 ** 3; const SHM = 512 * 1024 ** 2; const TASKS = 2000;
const STUCK = /^stuck-[A-Za-z0-9._-]{1,120}\.png$/; const BYTES = 20_000_000; const MOST = 24;

// files: how many bytes the box may write to its folder, which is in memory.
// env: made-up settings of the app, for a page that complains without them. No other name than VITE_… gets in.
export function boxArgs({ tool, browsers, modules, scenes, files = FILES, env = {} }) {
  const ro = (from, to = from) => ['--ro-bind', from, to]; const maybe = (p) => ['--ro-bind-try', p, p];
  return ['--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
    ...ro('/usr'), '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib64', '/lib64', '--symlink', 'usr/sbin', '/sbin',
    ...ro('/etc/fonts'), ...ro('/etc/ld.so.cache'), ...maybe('/etc/alternatives'), ...maybe('/etc/localtime'), ...maybe('/var/cache/fontconfig'), ...ro(path.join(ETC, 'hosts'), '/etc/hosts'), ...ro(path.join(ETC, 'nsswitch.conf'), '/etc/nsswitch.conf'),
    '--proc', '/proc', '--dev', '/dev', '--size', String(SHM), '--tmpfs', '/dev/shm', '--size', String(files), '--tmpfs', '/box', '--symlink', 'box/tmp', '/tmp',
    ...ro(tool, '/tool'), ...ro(browsers, '/box/home/.cache/ms-playwright'), ...ro(modules, '/deps/node_modules'), ...ro(scenes, '/scenes.mjs'), ...ro(INSIDE, '/pictures-box.mjs'),
    '--remount-ro', '/dev', '--remount-ro', '/', '--chdir', '/box', '--setenv', 'HOME', '/box/home', '--setenv', 'TMPDIR', '/box/tmp', '--setenv', 'PATH', '/usr/bin:/bin', '--setenv', 'LANG', 'C.UTF-8', ...Object.entries(env).filter(([k]) => /^VITE_[A-Z0-9_]+$/.test(k)).flatMap(([k, v]) => ['--setenv', k, v])];
}

// A scope of its own, so that one limit holds for every process of the box and for what lies in its memory folders.
const scope = (memory, unit = null) => ['systemd-run', '--user', '--scope', '--quiet', '--collect', ...(unit ? [`--unit=${unit}`] : []), '-p', `MemoryMax=${memory}`, '-p', 'MemorySwapMax=0', '-p', `TasksMax=${TASKS}`, '-p', 'KillSignal=SIGKILL', '--'];
const envOf = (attempt) => ({ PATH: '/usr/bin:/bin', ...Object.fromEntries(['HOME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'].filter((k) => process.env[k]).map((k) => [k, process.env[k]])), ...(attempt ? { COMPANY_ATTEMPT: attempt } : {}) });

// Whether this PC can make such a box at all: a scope with a limit, and a view with an overlay.
let can = null;
export function canBox() {
  if (can === null) { const r = spawnSync(scope('200M')[0], [...scope('200M').slice(1), 'bwrap', '--unshare-all', '--ro-bind', '/', '/', '--overlay-src', '/etc/fonts', '--tmp-overlay', '/mnt', '--', 'true'], { env: envOf(null), stdio: 'ignore', timeout: 10_000 }); can = r.status === 0; }
  return can;
}

// head: the commit to show. only: the ids to take, or null for all. maxBytes: how much may come out of the box.
// onStart: is given a function that ends the box at once. → { ok, why, said, scenes, pictures: [{ name, kind: 'sheet'|'stuck', data }] }
export function runBox({ repo, head, tool, browsers, modules, scenes, only = null, attempt = null, limitMs = 600_000, maxBytes = 90_000_000, memory = '6G', files = FILES, env = {}, onStart = null }) {
  return new Promise((resolve) => {
    let ended = null; let size = 0; let words = ''; let clock = null; const parts = [];
    const git = spawn('git', ['-c', 'core.hooksPath=/dev/null', 'archive', '--format=tar', head], { cwd: repo, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' }, stdio: ['ignore', 'pipe', 'ignore'] });
    const unit = `my-company-pictures-${crypto.randomUUID()}.scope`; const argv = [...scope(memory, unit), 'bwrap', ...boxArgs({ tool, browsers, modules, scenes, files, env }), '--', NODE, '/pictures-box.mjs', 'lay', (only ?? []).join(',')];
    const box = spawn(argv[0], argv.slice(1), { env: envOf(attempt), stdio: ['pipe', 'pipe', 'pipe'] });
    const end = (why) => { ended ??= why; git.kill('SIGKILL'); box.kill('SIGKILL'); };
    let archived; const read = new Promise((r) => { archived = r; }); git.on('error', () => archived(false)); git.on('close', (code) => archived(code === 0));
    git.stdout.on('error', () => {}); box.stdin.on('error', () => { /* the box ended first */ }); git.stdout.pipe(box.stdin);
    box.stdout.on('data', (d) => { if (ended) return; size += d.length; if (size > maxBytes) { end('More came out of the box than one run may give. Take fewer scenes at a time.'); return; } parts.push(d); });
    box.stderr.on('data', (d) => { words = (words + d).slice(-4000); });
    clock = setTimeout(() => end(`It did not end in ${limitMs >= 60_000 ? `${Math.round(limitMs / 60_000)} minutes` : `${limitMs / 1000} seconds`}. Take fewer scenes at a time, or look for one that never gets ready.`), limitMs);
    onStart?.(() => end('It was stopped.'));
    let failed = null; box.on('error', (e) => { failed = e.message; });
    // Killed right after its fork, bwrap leaves the inner one behind: that one asks to die with it only a moment later. It
    // would work on and hold the pipe, and 'close' would not come. So the scope is stopped, which ends whatever is
    // still in it, and takes it off systemd's list.
    box.on('exit', (code, signal) => { if (ended || signal) spawn('systemctl', ['--user', 'stop', '--no-block', unit], { env: envOf(null), stdio: 'ignore' }).on('error', () => { /* 'close' comes when the box ends by itself */ }); });
    box.on('close', async (code, signal) => {
      clearTimeout(clock); git.kill('SIGKILL'); const no = (why, more = {}) => resolve({ ok: false, why, said: '', scenes: [], pictures: [], ...more });
      if (ended) return no(ended); if (failed) return no(`The box could not be started: ${failed}.`);
      const lines = Buffer.concat(parts).toString('latin1').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(Buffer.from(l, 'latin1').toString('utf8')); } catch { return null; } });
      const last = lines.at(-1)?.end === true ? lines.at(-1) : null;
      if (!(await read) && code === 3) return no('The files of the commit could not be read.');
      if (last?.killed || (!last && (signal || code >= 128))) return no(`It was ended from outside. Most likely it needed more memory than a run may use (${memory}).`, { said: String(last?.said ?? '') });
      if (!last) return no('The box ended without a result.', { said: words });
      const all = (Array.isArray(last.scenes) ? last.scenes : []).filter((s) => typeof s === 'string' && SCENE.test(s)); const said = String(last.said ?? ''); if (last.why) return no(String(last.why).slice(0, 600), { said, scenes: all });
      const wrong = []; const pictures = []; const seen = new Set();
      for (const p of lines.slice(0, -1)) {
        const name = String(p?.name ?? ''); const sheet = p?.kind === 'sheet' && name.endsWith('.png') && all.includes(name.slice(0, -4)); if (!(sheet || (p?.kind === 'stuck' && STUCK.test(name))) || seen.has(name) || pictures.length >= MOST) continue;
        const data = Buffer.from(String(p.data ?? ''), 'base64'); if (data.length > BYTES || !(await isPng(data))) { wrong.push(name); continue; }
        seen.add(name); pictures.push({ name, kind: p.kind, data });
      }
      const missing = (last.asked ?? []).filter((id) => all.includes(id) && !seen.has(`${id}.png`) && !wrong.includes(`${id}.png`));
      const why = last.code !== 0 ? 'The tool found a problem, or could not take every picture. Its report says which.' : wrong.length ? `${wrong.join(', ')} ${wrong.length === 1 ? 'is no picture' : 'are no pictures'}.` : missing.length ? `There is no picture of ${missing.join(', ')}.` : last.left ? 'There were more or larger pictures than one run may give.' : null;
      resolve({ ok: why === null, why, said, scenes: all, pictures });
    });
  });
}
