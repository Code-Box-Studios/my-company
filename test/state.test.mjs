import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openState, acquireLock } from '../src/state.mjs';

const CHILD = fileURLToPath(new URL('./helpers/lock-child.mjs', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-state-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
const newDir = () => path.join(root, `s${n++}`);

function holdInChild(dir, at = Date.now()) {
  const child = spawn(process.execPath, [CHILD, dir, String(at)], { stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '';
  const said = new Promise((resolve) => child.stdout.on('data', (d) => { out += d; if (out.includes('\n')) resolve(out.trim()); }));
  const gone = new Promise((resolve) => child.on('close', resolve));
  return { child, said, gone, let: () => child.stdin.end() };
}
// Two claimants start their claim at the same moment and both hold on until told to go.
async function claimTwo(dir) {
  const at = Date.now() + 500; const a = holdInChild(dir, at); const b = holdInChild(dir, at);
  const said = await Promise.all([a.said, b.said]); a.let(); b.let(); await Promise.all([a.gone, b.gone]);
  return said.sort();
}

test('update persists and is private', async () => {
  const dir = newDir(); const s = await openState(dir); await s.update((st) => { st.queue.push('t1'); });
  assert.deepEqual((await openState(dir)).get().queue, ['t1']);
  assert.equal(fs.statSync(path.join(dir, 'state.json')).mode & 0o777, 0o600); assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
});
test('a new state has every part', async () => {
  assert.deepEqual((await openState(newDir())).get(), { tickets: {}, attempts: {}, worktrees: {}, queue: [], bots: {}, door: [], paused: false, chat: [], listener: null, proposals: [], me: null });
});
test('ten updates at once all land', async () => {
  const dir = newDir(); const s = await openState(dir); await s.update((st) => { st.n = 0; });
  await Promise.all(Array.from({ length: 10 }, () => s.update(async (st) => { const seen = st.n; await new Promise((r) => setTimeout(r, 2)); st.n = seen + 1; })));
  assert.equal(s.get().n, 10); assert.equal((await openState(dir)).get().n, 10);
});
test('an update that throws changes nothing and the next one still runs', async () => {
  const dir = newDir(); const s = await openState(dir);
  await assert.rejects(s.update((st) => { st.queue.push('half'); throw new Error('no'); }), /no/);
  assert.deepEqual(s.get().queue, []); await s.update((st) => { st.queue.push('ok'); }); assert.deepEqual((await openState(dir)).get().queue, ['ok']);
});
test('update gives back the new state', async () => { const s = await openState(newDir()); assert.equal((await s.update((st) => { st.paused = true; })).paused, true); });
test('log appends one JSON line with a time', async () => {
  const dir = newDir(); const s = await openState(dir); await s.log({ kind: 'started', ticket: 't1' }); await s.log({ kind: 'ended' });
  const lines = fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 2); assert.equal(lines[0].kind, 'started'); assert.ok(!Number.isNaN(Date.parse(lines[0].at)));
  assert.equal(fs.statSync(path.join(dir, 'events.jsonl')).mode & 0o777, 0o600);
});
test('a state file from an older version gets the parts it lacks', async () => {
  const dir = newDir(); fs.mkdirSync(dir, { mode: 0o700 }); fs.writeFileSync(path.join(dir, 'state.json'), '{"queue":["a"]}');
  const st = (await openState(dir)).get(); assert.deepEqual(st.queue, ['a']); assert.deepEqual(st.attempts, {}); assert.equal(st.paused, false);
});
test('a state file that cannot be read stops the start and is left as it is', async () => {
  const dir = newDir(); fs.mkdirSync(dir, { mode: 0o700 }); fs.writeFileSync(path.join(dir, 'state.json'), '{"queue":');
  await assert.rejects(openState(dir), /state\.json/); assert.equal(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'), '{"queue":');
});
test('a state that a power cut left damaged is taken from its copy, once, and the damaged one is kept', async () => {
  const dir = newDir(); const file = path.join(dir, 'state.json'); const a = await openState(dir); assert.equal(a.restored, null); await a.update((st) => { st.queue = ['kept']; });
  assert.equal(fs.statSync(path.join(dir, 'state.json.bak')).mode & 0o777, 0o600);
  for (const damaged of ['', '{"queue":["ke', '\0\0\0\0', '[]', null]) {
    const at = fs.statSync(path.join(dir, 'state.json.bak')).mtimeMs; if (damaged === null) fs.rmSync(file); else fs.writeFileSync(file, damaged); const b = await openState(dir); assert.deepEqual(b.get().queue, ['kept'], JSON.stringify(damaged)); assert.deepEqual(b.restored, { at: Math.round(at) });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).queue, ['kept'], 'it stands in its place before anything else happens'); assert.equal((await openState(dir)).restored, null);
  }
  const old = fs.readdirSync(dir).filter((f) => f.startsWith('state.damaged-')); assert.equal(old.length, 4); assert.ok(old.some((f) => fs.readFileSync(path.join(dir, f), 'utf8') === '{"queue":["ke'));
});
test('a damaged state with a damaged copy stops the start, and both are left as they are', async () => {
  const dir = newDir(); fs.mkdirSync(dir, { mode: 0o700 }); for (const f of ['state.json', 'state.json.bak']) fs.writeFileSync(path.join(dir, f), '{"queue":'); await assert.rejects(openState(dir), /state\.json cannot be read/); assert.deepEqual(fs.readdirSync(dir).sort(), ['state.json', 'state.json.bak']);
});
test('the copy is not written on every change, and the last change gets into it without another one', async () => {
  const dir = newDir(); const s = await openState(dir, { copyMs: 80 }); const copy = () => JSON.parse(fs.readFileSync(path.join(dir, 'state.json.bak'), 'utf8')).queue; await s.update((st) => { st.queue = [1]; }); await s.update((st) => { st.queue = [2]; }); await s.update((st) => { st.queue = [3]; }); assert.deepEqual(copy(), [1]);
  await new Promise((r) => setTimeout(r, 160)); assert.deepEqual(copy(), [3]); assert.ok(!fs.readdirSync(dir).some((f) => f.endsWith('.tmp')));
});
test('a state folder that others could read is closed', async () => {
  const dir = newDir(); fs.mkdirSync(dir, { mode: 0o755 }); await openState(dir); assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
});

test('a second Dispatcher is refused', async () => { const dir = newDir(); fs.mkdirSync(dir); const a = await acquireLock(dir); await assert.rejects(acquireLock(dir), /AlreadyRunning/); a.release(); (await acquireLock(dir)).release(); });
test('the lock is on the real folder, whatever path names it', async () => {
  const dir = newDir(); fs.mkdirSync(dir); const link = `${dir}-link`; fs.symlinkSync(dir, link);
  const a = await acquireLock(dir); await assert.rejects(acquireLock(link), /AlreadyRunning/); await assert.rejects(acquireLock(`${dir}/../${path.basename(dir)}`), /AlreadyRunning/); a.release();
});
test('two folders have two locks', async () => { const a = newDir(); const b = newDir(); fs.mkdirSync(a); fs.mkdirSync(b); const x = await acquireLock(a); const y = await acquireLock(b); x.release(); y.release(); });
test('two processes claiming at once: exactly one gets it', async () => { const dir = newDir(); fs.mkdirSync(dir); assert.deepEqual(await claimTwo(dir), ['GOT', 'REFUSED']); });
test('a holder killed with -9 frees the lock at once, and two claimants after it still give one winner', async () => {
  const dir = newDir(); fs.mkdirSync(dir); const h = holdInChild(dir); assert.equal(await h.said, 'GOT'); h.child.kill('SIGKILL'); await h.gone;
  assert.deepEqual(await claimTwo(dir), ['GOT', 'REFUSED']);
});
test('no lock file is left in the state folder', async () => { const dir = newDir(); fs.mkdirSync(dir); (await acquireLock(dir)).release(); assert.ok(!fs.readdirSync(dir).some((f) => f.includes('lock'))); });
