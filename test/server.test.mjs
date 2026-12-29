import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openState } from '../src/state.mjs';
import { createServer } from '../src/server.mjs';
import { raise } from '../src/door.mjs';
import { fakeWorld, cleanup, ME, CFG } from './helpers/fake-clickup.mjs';

const MAIN = fileURLToPath(new URL('../src/main.mjs', import.meta.url));
const dirs = []; const servers = [];
test.after(async () => { for (const s of servers) { s.closeAllConnections?.(); await new Promise((r) => s.close(r)); } for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); cleanup(); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One office on a port of its own, with a made-up ClickUp, a made-up Dispatcher and a made-up home folder.
async function office(o = {}) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'company-server-'))); dirs.push(home);
  for (const d of ['Clients/acme/app/.git', 'Documents/Github/oxygenrx-frontend', 'wt', '.local/state/my-company']) fs.mkdirSync(path.join(home, d), { recursive: true });
  const stateDir = path.join(home, '.local/state/my-company'); const store = await openState(stateDir);
  const cu = await fakeWorld({ abc123xyz: 'selected for development', shared1xyz: 'selected for development', other9xyz: 'in progress' },
    { store, list: { abc123xyz: 'L1', shared1xyz: 'SHARED', other9xyz: 'L9' }, names: { abc123xyz: '[OE-1] A ticket', shared1xyz: '[OE-2] Shared', other9xyz: '[XX-9] Elsewhere' } });
  const cfg = { ...(o.cfg ?? {}), stateDir, port: 0, floors: { availGb: 4, pressure: 10, estGb: 0.6 }, staffDefaults: { listener: { model: 'haiku', effort: null } },
    repos: CFG.repos.map((r) => ({ ...r, office: 'browns', path: path.join(home, 'Documents/Github', r.name), worktreeDir: path.join(home, 'wt', r.name) })) };
  const row = (id, listId, name, status = 'selected for development') => ({ id, status, priority: null, name, tags: [], listId, parentId: null });
  await store.update((st) => { st.me = { id: String(ME.id), username: 'JB' }; st.listener = { rows: [row('abc123xyz', 'L1', '[OE-1] A ticket'), row('shared1xyz', 'SHARED', '[OE-2] Shared'), row('other9xyz', 'L9', '[XX-9] Elsewhere', 'in progress')], at: 1000, error: null, pending: [], news: {} }; });
  const f = { home, stateDir, store, cu, cfg, ready: true, queued: [], instructed: [], said: [], listeners: [], feeds: {}, working: {}, listens: 0, pokes: 0, approved: [], rejected: [], acmeDir: path.join(home, 'Clients/acme'), started: cu.specs };
  f.dispatcher = {
    ready: () => f.ready, on: (fn) => { f.listeners.push(fn); }, emit: (e) => { for (const fn of f.listeners) fn(e); },
    queue: async (t) => { f.queued.push(t); return o.queueRefuses ? { ok: false, why: 'the bots already have this ticket' } : { ok: true }; },
    instruct: async (id, text) => { f.instructed.push([id, text]); return o.instructRefuses ? { ok: false, why: 'the bots do not have that ticket' } : { ok: true, instructions: text ? { text, at: 5 } : null, running: false }; },
    move: async (id, repo) => { (f.moved ??= []).push([id, repo]); return id === 'abc123xyz' ? { ok: true, repo } : { ok: false, why: 'the bots do not have that ticket' }; },
    ask: async (id, text) => { (f.asked ??= []).push([id, text]); return { ok: true, how: 'started' }; },
    unqueue: async (id) => ({ ok: id === 'abc123xyz' }), pause: async (on) => { await store.update((st) => { st.paused = Boolean(on); }); },
    feedOf: (id) => f.feeds[id] ?? null, working: (id) => f.working[id] ?? null, turnOf: () => null, codexHome: path.join(stateDir, 'codex-home'),
  };
  const notes = { 'company-a.md': '---\nkind: finding\n---\n\nA note.\n' };
  f.memory = { forRepo: (name) => (name === 'oxygenrx-frontend' ? { list: () => [{ file: 'company-a.md', kind: 'finding', title: 'A' }], read: (file) => { if (!notes[file]) throw new Error('not a note of the memory folder'); return notes[file]; }, approve: async (id) => { f.approved.push(id); return { filed: true, file: 'company-rule.md' }; }, reject: async (id) => { f.rejected.push(id); } } : null) };
  f.limits = { get: () => ({ claude: { ok: false, why: 'no reading yet', setup: 'node /x --' }, codex: { ok: true, at: 5, plan: 'pro', windows: [{ name: '5-hour', used: 12, resetsAt: 9 }] } }), refresh: async () => (o.limitsBusy ? { ok: false, busy: true, why: 'only 3 GB of memory free' } : { ok: true }) };
  const chat = {
    say: async (d, s, m) => { f.said.push(m); if (m.bot === 'pr-checker' && m.ticket) throw new Error('pr-checker does not work on tickets'); return { id: 'msg-1', how: 'started' }; },
    interrupt: async (d, s, bot) => ({ ok: bot === 'senior-1' }), takeOver: async (d, s, ticket, bot) => { if (ticket !== 'abc123xyz') throw new Error('no team is working on that ticket'); return { command: 'cd /w && claude --resume x', bot: bot ?? 'senior-1', session: 'x' }; },
    giveBack: async (d, s, ticket) => { if (ticket !== 'abc123xyz') throw new Error('JB has not taken that ticket over'); return { ok: true, step: 'review-code' }; },
  };
  f.key = 'k'.repeat(40);
  f.server = createServer({ cfg, store, dispatcher: f.dispatcher, clickup: cu.clickup, memory: f.memory, limits: f.limits, key: f.key,
    deps: { home, chat, readPc: async () => ({ availGb: 20, memPct: 30, pressure: 0, load1: 1, cores: 16 }), hand: () => [{ pid: 9, kind: 'claude', cwd: path.join(home, 'Documents/cbs/x'), office: 'cbs', repo: null, working: true }], ...(o.tracking ? { tracking: o.tracking } : {}), ...(o.nextListen ? { nextListen: o.nextListen } : {}), setup: () => o.missing ?? [], blockers: () => (o.missing ?? []).map((x) => `${x.what} (${x.fix})`), listen: async () => { f.listens += 1; return o.listenBusy ? { ok: false, busy: true, why: 'a ClickUp run is already going' } : { ok: true, events: 0 }; }, poke: () => { f.pokes += 1; }, now: () => 5000 } });
  servers.push(f.server); await new Promise((r) => f.server.listen(0, '127.0.0.1', r)); f.port = f.server.address().port; f.origin = `http://localhost:${f.port}`;

  // A request as a browser on the office's own page would send it, unless the test says otherwise. A header set to
  // null is left out.
  f.req = (method, url, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const text = body === undefined || body === null ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const all = { host: `localhost:${f.port}`, cookie: `office_key_${f.port}=${f.key}`, ...(method === 'GET' ? {} : { origin: f.origin, 'sec-fetch-site': 'same-origin' }), ...(text != null ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text) } : {}), ...headers };
    for (const k of Object.keys(all)) if (all[k] === null || all[k] === '') delete all[k];
    const r = http.request({ host: '127.0.0.1', port: f.port, method, path: url, headers: all }, (res) => { let data = ''; res.on('data', (d) => { data += d; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: data, json: () => JSON.parse(data) })); });
    r.on('error', reject); r.end(text ?? undefined);
  });
  f.get = (url, headers) => f.req('GET', url, { headers }); f.post = (url, body, headers) => f.req('POST', url, { body, headers }); f.del = (url, headers) => f.req('DELETE', url, { headers });
  // The first `count` events of the stream that pass `want`, after `act` has run.
  f.events = (act, count = 1, want = () => true, waitMs = 1500) => new Promise((resolve, reject) => {
    const got = []; let buf = '';
    const r = http.request({ host: '127.0.0.1', port: f.port, path: '/api/events', headers: { host: `localhost:${f.port}`, cookie: `office_key_${f.port}=${f.key}` } }, (res) => {
      const done = () => { clearTimeout(timer); r.destroy(); resolve({ status: res.statusCode, type: res.headers['content-type'], got }); };
      const timer = setTimeout(done, waitMs);
      res.on('data', (d) => { buf += d; for (let i = buf.indexOf('\n\n'); i !== -1; i = buf.indexOf('\n\n')) { const block = buf.slice(0, i); buf = buf.slice(i + 2); const line = block.split('\n').find((l) => l.startsWith('data: ')); if (!line) continue; const e = JSON.parse(line.slice(6)); if (want(e)) got.push(e); if (got.length >= count) done(); } });
      setTimeout(() => { Promise.resolve(act()).catch(reject); }, 30);
    });
    r.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); }); r.end();
  });
  return f;
}

