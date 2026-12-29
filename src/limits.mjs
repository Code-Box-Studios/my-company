// How much of JB's two subscriptions is used, for the board in the CEO room. Reads only: the company never acts on
// a figure. Claude's windows come from a file JB's own status line command writes (src/hooks/limits-statusline.mjs);
// ChatGPT's come from the Codex app-server, asked with the company's own Codex login.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn as realSpawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { shown } from '../office/js/limits.js';
import { botEnv, plainEnv } from './runner/env.mjs';
import { onPath } from './runner/turn.mjs';

export { shown };
const HOOK = fileURLToPath(new URL('./hooks/limits-statusline.mjs', import.meta.url));
const MAX_FILE = 64 * 1024;
const MAX_ANSWER = 1024 * 1024;

const num = (n) => typeof n === 'number' && Number.isFinite(n);

const MAX_SETTINGS = 1024 * 1024;
const quoted = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`);

// The key JB puts in his own Claude Code settings: the company's command, with the status line he has now kept
// behind it. His settings are only read here; the company never writes them.
// → { there: true } when the command is in his settings already, else { there: false, key, keeps }
export function statusLineSetup({ home = os.homedir(), env = process.env, hook = HOOK } = {}) {
  let own = null;
  try {
    const file = path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json');
    if (fs.statSync(file).size <= MAX_SETTINGS) {
      const line = JSON.parse(fs.readFileSync(file, 'utf8'))?.statusLine;
      if (line?.type === 'command' && typeof line.command === 'string' && line.command.trim()) own = line.command.trim();
    }
  } catch { /* no settings, or none that can be read: the key for someone with no status line */ }
  if (own?.includes(path.basename(hook))) return { there: true };
  const command = own ? `node ${quoted(hook)} -- sh -c ${quoted(own)}` : `node ${quoted(hook)}`;
  return { there: false, keeps: own, key: `"statusLine": { "type": "command", "command": ${JSON.stringify(command)} }` };
}

// → what `shown` gives, for the reading in <stateDir>/limits/claude.json. where = { home, env }: whose settings.
export function readClaudeLimits(stateDir, now = Date.now(), where = {}) {
  const file = path.join(stateDir, 'limits', 'claude.json');
  const none = () => {
    const s = statusLineSetup(where);
    if (s.there) return { ok: false, why: 'no reading yet: the status line command is in your settings. The figures come with the next answer of your own Claude Code.' };
    return { ok: false, why: "no reading yet: add the company's status line command to your Claude Code settings", setup: s.key, how: `Put this key in ~/.claude/settings.json${s.keeps ? ', in place of the "statusLine" that is there. The status line you have now stays: it runs behind the company\'s command' : ''}. The figures come with the next answer of your own Claude Code.` };
  };
  let stat; try { stat = fs.lstatSync(file); } catch { return none(); }
  if (!stat.isFile()) return none(); // a link, a folder: not something the status line command wrote
  const unusable = (at) => ({ ok: false, ...(num(at) ? { at } : {}), why: 'the reading has no usable figures' });
  if (stat.size > MAX_FILE) return unusable();
  let saved; try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return unusable(); }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) || !num(saved.at)) return unusable();
  // The same rule the status line command writes by, checked again: the file is only a file.
  const windowOf = (name, w) => (w && typeof w === 'object' && num(w.used) && w.used >= 0 && w.used <= 100 && num(w.resetsAt) && w.resetsAt > 0 ? { name, used: w.used, resetsAt: w.resetsAt } : null);
  const windows = [windowOf('5-hour', saved.five_hour), windowOf('Weekly', saved.seven_day)].filter(Boolean);
  return shown({ at: saved.at, ok: true, windows }, now);
}

// The answer of `account/rateLimits/read` → { windows, plan }. Codex's own source says usedPercent "can exceed 100".
export function parseCodexLimits(result) {
  const limits = result?.rateLimits && typeof result.rateLimits === 'object' ? result.rateLimits : {};
  const windowOf = (w, n) => {
    if (!w || typeof w !== 'object') return null;
    if (!num(w.usedPercent) || w.usedPercent < 0 || w.usedPercent > 1000) return null;
    if (w.resetsAt != null && !(num(w.resetsAt) && w.resetsAt > 0)) return null;
    const mins = w.windowDurationMins;
    const name = mins === 300 ? '5-hour' : mins === 10080 ? 'Weekly' : num(mins) && mins > 0 ? `${mins}-minute` : `Window ${n}`;
    return { name, used: w.usedPercent, resetsAt: w.resetsAt == null ? null : Math.round(w.resetsAt * 1000) };
  };
  return { windows: [windowOf(limits.primary, 1), windowOf(limits.secondary, 2)].filter(Boolean), plan: typeof limits.planType === 'string' ? limits.planType : null };
}

// Asks the Codex app-server once and ends it. Resolves only when the program is gone.
// → { ok: true, windows, plan } | { ok: false, why }
export function askCodexLimits({ bin = 'codex', prefix = [], env = process.env, spawn = realSpawn, timeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(bin, [...prefix, 'app-server', '--listen', 'stdio://'], { env, stdio: ['pipe', 'pipe', 'ignore'] }); }
    catch (e) { resolve({ ok: false, why: `codex could not be started: ${e.message}` }); return; }
    let out = null; let buf = ''; let size = 0; let gone = false; const timers = [];
    const send = (o) => { try { child.stdin.write(`${JSON.stringify(o)}\n`); } catch { /* it has ended: the close handler says so */ } };
    // The result is known: let the program end by itself, then make it.
    const end = (result, signal = null) => {
      if (out) return;
      out = result;
      try { child.stdin.end(); } catch { /* already closed */ }
      if (signal) { try { child.kill(signal); } catch { /* gone */ } }
      timers.push(setTimeout(() => { if (!gone) { try { child.kill('SIGTERM'); } catch { /* gone */ } } }, 2000));
      timers.push(setTimeout(() => { if (!gone) { try { child.kill('SIGKILL'); } catch { /* gone */ } } }, 4000));
    };
    const secs = timeoutMs % 1000 ? (timeoutMs / 1000).toFixed(1) : String(timeoutMs / 1000);
    timers.push(setTimeout(() => end({ ok: false, why: `no answer in ${secs} s` }, 'SIGKILL'), timeoutMs));

    child.on('error', (e) => { gone = true; for (const t of timers) clearTimeout(t); resolve(out ?? { ok: false, why: `codex could not be started: ${e.message}` }); });
    child.on('close', () => { gone = true; for (const t of timers) clearTimeout(t); resolve(out ?? { ok: false, why: 'the Codex program ended without an answer' }); });
    child.stdin.on('error', () => {});
    child.stdout.on('data', (d) => {
      size += d.length;
      if (size > MAX_ANSWER) { end({ ok: false, why: 'the Codex program said too much' }, 'SIGKILL'); return; }
      buf += d;
      for (let i = buf.indexOf('\n'); i !== -1; i = buf.indexOf('\n')) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let m; try { m = JSON.parse(line); } catch { continue; } // not a message
        if (!m || typeof m !== 'object' || m.id == null) continue; // a notification
        if (m.id === 1) {
          if (m.error) { end({ ok: false, why: `Codex refused the start: ${String(m.error.message ?? 'no reason given').slice(0, 200)}` }); continue; }
          send({ method: 'initialized' }); send({ id: 2, method: 'account/rateLimits/read' });
        } else if (m.id === 2) {
          if (m.error) end({ ok: false, why: m.error.data?.reason === 'usageUnavailable' ? 'this login has no usage figures' : String(m.error.message ?? 'Codex gave an error').slice(0, 200) });
          else end({ ok: true, ...parseCodexLimits(m.result) });
        }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'my-company', title: 'my-company', version: '1' } } });
  });
}

// → { refresh() → Promise<{ ok, busy?, why? }>, get(at?) → { claude, codex } }
export function createLimits({ cfg, store, admission, ask = askCodexLimits, now = Date.now, onChange = () => {}, env = null, prefix = [], settings = {} }) {
  const home = path.join(cfg.stateDir, 'codex-home');
  const base = env ?? { ...plainEnv(process.env), ...(process.env.PATH ? { PATH: process.env.PATH } : {}) };
  let running = null;

  const keep = async (reading, attempt = null) => {
    await store.update((st) => { if (attempt) delete st.attempts[attempt]; st.limits = { ...(st.limits ?? {}), codex: reading }; });
    try { onChange(); } catch { /* a listener's trouble is not the read's */ }
  };

  async function read() {
    if (!fs.existsSync(path.join(home, 'auth.json'))) {
      const why = 'no company Codex login yet';
      if (store.get().limits?.codex?.why !== why) await keep({ at: now(), ok: false, why });
      return { ok: false, why };
    }
    let result = null; let attemptId = null;
    // The read is a process like any other: it goes through the gate and carries its attempt, so a restart finds it.
    const r = await admission.start({ kind: 'limits' }, async (attempt) => {
      attemptId = attempt;
      result = await ask({ bin: cfg.tools?.codex ?? onPath('codex'), prefix, env: botEnv(base, { stateDir: cfg.stateDir, attempt }) });
      return result;
    });
    if (!r.ok && r.busy) return { ok: false, busy: true, why: r.why }; // the last reading stays, and expires by the clock
    if (!r.ok) { await keep({ at: now(), ok: false, why: r.why }); return { ok: false, why: r.why }; } // the gate has removed the record
    r.release();
    const reading = result?.ok ? { at: now(), ok: true, ...(result.plan ? { plan: result.plan } : {}), windows: result.windows ?? [] } : { at: now(), ok: false, why: String(result?.why ?? 'the read gave nothing') };
    await keep(reading, attemptId);
    return reading.ok ? { ok: true } : { ok: false, why: reading.why };
  }

  return {
    // Two calls at once make one read.
    refresh: () => { running ??= read().finally(() => { running = null; }); return running; },
    get: (at = now()) => ({ claude: readClaudeLimits(cfg.stateDir, at, settings), codex: shown(store.get().limits?.codex, at) }),
  };
}
