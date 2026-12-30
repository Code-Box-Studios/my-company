// The whole product through its own HTTP API, with the demo's parts: the real Dispatcher, gate, stage machine, git
// and office server over made-up tickets and made-up bots.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { demoParts } from '../src/demo.mjs';
import { mended, startCompany } from '../src/main.mjs';

const demo = await demoParts({ turnMs: 120, port: 0 });
await demo.store.update((st) => mended(st, Date.UTC(2026, 0, 5, 9, 30))); // as if the state had come from its copy
const company = await startCompany(demo, { log: (e) => { console.error(e?.stack ?? e); } });
const origin = `http://localhost:${company.port}`; const cookie = `office_key_${company.port}=${company.key}`;
test.after(async () => { await company.stop(); await demo.cleanup(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => fetch(origin + url, { headers: { cookie } });
const send = (method) => (url, body) => fetch(origin + url, { method, headers: { cookie, origin, 'sec-fetch-site': 'same-origin', ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
const post = send('POST'); const del = send('DELETE');
const state = async () => (await get('/api/state')).json();
const tickets = async () => (await get('/api/tickets')).json();
async function until(fn, ms) { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`not reached in ${ms} ms: ${fn}`); await sleep(100); } }
// Every event of the stream from here on, until the returned function is called.
function listen(url, onEvent) {
  let buf = '';
  const req = http.get(origin + url, { headers: { cookie } }, (res) => { res.on('data', (d) => { buf += d; for (let i = buf.indexOf('\n\n'); i !== -1; i = buf.indexOf('\n\n')) { const line = buf.slice(0, i).split('\n').find((l) => l.startsWith('data: ')); buf = buf.slice(i + 2); if (line) onEvent(JSON.parse(line.slice(6))); } }); });
  req.on('error', () => {});
  return () => req.destroy();
}
// A team has one ticket. The tests here queue more than three, so each lets its bots go when it is done with them.
const letGo = async (id) => { const r = await post(`/api/ticket/release?id=${id}`); assert.ok([200, 409].includes(r.status)); };
// The list of tickets, read once through the office before anything is queued.
await until(async () => { await post('/api/tickets/refresh'); return (await tickets()).rows.length === 8; }, 20000);

test('an office that went on from its copy says so once, with the time', async () => {
  const notes = (await state()).door.filter((d) => d.kind === 'restored'); assert.equal(notes.length, 1); assert.equal(notes[0].blocking, false); assert.match(notes[0].question, /its copy of 5 Jan.*:30\. Look through your cards/); assert.equal((await post('/api/door/answer', { id: notes[0].id, choice: 'OK' })).status, 200);
});
test('queue to built through the office', async () => {
  assert.equal((await post('/api/queue?id=demo-happy')).status, 200); await until(async () => (await state()).tickets['demo-happy']?.stage === 'built', 60000);
  const s = await state(); assert.equal(s.tickets['demo-happy'].team, null); assert.deepEqual(demo.clickup.moves, [['demo-happy', 'in progress'], ['demo-happy', 'dev review']]);
});
test('the pictures of a ticket with a visible change are in the office, and so is the note its TA/QA filed', async () => {
  const pics = (await (await get('/api/ticket/pictures?id=demo-happy')).json()).pictures.map((p) => p.file); assert.deepEqual(pics, ['desktop-dark.png', 'desktop-light.png', 'phone-dark.png', 'phone-light.png', 'tablet-dark.png', 'tablet-light.png']);
  const pic = await get('/api/ticket/picture?id=demo-happy&file=phone-light.png'); assert.equal(pic.status, 200); assert.equal(pic.headers.get('content-type'), 'image/png'); assert.deepEqual([...new Uint8Array(await pic.arrayBuffer()).slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
  const notes = (await (await get('/api/memory?repo=demo-frontend')).json()).notes; assert.ok(notes.some((n) => /first name only/.test(n.title)), JSON.stringify(notes)); assert.ok(notes.length >= 3);
});
test('a question stops at the CEO door and an answer carries on', async () => {
  await post('/api/queue?id=demo-question'); const item = await until(async () => (await state()).door.find((d) => d.kind === 'question'), 60000);
  await post('/api/door/answer', { id: item.id, text: 'Use the v2 flow.' }); await until(async () => (await state()).tickets['demo-question']?.stage === 'built', 60000);
  assert.ok(demo.runner.calls.some((c) => c.prompt.includes('Use the v2 flow.'))); await letGo('demo-question');
});
test('a finished ticket waits for JB, who sees what it changes and merges it; the words on it say what it is', async () => {
  const card = async (id) => until(async () => (await state()).door.find((d) => !d.answer && d.ticket === id && ['review', 'conflict'].includes(d.kind)), 60000);
  const c = await card('demo-happy'); assert.equal(c.kind, 'review'); const { papers } = await (await get(`/api/door/item?id=${c.id}`)).json(); const now = (await state()).door.filter((d) => d.ticket === 'demo-happy'); assert.ok(papers.find((p) => p.files), JSON.stringify([papers, c.id, now])); const files = papers.find((p) => p.files).files; assert.deepEqual(files.map((f) => f.name).sort(), ['src/Greeting.tsx', 'src/time.ts']); assert.equal(papers.find((p) => p.pictures).pictures.length, 6);
  assert.match((await (await get(`/api/ticket/diff?card=${c.id}&file=src/time.ts`)).json()).text, /partOfDay/); assert.equal((await get(`/api/ticket/proof-picture?card=${c.id}&name=phone-light.png`)).status, 200);
  assert.equal((await post('/api/door/answer', { id: c.id, choice: 'Merge into development' })).status, 200); const t = await until(async () => { const x = (await state()).tickets['demo-happy']; return x.land.state === 'done' ? x : null; }, 60000); assert.deepEqual([t.kept != null, t.merged.by], [true, 'company']);
  // Then it goes to QA by itself, and its bots are free of it.
  const e = await until(async () => { const x = (await state()).tickets['demo-happy']; return x.qa?.state === 'done' ? x : null; }, 60000); assert.equal(e.kept, null); assert.match(e.qa.pr.url, /demo-frontend\/pull\/\d+$/); assert.deepEqual([e.qa.posted.length, e.qa.moved.length, e.qa.left.length, e.qa.unseen], [1, 1, 0, true]); assert.deepEqual(demo.clickup.moves.at(-1), ['demo-happy', 'ready for qa']);
});
test('the office runs with herdr gone', async () => { assert.ok(demo.runner.calls.length > 5); assert.ok(demo.runner.calls.every((c) => !Object.keys(c.env).some((k) => k.startsWith('HERDR_')))); });
test('the demo never touches the real state folder or a real CLI', () => { assert.ok(demo.stateDir.startsWith(os.tmpdir())); assert.equal(demo.realStarts, 0); });

// added in v7
test('an office is added, renamed and removed through the office, and the ticket list follows', async () => {
  const before = (await tickets()).rows.map((r) => r.offices); assert.equal((await post('/api/offices', { kind: 'company', name: 'Acme', folder: demo.acmeDir })).status, 200); assert.equal((await post('/api/offices', { kind: 'repo', name: 'App', company: 'co-acme', folder: demo.acmeDir + '/app' })).status, 200);
  assert.deepEqual((await state()).offices.companies.map((c) => c.id), ['browns', 'cbs', 'co-acme']); assert.equal((await post('/api/office?id=co-acme', { name: 'Acme Ltd' })).status, 200); assert.equal((await state()).offices.companies[2].name, 'Acme Ltd');
  assert.equal((await post('/api/queue?id=demo-happy&repo=App')).status, 400); // an added repo office is never a target
  assert.equal((await del('/api/office?id=co-acme')).status, 200); assert.deepEqual((await state()).offices.companies.map((c) => c.id), ['browns', 'cbs']); assert.deepEqual((await tickets()).rows.map((r) => r.offices), before);
});
// Each of these two tests queues tickets of its own, looks only at them, and frees their teams before it ends, so the order of the tests does not matter.
test('the door holds an approval, a question and a note, each of its own kind', async () => {
  await post('/api/queue?id=demo-fails'); await post('/api/queue?id=demo-ask');
  const of = async (id) => (await state()).door.find((d) => !d.answer && d.ticket === id);
  const failed = await until(() => of('demo-fails'), 60000); const asked = await until(() => of('demo-ask'), 60000); const note = (await state()).door.find((d) => !d.answer && !d.blocking);
  assert.deepEqual([failed.kind, failed.blocking, failed.choices], ['failed', true, ['Try again', 'Drop it']]); assert.deepEqual([asked.kind, asked.blocking, asked.choices], ['question', true, null]); assert.equal(asked.ask.type, 'answer'); assert.deepEqual([failed.ask.type, failed.ask.recommended], ['choose', 'Try again']); assert.ok(note, 'the note the demo starts with');
  await post('/api/door/answer', { id: failed.id, choice: 'Drop it' }); await post('/api/door/answer', { id: asked.id, text: 'Yes.' });
  await until(async () => { const t = (await state()).tickets; return t['demo-fails'].stage === 'dropped' && t['demo-ask'].stage === 'built'; }, 60000); await letGo('demo-ask');
});
test('an edit that was applied reaches its Junior\'s feed and the event stream, and the one that failed reaches neither', async () => {
  const seen = []; const stop = listen('/api/events', (e) => seen.push(e)); // every event from here on
  await post('/api/queue?id=demo-code'); const team = await until(async () => (await state()).tickets['demo-code']?.team, 60000);
  const feed = await until(async () => { const f = (await (await get(`/api/bot?id=junior-${team}`)).json()).feed; return f?.ticket === 'demo-code' && f.edits?.length ? f : null; }, 60000);
  assert.deepEqual(feed.edits.map((e) => [e.file, e.change]), [['src/applied.ts', 'edit']]); assert.equal(feed.code, (await state()).tickets['demo-code'].code);
  await until(async () => (await state()).tickets['demo-code'].stage === 'built', 60000); stop();
  const c = await until(async () => (await state()).door.find((d) => !d.answer && d.ticket === 'demo-code' && ['conflict', 'solved', 'merge-held'].includes(d.kind)), 60000);
  // its conflict with development was solved by the bot of that branch, and the company ran its checks on the result
  assert.deepEqual([c.kind, c.ask.files, c.ask.recommended], ['solved', ['src/applied.ts'], 'Merge into development'], JSON.stringify(c.ask)); assert.match(c.ask.need, /1 conflict is solved/); assert.match(c.ask.lines.join(' '), /Types: ok\. Tests: ok/);
  const { papers } = await (await get(`/api/door/item?id=${c.id}`)).json(); assert.match(JSON.stringify(papers), /rounds first, then takes zero as the lowest/);
  assert.equal((await post('/api/door/answer', { id: c.id, choice: 'Merge into development' })).status, 200); const t = await until(async () => { const x = (await state()).tickets['demo-code']; return x.land.state === 'done' ? x : null; }, 60000); assert.deepEqual([t.merged.by, t.merged.solved], ['company', 1]);
  const repo = demo.cfg.repos.find((r) => r.name === 'demo-frontend'); assert.match(execFileSync('git', ['--git-dir', repo.land.url, 'show', 'development:src/applied.ts'], { encoding: 'utf8' }), /Math\.max\(0, Math\.round\(price \* 100\) \/ 100\)/);
  assert.ok(seen.some((e) => e.type === 'edit' && e.edit.file === 'src/applied.ts')); assert.ok(!JSON.stringify(seen).includes('failed.ts')); await letGo('demo-code');
});
test('the limits are the demo\'s and are marked so', async () => { const l = await (await get('/api/limits')).json(); assert.equal(l.codex.plan, 'demo'); assert.equal(l.claude.ok, true); });
test('a ticket on a list two repositories share begins where the bots decide, and goes where JB says', async () => {
  assert.equal((await post('/api/ticket/release?id=demo-nothing')).status, 409); await post('/api/pause', { paused: true }); const r = await post('/api/queue?id=demo-shared'); assert.equal(r.status, 200); assert.deepEqual(await r.json(), { ok: true, code: 'DM-103', repo: 'demo-frontend', placed: 'bots' });
  assert.equal((await post('/api/ticket/move?id=demo-shared&repo=demo-scheduling')).status, 200); await post('/api/pause', { paused: false }); await until(async () => (await state()).tickets['demo-shared']?.stage === 'built', 60000);
  const t = (await state()).tickets['demo-shared']; assert.equal(t.repo, 'demo-scheduling'); assert.ok(t.rounds.plan >= 1, 'its plan went back once'); await letGo('demo-shared');
});
test('JB writes to a bot with no ticket and gets an answer', async () => {
  const r = await post('/api/chat', { bot: 'junior-3', text: 'Are you there?' }); assert.equal(r.status, 200);
  // JB's own words are the conversation; the bot's words come with its turn.
  const asked = Date.now(); // its team may have built a ticket before: the answer is the word it says from now on
  const said = await until(async () => (await (await get('/api/bot?id=junior-3')).json()).events.find((e) => e.kind === 'say' && e.at >= asked - 1000 && /demo/.test(e.text)), 20000); assert.match(said.text, /demo/); assert.ok(said.at > 0);
  const b = await (await get('/api/bot?id=junior-3')).json(); assert.deepEqual(b.chat.map((m) => m.text), ['Are you there?']); assert.equal(b.ticket, null);
});

test('a read of the list that JB asks for puts the next read by itself a whole round later', async () => {
  const before = Date.now(); const r = await post('/api/tickets/refresh'); assert.equal(r.status, 200);
  const t = await tickets(); assert.equal(t.everyMs, 12_000); // the demo reads every 12 seconds
  assert.ok(t.next > before + 10_000 && t.next <= Date.now() + 12_000, `next read in ${t.next - Date.now()} ms`);
});

// ---------- a ticket with a guide, read again after each answer, and a question asked twice ----------

test('a bot gets the ticket with its guide and the backend ticket, fresh after an answer, and its second question shows the answer it follows', async () => {
  // Nothing in this test may open a connection: the one download goes to the demo's own made-up fetch.
  const real = globalThis.fetch; const outside = [];
  globalThis.fetch = (url, ...rest) => { if (!String(url?.url ?? url).startsWith(origin)) { outside.push(String(url?.url ?? url)); throw new Error('a test opened a connection'); } return real(url, ...rest); };
  try {
    const mine = (s) => s.door.filter((d) => !d.answer && d.ticket === 'demo-guide' && d.kind === 'question');
    assert.equal((await post('/api/queue?id=demo-guide')).status, 200);
    const first = await until(async () => mine(await state())[0], 60000);
    assert.match(first.question, /closed day/); assert.equal('after' in first, false);
    const dir = path.join((await state()).tickets['demo-guide'].worktree, '.superpowers', 'company', 'DM-108', 'clickup');
    const read = (name) => fs.readFileSync(path.join(dir, name), 'utf8');
    assert.equal(demo.fetched.length, 1); assert.equal(new URL(demo.fetched[0]).hostname, 't0.p.clickup-attachments.com');
    assert.match(read('README.md'), /attachments\/hours-guide\.md/); assert.match(read(path.join('attachments', 'hours-guide.md')), /^# Opening hours: guide/);
    assert.match(read('related.md'), /DM-108-BE/); assert.match(read('related.md'), /24-hour times/);
    assert.ok(demo.runner.calls.some((c) => c.prompt.includes('`.superpowers/company/DM-108/clickup/`')), 'the plan brief names the folder');

    // Someone changes the guide and writes a comment in ClickUp while the question waits. Then JB answers.
    demo.setGuide('# Opening hours: guide, second version\n\nA closed day says "Closed".\n'); demo.comment('demo-guide', 'Changed the guide: a closed day says "Closed" now.');
    assert.equal((await post('/api/door/answer', { id: first.id, text: 'Say "Closed", as the guide has it.' })).status, 200);
    const second = await until(async () => mine(await state()).find((d) => d.id !== first.id), 60000);
    assert.match(second.question, /today be marked/); assert.equal(second.after.text, 'Say "Closed", as the guide has it.'); assert.ok(second.after.at >= first.raisedAt && second.after.at <= second.raisedAt);
    const again = mine(await state()); assert.equal(again.length, 1); assert.deepEqual(again[0], second); // the reload JB did: the same item, with the same answer above it
    assert.equal(demo.fetched.length, 2);
    assert.match(read(path.join('attachments', 'hours-guide.md')), /second version/); assert.match(read('README.md') + read('ticket.md'), /Changed the guide/);

    // Nothing that was kept holds the download token, and nothing left this PC.
    const kept = [JSON.stringify(await state()), JSON.stringify(demo.store.get()), ...fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f, 'utf8'))];
    for (const text of kept) assert.equal(text.includes('authz_token'), false);
    assert.deepEqual(outside, []);

    await post('/api/door/answer', { id: second.id, text: 'Yes, mark today.' }); await until(async () => (await state()).tickets['demo-guide']?.stage === 'built', 90000);
    assert.equal(mine(await state()).length, 0);
  } finally { globalThis.fetch = real; }
});