test('the key in the URL only works at /enter', async () => {
  const f = await office(); const r = await f.get(`/enter?key=${f.key}`, { cookie: null }); assert.equal(r.status, 302); assert.equal(r.headers.location, '/'); assert.match(String(r.headers['set-cookie']), new RegExp(`^office_key_${f.port}=k{40}; .*HttpOnly.*SameSite=Strict`)); assert.match(String(r.headers['set-cookie']), /Path=\//);
  assert.equal((await f.get(`/api/state?key=${f.key}`, { cookie: null })).status, 403); assert.equal((await f.get('/enter?key=wrong', { cookie: null })).status, 403); assert.equal((await f.get('/enter', { cookie: null })).status, 403); assert.equal((await f.post(`/enter?key=${f.key}`, null, { cookie: null })).status, 405);
});
// A browser keeps one jar of cookies for localhost, whatever the port. The demo and the real company run side by
// side, so each office names its cookie after its own port; otherwise entering one would lock JB out of the other.
test('two offices on one PC keep their own cookie', async () => {
  const f = await office();
  assert.equal((await f.get('/api/state', { cookie: `office_key=${f.key}` })).status, 403, 'a name without the port is not this office');
  assert.equal((await f.get('/api/state', { cookie: `office_key_${f.port + 1}=${f.key}` })).status, 403, 'nor is the name of another port');
  assert.equal((await f.get('/api/state', { cookie: `office_key_${f.port + 1}=${'x'.repeat(40)}; office_key_${f.port}=${f.key}` })).status, 200, 'the cookie of another office beside it does no harm');
  assert.equal((await f.get('/api/state', { cookie: `xoffice_key_${f.port}=${f.key}` })).status, 403);
});
test('a browser that comes without the key is told how to get in', async () => {
  const f = await office(); const r = await f.get('/', { cookie: null, accept: 'text/html,application/xhtml+xml' });
  assert.equal(r.status, 403); assert.match(String(r.headers['content-type']), /text\/html/); assert.match(r.text, /opens with its link/); assert.ok(!r.text.includes(f.key), 'the key itself is never on that page');
  assert.match(String(r.headers['content-security-policy']), /default-src 'none'/);
  const api = await f.get('/api/state', { cookie: null, accept: 'text/html' }); assert.equal(api.status, 403); assert.match(String(api.headers['content-type']), /json/); assert.equal(api.json().why, 'open the office with its link first');
  assert.match(String((await f.get('/', { cookie: null })).headers['content-type']), /json/, 'a program gets the short answer');
});
test('no cookie, or a wrong one, is refused', async () => { const f = await office(); assert.equal((await f.get('/api/state', { cookie: null })).status, 403); assert.equal((await f.get('/api/state', { cookie: 'office_key=nope' })).status, 403); assert.equal((await f.get('/', { cookie: null })).status, 403); assert.ok(!(await f.get('/api/state', { cookie: null })).text.includes('staff')); });
test('a foreign Host is refused', async () => { const f = await office(); assert.equal((await f.get('/api/state', { host: 'evil.example' })).status, 403); assert.equal((await f.get('/api/state', { host: `evil.example:${f.port}` })).status, 403); assert.equal((await f.get('/api/state', { host: `127.0.0.1:${f.port}` })).status, 200); assert.equal((await f.get(`/enter?key=${f.key}`, { host: 'evil.example', cookie: null })).status, 403); });
const blocked = [['no origin headers at all', { origin: null, 'sec-fetch-site': null }], ['no Origin header', { origin: null }], ['a foreign origin', { origin: 'https://evil.example', 'sec-fetch-site': null }], ['a cross-site fetch', { 'sec-fetch-site': 'cross-site' }], ['a same-site fetch from another port', { 'sec-fetch-site': 'same-site' }], ['headers that disagree', { origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' }], ['the origin null', { origin: 'null' }]];
for (const [name, headers] of blocked) test(`a write with ${name} is refused and starts nothing`, async () => {
  const f = await office(); assert.equal((await f.post('/api/chat', { bot: 'senior-1', text: 'hi' }, headers)).status, 403); assert.equal((await f.post('/api/ticket/read?id=abc123xyz', null, headers)).status, 403); assert.equal((await f.del('/api/queue?id=abc123xyz', headers)).status, 403);
  assert.equal(f.started.length, 0); assert.equal(f.said.length, 0);
});
test('a write with the right origin and no Sec-Fetch-Site header is taken, on either name of the office', async () => {
  const f = await office(); assert.equal((await f.post('/api/chat', { bot: 'senior-1', text: 'hi' }, { 'sec-fetch-site': null })).status, 200);
  assert.equal((await f.post('/api/chat', { bot: 'senior-1', text: 'hi' }, { host: `127.0.0.1:${f.port}`, origin: `http://127.0.0.1:${f.port}` })).status, 200); assert.equal((await f.post('/api/chat', { bot: 'senior-1', text: 'hi' }, { host: `127.0.0.1:${f.port}` })).status, 403, 'the origin has to be the host that was asked');
});
test('a GET never starts a process', async () => {
  const f = await office(); for (const u of ['/api/ticket?id=abc123xyz', '/api/tickets', '/api/state', '/api/bot?id=senior-1', '/api/limits', '/api/memory?repo=oxygenrx-frontend', '/api/ticket/pictures?id=abc123xyz', '/']) assert.ok((await f.get(u)).status < 500, u);
  assert.equal(f.started.length, 0); assert.equal(f.listens, 0); assert.deepEqual((await f.get('/api/ticket?id=abc123xyz')).json(), { cached: false });
  for (const u of ['/api/queue?id=abc123xyz', '/api/chat', '/api/pause', '/api/offices', '/api/tickets/refresh', '/api/limits/refresh']) assert.equal((await f.get(u)).status, 405, u);
  assert.equal(f.queued.length, 0);
});
test('a fresh ticket read is a guarded POST, and the ticket is then served from the cache without a read', async () => {
  const f = await office(); const r = await f.post('/api/ticket/read?id=abc123xyz'); assert.equal(r.status, 200); assert.equal(f.started.length, 1); assert.equal(r.json().ticket.name, '[OE-1] A ticket'); assert.equal(r.json().cached, true);
  const c = (await f.get('/api/ticket?id=abc123xyz')).json(); assert.equal(c.cached, true); assert.equal(c.ticket.id, 'abc123xyz'); assert.equal(c.at, 5000); assert.equal(f.started.length, 1);
  assert.equal(fs.statSync(path.join(f.stateDir, 'tickets', 'abc123xyz.json')).mode & 0o777, 0o600); assert.ok(!JSON.stringify(c).includes('@'), 'no email address reaches the page');
  assert.equal((await f.post('/api/ticket/read?id=notinmylist')).status, 404); assert.equal((await f.post('/api/ticket/read?id=../x')).status, 400); assert.equal((await f.get('/api/ticket?id=../x')).status, 400); assert.equal(f.started.length, 1);
});
test('a cache file that is a link is not served', async () => { const f = await office(); fs.mkdirSync(path.join(f.stateDir, 'tickets')); fs.symlinkSync('/etc/hostname', path.join(f.stateDir, 'tickets', 'abc123xyz.json')); assert.deepEqual((await f.get('/api/ticket?id=abc123xyz')).json(), { cached: false }); });
test('state lists thirteen staff with titles and each engine\'s effort values', async () => {
  const f = await office(); const s = (await f.get('/api/state')).json(); assert.equal(s.staff.length, 13); assert.equal(s.staff.find((b) => b.id === 'taqa-1').title, 'TA/QA'); assert.deepEqual(s.staff.find((b) => b.id === 'senior-1').efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(s.staff.find((b) => b.id === 'listener').model, 'haiku'); assert.equal(s.staff.find((b) => b.id === 'pr-checker').phase, 4); assert.equal(s.paused, false); assert.equal(s.pc.availGb, 20); assert.equal(s.room.ok, true); assert.equal(s.at, 5000); assert.deepEqual(s.hand.map((h) => [h.pid, h.office]), [[9, 'cbs']]);
  assert.deepEqual(s.offices.companies.map((c) => c.id), ['browns', 'cbs']); assert.deepEqual(s.offices.unplaced, []); assert.equal(s.me, undefined, 'who JB is in ClickUp stays on the server');
});
test('the state says what each bot is doing and where its ticket stands, without the ticket\'s text', async () => {
  const f = await office(); const door = await raise(f.store, { ticket: 't2', bot: 'senior-2', kind: 'question', question: 'Blue or green?', blocking: true }, 7);
  await f.store.update((st) => { st.tickets = { t1: { id: 't1', code: 'OE-1', title: 'A ticket', repo: 'oxygenrx-frontend', text: 'SECRET-TICKET-TEXT', stage: 'steps', step: 'implement', team: 1, worktree: '/w', turn: { bot: 'junior-1', step: 'implement', attempt: 'att-1', startedAt: 4000 }, waiting: null }, t2: { id: 't2', code: 'OE-2', title: 'B', repo: 'oxygenrx-scheduling', text: 'x', stage: 'steps', step: 'plan', team: 2, waiting: { door } }, t3: { id: 't3', code: 'OE-3', title: 'C', repo: 'oxygenrx-frontend', text: 'x', stage: 'queued', team: null } }; st.queue = ['t3']; st.bots = { 'senior-1': { nickname: 'Mike' } }; });
  f.working['junior-1'] = { ticket: 't1', attempt: 'att-1', step: 'implement' }; f.feeds['junior-1'] = { startedAt: 4000 };
  const text = (await f.get('/api/state')).text; const s = JSON.parse(text); const b = (id) => s.staff.find((x) => x.id === id);
  assert.deepEqual([b('junior-1').status, b('junior-1').ticket, b('junior-1').step, b('junior-1').since], ['working', 'OE-1', 'implement', 4000]); assert.deepEqual([b('senior-1').status, b('senior-1').ticket, b('senior-1').nickname], ['waiting', 'OE-1', 'Mike']);
  assert.deepEqual([b('senior-2').status, b('senior-2').ticket], ['door', 'OE-2']); assert.deepEqual([b('junior-3').status, b('junior-3').ticket], ['idle', null]);
  assert.ok(!text.includes('SECRET-TICKET-TEXT')); assert.deepEqual(s.tickets.t1.office, { company: 'browns', repo: 'browns/oxygenrx-frontend' }); assert.deepEqual(Object.keys(s.tickets), ['t1', 't2', 't3']); assert.deepEqual(s.queue, ['t3']); assert.deepEqual(s.door.map((d) => [d.id, d.question]), [[door, 'Blue or green?']]);
});
test('queue resolves the ticket on the server', async () => { const f = await office(); const r = await f.post('/api/queue?id=abc123xyz'); assert.equal(r.status, 200); assert.equal(f.queued.at(-1).repo, 'oxygenrx-frontend'); assert.equal(f.queued.at(-1).code, 'OE-1'); assert.equal(f.queued.at(-1).id, 'abc123xyz'); assert.equal(f.pokes, 1); });
test('a ticket that cannot be mapped answers why', async () => {
  const f = await office(); const r = await f.post('/api/queue?id=shared1xyz'); assert.equal(r.status, 409); assert.deepEqual(r.json().choices, ['oxygenrx-frontend', 'oxygenrx-scheduling']); assert.ok(r.json().why); assert.equal((await f.post('/api/queue?id=shared1xyz&repo=nope')).status, 400);
  assert.equal((await f.post('/api/queue?id=shared1xyz&repo=oxygenrx-scheduling')).status, 200); assert.equal(f.queued.at(-1).repo, 'oxygenrx-scheduling'); assert.equal((await f.post('/api/queue?id=other9xyz')).status, 409); assert.equal(f.queued.length, 1);
});
test('a queue the Dispatcher refuses answers why', async () => { const f = await office({ queueRefuses: true }); const r = await f.post('/api/queue?id=abc123xyz'); assert.equal(r.status, 409); assert.match(r.json().why, /already have/); });
test('a bad ticket id is refused', async () => { const f = await office(); assert.equal((await f.post('/api/queue?id=../x')).status, 400); assert.equal((await f.post('/api/queue')).status, 400); assert.equal((await f.del('/api/queue?id=../x')).status, 400); assert.equal(f.started.length, 0); });
test('a ticket is taken back from the queue', async () => { const f = await office(); assert.equal((await f.del('/api/queue?id=abc123xyz')).status, 200); assert.equal((await f.del('/api/queue?id=shared1xyz')).status, 409); });
test('effort must be one of that engine\'s values', async () => {
  const f = await office(); assert.equal((await f.post('/api/bot/settings?id=junior-1', { model: 'haiku', effort: 'low' })).status, 200); assert.deepEqual(f.store.get().bots['junior-1'], { model: 'haiku', effort: 'low' });
  assert.equal((await f.post('/api/bot/settings?id=junior-1', { effort: 'ludicrous' })).status, 400); assert.equal((await f.post('/api/bot/settings?id=taqa-1', { effort: 'max' })).status, 400, 'max is a Claude value'); assert.equal((await f.post('/api/bot/settings?id=nobody', { effort: 'low' })).status, 404);
  assert.equal((await f.post('/api/bot/settings?id=junior-1', { model: null })).status, 200); assert.deepEqual(f.store.get().bots['junior-1'], { effort: 'low' }, 'null gives the setting back to the default, and what was not named stays');
});
test('a model is one of the list, and the list comes with the bot', async () => {
  const f = await office(); const row = (await f.get('/api/bot?id=junior-1')).json().bot;
  assert.deepEqual(row.models.map((m) => m.value), ['fable', 'opus', 'sonnet', 'haiku']); assert.ok((await f.get('/api/state')).json().staff.find((b) => b.id === 'taqa-1').models.length > 0);
  const r = await f.post('/api/bot/settings?id=junior-1', { model: 'gpt-6.2-sol' }); assert.equal(r.status, 400); assert.match(r.json().why, /fable, opus, sonnet, haiku/);
  assert.equal((await f.post('/api/bot/settings?id=junior-1', { model: 'claude-made-up' })).status, 400, 'a name that looks right but is not in the list');
  assert.equal((await f.post('/api/bot/settings?id=taqa-1', { model: 'opus' })).status, 400, 'a Claude model for a Codex bot');
  assert.equal((await f.post('/api/bot/settings?id=junior-1', { model: 'sonnet' })).status, 200); assert.equal((await f.post('/api/bot/settings?id=junior-1', { model: '' })).status, 200); assert.equal(f.store.get().bots['junior-1'].model, undefined);
});
test('the bot says what is its own setting and what is the default', async () => {
  const f = await office(); const row = async (id) => (await f.get('/api/state')).json().staff.find((b) => b.id === id);
  assert.deepEqual((await row('listener')).own, { model: null, effort: null }); assert.deepEqual((await row('listener')).defaults, { model: 'haiku', effort: null }); assert.equal((await row('listener')).model, 'haiku');
  await f.post('/api/bot/settings?id=listener', { model: 'sonnet', effort: 'low' });
  assert.deepEqual((await row('listener')).own, { model: 'sonnet', effort: 'low' }); assert.deepEqual((await row('listener')).defaults, { model: 'haiku', effort: null });
  assert.deepEqual((await row('senior-1')).defaults, { model: null, effort: null });
});
test('the staff list says who can be written to', async () => {
  const f = await office(); const staff = (await f.get('/api/state')).json().staff;
  assert.deepEqual(staff.filter((b) => !b.chat).map((b) => b.id), ['pr-checker']); assert.equal(staff.find((b) => b.id === 'dev-branch').chat, true);
});
test('the list of a bot says which model a choice ran as', async () => {
  const f = await office(); await f.store.update((s) => { s.ranAs = { 'claude:opus': 'claude-opus-5-6' }; });
  const list = (await f.get('/api/bot?id=senior-1')).json().bot.models; assert.equal(list.find((m) => m.value === 'opus').runs, 'claude-opus-5-6'); assert.equal(list.find((m) => m.value === 'haiku').runs, undefined);
  assert.equal((await f.get('/api/bot?id=taqa-1')).json().bot.models.some((m) => m.runs), false);
});
test('a model kept from before the list stays as it is until it is changed', async () => {
  const f = await office(); await f.store.update((s) => { s.bots['junior-2'] = { model: 'claude-old-one' }; });
  assert.equal((await f.post('/api/bot/settings?id=junior-2', { model: 'claude-old-one', effort: 'low' })).status, 200); assert.equal(f.store.get().bots['junior-2'].model, 'claude-old-one');
});
test('a model name cannot carry a flag', async () => { const f = await office(); for (const model of ['--dangerously-skip', 'a b', 'x'.repeat(65), 'UPPER', 7, { a: 1 }]) assert.equal((await f.post('/api/bot/settings?id=junior-1', { model })).status, 400, String(model)); assert.equal((await f.post('/api/bot/settings?id=junior-1', { model: 'claude-opus-5-6[1m]' })).status, 400, 'a full name is taken only when the config file lists it'); });
test('the config file can list a full model name', async () => {
  const f = await office({ cfg: { models: { claude: ['claude-opus-5-6[1m]', 'opus'] } } });
  assert.equal((await f.post('/api/bot/settings?id=junior-1', { model: 'claude-opus-5-6[1m]' })).status, 200); assert.equal(f.store.get().bots['junior-1'].model, 'claude-opus-5-6[1m]');
  assert.equal((await f.post('/api/bot/settings?id=junior-1', { model: 'haiku' })).status, 400, 'the list of the config file replaces the built-in one');
});
test('an empty or huge chat message is refused', async () => {
  const f = await office(); assert.equal((await f.post('/api/chat', { bot: 'senior-1', text: '' })).status, 400); assert.equal((await f.post('/api/chat', { bot: 'senior-1', text: 'x'.repeat(20001) })).status, 400); assert.equal((await f.post('/api/chat', { bot: 'senior-1' })).status, 400); assert.equal((await f.post('/api/chat', 'not json')).status, 400); assert.equal((await f.post('/api/chat', [1])).status, 400); assert.equal(f.said.length, 0);
  const ok = await f.post('/api/chat', { bot: 'senior-1', ticket: 'abc123xyz', text: 'hi', extra: 'ignored' }); assert.equal(ok.status, 200); assert.deepEqual(f.said, [{ bot: 'senior-1', ticket: 'abc123xyz', text: 'hi' }]); assert.deepEqual(ok.json(), { id: 'msg-1', how: 'started' });
  const no = await f.post('/api/chat', { bot: 'pr-checker', ticket: 'abc123xyz', text: 'hi' }); assert.equal(no.status, 400); assert.match(no.json().why, /does not work on tickets/);
});
test('interrupt, take over and give back answer what the company says', async () => {
  const f = await office(); assert.equal((await f.post('/api/interrupt?bot=senior-1')).status, 200); assert.equal((await f.post('/api/interrupt?bot=junior-1')).status, 409); assert.equal((await f.post('/api/interrupt?bot=<b>')).status, 400);
  const t = await f.post('/api/takeover?ticket=abc123xyz&bot=junior-1'); assert.equal(t.status, 200); assert.deepEqual(t.json(), { command: 'cd /w && claude --resume x', bot: 'junior-1', session: 'x' }); assert.equal((await f.post('/api/takeover?ticket=shared1xyz')).status, 409);
  assert.equal((await f.post('/api/giveback?ticket=abc123xyz')).status, 200); assert.equal((await f.post('/api/giveback?ticket=shared1xyz')).status, 409); assert.equal((await f.post('/api/giveback?ticket=../x')).status, 400);
});
test('a door answer is kept, and a choice that was not offered is refused', async () => {
  const f = await office(); const a = await raise(f.store, { ticket: 't1', bot: 'senior-1', kind: 'question', question: 'Which?', blocking: true }, 1); const b = await raise(f.store, { ticket: 't1', bot: 'senior-1', kind: 'failed', question: 'It failed', choices: ['Try again', 'Drop it'], blocking: true }, 2);
  assert.equal((await f.post('/api/door/answer', { id: a, text: 'Blue.' })).status, 200); assert.equal(f.store.get().door.find((d) => d.id === a).answer.text, 'Blue.'); assert.equal(f.pokes, 1);
  assert.equal((await f.post('/api/door/answer', { id: b, choice: 'Other' })).status, 400); assert.equal((await f.post('/api/door/answer', { id: 'nope', text: 'x' })).status, 400); assert.equal((await f.post('/api/door/answer', { id: a, text: 'again' })).status, 400, 'it was answered already'); assert.equal((await f.post('/api/door/answer', { id: b, choice: 'Drop it' })).status, 200);
});
test('a rule proposal that JB accepts is filed through the memory of its repository, and one he declines is dropped', async () => {
  const f = await office(); await f.store.update((st) => { st.tickets = { t1: { id: 't1', code: 'OE-1', repo: 'oxygenrx-frontend' } }; });
  const yes = await raise(f.store, { ticket: 't1', bot: 'senior-1', kind: 'rule:rule-1', question: 'Keep?', choices: ['File it as a rule', 'No'], blocking: false }, 1); const no = await raise(f.store, { ticket: 't1', bot: 'senior-1', kind: 'rule:rule-2', question: 'Keep?', choices: ['File it as a rule', 'No'], blocking: false }, 2);
  assert.equal((await f.post('/api/door/answer', { id: yes, choice: 'File it as a rule' })).status, 200); assert.deepEqual(f.approved, ['rule-1']); assert.equal((await f.post('/api/door/answer', { id: no, choice: 'No' })).status, 200); assert.deepEqual(f.rejected, ['rule-2']); assert.deepEqual(f.approved, ['rule-1']);
});
test('pause is a guarded POST with a true or false', async () => { const f = await office(); assert.equal((await f.post('/api/pause', { paused: true })).status, 200); assert.equal(f.store.get().paused, true); assert.equal((await f.post('/api/pause', { paused: 'yes' })).status, 400); assert.equal((await f.post('/api/pause', { paused: false })).status, 200); assert.equal(f.store.get().paused, false); });
test('events stream a turn event', async () => {
  const f = await office(); const r = await f.events(() => f.dispatcher.emit({ type: 'turn', bot: 'junior-1', ticket: 't1', attempt: 'a', event: { kind: 'say', text: 'on it' } }));
  assert.equal(r.status, 200); assert.match(r.type, /text\/event-stream/); assert.deepEqual(r.got, [{ type: 'turn', bot: 'junior-1', ticket: 't1', attempt: 'a', event: { kind: 'say', text: 'on it' } }]);
  assert.equal((await f.get('/api/events', { cookie: null })).status, 403);
});
test('the last events of a bot are kept for its panel', async () => {
  const f = await office(); for (let i = 0; i < 205; i++) f.dispatcher.emit({ type: 'turn', bot: 'junior-1', ticket: 't1', attempt: 'a', event: { kind: 'say', text: `line ${i}` } }); f.dispatcher.emit({ type: 'turn', bot: 'junior-2', event: { kind: 'say', text: 'other' } });
  const b = (await f.get('/api/bot?id=junior-1')).json(); assert.equal(b.events.length, 200); assert.equal(b.events.at(-1).text, 'line 204'); assert.equal(b.events[0].text, 'line 5'); assert.equal(b.bot.id, 'junior-1'); assert.equal(b.bot.title, 'Junior Software Engineer'); assert.equal((await f.get('/api/bot?id=nobody')).status, 404);
});
test('files outside office/ are not served', async () => {
  const f = await office(); for (const u of ['/office/../src/main.mjs', '/office/%2e%2e/src/main.mjs', '/office/..%2fsrc/main.mjs', '/office/js/../../package.json', '/src/main.mjs', '/office//etc/passwd', '/office/js/', '/office/nope.js']) assert.equal((await f.get(u)).status, 404, u);
  const js = await f.get('/office/js/limits.js'); assert.equal(js.status, 200); assert.match(js.headers['content-type'], /javascript/); assert.match(js.text, /export function shown/); assert.equal(js.headers['x-content-type-options'], 'nosniff');
});
test('a memory note or picture name cannot leave its folder', async () => {
  const f = await office(); assert.equal((await f.get('/api/memory/note?repo=oxygenrx-frontend&file=../../x.md')).status, 400); assert.equal((await f.get('/api/ticket/picture?id=abc123xyz&file=../../x.png')).status, 400); assert.equal((await f.get('/api/memory/note?repo=nope&file=company-a.md')).status, 404); assert.equal((await f.get('/api/memory?repo=nope')).status, 404);
  assert.deepEqual((await f.get('/api/memory?repo=oxygenrx-frontend')).json().notes.map((n) => n.file), ['company-a.md']); assert.match((await f.get('/api/memory/note?repo=oxygenrx-frontend&file=company-a.md')).json().text, /A note\./); assert.equal((await f.get('/api/memory/note?repo=oxygenrx-frontend&file=company-zz.md')).status, 404);
});
test('the pictures of a ticket are listed and served from its own folder only', async () => {
  const f = await office(); const wt = path.join(f.home, 'wt/oxygenrx-frontend/OE-1'); const dir = path.join(wt, '.superpowers/company/OE-1/preview/out/contact'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'phone-light.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47])); fs.writeFileSync(path.join(dir, 'notes.txt'), 'x'); fs.symlinkSync('/etc/hostname', path.join(dir, 'link.png'));
  await f.store.update((st) => { st.tickets = { abc123xyz: { id: 'abc123xyz', code: 'OE-1', repo: 'oxygenrx-frontend', worktree: wt, stage: 'steps' } }; });
  assert.deepEqual((await f.get('/api/ticket/pictures?id=abc123xyz')).json().pictures.map((p) => p.file), ['phone-light.png']); const pic = await f.get('/api/ticket/picture?id=abc123xyz&file=phone-light.png'); assert.equal(pic.status, 200); assert.equal(pic.headers['content-type'], 'image/png');
  assert.equal((await f.get('/api/ticket/picture?id=abc123xyz&file=link.png')).status, 404); assert.equal((await f.get('/api/ticket/picture?id=abc123xyz&file=notes.txt')).status, 400); assert.deepEqual((await f.get('/api/ticket/pictures?id=shared1xyz')).json(), { pictures: [] });
});
test('a write that arrives before recovery has finished is told to wait', async () => {
  const f = await office(); f.ready = false; const r = await f.post('/api/chat', { bot: 'senior-1', text: 'hi' }); assert.equal(r.status, 503); assert.deepEqual(r.json(), { why: 'starting' }); assert.equal(f.said.length, 0); assert.equal((await f.post('/api/ticket/read?id=abc123xyz')).status, 503); assert.equal(f.started.length, 0);
  assert.equal((await f.get('/api/state')).status, 200); f.ready = true; assert.equal((await f.post('/api/chat', { bot: 'senior-1', text: 'hi' })).status, 200);
});
test('the ticket list is refreshed by a guarded POST, and a busy gate says so', async () => {
  const f = await office(); assert.equal((await f.post('/api/tickets/refresh')).status, 200); assert.equal(f.listens, 1); const g = await office({ listenBusy: true }); const r = await g.post('/api/tickets/refresh'); assert.equal(r.status, 409); assert.match(r.json().why, /already going/);
});

// added in v7
test('an office is added by a guarded POST and listed in the state', async () => {
  const f = await office(); const r = await f.post('/api/offices', { kind: 'company', name: 'Acme', folder: f.acmeDir }); assert.equal(r.status, 200); assert.equal(r.json().office.id, 'co-acme'); const s = (await f.get('/api/state')).json(); assert.ok(s.offices.companies.some((c) => c.id === 'co-acme'));
  assert.equal((await f.post('/api/offices', { kind: 'repo', name: 'App', company: 'co-acme', folder: path.join(f.acmeDir, 'app') })).status, 200); assert.equal((await f.post('/api/offices', { kind: 'planet', name: 'X', folder: f.acmeDir })).status, 400);
  assert.equal((await f.del('/api/office?id=co-acme')).status, 200); assert.deepEqual((await f.get('/api/state')).json().offices.companies.map((c) => c.id), ['browns', 'cbs']);
});
test('an office with a folder outside home answers why and stores nothing', async () => { const f = await office(); const r = await f.post('/api/offices', { kind: 'company', name: 'X', folder: '/etc' }); assert.equal(r.status, 400); assert.ok(r.json().why); assert.equal(f.store.get().offices, undefined); });
test('the ticket list says which office each ticket belongs to', async () => {
  const f = await office(); const body = (await f.get('/api/tickets')).json(); const rows = body.rows; assert.deepEqual(rows.find((r) => r.id === 'abc123xyz').offices, [{ company: 'browns', repo: 'browns/oxygenrx-frontend' }]); assert.equal(rows.find((r) => r.id === 'shared1xyz').offices.length, 2); assert.deepEqual(rows.find((r) => r.id === 'other9xyz').offices, []);
  assert.equal(body.at, 1000); assert.equal(body.error, null); assert.equal(f.started.length, 0);
});
test('a list that could not be read last time says why and keeps the last good rows', async () => { const f = await office(); await f.store.update((st) => { st.listener.error = { why: 'ClickUp did not answer', at: 4000 }; }); const b = (await f.get('/api/tickets')).json(); assert.equal(b.rows.length, 3); assert.deepEqual(b.error, { why: 'ClickUp did not answer', at: 4000 }); });
test('a turn event of the kind code or result is not passed on by the event stream', async () => {
  const f = await office(); const r = await f.events(() => { f.dispatcher.emit({ type: 'turn', bot: 'junior-1', event: { kind: 'code', id: 'x', file: 'a.ts', added: 'PENDING' } }); f.dispatcher.emit({ type: 'turn', bot: 'junior-1', event: { kind: 'result', id: 'x', ok: true } }); f.dispatcher.emit({ type: 'ticket', id: 't1' }); }, 1);
  assert.deepEqual(r.got, [{ type: 'ticket', id: 't1' }]); assert.ok(!JSON.stringify((await f.get('/api/bot?id=junior-1')).json()).includes('PENDING'));
});
test('an applied edit is in the bot\'s feed and on the event stream, beside the ticket code', async () => {
  const f = await office(); const edit = { file: 'src/a.ts', change: 'edit', added: 'x', at: 1 }; f.feeds['junior-1'] = { code: 'OE-1', edits: [edit], say: 'on it', acts: [] };
  const r = await f.events(() => f.dispatcher.emit({ type: 'edit', bot: 'junior-1', ticket: 't1', attempt: 'a', edit })); assert.deepEqual(r.got, [{ type: 'edit', bot: 'junior-1', ticket: 't1', attempt: 'a', edit }]);
  const b = (await f.get('/api/bot?id=junior-1')).json(); assert.equal(b.feed.code, 'OE-1'); assert.equal(b.feed.edits[0].file, 'src/a.ts');
});
test('an office name with markup is refused', async () => { const f = await office(); assert.equal((await f.post('/api/offices', { kind: 'company', name: '<img src=x>', folder: f.acmeDir })).status, 400); assert.equal((await f.post('/api/office?id=browns', { name: '<b>B</b>' })).status, 400); assert.equal(f.store.get().offices, undefined); });
test('a built-in company is renamed and not removed', async () => { const f = await office(); assert.equal((await f.post('/api/office?id=browns', { name: 'Browns' })).status, 200); assert.equal((await f.del('/api/office?id=browns')).status, 400); assert.equal((await f.del('/api/office?id=../x')).status, 400); assert.equal((await f.post('/api/office?id=nope', { name: 'X' })).status, 400); assert.equal((await f.get('/api/state')).json().offices.companies[0].name, 'Browns'); });
test('an office write from another site is refused', async () => { const f = await office(); assert.equal((await f.post('/api/offices', { kind: 'company', name: 'A', folder: f.acmeDir }, { origin: 'https://evil.example' })).status, 403); assert.equal((await f.del('/api/office?id=browns', { origin: 'https://evil.example' })).status, 403); assert.equal(f.store.get().offices, undefined); });
test('a new reading is announced on the event stream', async () => { const f = await office(); const r = await f.events(() => f.server.announce({ type: 'limits' })); assert.deepEqual(r.got, [{ type: 'limits' }]); });
test('reading the limits starts nothing, and a refresh is a guarded POST', async () => {
  const f = await office(); const r = (await f.get('/api/limits')).json(); assert.ok('claude' in r && 'codex' in r); assert.equal(r.codex.windows[0].used, 12); assert.equal(f.started.length, 0); assert.equal((await f.post('/api/limits/refresh', null, { origin: 'https://evil.example' })).status, 403);
  const ok = await f.post('/api/limits/refresh'); assert.equal(ok.status, 200); assert.ok('codex' in ok.json().limits); const g = await office({ limitsBusy: true }); const busy = await g.post('/api/limits/refresh'); assert.equal(busy.status, 409); assert.match(busy.json().why, /3 GB/);
});
test('a nickname is set with the settings and shown in the state', async () => {
  const f = await office(); assert.equal((await f.post('/api/bot/settings?id=senior-1', { nickname: 'Mike' })).status, 200); assert.equal((await f.get('/api/state')).json().staff.find((b) => b.id === 'senior-1').nickname, 'Mike'); assert.equal((await f.post('/api/bot/settings?id=senior-1', { nickname: '<b>x</b>' })).status, 400);
  assert.equal((await f.post('/api/bot/settings?id=senior-1', { model: 'opus', nickname: '<b>' })).status, 400); assert.equal(f.store.get().bots['senior-1'].model, undefined, 'nothing of a refused request is kept'); assert.equal((await f.post('/api/bot/settings?id=senior-1', { nickname: '' })).status, 200); assert.equal((await f.get('/api/state')).json().staff.find((b) => b.id === 'senior-1').nickname, null);
});
test('a body that is too big is refused before it is read', async () => { const f = await office(); assert.equal((await f.post('/api/offices', { kind: 'company', name: 'A', folder: 'x'.repeat(70000) })).status, 413); assert.equal(f.store.get().offices, undefined); });
test('an unknown route and a method no route takes are refused', async () => { const f = await office(); assert.equal((await f.get('/api/nope')).status, 404); assert.equal((await f.req('PUT', '/api/state', { headers: { origin: f.origin } })).status, 405); assert.equal((await f.post('/api/nope')).status, 404); });

test('a second Dispatcher on the same state folder exits before it recovers anything', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'company-main-')); dirs.push(dir); const stateDir = path.join(dir, 'state'); const config = path.join(dir, 'config.json');
  fs.writeFileSync(config, JSON.stringify({ stateDir, port: 0, repos: [] }));
  const run = () => { const c = spawn(process.execPath, [MAIN, '--config', config], { env: { PATH: process.env.PATH, HOME: dir }, stdio: ['ignore', 'pipe', 'pipe'] }); c.out = ''; c.err = ''; c.stdout.on('data', (d) => { c.out += d; }); c.stderr.on('data', (d) => { c.err += d; }); c.ended = new Promise((r) => c.on('close', (code) => r(code))); return c; };
  const first = run();
  try {
    for (let i = 0; i < 200 && !/\/enter\?key=/.test(first.out); i++) await sleep(50);
    assert.match(first.out, /http:\/\/localhost:\d+\/enter\?key=[0-9a-f]{48}/, first.err);
    // The first one has come to rest when its state file stops changing.
    const file = path.join(stateDir, 'state.json'); const read = () => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
    let before = null; for (let i = 0; i < 100; i++) { const a = read(); await sleep(150); if (a != null && a === read()) { before = a; break; } }
    assert.ok(before, 'the first Dispatcher wrote its state');
    const second = run(); const code = await second.ended; assert.equal(code, 1); assert.match(second.err, /already running/i); assert.equal(second.out, ''); assert.equal(read(), before);
    const link = /http:\/\/localhost:(\d+)\/enter\?key=([0-9a-f]+)/.exec(first.out); const res = await fetch(`http://localhost:${link[1]}/enter?key=${link[2]}`, { redirect: 'manual' }); assert.equal(res.status, 302);
    assert.equal(fs.statSync(path.join(stateDir, 'office.key')).mode & 0o777, 0o600);
  } finally { first.kill('SIGTERM'); await first.ended; }
});

test('a ticket is not queued while something the bots need is missing, and the state says what', async () => {
  const f = await office({ missing: [{ id: 'socat', what: 'socat is not installed', fix: 'sudo dnf install socat', blocks: true }] }); const r = await f.post('/api/queue?id=abc123xyz'); assert.equal(r.status, 409); assert.match(r.json().why, /socat is not installed/); assert.equal(f.queued.length, 0);
  assert.deepEqual((await f.get('/api/state')).json().setup.map((x) => x.id), ['socat']); const g = await office(); assert.deepEqual((await g.get('/api/state')).json().setup, []);
});

test('the state carries what JB tracks in Hubstaff when this PC has it, and nothing when it has not or the reader breaks', async () => {
  const reading = { at: 5, ok: true, tracking: true, task: { id: 1, name: '[DM-1] A made-up task' }, project: { id: 2, name: 'Made-up' }, todayMin: 10 };
  const f = await office({ tracking: () => reading }); assert.deepEqual((await f.get('/api/state')).json().hubstaff, reading);
  const g = await office(); assert.equal((await g.get('/api/state')).json().hubstaff, null);
  const h = await office({ tracking: () => { throw new Error('the reader broke'); } }); const r = await h.get('/api/state'); assert.equal(r.status, 200); assert.equal(r.json().hubstaff, null);
});

test('the ticket list says when it is read next and how often, and says nothing when that is not known', async () => {
  const f = await office({ nextListen: () => ({ at: 1_800_000_000_000, everyMs: 900_000 }) }); const t = (await f.get('/api/tickets')).json(); assert.deepEqual([t.next, t.everyMs], [1_800_000_000_000, 900_000]);
  const g = await office(); const u = (await g.get('/api/tickets')).json(); assert.deepEqual([u.next, u.everyMs], [null, null]);
  const h = await office({ nextListen: () => { throw new Error('no timer'); } }); const r = await h.get('/api/tickets'); assert.equal(r.status, 200); assert.equal(r.json().next, null);
});

test('what JB writes for the bots in the ticket viewer goes to the Dispatcher with the ticket', async () => {
  const f = await office(); const r = await f.post('/api/queue?id=abc123xyz', { instructions: '  Use the new table.\nLeave the old page alone.  ' }); assert.equal(r.status, 200);
  assert.equal(f.queued.at(-1).instructions, 'Use the new table.\nLeave the old page alone.'); assert.equal(f.queued.at(-1).code, 'OE-1');
  await f.post('/api/queue?id=abc123xyz', { instructions: '   ' }); assert.equal(f.queued.at(-1).instructions, ''); // an empty box removes the ones a ticket had
  await f.post('/api/queue?id=abc123xyz'); assert.equal('instructions' in f.queued.at(-1), false); // nothing sent: the Dispatcher keeps what the ticket had
  const n = f.queued.length;
  for (const bad of [5, ['a'], { text: 'a' }, 'x'.repeat(8001)]) { const b = await f.post('/api/queue?id=abc123xyz', { instructions: bad }); assert.equal(b.status, 400, JSON.stringify(bad).slice(0, 20)); assert.match(b.json().why, /instructions/); }
  assert.equal(f.queued.length, n); assert.equal((await f.post('/api/queue?id=abc123xyz', { instructions: 'x'.repeat(8000) })).status, 200);
});
test('JB changes and removes the instructions of a ticket the bots have, and the state says what they are', async () => {
  const f = await office(); const r = await f.post('/api/ticket/instructions?id=abc123xyz', { text: ' Keep it small. ' }); assert.equal(r.status, 200); assert.deepEqual(f.instructed.at(-1), ['abc123xyz', 'Keep it small.']); assert.deepEqual(r.json().instructions, { text: 'Keep it small.', at: 5 });
  assert.equal((await f.post('/api/ticket/instructions?id=abc123xyz', { text: '' })).status, 200); assert.deepEqual(f.instructed.at(-1), ['abc123xyz', '']);
  for (const [url, body, status] of [['/api/ticket/instructions?id=abc123xyz', {}, 400], ['/api/ticket/instructions?id=abc123xyz', { text: 7 }, 400], ['/api/ticket/instructions?id=abc123xyz', { text: 'x'.repeat(8001) }, 400], ['/api/ticket/instructions?id=../x', { text: 'a' }, 400], ['/api/ticket/instructions', { text: 'a' }, 400]]) assert.equal((await f.post(url, body)).status, status, url + JSON.stringify(body).slice(0, 30));
  assert.equal(f.instructed.length, 2); assert.equal((await f.get('/api/ticket/instructions?id=abc123xyz')).status, 405);
  const g = await office({ instructRefuses: true }); const no = await g.post('/api/ticket/instructions?id=abc123xyz', { text: 'a' }); assert.equal(no.status, 409); assert.match(no.json().why, /do not have that ticket/);
  await f.store.update((st) => { st.tickets.abc123xyz = { id: 'abc123xyz', code: 'OE-1', title: 'A ticket', repo: 'oxygenrx-frontend', stage: 'queued', instructions: { text: 'Keep it small.', at: 5 } }; st.tickets.t9 = { id: 't9', code: 'OE-9', title: 'B', repo: 'oxygenrx-frontend', stage: 'queued' }; });
  const st = (await f.get('/api/state')).json(); assert.deepEqual(st.tickets.abc123xyz.instructions, { text: 'Keep it small.', at: 5 }); assert.equal(st.tickets.t9.instructions, null); assert.ok(st.features.includes('instructions')); // the page offers the box only to a company that knows it
});

test('JB hides an office through the office, the state marks it, and the bots\' own company is refused', async () => {
  const f = await office(); const seen = []; f.dispatcher.on?.(() => {});
  const r = await f.post('/api/office/hidden?id=cbs', { hidden: true }); assert.equal(r.status, 200); assert.deepEqual(r.json().office, { id: 'cbs', hidden: true });
  let st = (await f.get('/api/state')).json(); assert.equal(st.offices.companies.find((c) => c.id === 'cbs').hidden, true); assert.equal(st.offices.companies.find((c) => c.id === 'browns').hidden, false); assert.ok(st.features.includes('hide-office'));
  assert.equal((await f.post('/api/office/hidden?id=browns/oxygenrx-frontend', { hidden: true })).status, 200); st = (await f.get('/api/state')).json(); assert.equal(st.offices.companies[0].repos.find((x) => x.id === 'browns/oxygenrx-frontend').hidden, true);
  assert.equal((await f.post('/api/queue?id=abc123xyz')).status, 200, 'a ticket of a hidden repo office is still given to the bots'); // hiding changes only what is drawn
  const no = await f.post('/api/office/hidden?id=browns', { hidden: true }); assert.equal(no.status, 400); assert.match(no.json().why, /the bots live in Browns Office/);
  for (const [url, body] of [['/api/office/hidden?id=cbs', {}], ['/api/office/hidden?id=cbs', { hidden: 'yes' }], ['/api/office/hidden?id=nope', { hidden: true }], ['/api/office/hidden?id=../x', { hidden: true }], ['/api/office/hidden', { hidden: true }]]) assert.equal((await f.post(url, body)).status, 400, url + JSON.stringify(body));
  assert.equal((await f.post('/api/office/hidden?id=cbs', { hidden: false })).status, 200); assert.equal((await f.get('/api/state')).json().offices.companies.find((c) => c.id === 'cbs').hidden, false);
  assert.equal((await f.get('/api/office/hidden?id=cbs')).status, 405);
});

test('the papers of a door item are given as text, capped, and never through a link', async () => {
  const f = await office(); const wt = path.join(f.home, 'wt/oxygenrx-frontend/OE-1'); const dir = path.join(wt, '.superpowers/company/OE-1'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'plan.md'), '# Made-up plan\n\n<script>alert(1)</script>\n'); fs.writeFileSync(path.join(dir, 'plan-verdict.json'), JSON.stringify({ verdict: 'CHANGES', planSha: 'x', attempt: 'a', points: ['First made-up point.', { file: 'a.ts', what: 'Second point.' }, 7, '  '] }));
  await f.store.update((st) => {
    st.tickets = { t1: { id: 't1', code: 'OE-1', title: 'A made-up ticket', repo: 'oxygenrx-frontend', worktree: wt, stage: 'steps', step: 'review-plan', team: 1 }, t2: { id: 't2', code: 'OE-2', title: 'Another', repo: 'oxygenrx-frontend', worktree: wt, stage: 'steps', step: 'implement', team: 2 } };
    st.door = [{ id: 'door-dead', ticket: 't1', bot: 'taqa-1', kind: 'deadlock', question: 'OE-1: no agreement', choices: ['Try again', 'Drop it'], blocking: true, raisedAt: 1, answer: null }, { id: 'door-ask', ticket: 't1', bot: 'senior-1', kind: 'question', question: 'OE-1: which?', choices: null, blocking: true, raisedAt: 2, answer: null }, { id: 'door-fail', ticket: 't2', bot: 'junior-1', kind: 'failed', question: 'OE-2: failed twice', choices: ['Try again', 'Drop it'], blocking: true, raisedAt: 3, answer: null }];
  });
  assert.ok((await f.get('/api/state')).json().features.includes('door-details'));
  const dead = (await f.get('/api/door/item?id=door-dead')).json(); assert.deepEqual(dead.ticket, { id: 't1', code: 'OE-1', title: 'A made-up ticket', step: 'review-plan' }); assert.equal(dead.kind, 'deadlock');
  assert.deepEqual(dead.papers, [{ title: "The TA/QA's points", points: ['First made-up point.', 'a.ts — Second point.'] }, { title: 'The plan', text: '# Made-up plan\n\n<script>alert(1)</script>\n', clipped: false }]);
  await f.store.update((st) => { st.door[0].ask = { of: { plan: 'the plan it was about' } }; }); assert.match((await f.get('/api/door/item?id=door-dead')).json().papers[1].title, /changed after this was asked/); await f.store.update((st) => { delete st.door[0].ask; });
  assert.deepEqual((await f.get('/api/door/item?id=door-ask')).json().papers, []); assert.deepEqual((await f.get('/api/door/item?id=door-fail')).json().papers, []);
  const two = path.join(wt, '.superpowers/company/OE-2'); fs.mkdirSync(two, { recursive: true }); fs.writeFileSync(path.join(two, 'implement.json'), JSON.stringify({ result: 'failed', summary: ' The made-up build did not start. ' })); assert.deepEqual((await f.get('/api/door/item?id=door-fail')).json().papers, [{ title: 'What the bot reported', text: 'The made-up build did not start.', clipped: false }]);
  // a plan that is too long comes cut, a plan that is a link does not come, a verdict that is not JSON gives no points
  fs.writeFileSync(path.join(dir, 'plan.md'), 'y'.repeat(200_000)); fs.writeFileSync(path.join(dir, 'plan-verdict.json'), 'not json'); const long = (await f.get('/api/door/item?id=door-dead')).json().papers; assert.equal(long.length, 1); assert.equal(long[0].clipped, true); assert.equal(long[0].text.length, 60_000);
  fs.rmSync(path.join(dir, 'plan.md')); fs.symlinkSync('/etc/hostname', path.join(dir, 'plan.md')); assert.deepEqual((await f.get('/api/door/item?id=door-dead')).json().papers, []);
  assert.equal((await f.get('/api/door/item?id=door-nope')).status, 404); assert.equal((await f.get('/api/door/item')).status, 404);
});

test('JB moves a ticket to another repository, and it shows only in the office where its bots are', async () => {
  const f = await office(); const r = await f.post('/api/ticket/move?id=abc123xyz&repo=oxygenrx-scheduling'); assert.equal(r.status, 200); assert.deepEqual(f.moved, [['abc123xyz', 'oxygenrx-scheduling']]); assert.equal(f.pokes, 1);
  for (const [url, status] of [['/api/ticket/move?id=abc123xyz', 400], ['/api/ticket/move?id=abc123xyz&repo=nope', 400], ['/api/ticket/move?id=../x&repo=oxygenrx-scheduling', 400], ['/api/ticket/move?id=shared1xyz&repo=oxygenrx-scheduling', 409]]) assert.equal((await f.post(url)).status, status, url); assert.equal((await f.get('/api/ticket/move?id=abc123xyz&repo=oxygenrx-scheduling')).status, 405);
  const shared = async () => (await f.get('/api/tickets')).json().rows.find((x) => x.id === 'shared1xyz').offices.map((o) => o.repo); assert.deepEqual(await shared(), ['browns/oxygenrx-frontend', 'browns/oxygenrx-scheduling']);
  await f.store.update((st) => { st.tickets.shared1xyz = { id: 'shared1xyz', code: 'OE-2', title: 'Shared', repo: 'oxygenrx-scheduling', stage: 'steps', step: 'plan', team: 1, moved: { from: 'oxygenrx-frontend', by: 'senior-1', why: 'It is there.', at: 5, folder: '/secret' } }; }); assert.deepEqual(await shared(), ['browns/oxygenrx-scheduling']);
  const st = (await f.get('/api/state')).json(); assert.ok(st.features.includes('move')); assert.deepEqual(st.tickets.shared1xyz.moved, { from: 'oxygenrx-frontend', by: 'senior-1', why: 'It is there.', at: 5 }); await f.store.update((s) => { s.tickets.shared1xyz.stage = 'dropped'; }); assert.equal((await shared()).length, 2);
});

// ---------- who stands in JB's office, and who holds what ----------

test('the Senior who holds a finished ticket comes to JB while its card is open', async () => {
  const f = await office(); const card = await raise(f.store, { ticket: 't1', bot: null, kind: 'conflict', question: 'OE-1: Who merges it?', choices: ['I merge it myself'], blocking: true }, 7); const b = async (id) => (await f.get('/api/state')).json().staff.find((x) => x.id === id);
  await f.store.update((st) => { st.tickets = { t1: { id: 't1', code: 'OE-1', title: 'A', repo: 'oxygenrx-frontend', stage: 'built', team: null, kept: 1, land: { state: 'ask', card } }, t2: { id: 't2', code: 'OE-2', title: 'B', repo: 'oxygenrx-frontend', stage: 'built', team: null, kept: 2, land: { state: 'look', card: null } } }; });
  let s = await b('senior-1'); assert.deepEqual([s.status, s.ticket, s.ticketId, s.keeps.map((k) => k.code)], ['door', 'OE-1', 't1', ['OE-1']]); for (const id of ['junior-1', 'taqa-1', 'senior-2', 'dev-branch']) assert.equal((await b(id)).status, 'idle', id);
  const one = (await f.get('/api/bot?id=senior-1')).json(); assert.deepEqual([one.ticket.code, one.ticket.land.card], ['OE-1', card]);
  f.working['senior-1'] = { ticket: null, attempt: 'a', step: 'chat' }; assert.deepEqual([(await b('senior-1')).status, (await b('senior-1')).ticketId], ['working', null]); delete f.working['senior-1'];
  await f.store.update((st) => { st.door.find((d) => d.id === card).answer = { choice: 'I merge it myself', at: 8 }; }); s = await b('senior-1'); assert.deepEqual([s.status, s.ticket], ['idle', null]);
});
test('the Development Claude has the ticket whose conflicts it solves for as long as that takes', async () => {
  const f = await office(); const b = async (id) => (await f.get('/api/state')).json().staff.find((x) => x.id === id); const land = (more) => ({ state: 'solve', card: null, solve: { files: ['a.ts', 'b.ts'], want: null, session: 's-1', dir: '/x' }, ...more });
  await f.store.update((st) => { st.tickets = { t1: { id: 't1', code: 'OE-1', title: 'A', repo: 'oxygenrx-frontend', stage: 'built', team: null, kept: 1, land: land() }, t2: { id: 't2', code: 'OE-2', title: 'B', repo: 'oxygenrx-frontend', stage: 'built', team: null, kept: null, land: { state: 'done' }, merged: { at: 5, by: 'company', solved: 3 } } }; });
  assert.deepEqual([(await b('dev-branch')).status, (await b('dev-branch')).ticketId], ['idle', null]);
  f.working['dev-branch'] = { ticket: 't1', attempt: 'a', step: 'solve' }; const at = await b('dev-branch'); assert.deepEqual([at.status, at.ticketId, at.step], ['working', 't1', 'solve']); assert.equal((await f.get('/api/bot?id=dev-branch')).json().ticket.code, 'OE-1');
  f.working['dev-branch'] = { ticket: 'gone', attempt: 'a', step: 'solve' }; assert.equal((await b('dev-branch')).ticketId, null); f.working['dev-branch'] = { ticket: null, attempt: 'a', step: 'chat' }; assert.equal((await b('dev-branch')).ticketId, null);
  let t = (await f.get('/api/state')).json().tickets; assert.deepEqual([t.t1.land.solve, t.t2.land.solve ?? null, t.t2.merged.solved], [{ files: 2, checking: false }, null, 3], 'the page gets the numbers, not the folder or the session');
  await f.store.update((st) => { st.tickets.t1.land.solve.want = { tree: 'x' }; }); t = (await f.get('/api/state')).json().tickets; assert.equal(t.t1.land.solve.checking, true);
});
test('a way that may take words goes without them, one that lives from them does not', async () => {
  const f = await office(); const o = (label, words) => ({ label, means: 'm', act: 'differently', ...(words ? { words } : {}) });
  const id = await raise(f.store, { ticket: 't1', bot: null, kind: 'conflict', question: 'Who merges it?', choices: ['Try again', 'Send it back', 'I merge it myself'], blocking: true, ask: { v: 3, type: 'choose', need: 'Who?', why: '', options: [o('Try again', 'may'), o('Send it back', true), o('I merge it myself')], recommended: null, because: '', box: 'note' } });
  await f.store.update((st) => { st.tickets = { t1: { id: 't1', code: 'OE-1', title: 'A', repo: 'oxygenrx-frontend', stage: 'built', team: null, kept: 1, land: { state: 'ask', card: id } } }; });
  const no = await f.post('/api/door/answer', { id, choice: 'Send it back' }); assert.equal(no.status, 400, no.body); assert.equal(f.store.get().door.find((d) => d.id === id).answer, null);
  assert.equal((await f.post('/api/door/answer', { id, choice: 'Try again' })).status, 200); assert.equal(f.store.get().door.find((d) => d.id === id).answer.choice, 'Try again');
});
test('JB lets the bots of a finished ticket go', async () => {
  const f = await office(); const said = []; f.dispatcher.release = async (id, why) => { said.push([id, why]); return id === 't1' ? { ok: true } : { ok: false, why: 'no team keeps that ticket' }; };
  assert.equal((await f.post('/api/ticket/release?id=t1')).status, 200); const no = await f.post('/api/ticket/release?id=t2'); assert.equal(no.status, 409); assert.match(no.json().why, /no team keeps/); assert.deepEqual(said, [['t1', 'JB let its bots go'], ['t2', 'JB let its bots go']]);
});

test('JB asks about a card: only an open one, with words, and it stays open', async () => {
  const f = await office(); await f.store.update((st) => { st.door = [{ id: 'door-1', ticket: null, bot: null, kind: 'failed', question: 'Q', choices: ['Try again'], ask: { v: 3, box: 'note', options: [] }, blocking: true, raisedAt: 1, answer: null }, { id: 'door-2', ticket: null, bot: null, kind: 'failed', question: 'Q', choices: ['Try again'], blocking: true, raisedAt: 1, answer: { choice: 'Try again', at: 2 } }]; });
  for (const body of [{ id: 'door-1', text: '  ' }, { id: 'door-1' }, { id: 'door-1', text: 'x'.repeat(4001) }, { id: 'door-2', text: 'Why?' }, { id: 'door-9', text: 'Why?' }, { id: 7, text: 'Why?' }]) assert.equal((await f.post('/api/door/ask', body)).status, 400, JSON.stringify(body).slice(0, 60));
  assert.equal(f.asked, undefined); assert.deepEqual((await f.post('/api/door/ask', { id: 'door-1', text: 'Why?' })).json(), { ok: true, how: 'started' }); assert.deepEqual(f.asked, [['door-1', 'Why?']]); assert.ok((await f.get('/api/state')).json().features.includes('ask-card'));
  const r = await f.post('/api/door/answer', { id: 'door-1', text: 'Just words' }); assert.equal(r.status, 400); assert.match(r.json().why, /press one of the buttons/); assert.equal((await f.post('/api/door/answer', { id: 'door-1', choice: 'Try again', text: 'Just words' })).status, 200);
});
