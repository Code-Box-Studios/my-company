// The double check of a repository whose screenshots the company takes: what counts, and what every end of a turn leaves.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createPictures } from '../src/pictures.mjs';
import { canBox } from '../src/picturebox.mjs';
import { startCompany } from '../src/main.mjs';
import { findAttempt } from '../src/runner/turn.mjs';
import { open, answer as put } from '../src/door.mjs';
import { SKIP_PICTURES, TAKE_PICTURES } from '../src/asks.mjs';
import { fakeRunner } from '../src/runner/fake.mjs';
import { git } from './helpers/repo.mjs';
import { pictureTool, png, scenes } from './helpers/picture-tool.mjs';
import { cleanupWorlds, dirOf, plays, sleep, target, world } from './helpers/world.mjs';

after(cleanupWorlds);
const page = { before: (o) => { fs.mkdirSync(path.join(o.cwd, 'src/pages'), { recursive: true }); fs.writeFileSync(path.join(o.cwd, 'src/pages/A.tsx'), `export const A = '${o.attempt}';\n`); } };
const preview = (o, ...rest) => path.join(dirOf(o), 'preview', ...rest);
const write = (o, text = scenes({ one: '' })) => { fs.mkdirSync(preview(o), { recursive: true }); fs.writeFileSync(preview(o, 'scenes.mjs'), text); };
const send = (o, only = null) => { const id = crypto.randomUUID(); fs.writeFileSync(preview(o, `ask-${id}.json`), JSON.stringify({ id, only })); return preview(o, `answer-${id}.json`); };
const hear = async (file, ms = 4000) => { for (const until = Date.now() + ms; Date.now() < until; await sleep(5)) if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8')); return null; };
const verdict = (o, more) => { const f = path.join(dirOf(o), 'check-verdict.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...more })); };
const reason = (why = 'no app') => ({ after: (o) => verdict(o, { noPictures: why }) });
// A TA/QA that asks for pictures and gives its verdict, with the company's reason when there are none.
const asks = (more = {}) => ({ ...more, before: async (o) => { write(o); o.got = await hear(send(o)); }, after: async (o) => { if (!o.got?.ok) verdict(o, { noPictures: o.got?.why ?? 'no answer' }); await more.after?.(o); } });
const until = async (fn, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(5)) if (fn()) return true; return false; };
const checks = (w) => w.runner.calls.filter((c) => c.step === 'double-check');
const reply = async (w, body) => { await put(w.store, open(w.store.get())[0].id, body); await w.drain(); };
const proof = (w) => { const dir = path.join(w.stateDir, 'proof', 't1', git(w.t().worktree, 'rev-parse', 'HEAD')); return { ...JSON.parse(fs.readFileSync(path.join(dir, 'proof.json'), 'utf8')), bytes: (n) => fs.readFileSync(path.join(dir, 'pictures', n)) }; };

// A world whose repository has the setting. box: what a run gives, as in pictures.test.mjs; 'real' runs the real box.
async function shop(script, { box = () => ({}), setting = true, more = {} } = {}) {
  const runs = []; let made = null; let tool; let root;
  const fake = async (a) => {
    const text = fs.readFileSync(a.scenes, 'utf8'); const ids = [...text.matchAll(/id: "([^"]+)"/g)].map((m) => m[1]); let stopped = false; const stop = new Promise((res) => { a.onStart(() => { stopped = true; res(); }); });
    runs.push(a); const said = await Promise.race([box({ n: runs.length, ids, a }), stop]) ?? {}; if (stopped) return { ok: false, why: 'stopped', said: '', scenes: [], pictures: [] };
    return { ok: true, why: null, said: 'no problems', scenes: ids, pictures: (said.names ?? a.only ?? ids).map((id) => ({ name: `${id}.png`, kind: 'sheet', data: png(`${id} ${runs.length}`) })), ...said };
  };
  const build = () => { const browsers = path.join(root, 'browsers'); const modules = path.join(root, 'mods'); for (const d of [browsers, modules]) fs.mkdirSync(d, { recursive: true }); return createPictures({ cfg: { stateDir: path.join(root, 'state'), floors: { availGb: 4, pressure: 10 } }, ...(box === 'real' ? {} : { runBox: fake, can: () => true }), browsers, headOf: (wt) => git(wt, 'rev-parse', 'HEAD'), modulesOf: () => modules, readPc: async () => ({ availGb: 20, pressure: 0 }), every: 5, log: (e) => { throw e; }, ...more }); };
  const w = await world({ script, repo: (r) => { root = r.root; tool = pictureTool(root); return setting ? { pictures: { tool } } : {}; }, deps: { get pictures() { made = build(); return made; } } });
  return Object.assign(w, { runs, tool, pictures: () => made, build });
}
const card = (w) => open(w.store.get())[0]?.kind ?? null;
// A finished ticket whose very commit is checked once more, as after a look by JB that changed nothing.
const recheck = (w) => w.store.update((st) => { Object.assign(st.tickets.t1, { stage: 'steps', step: 'double-check', team: 1, failures: 0 }); });

test('a TA/QA that asks gets pictures, the ticket finishes without a card, and the proof has the company\'s own', async () => {
  const w = await shop(plays({ implement: [page], 'double-check': [asks()] })); await w.go(); assert.equal(w.t().stage, 'built'); assert.equal(card(w), null); assert.equal(w.runs.length, 1); const [c] = checks(w);
  assert.deepEqual(w.t().shots, { attempt: c.attempt, head: git(w.t().worktree, 'rev-parse', 'HEAD') }); const p = proof(w); assert.deepEqual([p.pictures, p.names], ['taken', ['one.png']]); assert.ok(p.bytes('one.png').equals(png('one 1')));
  assert.match(c.prompt, /take\.mjs/); assert.ok(c.prompt.includes(path.join(w.tool, 'scenes.md'))); assert.doesNotMatch(c.prompt, /start the app, open the changed screens/); assert.deepEqual(w.d.sheets('t1').map((s) => s.id), ['one']);
});
test('a picture the TA/QA wrote itself counts for nothing', async () => {
  const w = await shop(plays({ implement: [page], 'double-check': [{ after: (o) => { fs.mkdirSync(preview(o, 'out/contact'), { recursive: true }); const f = preview(o, 'out/contact/one.png'); fs.writeFileSync(f, png()); const t = Date.now() / 1000 + 60; fs.utimesSync(f, t, t); verdict(o, { noPictures: 'I drew one' }); } }] })); await w.go();
  assert.equal(card(w), 'pictures'); assert.deepEqual(w.d.sheets('t1'), []); await reply(w, { choice: SKIP_PICTURES }); assert.equal(w.t().stage, 'built'); assert.deepEqual([proof(w).pictures, proof(w).names], ['waived', []]);
});
test('a tool that finds a problem gives no evidence, and its reason is on the card', async () => {
  const w = await shop(plays({ implement: [page], 'double-check': [asks()] }), { box: () => ({ ok: false, why: 'The tool found a problem' }) }); await w.go(); assert.equal(card(w), 'pictures'); assert.match(open(w.store.get())[0].ask.why, /The tool found a problem/); assert.equal(w.t().shots, null);
});
test('a second check of the same commit that asks for none stands on the first; one that asks and gets none does not', async () => {
  const twice = async (second, box) => { const w = await shop(plays({ implement: [page], 'double-check': [asks(), second] }), { box }); await w.go(); assert.equal(w.t().stage, 'built'); assert.ok(w.t().shots); await recheck(w); await w.drain(); assert.equal(checks(w).length, 2); return w; };
  const a = await twice({}); assert.equal(a.t().stage, 'built'); assert.equal(a.t().shots.attempt, checks(a)[0].attempt); assert.equal(a.runs.length, 1);
  const b = await twice(asks(), ({ n }) => (n === 2 ? { ok: false, why: 'it broke', names: [] } : {})); assert.equal(card(b), 'pictures'); assert.equal(b.t().shots, null); assert.deepEqual(b.d.sheets('t1'), []);
  assert.deepEqual(proof(b).names, ['one.png']); await reply(b, { choice: SKIP_PICTURES }); assert.equal(b.t().stage, 'built'); assert.deepEqual([proof(b).pictures, proof(b).names, proof(b).check], ['waived', [], 'clean']); // what JB approves next shows no picture that does not count
});
test('a turn that asked and ends in a new try, at the door or cut off leaves none of the older pictures behind', async () => {
  const got = async (o) => { write(o); o.got = await hear(send(o)); assert.ok(o.got.ok); };
  for (const [second, then] of [[{ before: got, noResult: true, noProof: true }, 'again'], [{ before: got, ok: false, error: 'API 500', noProof: true }, 'again'], [{ before: got, result: 'blocked', question: 'Which one?' }, 'question']]) {
    const w = await shop(plays({ implement: [page], 'double-check': [asks(), second, 'hang'] })); await w.go(); assert.ok(w.t().shots); await recheck(w); await w.store.update((st) => { st.tickets.t1.attempts = {}; });
    if (then === 'question') { await w.drain(); assert.equal(card(w), 'question'); assert.equal(w.t().shots, null); continue; }
    for (let i = 0; i < 8 && checks(w).length < 3; i++) await w.step(); assert.equal(checks(w).length, 3); assert.equal(w.t().shots, null); await w.d.stopBot('taqa-1');
  }
});
test('a TA/QA that takes one scene of two and calls it done has no pictures', async () => {
  const w = await shop(plays({ implement: [page], 'double-check': [{ before: async (o) => { write(o, scenes({ one: '', two: '' })); o.got = await hear(send(o, ['one'])); assert.ok(o.got.ok); }, after: (o) => verdict(o, { noPictures: 'only one was taken' }) }] })); await w.go(); assert.equal(card(w), 'pictures'); assert.equal(w.t().shots, null);
});
test('scenes that were changed after the last run void the pictures of the turn', async () => {
  const w = await shop(plays({ implement: [page], 'double-check': [asks({ after: (o) => { write(o, scenes({ one: '' }, '// later')); verdict(o, { noPictures: 'none' }); } })] })); await w.go(); assert.equal(w.runs.length, 1); assert.equal(card(w), 'pictures'); assert.equal(w.t().shots, null);
});
test('the company starts again between the end of a turn and what follows from it: the same comes of it', async () => {
  for (const [late, stage, shots] of [[false, 'built', true], [true, 'steps', false]]) {
    const w = await shop(plays({ implement: [page], 'double-check': [asks({ after: (o) => { if (late) { write(o, scenes({ one: '' }, '// later')); verdict(o, { noPictures: 'none' }); } } })] })); assert.deepEqual(await w.d.queue(target('t1')), { ok: true });
    const real = w.store.update; let stop = false; w.store.update = async (fn) => { if (stop) throw new Error('the PC went off'); const r = await real(fn); if (Object.values(w.store.get().attempts).some((a) => a.kind === 'turn' && a.receipt && w.t()?.turn?.step === 'double-check')) stop = true; return r; };
    for (let i = 0; i < 40 && !stop; i++) await w.step().catch(() => {}); assert.ok(stop); w.store.update = real; await w.restart(plays({})); await w.drain(); assert.equal(w.t().stage, stage); assert.equal(Boolean(w.t().shots), shots); assert.equal(checks(w).length, 0, 'no second check');
  }
});
test('the PC goes off while the TA/QA has pictures and no verdict: they are gone, and the step runs again', async () => {
  const w = await shop(plays({ implement: [page], 'double-check': [asks(), { hang: true, events: [async (o) => { write(o); await hear(send(o)); return null; }] }] })); await w.go(); assert.ok(w.t().shots); await recheck(w); w.d.tick(); assert.ok(await until(() => w.runs.length === 2)); await sleep(60);
  await w.restart(plays({ 'double-check': ['hang'] })); assert.equal(w.t().shots, null); assert.equal(w.t().turn, null);
});
test('a new commit has no pictures until they are taken of it', async () => {
  const w = await shop(plays({ implement: [page], 'double-check': [asks({ verdict: 'issues' }), reason()] })); await w.go(); assert.equal(checks(w).length, 2); assert.equal(card(w), 'pictures'); assert.equal(w.t().shots, null);
});
test('without the setting the brief and what counts are as before', async () => {
  const w = await shop(plays({ implement: [page], 'double-check': [{ after: (o) => { fs.mkdirSync(preview(o, 'out/contact'), { recursive: true }); const f = preview(o, 'out/contact/one.png'); fs.writeFileSync(f, png()); const t = Date.now() / 1000 + 60; fs.utimesSync(f, t, t); } }] }), { setting: false }); await w.go(); assert.equal(w.t().stage, 'built'); assert.match(checks(w)[0].prompt, /start the app, open the changed screens/); assert.equal(w.d.sheets('t1'), undefined); assert.equal('shots' in w.t(), false);
});
test('JB said to finish without pictures: there is no session, and he can ask for them again', async () => {
  const w = await shop(plays({ implement: [page], 'double-check': [reason(), asks()] })); await w.go(); await reply(w, { choice: TAKE_PICTURES }); assert.equal(checks(w).length, 2); assert.equal(w.t().stage, 'built'); assert.equal(proof(w).pictures, 'taken');
  const v = await shop(plays({ implement: [page], 'double-check': [{ after: async (o) => { fs.mkdirSync(preview(o), { recursive: true }); write(o); o.got = await hear(send(o), 80); assert.equal(o.got, null); } }] })); await v.d.queue(target('t1')); await v.store.update((st) => { st.tickets.t1.noPictures = { at: 1 }; }); await v.drain(); assert.equal(v.t().stage, 'built'); assert.equal(v.runs.length, 0); assert.doesNotMatch(checks(v)[0].prompt, /take\.mjs/);
});
test('a tool that is not there: the TA/QA is told why, and takes none', async () => {
  const w = await shop(plays({ implement: [page], 'double-check': [reason('the tool is gone')] })); fs.rmSync(path.join(w.tool, 'scripts', 'shoot.mjs')); await w.go(); assert.match(checks(w)[0].prompt, /cannot now: .*shoot\.mjs/); assert.equal(card(w), 'pictures');
});
test('no request is taken before the turn says its first word', async () => {
  let go; const wait = new Promise((r) => { go = r; }); const w = await shop(plays({ implement: [page] })); const real = w.runner.startTurn; let early = null;
  w.runner.startTurn = (o) => { if (o.step !== 'double-check') return real(o); const t = real(o); const on = t.on; t.on = (fn) => on(async (e) => { if (e.kind === 'session') { write(o); send(o); await sleep(60); early = w.runs.length; go(); } fn(e); }); return t; };
  w.d.queue(target('t1')); const run = w.drain(); await wait; assert.equal(early, 0); await run;
});
test('a CLI that cannot start leaves no session, and JB\'s stop ends a run at once', async () => {
  const w = await shop(plays({ implement: [page], 'double-check': [{ throw: 'no codex' }, { hang: true, events: [(o) => { write(o); send(o); return null; }] }] }), { box: () => new Promise(() => {}) }); await w.d.queue(target('t1')); for (let i = 0; i < 40 && checks(w).length < 2; i++) await w.step(); assert.equal(checks(w).length, 2);
  for (const until = Date.now() + 4000; !w.runs.length && Date.now() < until;) await sleep(5); assert.equal(w.runs.length, 1); assert.deepEqual(await w.d.stopBot('taqa-1'), { ok: true }); await w.d.idle(); assert.equal(w.t().shots, null); assert.deepEqual(fs.readdirSync(preview(checks(w)[1])).filter((n) => n.startsWith('answer-')), []);
});

// The real company around it: its own stop, with the Dispatcher it made.
async function company(script, o = {}) {
  const w = await shop(plays({}), o); const pictures = w.build(); const runner = fakeRunner(script); w.runner = runner;
  const c = await startCompany({ cfg: w.cfg, store: w.store, admission: w.admission, runner, clickup: w.clickup, context: w.context, pictures, key: 'k'.repeat(40), port: 0, home: w.r.root, tickMs: 20, firstListenMs: 3_600_000, readPc: async () => w.pc }, { log: () => {} });
  await c.dispatcher.queue(target('t1')); return { w, c, runner };
}
test('the company stops after the double check was let through and before its CLI is there: it is not started, and it was no try', async () => {
  const { w, c, runner } = await company(plays({ implement: [page] })); const real = w.store.update; let free; const held = new Promise((r) => { free = r; }); let caught = false;
  w.store.update = async (fn) => { if (w.t()?.turn?.step === 'double-check' && !caught) { caught = true; await held; } return real(fn); }; assert.ok(await until(() => caught)); const attempt = w.t().turn.attempt; const stopping = c.stop(); await stopping; free(); await sleep(80);
  assert.equal(runner.calls.filter((x) => x.step === 'double-check').length, 0); assert.equal(w.t().failures ?? 0, 0); assert.equal(w.t().turn, null); assert.equal(w.store.get().attempts[attempt], undefined); assert.equal(w.runs.length, 0); assert.equal((w.store.get().door ?? []).filter((d) => !d.answer).length, 0);
});
test('the company stops while a run starts and while it runs: nothing of it is left', { skip: canBox() ? false : 'this PC cannot make the box' }, async () => {
  for (const running of [false, true]) {
    const slow = scenes({ one: '() => new Promise((r) => setTimeout(r, 60000))' }); const { w, c } = await company(plays({ implement: [page], 'double-check': [{ hang: true, events: [(o) => { write(o, slow); send(o); return null; }] }] }), { box: 'real' }); assert.ok(await until(() => w.t()?.turn?.step === 'double-check')); const attempt = w.t().turn.attempt;
    assert.ok(await until(() => fs.existsSync(path.join(w.stateDir, 'pictures', attempt, 'record.json')))); if (running) assert.ok(await until(() => findAttempt(attempt).length > 0)); await c.stop(); assert.deepEqual(findAttempt(attempt), []); assert.equal(w.d.sheets('t1').length, 0);
  }
});
