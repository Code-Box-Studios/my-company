import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { plays, cleanupWorlds, dirOf } from './helpers/world.mjs';
import { git } from './helpers/repo.mjs';
import { rig, solves, MERGE, BACK, MINE, AGAIN } from './helpers/landing-rig.mjs';
import { createServer } from '../src/server.mjs';
import { createReview } from '../src/review.mjs';

const servers = []; test.after(async () => { for (const s of servers) { s.closeAllConnections?.(); await new Promise((r) => s.close(r)); } cleanupWorlds(); });
const key = 'k'.repeat(40); const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

// The office over a finished ticket. `shots`: the pictures each double check leaves, newer than the commit they show.
async function office(o = {}) {
  let n = 0; const shots = o.shots ?? [];
  const w = await rig({ script: plays({ 'double-check': Array.from({ length: 4 }, () => ({ before: (x) => { const dir = path.join(dirOf(x), 'preview/out/contact'); for (const name of shots[n] ?? []) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), Buffer.concat([PNG, Buffer.from(String(n))])); const later = Date.now() / 1000 + 5; fs.utimesSync(path.join(dir, name), later, later); } n += 1; } })), ...(o.over ?? {}) }), ...(o.world ?? {}) });
  w.pokes = 0; const server = createServer({ cfg: w.cfg, store: w.store, dispatcher: w.d, clickup: w.clickup, key, deps: { home: w.r.root, review: createReview(w.parts), poke: () => { w.pokes += 1; }, readPc: async () => ({ availGb: 20, memPct: 30, pressure: 0, load1: 1, cores: 16 }) } });
  servers.push(server); await new Promise((r) => server.listen(0, '127.0.0.1', r)); const { port } = server.address();
  const req = (method, url, body) => new Promise((resolve, reject) => {
    const text = body ? JSON.stringify(body) : null; const headers = { host: `localhost:${port}`, cookie: `office_key_${port}=${key}`, ...(text ? { origin: `http://localhost:${port}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } : {}) };
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers }, (res) => { const all = []; res.on('data', (d) => all.push(d)); res.on('end', () => { const raw = Buffer.concat(all); resolve({ status: res.statusCode, type: res.headers['content-type'], raw, json: () => JSON.parse(raw) }); }); }); r.on('error', reject); r.end(text ?? undefined);
  });
  w.read = (url) => req('GET', url); w.answer = (id, choice, text) => req('POST', '/api/door/answer', { id, choice, ...(text != null ? { text } : {}) });
  w.papers = async (id) => (await w.read(`/api/door/item?id=${id}`)).json().papers; w.diff = (card, file) => w.read(`/api/ticket/diff?card=${card}&file=${encodeURIComponent(file)}`); w.pic = (card, name) => w.read(`/api/ticket/proof-picture?card=${card}&name=${encodeURIComponent(name)}`);
  return w;
}
const paper = (list, title) => list.find((p) => p.title === title);

test('the card opens with what the ticket changes: pictures, files, commits, what the TA/QA said', async () => {
  const w = await office({ shots: [['desktop-light.png', 'mobile-dark.png']] }); await w.build(); const c = w.card(); const tip = w.tip(); const own = git(w.t().worktree, 'show', '--name-only', '--format=', tip).split('\n').filter(Boolean);
  const list = await w.papers(c.id); assert.deepEqual(paper(list, 'Screenshots').pictures, ['desktop-light.png', 'mobile-dark.png']); assert.equal(paper(list, 'What the TA/QA reported').text, 's');
  const ch = paper(list, 'What changes in development'); assert.deepEqual(ch.files.map((f) => [f.name, f.added, f.removed, f.own, f.both]), own.map((n) => [n, 1, 0, true, false])); assert.deepEqual([ch.added, ch.removed, ch.left], [own.length, 0, 0]);
  assert.deepEqual(paper(list, 'Commits').commits.map((x) => [x.sha, x.subject]), [[tip.slice(0, 7), git(w.t().worktree, 'log', '-1', '--format=%s')]]);
  const d = await w.diff(c.id, own[0]); assert.equal(d.status, 200); assert.deepEqual([d.json().card, d.json().work, d.json().file, d.json().clipped], [c.id, tip, own[0], false]); assert.match(d.json().text, /^\+x$/m);
  for (const f of ['README.md', 'dev.txt', '../../etc/passwd', '', ':(glob)*']) assert.equal((await w.diff(c.id, f)).status, 404, f);
  const p = await w.pic(c.id, 'desktop-light.png'); assert.equal(p.status, 200); assert.equal(p.type, 'image/png'); assert.ok(p.raw.subarray(0, 8).equals(PNG)); for (const n of ['../proof.json', 'nope.png', '']) assert.equal((await w.pic(c.id, n)).status, 404, n);
  const t = (await w.read('/api/state')).json().tickets.t1; assert.deepEqual(t.land, { state: 'ask', why: null, nextAt: null, card: c.id, sending: false }); assert.equal(t.merged, null);
});
test('an old tab: its card was replaced and other pictures were taken; it gets 404 and never the new ones', async () => {
  const w = await office({ shots: [['one.png'], ['one.png', 'two.png']] }); await w.build(); const old = w.card(); assert.equal((await w.pic(old.id, 'one.png')).status, 200); const file = paper(await w.papers(old.id), 'What changes in development').files[0].name;
  await w.press(BACK, 'Make it blue'); const now = w.card(); assert.notEqual(now.id, old.id); assert.deepEqual(await w.papers(old.id), []); assert.equal((await w.pic(old.id, 'one.png')).status, 404); assert.equal((await w.diff(old.id, file)).status, 404);
  assert.equal((await w.pic(now.id, 'one.png')).raw.at(-1), '1'.charCodeAt(0)); assert.deepEqual(paper(await w.papers(now.id), 'Screenshots').pictures, ['one.png', 'two.png']); assert.equal((await w.diff(now.id, file)).status, 200);
});
test('only the card of now is read, only while it is open, and a picture is never a link', async () => {
  const w = await office({ shots: [['one.png']] }); await w.build(); const c = w.card(); const file = paper(await w.papers(c.id), 'What changes in development').files[0].name; const all = async () => [(await w.papers(c.id)).length > 0, (await w.pic(c.id, 'one.png')).status, (await w.diff(c.id, file)).status]; assert.deepEqual(await all(), [true, 200, 200]);
  const set = (id) => w.store.update((st) => { st.tickets.t1.land.card = id; }); await set('door-other'); assert.deepEqual(await all(), [false, 404, 404]); await set(c.id); assert.deepEqual(await all(), [true, 200, 200]);
  const shot = path.join(w.stateDir, 'proof', 't1', w.tip(), 'pictures', 'one.png'); fs.rmSync(shot); fs.symlinkSync('/etc/hostname', shot); assert.equal((await w.pic(c.id, 'one.png')).status, 404); await w.say(MERGE); assert.deepEqual(await all(), [false, 404, 404]);
});
test('a file that is being read while its card is replaced does not come any more', async () => {
  const w = await office(); await w.build(); const c = w.card(); const file = paper(await w.papers(c.id), 'What changes in development').files[0].name; let go; const wait = new Promise((r) => { go = r; }); let asked; const begun = new Promise((r) => { asked = r; });
  w.hook.fn = async (a) => { if (a.includes('diff')) { w.hook.fn = null; asked(); await wait; } return null; }; const old = w.diff(c.id, file); await begun; await w.store.update((st) => { st.tickets.t1.land.card = 'door-other'; }); go(); assert.equal((await old).status, 404); await w.store.update((st) => { st.tickets.t1.land.card = c.id; }); assert.equal((await w.diff(c.id, file)).status, 200);
  let go2; const wait2 = new Promise((r) => { go2 = r; }); let asked2; const begun2 = new Promise((r) => { asked2 = r; }); w.hook.fn = async (a) => { if (a[0] === 'log') { w.hook.fn = null; asked2(); await wait2; } return null; }; const list = w.papers(c.id); await begun2; await w.store.update((st) => { st.tickets.t1.land.card = 'door-other'; }); go2(); assert.deepEqual(await list, []);
});
test('the answers the office takes: words with "Send it back", the card of now, and no bots at work', async () => {
  const w = await office(); await w.build(); const c = w.card(); for (const words of [undefined, '', '  \n']) { const r = await w.answer(c.id, BACK, words); assert.equal(r.status, 400); assert.equal(r.json().why, 'Write what has to change'); } assert.equal(w.card().id, c.id);
  await w.d.bringBack('t1'); for (const x of [MERGE, MINE, BACK]) { const r = await w.answer(c.id, x, 'words'); assert.equal(r.status, 409); assert.equal(r.json().why, 'The bots are working on it now.'); } await w.rest(); assert.equal(w.card().id, c.id);
  await w.store.update((st) => { st.tickets.t1.land.card = 'door-other'; }); const pokes = w.pokes; const r = await w.answer(c.id, MERGE); assert.equal(r.status, 409); assert.match(r.json().why, /has changed/); assert.ok(w.pokes > pokes); await w.store.update((st) => { st.tickets.t1.land.card = c.id; });
  assert.equal((await w.answer(c.id, MERGE)).status, 200); await w.rest(); const t = (await w.read('/api/state')).json().tickets.t1; assert.equal(t.land.state, 'done'); assert.equal(t.merged.by, 'company'); assert.equal((await w.answer(c.id, MERGE)).status, 400);
});
test('a conflict: the files both sides changed come first and show both sides', async () => {
  const w = await office(); await w.build(); const [file] = git(w.t().worktree, 'show', '--name-only', '--format=', 'HEAD').split('\n').filter(Boolean); w.theirs(file, 'theirs\n'); await w.listed(); await w.rest(); const c = w.card(); assert.equal(c.kind, 'conflict');
  const f = paper(await w.papers(c.id), 'What changes in development').files[0]; assert.deepEqual([f.name, f.both], [file, true]); const { text } = (await w.diff(c.id, file)).json(); assert.match(text, /^\+<{7}/m); assert.match(text, /^\+>{7}/m);
});
// A ticket and development that changed the same line, in the office.
const F = 'README.md'; const clash = async (turns, world = {}) => { const w = await office({ world: { solve: true, ...world }, over: { implement: [{ before: (o) => fs.writeFileSync(path.join(o.cwd, F), 'mine\n') }], solve: turns } }); w.theirs(F, 'theirs\n'); await w.build(); return w; };
test('a solved conflict: how each file was solved, what the check said, and the solved files, not the ones with markers', async () => {
  const w = await clash([1, 2].map(() => solves({ [F]: 'both\n', 'dev.txt': 'more\n' }, { summary: 'Both lines stay.', files: [{ file: F, how: 'Kept both.' }], extra: [{ file: 'dev.txt', why: 'It names the line.' }] })), { checks: [{ name: 'Types', run: ['sh', '-c', 'echo no such type; exit 1'] }] }); const c = w.card(); assert.equal(c.kind, 'solved'); const list = await w.papers(c.id);
  assert.deepEqual(paper(list, 'How the conflicts were solved').points, ['Both lines stay.', `${F}: Kept both.`, 'dev.txt, changed beside them: It names the line.']); assert.match(paper(list, 'What the check "Types" said').text, /no such type/); const files = paper(list, 'What changes in development').files; assert.deepEqual([files[0].name, files[0].both], [F, true]); assert.ok(files.some((f) => f.name === 'dev.txt'));
  const { text } = (await w.diff(c.id, F)).json(); assert.match(text, /^-theirs$/m); assert.match(text, /^\+both$/m); assert.doesNotMatch(text, /[<>]{7}/);
});
test('the answers a solved card takes: words with "Solve it differently", an old tab is refused, and one press merges', async () => {
  const w = await clash([solves({ [F]: 'one\n' }), solves({ [F]: 'two\n' })]); const c = w.card(); for (const words of [undefined, ' ']) { const r = await w.answer(c.id, AGAIN, words); assert.deepEqual([r.status, r.json().why], [400, 'Write what has to change']); } assert.equal((await w.answer(c.id, null, 'words alone')).status, 400);
  assert.equal((await w.answer(c.id, AGAIN, 'Say two.')).status, 200); await w.rest(); const now = w.card(); assert.notEqual(now.id, c.id); assert.equal((await w.answer(c.id, MERGE)).status, 400); assert.deepEqual(await w.papers(c.id), []); assert.equal((await w.diff(c.id, F)).status, 404); await w.rest(); assert.equal(w.merges(), 0);
  assert.equal((await w.answer(now.id, MERGE)).status, 200); await w.rest(); assert.equal(git(w.r.remote, 'show', `development:${F}`), 'two'); assert.equal((await w.read('/api/state')).json().tickets.t1.merged.by, 'company');
});
test('the question of the bot that solves a conflict: an option, or his own words, and the files it is about', async () => {
  const q = solves({}, { outcome: 'question', question: 'Which one?', why: 'They differ.', options: [{ label: 'Mine', means: 'The ticket.' }, { label: 'Theirs', means: 'Development.' }], recommended: 'Mine', because: 'newer' }); const w = await clash([q, q, solves({ [F]: 'x\n' })]); const c = w.card(); assert.equal(c.kind, 'merge-question'); const list = await w.papers(c.id); assert.equal(paper(list, 'What changes in development').files[0].name, F); assert.equal(paper(list, 'Commits').commits.length, 1);
  assert.equal((await w.answer(c.id, 'Not one of them')).status, 400); assert.equal((await w.answer(c.id, 'Mine')).status, 200); await w.rest(); const d = w.card(); assert.equal((await w.answer(d.id, null, 'Take mine.')).status, 200); await w.rest(); assert.equal(w.card().kind, 'solved');
});
test('a card that only says what is wrong has no files, and what cannot be read says so', async () => {
  const w = await office(); await w.build(); fs.writeFileSync(path.join(w.t().worktree, 'loose.txt'), 'x\n'); await w.store.update((st) => { st.tickets.t1.land = null; }); await w.rest(); const held = w.cards().find((d) => d.kind === 'merge-held'); assert.ok(held); assert.equal(paper(await w.papers(held.id), 'What changes in development'), undefined); assert.equal((await w.diff(held.id, 'a')).status, 404);
  const v = await office(); await v.build(); const c = v.card(); v.hook.fn = (a) => (a.includes('merge-tree') ? { ok: false, code: 128, out: '', err: 'fatal: gone' } : null); assert.match(paper(await v.papers(c.id), 'What changes in development').note, /could not be read: .*gone/); v.hook.fn = null; assert.ok(paper(await v.papers(c.id), 'What changes in development').files.length, 'and it is read again the next time');
});
test('an answer nobody has read yet is not lost when a talk begins', async () => {
  const w = await office(); const t = await w.build(); await w.say(BACK, 'Make the button blue'); fs.writeFileSync(path.join(t.worktree, 'late.txt'), 'x\n'); git(t.worktree, 'add', 'late.txt'); git(t.worktree, 'commit', '-q', '-m', 'late'); await w.d.bringBack('t1'); await w.drain(); assert.equal(w.t().stage, 'built'); await w.rest(); assert.match(w.runner.calls.filter((x) => x.step === 'plan').at(-1).prompt, /Make the button blue/); assert.equal(w.t().kept, t.kept); assert.equal(w.merges(), 0);
  await w.say(MERGE); await w.d.bringBack('t1'); await w.rest(); assert.equal(w.t().land.state, 'done', 'the talk changed nothing, so his word holds');
});
