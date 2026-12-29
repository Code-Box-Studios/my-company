// One turn of one bot: the CLI is started, its stream is read into TurnEvents and kept line by line in a log, and
// the turn ends when the process ends, when its time is up, or when it is stopped.
//
// A turn is known by its attempt id, which every process of the turn carries in its environment
// (COMPANY_ATTEMPT). Stopping looks for that id in /proc. A process is never signalled because of a recorded pid.
import fs from 'node:fs';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';
import { botEnv, plainEnv } from './env.mjs';
import { profile } from './profiles.mjs';
import { sandboxArgs } from '../sandbox.mjs';
import { claudeArgs, claudeParse, claudeInput } from './claude.mjs';
import { codexArgs, codexParse } from './codex.mjs';

const LOCK_BUSY = 75; // the exit code flock is told to use when the lock did not come in time
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const numeric = (name) => /^\d+$/.test(name);

export function onPath(name, PATH = process.env.PATH ?? '') {
  for (const dir of PATH.split(':').filter(Boolean)) { const p = path.join(dir, name); try { fs.accessSync(p, fs.constants.X_OK); return p; } catch { /* next */ } }
  return name;
}

// The pids whose environment holds COMPANY_ATTEMPT=<attempt>, and the processes those started. A child that
// emptied its own environment is still the child of one that did not.
export function findAttempt(attempt, procRoot = '/proc') {
  if (!attempt) return [];
  const needle = Buffer.from(`COMPANY_ATTEMPT=${attempt}`); const found = new Set(); const parent = new Map();
  let names = []; try { names = fs.readdirSync(procRoot).filter(numeric); } catch { return []; }
  for (const name of names) {
    const pid = Number(name);
    try {
      const env = fs.readFileSync(path.join(procRoot, name, 'environ'));
      for (let i = env.indexOf(needle); i !== -1; i = env.indexOf(needle, i + 1)) {
        const end = i + needle.length; // a whole variable: at the start or after a NUL, and ended by a NUL or the end
        if ((i === 0 || env[i - 1] === 0) && (end === env.length || env[end] === 0)) { found.add(pid); break; }
      }
    } catch { /* gone, or not ours to read */ }
    try { const stat = fs.readFileSync(path.join(procRoot, name, 'stat'), 'utf8'); parent.set(pid, Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])); } catch { /* gone */ }
  }
  for (let grew = true; grew;) { grew = false; for (const [pid, ppid] of parent) if (!found.has(pid) && found.has(ppid)) { found.add(pid); grew = true; } }
  found.delete(process.pid);
  return [...found].sort((a, b) => a - b);
}

// Ends every process of an attempt: TERM, then KILL for what is still there after `graceMs`. → how many it stopped.
export async function stopAttempt(attempt, procRoot = '/proc', { graceMs = 5000 } = {}) {
  const signalled = new Set();
  const send = (sig) => { for (const pid of findAttempt(attempt, procRoot)) { try { process.kill(pid, sig); signalled.add(pid); } catch { /* gone */ } } };
  send('SIGTERM');
  if (!signalled.size) return 0;
  for (const until = Date.now() + graceMs; Date.now() < until && findAttempt(attempt, procRoot).length;) await sleep(50);
  // Whatever is left is looked up again, so a child started in the meantime is found too.
  for (let i = 0; i < 40 && findAttempt(attempt, procRoot).length; i++) { send('SIGKILL'); await sleep(50); }
  return signalled.size;
}

