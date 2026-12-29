// What the company knows between restarts: one JSON file in a private folder, a copy of it for the day the PC goes
// off in the middle of a save, an append-only event log, and the lock that keeps a second Dispatcher off the folder.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';

const initial = () => ({ tickets: {}, attempts: {}, worktrees: {}, queue: [], bots: {}, door: [], paused: false, chat: [], listener: null, proposals: [], me: null });

// A state is an object. → throws, with the reason, when the file holds anything else.
function read(file) {
  let saved;
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`${file} cannot be read (${e.message}). It was left as it is`); }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error(`${file} does not hold a state. It was left as it is`);
  return saved;
}

// copyMs: how old the copy may get while the state changes. → { …, restored: null | { at } }: the state came from the
// copy of that time, because the file itself was damaged or gone.
export async function openState(dir, { copyMs = 60_000 } = {}) {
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
  const save = (next) => {
    const tmp = `${file}.${process.pid}.tmp`; text = `${JSON.stringify(next, null, 1)}\n`;
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.renameSync(tmp, file);
    const rest = copied + copyMs - Date.now(); if (rest <= 0) copy(); else later ??= setTimeout(copy, rest).unref();
  };
  if (restored) save(state);

  return {
    dir, restored,
    get: () => state,
    update: (fn) => inTurn(async () => { const draft = structuredClone(state); await fn(draft); save(draft); state = draft; return state; }),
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
