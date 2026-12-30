// A finished ticket on the real Dispatcher with made-up bots, and a bare repository in a temporary folder as GitHub.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { world, plays, sleep, target } from './world.mjs';
import { git } from './repo.mjs';
import { createLanding } from '../../src/landing.mjs';
import { createMerge } from '../../src/merge.mjs';
import { createMergeDir } from '../../src/mergedir.mjs';
import { createWork } from '../../src/work.mjs';
import { createProof } from '../../src/proof.mjs';
import { answer, open } from '../../src/door.mjs';
import { LANDING } from '../../src/asks.mjs';

export const id = ['-c', 'user.name=Other', '-c', 'user.email=other@scratch.invalid'];

// A program that would run in the bots' box runs here as it is.
const plainly = async (argv, o) => { const r = spawnSync(argv[0], argv.slice(1), { cwd: o.cwd, env: o.env, encoding: 'utf8' }); return { code: r.status ?? 127, signal: null, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }; };
// A turn of the Development Claude: it writes these files, and says what it did. say: what its answer has beside that.
export const solves = (files = {}, say = {}, turn = {}) => ({ ...turn, after: async (o) => {
  for (const [n, v] of Object.entries(files)) if (v === null) fs.rmSync(path.join(o.cwd, n)); else { fs.mkdirSync(path.dirname(path.join(o.cwd, n)), { recursive: true }); fs.writeFileSync(path.join(o.cwd, n), v); }
  await turn.meanwhile?.(o); if (say) fs.writeFileSync(path.join(o.cwd, '.superpowers', 'OE-1', `solve-${o.attempt}.json`), typeof say === 'string' ? say : JSON.stringify({ outcome: 'solved', summary: 'Both are in.', files: Object.keys(files).map((file) => ({ file, how: 'Kept both.' })), extra: [], ...say }));
} });

