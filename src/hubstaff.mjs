// Which task JB tracks in Hubstaff right now, for the head card of the office. It asks the Hubstaff app on this PC
// for its status, with the command-line tool that comes with the app, and does nothing else: the company never
// starts, stops or changes a timer. Without the app on this PC there is nothing to show.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile as realExecFile } from 'node:child_process';

const MAX_ANSWER = 64 * 1024;
const text = (v, max = 300) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const named = (o) => (o && typeof o === 'object' && text(o.name) ? { id: typeof o.id === 'number' || typeof o.id === 'string' ? o.id : null, name: text(o.name) } : null);

// What the tool prints for `status` → { ok: true, tracking, task, project, todayMin } | { ok: false, why }
// todayMin: the minutes tracked today on that project, when the app says them.
export function parseStatus(out) {
  let s; try { s = JSON.parse(String(out ?? '')); } catch { s = null; }
  if (!s || typeof s !== 'object' || Array.isArray(s) || typeof s.tracking !== 'boolean') return { ok: false, why: 'the Hubstaff app gave no status' };
  const today = /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(text(s.active_project?.tracked_today));
  return { ok: true, tracking: s.tracking, task: named(s.active_task), project: named(s.active_project), todayMin: today ? Number(today[1]) * 60 + Number(today[2]) : null };
}

// get() → the last reading with the time it was made ({ at, ...reading }), or null while there is none or when
// this PC has no Hubstaff. It never waits: a reading older than `everyMs` is made again in the background, one
// at a time, so nobody looking means nobody asking.
export function createHubstaff({ bin = path.join(os.homedir(), 'Hubstaff', 'HubstaffCLI.bin.x86_64'), execFile = realExecFile, exists = fs.existsSync, now = Date.now, everyMs = 15_000, timeoutMs = 5000, onChange = () => {} } = {}) {
  let last = null; let asked = -Infinity; let running = null;
  const read = () => new Promise((resolve) => {
    if (!exists(bin)) { resolve(null); return; }
    // The one command this file ever sends. It reads; it cannot start the app (no --autostart) or a timer.
    try { execFile(bin, ['status'], { timeout: timeoutMs, maxBuffer: MAX_ANSWER, killSignal: 'SIGKILL', windowsHide: true }, (err, stdout) => resolve(err ? { ok: false, why: 'the Hubstaff app did not answer. Is it running?' } : parseStatus(stdout))); }
    catch { resolve({ ok: false, why: 'the Hubstaff app could not be asked' }); }
  });
  const key = (r) => JSON.stringify(r && [r.ok, r.tracking, r.task?.name, r.project?.name, r.todayMin, r.why]);
  function refresh() {
    asked = now();
    running ??= read().then((r) => { const was = key(last); last = r ? { at: now(), ...r } : null; if (key(last) !== was) { try { onChange(last); } catch { /* the page reads it at its next look */ } } }).finally(() => { running = null; });
    return running;
  }
  return {
    get() { if (now() - asked >= everyMs) refresh(); return last; },
    refresh,
  };
}
