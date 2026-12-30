// The rig of the Dispatcher tests: a scratch repository, a real state store and gate, a made-up ClickUp, and a
// runner that plays scripted turns.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { tempRepo, git } from './repo.mjs';
import { fakeWorld, cleanup } from './fake-clickup.mjs';
import { loadConfig } from '../../src/config.mjs';
import { openState } from '../../src/state.mjs';
import { createAdmission } from '../../src/admission.mjs';
import { fakeRunner } from '../../src/runner/fake.mjs';
import { createDispatcher } from '../../src/dispatcher.mjs';
import * as realContext from '../../src/context.mjs';
import { forget } from '../../src/gitrun.mjs';

const repos = [];
export const cleanupWorlds = () => { for (const r of repos) r.remove(); cleanup(); };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
// A child of this test that was killed stays in the process table until Node has taken note of it.
export const ended = (child) => Promise.race([new Promise((r) => { if (child.exitCode != null || child.signalCode) r(true); else child.once('exit', () => r(true)); }), sleep(3000).then(() => false)]);
export const code = (o) => `OE-${String(o.ticket).slice(1)}`;
export const target = (id) => ({ id, code: `OE-${id.slice(1)}`, title: 'The title', repo: 'oxygenrx-frontend', list: 'L1', text: 'Do the thing.' });
export const dirOf = (o) => path.join(o.cwd, '.superpowers', 'company', code(o));
export const HOLD = { kind: 'taken-away', question: 'Reassigned in ClickUp', choices: ['Carry on with it', 'Drop it'] };

// What an honest bot leaves behind for its step.
export function leave(o, more = {}) {
  const dir = dirOf(o); fs.mkdirSync(dir, { recursive: true });
  const put = (name, v) => fs.writeFileSync(path.join(dir, name), typeof v === 'string' ? v : JSON.stringify(v));
  const head = git(o.cwd, 'rev-parse', 'HEAD');
  const planSha = () => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'plan.md'))).digest('hex');
  if (!more.noProof) switch (o.step) {
    case 'plan': case 'revise-plan': put('plan.md', `# the plan of ${code(o)}\n${o.step} ${o.attempt}\n`); break;
    case 'review-plan': put('plan-verdict.json', { verdict: more.verdict ?? 'APPROVED', planSha: planSha(), attempt: o.attempt, points: [] }); break;
    case 'implement': case 'correct': case 'fix': case 'takeover': fs.writeFileSync(path.join(o.cwd, `${o.step}-${o.attempt}.txt`), 'x\n'); put('commit-message.txt', `feat: ${o.step} for ${code(o)}\n\nCo-Authored-By: A Bot <bot@scratch.invalid>\n`); break;
    case 'review-code': put('review.json', { verdict: more.verdict ?? 'accepted', head, attempt: o.attempt, points: [] }); break;
    case 'double-check': put('check-verdict.json', { verdict: more.verdict ?? 'clean', head, attempt: o.attempt, points: [] }); break;
    case 'fix-instructions': put('instructions.md', 'do this\n'); break;
    case 'answer-junior': put('answers.md', 'the answer\n'); break;
    default:
  }
  if (!more.noResult) put(`${o.step}.json`, { result: more.result ?? 'done', summary: 's', ...(more.question ? { question: more.question } : {}) });
}

// A script: every step is done honestly, except where `over[step]` says otherwise for its first, second … turn.
// An item is 'hang', 'nothing' (the bot ends ok and leaves no file), or { verdict?, result?, question?, ok?, noProof?, noResult?, silent?, error?, before?, after? }.
export function plays(over = {}) {
  const used = {};
  return (o) => {
    used[o.step] = (used[o.step] ?? 0) + 1; const item = (over[o.step] ?? [])[used[o.step] - 1];
    if (item === 'hang') return { hang: true };
    if (item === 'nothing') return {};
    // A seat chat has no ticket folder to leave anything in, a merge is solved in a folder of the company's own, and the texts about a ticket have one too.
    return { ok: item?.ok, costUsd: item?.costUsd, hang: item?.hang, silent: item?.silent, deaf: item?.deaf, error: item?.error, throw: item?.throw, events: item?.events, afterHang: item?.afterHang, effect: async () => { await item?.before?.(o); if (o.ticket != null && !['solve', 'write'].includes(o.step)) leave(o, item ?? {}); await item?.after?.(o); } };
  };
}