// opts = { bot, kind, ctx, cwd?, prompt, attempt, sessionId?, resume?, model?, effort?, minutes?, usd?, logFile?, lock?, keepOut? }
// keepOut: the raw lines of the run are kept in memory, at most that many characters, and come back as `out`. With
// no logFile nothing of the run reaches the disk: that is for a run whose answer holds a signed link.
// opts.env = variables of the company's own (names that start with COMPANY_) for this one run.
// deps = { bin?, spawn?, env?, stateDir, lockWait?, procRoot?, graceMs? }. `bin` is the CLI to start: a path, or a
// path with first arguments, or { claude, codex }.
// → { pid, attempt, on(fn), send(text) → boolean, stop() → Promise<void>,
//     done: Promise<{ ok, sessionId, costUsd, error, refused: string[], model, notes: string[] }> }
export function startTurn(opts, deps = {}) {
  const { kind, ctx = {}, prompt, attempt, minutes, logFile, lock } = opts; const keepOut = Number(opts.keepOut) > 0 ? Number(opts.keepOut) : 0; let kept = '';
  const { spawn = nodeSpawn, lockWait = 1800, procRoot = '/proc', graceMs = 5000 } = deps;
  const p = profile(kind, ctx);
  const claude = p.engine === 'claude';
  const parse = claude ? claudeParse : codexParse;
  const given = deps.bin && !Array.isArray(deps.bin) && typeof deps.bin === 'object' ? deps.bin[p.engine] : deps.bin;
  const bin = given ? [].concat(given) : [onPath(p.engine)];
  let argv = [...bin, ...(claude ? claudeArgs(opts) : codexArgs(opts))];
  const cwd = opts.cwd ?? ctx.worktree ?? process.cwd();
  if (p.view) {
    for (const d of p.view.rw) fs.mkdirSync(d, { recursive: true });
    argv = ['bwrap', ...sandboxArgs({ ...p.view, ro: p.view.ro.filter((d) => fs.existsSync(d)) }), '--', ...argv];
  }
  if (lock) argv = ['flock', '-w', String(lockWait), '-E', String(LOCK_BUSY), lock, ...argv];
  // What the company itself hands a run (the ClickUp guard's task, status and folder): its own names only, and
  // never over what every run gets.
  const own = Object.fromEntries(Object.entries(opts.env ?? {}).filter(([k, v]) => k.startsWith('COMPANY_') && typeof v === 'string'));
  const env = { ...own, ...botEnv(plainEnv(deps.env ?? process.env), { stateDir: deps.stateDir ?? path.join(process.env.HOME ?? '/', '.local', 'state', 'my-company'), attempt }),
    PATH: [...(ctx.tools?.path ?? []), '/usr/local/bin', '/usr/bin', '/bin'].join(':') };

  const listeners = []; const refused = new Map(); const notes = [];
  let sessionId = opts.sessionId ?? null; let model = opts.model ?? null; let end = null; let why = null; let started = false; let closed = false; let stderr = ''; let timer = null;
  let log = null;
  if (logFile) { fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 }); log = fs.openSync(logFile, 'a', 0o600); }

  const child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  const stop = async (reason = 'stopped') => {
    if (closed) return;
    why ??= reason;
    try { child.stdin.end(); } catch { /* closed */ }
    await stopAttempt(attempt, procRoot, { graceMs });
    if (!closed) await finished;
  };
  const arm = (ms) => { clearTimeout(timer); if (ms > 0 && Number.isFinite(ms)) timer = setTimeout(() => { stop('timeout'); }, ms); };
  // The time for the turn starts when the CLI says its first word: waiting for the lock is not the bot's time.
  if (minutes) arm(minutes * 60_000 + (lock ? lockWait * 1000 : 0));

  function take(line) {
    if (log != null) { try { fs.writeSync(log, `${line}\n`); } catch { /* a full disk does not stop a turn */ } }
    if (keepOut && kept.length < keepOut) kept = `${kept}${line}\n`.slice(0, keepOut);
    if (!started) { started = true; if (minutes) arm(minutes * 60_000); }
    for (const e of parse(line)) {
      if (e.kind === 'session') {
        sessionId = e.sessionId ?? sessionId; model = e.model ?? model;
        // A worker whose sandbox did not start would run every command with JB's rights. It is stopped here.
        if (claude && p.settings?.sandbox?.enabled && e.sandbox !== true) stop('no sandbox');
      }
      if (e.kind === 'refused') { const key = e.id ?? `n${refused.size}`; if (refused.has(key)) continue; refused.set(key, e.summary); }
      if (e.kind === 'note') { notes.push(e.text); if (e.model) model = e.model; }
      if (e.kind === 'end') { end = e; if (claude) { try { child.stdin.end(); } catch { /* closed */ } } } // the CLI waits for more until its input closes
      for (const fn of listeners) { try { fn(e); } catch { /* a listener's own trouble */ } }
    }
  }

  let buf = '';
  child.stdout?.on('data', (d) => { buf += d; for (let i = buf.indexOf('\n'); i !== -1; i = buf.indexOf('\n')) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) take(line); } });
  child.stderr?.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
  child.stdin?.on('error', () => { /* the CLI closed its input first */ });

  let resolve; const done = new Promise((r) => { resolve = r; });
  const finished = done.then(() => {});
  const finish = (code, spawnError) => {
    if (closed) return;
    closed = true;
    if (buf.trim()) take(buf);
    clearTimeout(timer); // last: a first line that is read only now has started it again
    if (log != null) { try { fs.closeSync(log); } catch { /* closed */ } }
    let error = null;
    if (spawnError) error = `could not start: ${spawnError.message ?? spawnError}`;
    else if (why) error = why;
    else if (lock && !started && code === LOCK_BUSY) error = 'busy';
    else if (!end) error = `the CLI ended with no result (exit ${code})${stderr.trim() ? `: ${stderr.trim().split('\n').at(-1).slice(0, 200)}` : ''}`;
    else if (!end.ok) error = end.error ?? 'the turn failed';
    else if (code !== 0) error = `exit ${code}`;
    resolve({ ok: error == null, sessionId, costUsd: end?.costUsd ?? null, error, refused: [...refused.values()], model, notes, ...(keepOut ? { out: kept } : {}) });
  };
  child.on('error', (e) => finish(null, e));
  child.on('close', (code, signal) => finish(code ?? (signal ? `signal ${signal}` : 1)));

  if (child.stdin) { if (claude) child.stdin.write(claudeInput(prompt ?? '')); else child.stdin.end(String(prompt ?? '')); }

  return {
    pid: child.pid, attempt, argv, done,
    on: (fn) => { listeners.push(fn); },
    // A message into the running turn. Claude takes one more line on stdin (proof P3). Codex does not: false.
    send: (message) => { if (!claude || closed || end || why || !child.stdin?.writable) return false; try { return child.stdin.write(claudeInput(message)), true; } catch { return false; } },
    stop: () => stop('stopped'),
  };
}
