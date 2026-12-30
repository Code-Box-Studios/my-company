import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { createPictures } from '../src/pictures.mjs';
import { canBox } from '../src/picturebox.mjs';
import { pinned } from '../src/pinned.mjs';
import { tempRepo, git } from './helpers/repo.mjs';
import { pictureTool, png, scenes } from './helpers/picture-tool.mjs';

const made = []; test.after(() => { for (const r of made) r.remove(); }); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REL = '.superpowers/company/OE-1/preview';

// box: what the box gives, a function of { only, text } where text is the scenes file it was handed. Without it the real box runs.
function rig(o = {}) {
  const r = tempRepo({ 'src/a.txt': 'x\n', '.gitignore': '.superpowers\n' }); made.push(r); const tool = pictureTool(r.root); const browsers = path.join(r.root, 'browsers'); const modules = path.join(r.root, 'node_modules'); for (const d of [browsers, modules]) fs.mkdirSync(d);
  const w = { r, wt: r.repo, tool, head: git(r.repo, 'rev-parse', 'HEAD'), runs: [], pc: { availGb: 20, pressure: 0, load1: 99, cores: 1 }, modules, dir: path.join(r.repo, REL), stateDir: path.join(r.root, 'state') };
  const box = async (a) => {
    const text = fs.readFileSync(a.scenes, 'utf8'); const ids = [...text.matchAll(/id: "([^"]+)"/g)].map((m) => m[1]); let stopped = null; const stop = new Promise((res) => { a.onStart(() => { stopped = 'It was stopped.'; res(); }); });
    const run = { ...a, text, ended: false }; w.runs.push(run); const said = await Promise.race([o.box({ only: a.only, text, ids, n: w.runs.length }), stop]) ?? {}; run.ended = true; if (stopped) return { ok: false, why: stopped, said: '', scenes: [], pictures: [] };
    const names = (said.names ?? a.only ?? ids); return { ok: true, why: null, said: 'no problems', scenes: ids, pictures: names.map((id) => ({ name: `${id}.png`, kind: 'sheet', data: png(`${id} ${w.runs.length}`) })), ...said };
  };
  w.p = createPictures({ cfg: { stateDir: w.stateDir, floors: { availGb: 4, pressure: 10 } }, ...(o.box ? { runBox: box, can: () => true } : {}), browsers, headOf: (wt) => git(wt, 'rev-parse', 'HEAD'), modulesOf: () => w.modules, readPc: async () => w.pc, every: 15, log: (e) => { throw e; }, ...(o.deps ?? {}) });
  w.repo = { name: 'r', path: r.repo, setup: { modules: [] }, pictures: { tool } };
  w.begin = (attempt = 'att-1', more = {}) => { const s = w.p.begin({ worktree: w.wt, code: 'OE-1', repo: w.repo, head: w.head, attempt, ...more }); return s; };
  w.write = (text) => { fs.mkdirSync(w.dir, { recursive: true }); fs.writeFileSync(path.join(w.dir, 'scenes.mjs'), text); };
  w.ask = async (only = null, ms = 4000) => { const id = crypto.randomUUID(); fs.writeFileSync(path.join(w.dir, `ask-${id}.json`), JSON.stringify({ id, only })); const f = path.join(w.dir, `answer-${id}.json`); for (const until = Date.now() + ms; Date.now() < until;) { if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8')); await sleep(10); } return null; };
  w.evidence = (attempt, more = {}) => w.p.evidence({ worktree: w.wt, code: 'OE-1', attempt, head: w.head, shots: null, ...more })?.sheets.map((s) => s.id) ?? null;
  w.names = (d) => { try { return fs.readdirSync(path.join(w.dir, 'out', d)).sort(); } catch { return []; } };
  return w;
}
const fine = { box: () => ({}) };

test('a request gives pictures, copies for the bot, an answer and a record of the company', async () => {
  const w = rig(fine); const s = w.begin(); s.open(); w.write(scenes({ one: '', two: '' })); const a = await w.ask();
  assert.equal(a.ok, true); assert.deepEqual(a.pictures, ['out/contact/one.png', 'out/contact/two.png']); assert.deepEqual([a.counts, a.missing], [['one', 'two'], []]); assert.match(a.said, /no problems/); assert.deepEqual(w.names('contact'), ['one.png', 'two.png']);
  await s.close(); const e = w.p.evidence({ worktree: w.wt, code: 'OE-1', attempt: 'att-1', head: w.head, shots: null }); assert.deepEqual([e.attempt, e.head, e.sheets.map((x) => x.id)], ['att-1', w.head, ['one', 'two']]); assert.ok(e.sheets.every((x) => x.file.startsWith(w.stateDir) && fs.readFileSync(x.file).equals(png(`${x.id} 1`))));
  assert.ok(!fs.readdirSync(w.dir).some((n) => n.startsWith('ask-'))); assert.equal(w.runs[0].head, w.head); assert.ok(w.runs[0].scenes.startsWith(w.stateDir)); // the company's own copy goes into the box
});
test('nothing is taken in before it is opened, and what an earlier turn asked is never answered', async () => {
  const w = rig(fine); w.write(scenes({ one: '' })); fs.writeFileSync(path.join(w.dir, 'ask-aaaaaaaa.json'), JSON.stringify({ id: 'aaaaaaaa' })); fs.writeFileSync(path.join(w.dir, 'answer-bbbbbbbb.json'), '{}'); const s = w.begin();
  assert.deepEqual(fs.readdirSync(w.dir).sort(), ['scenes.mjs', 'take.mjs']); const asked = w.ask(null, 300); await sleep(120); assert.equal(w.runs.length, 0); assert.equal(await asked, null); s.open(); await sleep(120); assert.equal(w.runs.length, 1); await s.close();
});
test('two requests are answered one after the other, and the ninth run is refused', async () => {
  let at = 0; let most = 0; const w = rig({ box: async () => { at += 1; most = Math.max(most, at); await sleep(15); at -= 1; return {}; } }); const s = w.begin(); s.open(); w.write(scenes({ one: '', two: '' })); const [a, b] = await Promise.all([w.ask(['one']), w.ask(['two'])]); assert.deepEqual([a.ok, b.ok, most], [true, true, 1]);
  for (let i = 0; i < 6; i++) assert.equal((await w.ask(['one'])).ok, true); const n = await w.ask(['one']); assert.equal(n.ok, false); assert.match(n.why, /8 runs/); assert.deepEqual([n.counts, n.missing], [['one', 'two'], []]); assert.equal(w.runs.length, 8); await s.close();
});
test('a run with a problem does not count, and takes the older picture of its scenes with it', async () => {
  const w = rig({ box: ({ n }) => (n === 2 ? { ok: false, why: 'The tool found a problem.', said: 'cut off' } : {}) }); const s = w.begin(); s.open(); w.write(scenes({ one: '', two: '' })); await w.ask(); const b = await w.ask(['two']);
  assert.deepEqual([b.ok, b.why, b.said, b.failed, b.counts, b.missing], [false, 'The tool found a problem.', 'cut off', ['out/failed/two.png'], [], ['two']]); assert.deepEqual([w.names('contact'), w.names('failed')], [['one.png'], ['two.png']]); const c = await w.ask(['two']); assert.deepEqual([c.ok, c.counts, c.missing], [true, ['one', 'two'], []]); await s.close(); assert.deepEqual(w.evidence('att-1'), ['one', 'two']);
});
test('pictures belong to one version of the scenes file', async () => {
  const w = rig({ box: ({ n }) => (n === 3 ? { ok: false, why: 'It did not end.', names: [] } : {}) }); const s = w.begin(); s.open(); w.write(scenes({ one: '', two: '' }, 'const shared = 1;')); await w.ask(); w.write(scenes({ one: '', two: '' }, 'const shared = 2;')); const b = await w.ask(['one']);
  assert.deepEqual([b.counts, b.missing], [[], ['two']]); assert.deepEqual(w.names('contact'), ['one.png']); w.write(scenes({ one: '', two: '' }, 'const shared = 3;')); const c = await w.ask(['one']); assert.deepEqual([c.ok, c.counts], [false, []]); assert.deepEqual(w.names('contact'), []); await s.close(); assert.equal(w.evidence('att-1'), null);
});
test('one scene of several is a try: nothing counts until every scene of the file has a picture', async () => {
  const w = rig(fine); const s = w.begin(); s.open(); w.write(scenes({ one: '', two: '' })); const a = await w.ask(['one']); assert.deepEqual([a.ok, a.pictures, a.counts, a.missing], [true, ['out/contact/one.png'], [], ['two']]); assert.equal(w.evidence('att-1'), null);
  const pc = w.pc; w.pc = { availGb: 2, pressure: 0 }; const b = await w.ask(); assert.deepEqual([b.ok, b.counts, b.missing], [false, [], ['two']]); assert.match(b.why, /only 2 GB of memory/); assert.equal(w.evidence('att-1'), null); assert.equal(w.evidence(null, { shots: { attempt: 'att-1', head: w.head } }), null);
  w.pc = pc; const c = await w.ask(['two']); assert.deepEqual([c.counts, c.missing], [['one', 'two'], []]); await s.close(); assert.deepEqual(w.evidence('att-1'), ['one', 'two']);
});
test('the last run is gone and a scene has no picture: it says that none count', async () => {
  const w = rig(fine); const s = w.begin(); s.open(); w.write(scenes({ one: '', two: '' })); for (let i = 0; i < 8; i++) await w.ask(['one']); const n = await w.ask(['two']); assert.deepEqual([n.ok, n.counts, n.missing], [false, [], ['two']]); assert.match(n.why, /8 runs.*does not count.*no picture of two/); await s.close(); assert.equal(w.evidence('att-1'), null);
});
test('a scenes file that was changed after the last run voids what was taken', async () => {
  const w = rig(fine); const s = w.begin(); s.open(); w.write(scenes({ one: '' })); await w.ask(); await s.close(); assert.deepEqual(w.evidence('att-1'), ['one']); w.write(scenes({ one: '' }, '// a word')); assert.equal(w.evidence('att-1'), null); w.write(scenes({ one: '' })); assert.deepEqual(w.evidence('att-1'), ['one']); fs.rmSync(path.join(w.dir, 'scenes.mjs')); assert.equal(w.evidence('att-1'), null);
});
test('a turn that asked has only its own, a turn that did not may use the accepted one of the same commit', async () => {
  const w = rig({ box: ({ n }) => (n === 2 ? { ok: false, why: 'no', names: [] } : {}) }); let s = w.begin(); s.open(); w.write(scenes({ one: '' })); await w.ask(); await s.close(); const shots = { attempt: 'att-1', head: w.head };
  s = w.begin('att-2'); s.open(); await s.close(); assert.deepEqual(w.evidence('att-2', { shots }), ['one']); assert.deepEqual(w.evidence(null, { shots }), ['one']); assert.equal(w.evidence('att-2'), null); assert.equal(w.p.asked('att-2'), false);
  s = w.begin('att-3'); s.open(); await w.ask(); await s.close(); assert.equal(w.p.asked('att-3'), true); assert.equal(w.evidence('att-3', { shots }), null); assert.equal(w.evidence(null, { shots, head: 'f'.repeat(40) }), null); assert.equal(w.evidence(null, { shots: { ...shots, head: 'f'.repeat(40) } }), null);
});
test('a commit made while the pictures are taken makes them worthless', async () => {
  const w = rig({ box: async () => { fs.writeFileSync(path.join(w.wt, 'late.txt'), 'x'); git(w.wt, 'add', 'late.txt'); git(w.wt, 'commit', '-q', '-m', 'late'); return {}; } }); const s = w.begin(); s.open(); w.write(scenes({ one: '' })); const a = await w.ask(); assert.equal(a.ok, false); assert.match(a.why, /commit/); await s.close(); assert.equal(w.evidence('att-1'), null); assert.deepEqual(w.names('contact'), []);
});
test('what is missing is said in words', async () => {
  const w = rig(fine); const s = w.begin(); s.open(); assert.match((await w.ask()).why, /no scenes file/); w.write('x'.repeat(400_000)); assert.match((await w.ask()).why, /larger than/); w.write(scenes({ one: '' })); w.modules = null; assert.match((await w.ask()).why, /packages of this commit/); w.modules = '/x'; w.pc = { availGb: 2, pressure: 0 }; assert.match((await w.ask()).why, /only 2 GB of memory/); assert.equal(w.runs.length, 0); await s.close(); assert.equal(w.evidence('att-1'), null);
});
test('closing it kills the run and nothing comes of it, whenever it happens', async () => {
  const hang = { box: () => new Promise(() => {}) }; const w = rig(hang); w.write(scenes({ one: '' })); const a = w.begin(); await a.close(); await a.close(); a.open(); assert.equal(await w.ask(null, 120), null); assert.equal(w.runs.length, 0);
  const b = w.begin('att-2'); b.open(); const asked = w.ask(null, 500); while (!w.runs.length) await sleep(5); await b.close(); await b.close(); assert.equal(await asked, null); assert.equal(w.evidence('att-2'), null); assert.deepEqual(w.names('contact'), []);
  let go; const slow = rig({ box: () => ({}), deps: { readPc: () => new Promise((r) => { go = () => r({ availGb: 20, pressure: 0 }); }) } }); slow.write(scenes({ one: '' })); const c = slow.begin('att-3'); c.open(); const late = slow.ask(null, 400); while (!go) await sleep(5); const closing = c.close(); go(); await closing; assert.equal(await late, null); assert.equal(slow.runs.length, 0);
});
test('once it is sealed, nothing begins and nothing opens any more', async () => {
  const w = rig(fine); w.write(scenes({ one: '' })); const a = w.begin(); w.p.seal(); a.open(); assert.equal(await w.ask(null, 120), null); assert.equal(w.begin('att-2'), null); await w.p.drain(); assert.equal(w.runs.length, 0);
});
test('links and moved folders lead nowhere', async () => {
  const w = rig(fine); const out = path.join(w.r.root, 'outside'); fs.mkdirSync(path.join(out, 'preview'), { recursive: true }); fs.writeFileSync(path.join(out, 'secret.mjs'), scenes({ stolen: '' })); fs.mkdirSync(path.dirname(w.dir), { recursive: true }); fs.symlinkSync(path.join(out, 'preview'), w.dir); assert.equal(w.begin(), null); fs.rmSync(w.dir);
  let s = w.begin(); s.open(); fs.symlinkSync(path.join(out, 'secret.mjs'), path.join(w.dir, 'scenes.mjs')); assert.match((await w.ask()).why, /no scenes file/); fs.rmSync(path.join(w.dir, 'scenes.mjs')); w.write(scenes({ one: '' })); fs.symlinkSync(path.join(out, 'preview'), path.join(w.dir, 'out')); const a = await w.ask(); assert.deepEqual(a.pictures, []); assert.deepEqual(a.counts, ['one']); await s.close(); assert.deepEqual(fs.readdirSync(path.join(out, 'preview')), []);
  // The folder is swapped for a link right after the company opened it: before it reads, and before it writes.
  const v = rig({ ...fine, deps: { pin: (root, rel, o) => { const p = pinned(root, rel, o); if (p && v.swap) { v.swap = false; fs.renameSync(v.dir, `${v.dir}-moved`); fs.symlinkSync(out, v.dir); } return p; } } }); s = v.begin(); s.open(); v.write(scenes({ one: '' })); const before = fs.readdirSync(out).sort(); v.swap = true; await sleep(150); await s.close(); assert.deepEqual(fs.readdirSync(out).sort(), before); assert.deepEqual(fs.readdirSync(path.join(out, 'preview')), []);
});
test('a record nobody refers to is swept away', async () => {
  const w = rig(fine); w.write(scenes({ one: '' })); for (const a of ['att-1', 'att-2']) { const s = w.begin(a); s.open(); await w.ask(); await s.close(); } const open = w.begin('att-3'); open.open(); await w.ask(); w.p.sweep(new Set(['att-2'])); assert.deepEqual(['att-1', 'att-2', 'att-3'].map((a) => w.p.asked(a)), [false, true, true]); await open.close();
});
test('whether a repository can have pictures is said with the reason', () => {
  const w = rig(fine); assert.deepEqual(w.p.ready(w.repo), { ok: true, why: null }); assert.equal(w.p.ready({ ...w.repo, pictures: null }).ok, false); assert.match(w.p.ready({ ...w.repo, pictures: { tool: '/nowhere' } }).why, /shoot\.mjs/); assert.match(w.p.ready({ ...w.repo, setup: { modules: ['packages/a/node_modules'] } }).why, /several packages/);
  const v = rig({ ...fine, deps: { can: () => false } }); assert.match(v.p.ready(v.repo).why, /memory/); assert.match(rig({ ...fine, deps: { browsers: '/nowhere' } }).p.ready(w.repo).why, /browser/);
});
test('the real thing: the script of the bot, the box, and the pictures back', { skip: canBox() ? false : 'this PC cannot make the box' }, async () => {
  const w = rig(); const s = w.begin(); s.open(); w.write(scenes({ one: '', two: "() => ({ bad: 'text is cut off' })" })); const take = (...a) => new Promise((res) => { let out = ''; const c = spawn(process.execPath, [path.join(w.dir, 'take.mjs'), ...a]); c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; }); c.on('close', (code) => res({ code, out })); });
  const a = await take('one'); assert.equal(a.code, 0, a.out); assert.match(a.out, /out\/contact\/one\.png/); assert.match(a.out, /Not taken yet: two/); const b = await take(); assert.equal(b.code, 1); assert.match(b.out, /text is cut off/); assert.match(b.out, /out\/failed\/two\.png/); const c = await take('one', 'two'); assert.equal(c.code, 2); await s.close(); assert.equal(w.evidence('att-1'), null);
});