export async function world(o = {}) {
  const r = tempRepo({ 'README.md': '# scratch\n', 'src/hello.mjs': "console.log('hello');\n", ...(o.files ?? {}) }); repos.push(r);
  const stateDir = path.join(r.root, 'state'); const file = path.join(r.root, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ stateDir, heavyLock: path.join(r.root, 'heavy.lock'), skillsDir: path.join(r.root, 'skills'),
    repos: [{ name: 'oxygenrx-frontend', path: r.repo, worktreeDir: path.join(r.root, 'worktrees'), clickupLists: ['L1'], ...((typeof o.repo === 'function' ? o.repo(r) : o.repo) ?? {}) }, ...(o.more ?? [])] }));
  const cfg = loadConfig(file); const store = await openState(stateDir);
  const w = { r, cfg, store, stateDir, pc: { availGb: 20, pressure: 0, load1: 1, cores: 16 } };
  const gate = () => createAdmission({ store, readPc: async () => ({ ...w.pc }), floors: cfg.floors });
  w.admission = gate();
  w.cu = await fakeWorld(o.statuses ?? { t1: 'selected for development', t2: 'selected for development', t3: 'selected for development', t4: 'selected for development' }, { store, admission: w.admission, ...(o.clickup ?? {}) });
  w.clickup = w.cu.clickup;
  // The snapshot of a ticket's ClickUp: the real code, counted, and able to be told to be busy or to fail.
  // ctx.busy: a reason, and gathering answers "no room". ctx.fail: 'stage', and staging fails. ctx.ops: the file
  // calls publish and restore use (to make a rename fail). ctx.onStage: awaited before a snapshot is staged.
  w.ctx = { calls: { gather: 0, stage: 0, publish: 0, restore: 0 }, busy: null, fail: null, ops: null, onStage: null };
  w.context = {
    ...realContext,
    gather: async (a) => { w.ctx.calls.gather += 1; return w.ctx.busy ? { ok: false, busy: true, why: w.ctx.busy } : realContext.gather(a); },
    stage: async (a) => { w.ctx.calls.stage += 1; await w.ctx.onStage?.(a); return w.ctx.fail === 'stage' ? { ok: false, why: 'the snapshot could not be written (EIO)' } : realContext.stage(a); },
    publish: (a) => { w.ctx.calls.publish += 1; return realContext.publish({ ...a, ...(w.ctx.ops ? { ops: w.ctx.ops } : {}) }); },
    restore: (wt, code, swap) => { w.ctx.calls.restore += 1; return realContext.restore(wt, code, swap, w.ctx.ops ?? fs); },
  };
  // No attachment is ever fetched from the net in a test: this stands where fetch would be.
  w.fetched = []; w.fetchAnswer = null;
  w.fetch = async (url) => { w.fetched.push(String(url)); return w.fetchAnswer ? w.fetchAnswer(String(url)) : new Response('made-up bytes of an attachment\n'); };
  w.start = async (script = plays(), { raw = false } = {}) => {
    w.runner = fakeRunner(script);
    w.d = createDispatcher({ cfg, store, admission: w.admission, runner: w.runner, clickup: w.clickup, context: w.context, fetch: w.fetch, ...(o.deps ?? {}) });
    if (!raw) await w.d.recover();
    return w.d;
  };
  // What a restart of the Dispatcher is: the same state folder, and everything else new.
  w.restart = async (script, opts) => { forget(); w.admission = gate(); w.clickup = w.cu.clickupFor(w.admission); return w.start(script, opts); };
  w.t = (id = 't1') => store.get().tickets[id];
  w.step = async () => { await w.d.tick(); await w.runner.settled(); await new Promise((res) => setImmediate(res)); await w.d.idle(); };
  w.drain = async () => { let last = null; for (let i = 0; i < 80; i++) { await w.step(); const snap = JSON.stringify(store.get()); if (snap === last) return; last = snap; } throw new Error('the Dispatcher did not come to rest'); };
  w.go = async (id = 't1') => { assert.deepEqual(await w.d.queue(target(id)), { ok: true }); await w.drain(); };
  w.moves = () => w.cu.mutations.map((m) => [m.task_id, m.status]);
  await w.start(o.script ?? plays(), { raw: o.raw });
  return w;
}

