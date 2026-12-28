// What the company knows between restarts: one JSON file in a private folder, an append-only event log beside
// it, and the lock that keeps a second Dispatcher off the same folder.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';

const initial = () => ({ tickets: {}, attempts: {}, worktrees: {}, queue: [], bots: {}, door: [], paused: false, chat: [], listener: null, proposals: [], me: null });

export async function openState(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const file = path.join(dir, 'state.json'); const events = path.join(dir, 'events.jsonl');
  let state = initial();
  if (fs.existsSync(file)) {
    let saved;
    try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`${file} cannot be read (${e.message}). It was left as it is`); }
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error(`${file} does not hold a state. It was left as it is`);
    state = { ...state, ...saved };
  }

  // Updates run one after another. Each works on a copy: an update that throws leaves the state as it was.
  let chain = Promise.resolve();
  const inTurn = (fn) => { const next = chain.then(fn); chain = next.catch(() => {}); return next; };
  const save = (next) => {
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 1)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, file);
  };

  return {
    dir,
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
