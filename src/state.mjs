// What the company knows between restarts: one JSON file in a private folder, a copy of it for the day the PC goes
// off in the middle of a save, an append-only event log, and the lock that keeps a second Dispatcher off the folder.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';

const initial = () => ({ tickets: {}, attempts: {}, worktrees: {}, queue: [], bots: {}, door: [], paused: false, chat: [], listener: null, proposals: [], me: null });

// What the parts of a state are. A part that is missing comes from an older version; one this version does not know stays.
const map = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v); const mapOf = (v) => map(v) && Object.values(v).every(map); const listOf = (v) => Array.isArray(v) && v.every(map);
const PARTS = { tickets: mapOf, attempts: mapOf, worktrees: map, queue: Array.isArray, bots: map, door: listOf, chat: listOf, proposals: Array.isArray, paused: (v) => typeof v === 'boolean', listener: (v) => v === null || map(v), me: (v) => v === null || map(v) };

// A state is an object with those parts. → throws, with the reason, when the file holds anything else.
function read(file) {
  let saved;
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`${file} cannot be read (${e.message}). It was left as it is`); }
  const bad = map(saved) ? Object.keys(PARTS).filter((k) => k in saved && !PARTS[k](saved[k])) : ['all of it'];
  if (bad.length) throw new Error(`${file} does not hold a state (${bad.join(', ')}). It was left as it is`);
  return saved;
}

// copyMs: how old the copy may get while the state changes. → { …, restored: null | { at } }: the state came from the
// copy of that time, because the file itself was damaged or gone. mend(state, at) changes what such a copy must not be
// believed about. It has run when the copy takes the place of the state, so a stop in between cannot skip it.
export async function openState(dir, { copyMs = 60_000, mend = () => {} } = {}) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const file = path.join(dir, 'state.json'); const spare = `${file}.bak`; const events = path.join(dir, 'events.jsonl');
  let state = initial(); let restored = null;
  if (fs.existsSync(file) || fs.existsSync(spare)) {
    let saved;
    try { saved = read(file); } catch (e) {
      try { saved = read(spare); } catch { throw e; }
      restored = { at: Math.round(fs.statSync(spare).mtimeMs) };
      if (fs.existsSync(file)) fs.renameSync(file, path.join(dir, `state.damaged-${crypto.randomUUID()}.json`));
    }
    state = { ...state, ...saved };
  }

  // Updates run one after another. Each works on a copy: an update that throws leaves the state as it was.
  let chain = Promise.resolve();
  const inTurn = (fn) => { const next = chain.then(fn); chain = next.catch(() => {}); return next; };
  // The copy is on the disk, and not only in memory, before it takes the place of the one before it.
  let text = ''; let copied = 0; let later = null;
  const copy = () => {
    clearTimeout(later); later = null; copied = Date.now(); const tmp = `${spare}.${process.pid}.tmp`;
    try { const fd = fs.openSync(tmp, 'w', 0o600); try { fs.writeFileSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } fs.renameSync(tmp, spare); } catch { /* the next change tries again */ }
  };
  // sure: it is on the disk when this returns. Without it a power cut can bring back the state of half a minute before.
  const save = (next, sure = false) => {
    const tmp = `${file}.${process.pid}.tmp`; const words = `${JSON.stringify(next, null, 1)}\n`;
    const fd = fs.openSync(tmp, 'w', 0o600); try { fs.writeFileSync(fd, words); if (sure) fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file); text = words;
    if (sure) { const d = fs.openSync(dir, 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } }
    const rest = copied + copyMs - Date.now(); if (rest <= 0) copy(); else later ??= setTimeout(copy, rest).unref();
  };
  if (restored) { mend(state, restored.at); save(state, true); }

  return {
    dir, restored,
    get: () => state,
    // sure: a power cut right after it cannot undo it. For what has to be known before something leaves this PC.
    update: (fn, { sure = false } = {}) => inTurn(async () => { const draft = structuredClone(state); await fn(draft); save(draft, sure); state = draft; return state; }),
    log: (event) => inTurn(() => { fs.appendFileSync(events, `${JSON.stringify({ at: new Date().toISOString(), ...event })}\n`, { mode: 0o600 }); }),
  };
}

// One Dispatcher per state folder. The lock is a listening socket in Linux's abstract namespace: the kernel
// holds the name while the process lives and frees it the moment the process ends, however it ends. There is
// no lock file, so there is no stale lock for two processes to claim.
export function acquireLock(dir) {
  const name = `\0my-company:${crypto.createHash('sha256').update(fs.realpathSync(dir)).digest('hex')}`;
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => socket.destroy());
    server.once('error', (e) => {
      if (e.code !== 'EADDRINUSE') return reject(e);
      const err = new Error(`AlreadyRunning: another Dispatcher holds ${dir}`); err.name = 'AlreadyRunning'; reject(err);
    });
    server.listen(name, () => { server.unref(); resolve({ release: () => server.close() }); });
  });
}