// solve: conflicts go to the Development Claude. checks: what the settings run on its result. beside(w, landing, now): what
// works beside the landing (handover-rig.mjs).
export async function rig(o = {}) {
  const w = await world({ ...o, repo: (r) => ({ land: { url: r.remote, published: [], ...(o.checks ? { checks: o.checks } : {}) }, ...(o.repo ?? {}) }) }); const { remote, root } = w.r;
  const other = path.join(root, 'other'); git(root, 'clone', '-q', remote, other); git(other, 'switch', '-q', '-c', 'development'); fs.writeFileSync(path.join(other, 'dev.txt'), 'dev\n'); git(other, 'add', '-A'); git(other, ...id, 'commit', '-q', '-m', 'on development'); git(other, 'push', '-q', 'origin', 'development');
  // JB's list shows the tickets as they are after a merge, unless a test says otherwise (w.shows): their bots are free then.
  w.shows = (status) => w.store.update((st) => { st.listener = { news: {}, pending: [], at: 0, ...st.listener, rows: ['t1', 't2', 't3'].map((t) => ({ id: t, status, listId: 'L1' })) }; }); await w.shows('ready for qa');
  const hook = { fn: null, said: [] }; let clock = 0; const now = () => Date.now() + clock;
  const make = () => { const merge = createMerge({ stateDir: w.stateDir, before: async (args) => { hook.said.push(args[0]); return hook.fn?.(args); } }); const work = createWork(merge); const proof = createProof({ stateDir: w.stateDir }); const dir = o.solve ? createMergeDir({ cfg: w.cfg, merge, sandboxed: async (...a) => { w.boxed.push(a[0]); return await w.inBox?.(...a) ?? plainly(...a); }, env: { PATH: process.env.PATH, HOME: root }, free: { bytes: () => w.free ?? 1e12, shares: () => true, size: () => 0 } }) : null; w.parts = { store: w.store, merge, work, proof, dir }; const land = createLanding({ cfg: w.cfg, store: w.store, dispatcher: w.d, clickup: w.clickup, merge, work, proof, dir, now, log: (e) => { w.errors.push(e); } }); return o.beside ? o.beside(w, land, now) : land; };
  w.solveNow = () => { o.solve = true; }; w.errors = []; w.boxed = []; w.land = make(); w.hook = hook; w.later = (min) => { clock += min * 60_000; }; w.dev = other;
  w.rest = async () => { let last = null; for (let i = 0; i < 60; i += 1) { await w.drain(); w.land.tick(); await w.land.idle(); const s = JSON.stringify(w.store.get()); if (s === last) return; last = s; } throw new Error('it did not come to rest'); };
  // For a turn that hangs: the company goes on around it until this is so, and rest() would wait for its end.
  w.until = async (so, what = String(so)) => { for (let i = 0; i < 400; i += 1) { await w.d.tick(); w.land.tick(); await w.land.idle(); if (so()) return; await sleep(5); } assert.fail(`it did not come to this: ${what}`); };
  w.again = async (script) => { await w.land.stop(); await w.restart(script); w.land = make(); };
  w.build = async (t = 't1') => { assert.deepEqual(await w.d.queue(target(t)), { ok: true }); await w.rest(); return w.t(t); };
  w.cards = () => open(w.store.get()).filter((d) => LANDING.has(d.kind)); w.card = () => { assert.equal(w.cards().length, 1, JSON.stringify(w.cards().map((c) => c.question))); return w.cards()[0]; };
  w.say = async (choice, text = null, card = w.card()) => { await answer(w.store, card.id, { choice, text }); }; w.press = async (choice, text) => { await w.say(choice, text); await w.rest(); };
  w.ref = (n) => { try { return git(remote, 'rev-parse', '--verify', '--quiet', `refs/heads/${n}`); } catch { return null; } }; w.merges = () => Number(git(remote, 'rev-list', '--count', '--merges', 'development'));
  w.theirs = (file, text, ref = 'development') => { git(other, 'fetch', '-q', 'origin'); git(other, 'switch', '-q', '-C', 'tmp', `origin/${ref}`); fs.writeFileSync(path.join(other, file), text); git(other, 'add', '-A'); git(other, ...id, 'commit', '-q', '-m', `theirs: ${file}`); git(other, 'push', '-q', 'origin', `tmp:${ref}`); return git(other, 'rev-parse', 'HEAD'); };
  w.byHand = (t) => { git(other, 'fetch', '-q', w.r.repo, w.t(t ?? 't1').branch); git(other, 'switch', '-q', '-C', 'tmp', 'origin/development'); git(other, ...id, 'merge', '-q', '--no-edit', 'FETCH_HEAD'); git(other, 'push', '-q', 'origin', 'tmp:development'); };
  w.listed = () => w.store.update((st) => { st.listener = { rows: [], news: {}, pending: [], ...st.listener, at: (st.listener?.at ?? 0) + 1 }; });
  w.tip = (t = 't1') => git(w.t(t).worktree, 'rev-parse', 'HEAD');
  // Does something in the moment between the two writes: when the merge commit has been made.
  w.between = (fn) => { hook.fn = async (args) => { if (args[0] === 'commit-tree') { hook.fn = null; await fn(); } return null; }; };
  return w;
}
// One reading of JB's list, in which every ticket has this status.
export async function listen(w, status) {
  const { listenOnce } = await import('../../src/listener.mjs'); const rows = Object.values(w.store.get().tickets).map((t) => ({ id: t.id, name: `[${t.code}] x`, status, listId: 'L1', tags: [] }));
  await listenOnce({ store: w.store, clickup: { ...w.clickup, list: async () => ({ ok: true, rows }) }, dispatcher: w.d, cfg: w.cfg }); assert.equal(w.store.get().listener.error, null); assert.equal(w.store.get().listener.rows.length, rows.length); await w.rest();
}
export const MERGE = 'Merge into development'; export const BACK = 'Send it back'; export const MINE = 'I merge it myself'; export const FINISH = 'Finish the ticket'; export const AGAIN = 'Solve it differently';
