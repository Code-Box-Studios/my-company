// The office's server: the page, what the page reads, and the few things JB can change from it. It listens on this
// PC only. Everything it serves is JB's own work in progress, and everything it changes starts or stops a bot, so:
//
//   - The key gets in once, at /enter, and becomes a cookie. No other route reads a key from a URL.
//   - A request must name the office's own host: a page of another site that points a name at 127.0.0.1 is refused.
//   - A request that changes something must prove it comes from the office's own page (Origin, Sec-Fetch-Site).
//   - A GET never starts a bot or a program that changes something. The one process it can start is git, reading what
//     a finished ticket changes (src/review.mjs).
//   - Until the Dispatcher has recovered, nothing is changed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { STAFF, bot as staffBot, settings, EFFORTS, modelsOf, MODEL_NAME, nameOf, setNickname, NICKNAME, writable } from './staff.mjs';
import { TASK_ID } from './clickup.mjs';
import { resolveTarget } from './listener.mjs';
import { open as openDoor, find as findDoor, answer as answerDoor } from './door.mjs';
import { officesOf, officesOfTicket, addCompany, addRepoOffice, renameOffice, removeOffice, hideOffice } from './offices.mjs';
import { FILES } from './handoff.mjs';
import { papersOf } from './papers.mjs';
import { room } from './capacity.mjs';
import { HANDOVER, LANDING } from './asks.mjs';
import { isFull } from './solver.mjs';
import * as realChat from './chat.mjs';
import { INSTRUCTIONS_MAX } from './briefs.mjs';

const OFFICE = fileURLToPath(new URL('../office/', import.meta.url));
const MAX_BODY = 64 * 1024;
const BOT_ID = /^[a-z0-9-]{1,32}$/;
const OFFICE_ID = /^[a-z0-9-]{1,64}(\/[a-z0-9-]{1,64})?$/;
const PICTURE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(png|jpe?g|webp)$/;
const NOTE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.md$/;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
// The page loads only its own files and talks only to this server.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

class Refusal extends Error { constructor(status, why, more = {}) { super(why); this.status = status; this.more = more; } }
const refuse = (status, why, more) => { throw new Refusal(status, why, more); };
const sameText = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

export function createServer({ cfg, store, dispatcher, clickup, memory = null, limits = null, key, keyFile = null, deps = {} }) {
  const { home = os.homedir(), readPc = async () => null, hand = () => [], now = Date.now, listen = async () => ({ ok: false, why: 'the listener is not running' }), poke = () => {}, chat = realChat, officeDir = OFFICE, setup = () => [], blockers = () => [], tracking = () => null, nextListen = () => null, review = null } = deps;
  if (typeof key !== 'string' || key.length < 32) throw new Error('the office key must be at least 32 characters');
  const env = { cfg, home };
  const streams = new Set();           // open event streams
  const recent = new Map();            // bot id → its last 200 turn events, for the bot's panel
  const ticketsDir = path.join(cfg.stateDir, 'tickets');

  // What goes to the page. A turn event that carries an edit not yet done, or a tool call's bare result, never
  // does: the Dispatcher keeps those to itself, and this is the second lock on the same door.
  function announce(e) {
    if (!e || typeof e !== 'object') return;
    if (e.type === 'turn') {
      if (!e.event || e.event.kind === 'code' || e.event.kind === 'result') return;
      if (e.bot) { const list = recent.get(e.bot) ?? []; list.push({ ...e.event, ticket: e.ticket ?? null, at: now() }); if (list.length > 200) list.splice(0, list.length - 200); recent.set(e.bot, list); }
    }
    const line = `data: ${JSON.stringify(e)}\n\n`;
    for (const res of streams) { try { res.write(line); } catch { streams.delete(res); } }
  }
  dispatcher.on(announce);

  const offices = () => officesOf(store.get(), cfg, home);

  // ---------- what the page reads ----------

  // The models a bot can be given. The Codex list is the one the company's own login keeps; it is read again only
  // when its file changes.
  const codexList = { file: path.join(cfg.stateDir, 'codex-home', 'models_cache.json'), at: -1, data: null };
  function modelsFor(engine, state = store.get()) {
    if (engine === 'codex') { let at = 0; try { at = fs.statSync(codexList.file).mtimeMs; } catch { at = 0; } if (at !== codexList.at) { codexList.at = at; try { codexList.data = at ? JSON.parse(fs.readFileSync(codexList.file, 'utf8')) : null; } catch { codexList.data = null; } } }
    return modelsOf(engine, cfg, engine === 'codex' ? codexList.data : null, state?.ranAs ?? {});
  }
  // A finished ticket whose card about the merge, or about its way to QA, is open at JB's desk.
  const asksJb = (state, t) => t.stage === 'built' && [t.land?.state === 'ask' ? t.land.card : null, t.qa?.card].some((id) => id && (state.door ?? []).some((d) => d.id === id && !d.answer));
  function staffOf(state) {
    const held = (b) => (b.team == null ? null : Object.values(state.tickets ?? {}).find((t) => t.team === b.team) ?? null);
    // The finished tickets a bot's team keeps until they are merged into development and ready for qa: it works on none of
    // them now. When one of them waits for JB's answer, the Senior who holds it comes to his office with it.
    const keeps = (b) => (b.team == null ? [] : Object.values(state.tickets ?? {}).filter((t) => t.kept === b.team && t.team == null && t.stage === 'built' && t.code).map((t) => ({ id: t.id, code: t.code })));
    const brings = (b) => (b.role !== 'senior' || b.team == null ? null : Object.values(state.tickets ?? {}).find((t) => t.kept === b.team && t.team == null && asksJb(state, t)) ?? null);
    return STAFF.map((b) => {
      const s = settings(state, cfg, b.id); const on = held(b); const cur = dispatcher.working(b.id); const t = (cur?.ticket ? state.tickets?.[cur.ticket] : null) ?? on ?? (cur ? null : brings(b)); // the ticket it works on now: a bot of no team has one for as long as its job takes, and a Senior may write for QA about one while its team has the next
      const status = cur ? 'working' : !t ? 'idle' : (t !== on || t.waiting?.door || t.waiting?.jb || t.waiting?.hold) ? 'door' : 'waiting';
      return {
        id: b.id, title: b.title, role: b.role, engine: b.engine, team: b.team ?? null, keeps: keeps(b), phase: b.phase ?? 1, chat: writable(b), model: s.model, effort: s.effort, efforts: EFFORTS[b.engine] ?? [], models: modelsFor(b.engine, state), own: { model: state.bots?.[b.id]?.model ?? null, effort: state.bots?.[b.id]?.effort ?? null }, defaults: { model: cfg.staffDefaults?.[b.id]?.model ?? null, effort: cfg.staffDefaults?.[b.id]?.effort ?? null }, nickname: nameOf(state, b.id),
        status, ticket: t?.code ?? null, ticketId: t?.id ?? null, step: cur?.step ?? (t && t.turn?.bot === b.id ? t.turn.step : null), since: cur ? (dispatcher.feedOf(b.id)?.startedAt ?? null) : null,
      };
    });
  }

  // How far a merged ticket is on its way to QA. The texts and the folder they are written in stay here.
  function qaView(t) {
    const q = t.qa; const named = (id) => ({ id, name: q.tasks.find((x) => x.id === id)?.name ?? id }); const once = (list) => [...new Set(list)];
    return { state: q.state, why: q.why ?? null, nextAt: q.nextAt ?? null, card: q.card ?? null, sending: q.writing?.what ?? null, writes: Boolean(q.attempt), pr: q.pr ? { number: q.pr.number, url: q.pr.url } : null, posted: Object.keys(q.posted).map(named), moved: once(q.moved.map((m) => m.id)).map(named), left: q.left.map(({ id, name, status, why }) => ({ id, name, status, why })), unseen: Boolean(q.pictures && q.draft && Object.keys(q.posted).length) };
  }
  // A ticket the bots have, without its text: the description is other people's writing and is read on its own.
  function ticketView(t, all) {
    const room = all.companies.flatMap((c) => c.repos).find((r) => r.fromConfig && r.config === t.repo) ?? null;
    return {
      id: t.id, code: t.code, title: t.title, repo: t.repo, office: { company: room?.company ?? null, repo: room?.id ?? null }, stage: t.stage, step: t.step ?? null, team: t.team ?? null, kept: t.kept ?? null,
      waiting: t.waiting ?? null, pending: t.pending ?? null, why: t.why ?? null, moved: t.moved ? { from: t.moved.from, by: t.moved.by, why: t.moved.why ?? null, at: t.moved.at } : null, instructions: t.instructions ?? null, returning: t.returning ?? null, failures: t.failures ?? 0, rounds: t.rounds ?? {}, branch: t.branch ?? null, worktree: t.worktree ?? null,
      land: t.land ? { state: t.land.state, why: t.land.why ?? null, nextAt: t.land.nextAt ?? null, card: t.land.card ?? null, sending: Boolean(t.land.writing), ...(t.land.state === 'ask' && isFull(t.land.solve) ? { full: true } : {}), ...(t.land.state === 'solve' && t.land.solve ? { solve: { files: t.land.solve.files.length, checking: Boolean(t.land.solve.want) } } : {}) } : null, merged: t.merged ? { at: t.merged.at, by: t.merged.by, solved: t.merged.solved ?? 0 } : null, qa: t.qa ? qaView(t) : null,
      turn: t.turn ? { bot: t.turn.bot, step: t.turn.step, startedAt: t.turn.startedAt ?? null } : null, queuedAt: t.queuedAt ?? null, builtAt: t.builtAt ?? null, costUsd: t.costUsd ?? 0,
    };
  }

  async function stateOf() {
    const state = store.get(); const all = offices();
    let pc = null; try { pc = await readPc(); } catch { /* the page says the PC could not be read */ }
    let sessions = []; try { sessions = hand({ offices: all }); } catch { /* none shown */ }
    let tracked = null; try { tracked = tracking(); } catch { /* nothing shown */ } // what JB tracks in Hubstaff, when this PC has it
    return {
      // features: what this company can do that an older one could not. The page is served from the files as they
      // are now, so it can be newer than the company that runs, and it asks here before it offers something.
      at: now(), ready: dispatcher.ready(), paused: Boolean(state.paused), pausedWhy: state.paused ? state.pausedWhy ?? null : null, features: ['instructions', 'hide-office', 'door-details', 'move', 'bots-decide', 'let-go', 'ask-card'], hubstaff: tracked ?? null, pc, room: pc ? room(pc, cfg.floors) : { ok: false, why: ['the PC could not be read'] },
      staff: staffOf(state), tickets: Object.fromEntries(Object.values(state.tickets ?? {}).filter((t) => t?.id && t.code).map((t) => [t.id, ticketView(t, all)])),
      door: openDoor(state), queue: (state.queue ?? []).filter((id) => state.tickets?.[id]), hand: sessions, offices: all,
      repos: (cfg.repos ?? []).map((r) => r.name), setup: setup(),
    };
  }

  function ticketsOf() {
    const l = store.get().listener ?? {}; const all = offices();
    // next: when the list is read again by itself, and how often that is.
    let plan = null; try { plan = nextListen(); } catch { /* the page shows no countdown */ }
    // A ticket the bots have is in the office where they work on it. Any other is in each one that takes its list.
    const having = Object.values(store.get().tickets ?? {}).filter((t) => ['queued', 'setup', 'steps', 'finish', 'built'].includes(t.stage)); const rooms = all.companies.flatMap((c) => c.repos).filter((x) => x.fromConfig);
    const at = (r) => { const t = having.find((x) => x.id === r.id); const room = t && rooms.find((x) => x.config === t.repo); return room ? [{ company: room.company, repo: room.id }] : officesOfTicket(r, all); };
    return { rows: (l.rows ?? []).map((r) => ({ ...r, offices: at(r) })), at: l.at ?? null, error: l.error ?? null, next: typeof plan?.at === 'number' ? plan.at : null, everyMs: typeof plan?.everyMs === 'number' ? plan.everyMs : null };
  }

  // The cache of fresh ticket reads: one file a ticket, written only by a read JB asked for.
  const cacheFile = (id) => path.join(ticketsDir, `${id}.json`);
  function cached(id) {
    try {
      const st = fs.lstatSync(cacheFile(id));
      if (!st.isFile() || st.size > 2_000_000) return { cached: false };
      const saved = JSON.parse(fs.readFileSync(cacheFile(id), 'utf8'));
      return saved?.ticket?.id === id ? { cached: true, at: saved.at ?? null, ticket: saved.ticket } : { cached: false };
    } catch { return { cached: false }; }
  }

  const picturesDir = (id) => { const t = store.get().tickets?.[id]; return t?.worktree && t.code ? path.join(t.worktree, '.superpowers', 'company', t.code, FILES.pictures) : null; };
  // Where the company takes the pictures itself, its own record says which there are.
  const taken = (id) => dispatcher.sheets?.(id)?.map((s) => ({ file: path.basename(s.file), full: s.file }));
  function pictures(id) {
    const own = taken(id); if (own) return own.filter((s) => PICTURE.test(s.file)).flatMap((s) => { try { const st = fs.lstatSync(s.full); return st.isFile() ? [{ file: s.file, size: st.size, at: st.mtimeMs }] : []; } catch { return []; } });
    const dir = picturesDir(id); if (!dir) return [];
    let names = []; try { names = fs.readdirSync(dir); } catch { return []; }
    return names.filter((n) => PICTURE.test(n)).sort().flatMap((file) => { try { const st = fs.lstatSync(path.join(dir, file)); return st.isFile() ? [{ file, size: st.size, at: st.mtimeMs }] : []; } catch { return []; } });
  }

  // ---------- the routes ----------

  const idOf = (q, name = 'id') => { const id = q.get(name); if (!id || !TASK_ID.test(id)) refuse(400, 'that is not a ticket id'); return id; };
  const botOf = (q, name = 'id') => { const id = q.get(name); if (!id || !BOT_ID.test(id)) refuse(400, 'that is not a bot id'); const b = staffBot(id); if (!b) refuse(404, `there is no bot ${id}`); return b; };
  const inList = (id) => (store.get().listener?.rows ?? []).some((r) => r.id === id);
  const mem = (q) => { const m = memory?.forRepo(String(q.get('repo') ?? '')); if (!m) refuse(404, 'there is no memory for that repository'); return m; };
  // What a company function says in words becomes an answer: thrown → 400, { ok: false } → 409.
  // JB's instructions for a ticket, as the office sent them: text, not too long. Nothing sent is no instructions.
  const wordsOf = (v) => {
    if (v == null) return '';
    if (typeof v !== 'string') refuse(400, 'instructions are text');
    if (v.trim().length > INSTRUCTIONS_MAX) refuse(400, `instructions can be at most ${INSTRUCTIONS_MAX} characters`);
    return v.trim();
  };
  const said = async (fn, status = 400) => { try { return await fn(); } catch (e) { if (e instanceof Refusal) throw e; refuse(status, String(e?.message ?? e)); } };

  const GET = {
    '/api/state': () => stateOf(),
    '/api/tickets': () => ticketsOf(),
    '/api/ticket': (q) => cached(idOf(q)),
    '/api/ticket/pictures': (q) => ({ pictures: pictures(idOf(q)) }),
    // What JB reads to answer an item at his door: the papers the bots left for it. Nothing is changed by this.
    '/api/door/item': async (q) => {
      const state = store.get(); const item = findDoor(state, String(q.get('id') ?? ''));
      if (!item) refuse(404, 'that is not at the door');
      const t = item.ticket ? state.tickets?.[item.ticket] ?? null : null;
      return { id: item.id, kind: item.kind, ticket: t ? { id: t.id, code: t.code ?? null, title: t.title ?? null, step: t.step ?? null } : null, papers: review && LANDING.has(item.kind) ? await review.papers(item) : papersOf(t, item) };
    },
    // One file of what a finished ticket changes. An old tab whose card was replaced gets 404, never the new version.
    '/api/ticket/diff': async (q) => (await review?.diff(String(q.get('card') ?? ''), String(q.get('file') ?? ''))) ?? refuse(404, 'that is not part of what waits for you'),
    '/api/bot': (q) => {
      const b = botOf(q); const state = store.get();
      const bot = staffOf(state).find((x) => x.id === b.id); const t = state.tickets?.[bot.ticketId] ?? null;
      return { bot, ticket: t ? ticketView(t, offices()) : null, feed: dispatcher.feedOf(b.id), events: recent.get(b.id) ?? [], chat: chat.conversation ? chat.conversation(state, b.id) : realChat.conversation(state, b.id) };
    },
    '/api/limits': () => (limits ? limits.get() : { claude: { ok: false, why: 'the limits are not read here' }, codex: { ok: false, why: 'the limits are not read here' } }),
    '/api/memory': (q) => ({ notes: mem(q).list() }),
    '/api/memory/note': (q) => {
      const m = mem(q); const file = String(q.get('file') ?? '');
      if (!NOTE.test(file)) refuse(400, 'that is not the name of a note');
      try { return { file, text: m.read(file) }; } catch { refuse(404, 'there is no such note'); }
    },
  };

  const POST = {
    '/api/tickets/refresh': async () => { const r = await listen(); if (!r.ok) refuse(r.busy ? 409 : 502, r.why ?? 'the list could not be read'); return { ...r, ...ticketsOf() }; },
    // JB writes, changes or removes (empty text) his instructions for a ticket the bots have.
    '/api/ticket/instructions': async (q, body) => {
      const id = idOf(q); if (typeof body?.text !== 'string') refuse(400, 'instructions are text');
      const r = await dispatcher.instruct(id, wordsOf(body.text));
      if (!r.ok) refuse(409, r.why ?? 'the instructions could not be saved');
      return r;
    },
    // The ticket goes to another repository: a bot that works on it is stopped, and the same bots begin there.
    '/api/ticket/move': async (q) => {
      const id = idOf(q); const repo = q.get('repo'); if (!(cfg.repos ?? []).some((r) => r.name === repo)) refuse(400, 'there is no repository with that name');
      const stops = blockers(repo); if (stops.length) refuse(409, `the bots cannot work there yet: ${stops[0]}`);
      const r = await dispatcher.move(id, repo); if (!r.ok) refuse(409, r.why ?? 'the ticket could not be moved'); poke();
      return r;
    },
    // JB lets the bots of a finished ticket go before it is merged and with QA: they take another one.
    '/api/ticket/release': async (q) => { const r = await dispatcher.release(idOf(q), 'JB let its bots go'); if (!r.ok) refuse(409, r.why ?? 'its bots could not be let go'); poke(); return r; },
    '/api/ticket/read': async (q) => {
      const id = idOf(q);
      if (!inList(id)) refuse(404, "that ticket is not in JB's list");
      const r = await clickup.ticket(id);
      if (!r.ok) refuse(r.busy ? 409 : 502, r.why ?? 'the ticket could not be read');
      const saved = { at: now(), ticket: r.ticket };
      fs.mkdirSync(ticketsDir, { recursive: true, mode: 0o700 });
      const tmp = `${cacheFile(id)}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(saved), { mode: 0o600 }); fs.renameSync(tmp, cacheFile(id));
      return { cached: true, ...saved };
    },
    // body.instructions: what JB wrote for the bots in the ticket viewer. Optional.
    '/api/queue': async (q, body) => {
      const id = idOf(q); const repo = q.get('repo'); const instructions = body && 'instructions' in body ? wordsOf(body.instructions) : undefined; // not sent: a ticket that comes back keeps the ones it had
      if (repo != null && !(cfg.repos ?? []).some((r) => r.name === repo)) refuse(400, 'there is no repository with that name');
      const who = await clickup.me();
      if (!who.ok) refuse(who.busy ? 409 : 502, who.why ?? 'ClickUp did not say who JB is');
      const r = await resolveTarget(id, { cfg, snapshot: store.get().listener?.rows ?? [], clickup, me: who.me, repo, offices: offices(), home: dispatcher.homeOf ?? null }); // no repository named: the bots decide
      if (!r.ok) refuse(409, r.why, r.choices ? { choices: r.choices } : {});
      const stops = blockers(r.target.repo);
      if (stops.length) refuse(409, `the bots cannot work on it yet: ${stops[0]}`);
      const queued = await dispatcher.queue({ ...r.target, ...(instructions === undefined ? {} : { instructions }) });
      if (!queued.ok) refuse(409, queued.why ?? 'the ticket could not be queued');
      poke();
      return { ok: true, code: r.target.code, repo: r.target.repo, placed: r.target.placed };
    },
    '/api/bot/settings': async (q, body) => {
      const b = botOf(q); const change = {};
      // A model is picked from the bot's list. The one it already has may stay, also when the list has moved on.
      if ('model' in body) {
        const m = body.model; const list = modelsFor(b.engine).map((x) => x.value);
        if (m !== null && m !== '' && (typeof m !== 'string' || !MODEL_NAME.test(m))) refuse(400, 'that is not a model name');
        if (m && !list.includes(m) && m !== (store.get().bots?.[b.id]?.model ?? null)) refuse(400, `the model of a ${b.engine} bot is one of: ${list.join(', ')}`);
        change.model = m || null;
      }
      if ('effort' in body) { if (body.effort !== null && body.effort !== '' && !(EFFORTS[b.engine] ?? []).includes(body.effort)) refuse(400, `the effort of a ${b.engine} bot is one of: ${(EFFORTS[b.engine] ?? []).join(', ')}`); change.effort = body.effort || null; }
      // The whole request is checked before any of it is kept.
      if ('nickname' in body) {
        const n = body.nickname;
        if (n !== null && typeof n !== 'string') refuse(400, 'a nickname is text');
        const name = (n ?? '').trim().replace(/ +/g, ' ');
        if (name && !NICKNAME.test(name)) refuse(400, "a nickname is 1 to 24 letters, digits, spaces and the marks . ' -");
        const set = await setNickname(store, b.id, name);
        if (!set.ok) refuse(400, set.why);
      }
      if (Object.keys(change).length) {
        await store.update((st) => {
          st.bots ??= {}; const own = { ...(st.bots[b.id] ?? {}) };
          for (const [k, v] of Object.entries(change)) { if (v == null) delete own[k]; else own[k] = v; }
          st.bots[b.id] = own;
        });
      }
      return { ok: true, bot: staffOf(store.get()).find((x) => x.id === b.id) };
    },
    '/api/chat': async (q, body) => {
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) refuse(400, 'a message needs some text');
      if (text.length > realChat.MAX_CHARS) refuse(400, `a message can be at most ${realChat.MAX_CHARS} characters`);
      const m = { ...(typeof body.bot === 'string' && BOT_ID.test(body.bot) ? { bot: body.bot } : {}), ...(typeof body.ticket === 'string' && TASK_ID.test(body.ticket) ? { ticket: body.ticket } : {}), text };
      if (!m.bot && !m.ticket) refuse(400, 'a message needs a bot or a ticket');
      return said(() => chat.say(dispatcher, store, m));
    },
    '/api/interrupt': async (q) => { const b = botOf(q, 'bot'); const r = await said(() => chat.interrupt(dispatcher, store, b.id)); if (!r?.ok) refuse(409, r?.why ?? `${b.id} is not working`); return r; },
    '/api/takeover': async (q) => { const id = idOf(q, 'ticket'); const b = q.get('bot') == null ? null : botOf(q, 'bot'); return said(() => chat.takeOver(dispatcher, store, id, b?.id ?? null), 409); },
    '/api/giveback': async (q) => { const id = idOf(q, 'ticket'); return said(() => chat.giveBack(dispatcher, store, id), 409); },
    '/api/door/answer': async (q, body) => {
      const item = typeof body.id === 'string' ? findDoor(store.get(), body.id) : null;
      if (!item || item.answer) refuse(400, 'that is not waiting at the door');
      if (item.ask?.box === 'note' && body.choice == null) refuse(400, 'press one of the buttons, or send it as a question');
      if (LANDING.has(item.kind) || HANDOVER.has(item.kind)) {
        const t = store.get().tickets?.[item.ticket]; const about = LANDING.has(item.kind) ? t?.land : t?.qa; const pressed = (item.ask?.options ?? []).find((o) => o?.label === body.choice);
        if (about?.card !== item.id) { poke(); refuse(409, 'What this was about has changed. The company asks you again in a moment.'); }
        if (t.stage !== 'built' || t.team != null) refuse(409, 'The bots are working on it now.');
        if (pressed?.words === true && !(typeof body.text === 'string' && body.text.trim())) refuse(400, 'Write what has to change');
      }
      const given = await said(() => answerDoor(store, item.id, { text: body.text, choice: body.choice }, now()));
      // A rule a bot proposed is filed only by JB's own yes, and as his own words.
      const proposal = /^rule:(rule-[0-9a-f-]+)$/.exec(item.kind)?.[1];
      if (proposal) {
        const m = memory?.forRepo(store.get().tickets?.[item.ticket]?.repo ?? '');
        if (m) { try { if (given.answer?.choice === 'File it as a rule') await m.approve(proposal); else await m.reject(proposal); } catch { /* the note at the door is answered either way */ } }
      }
      announce({ type: 'door', id: item.id, ticket: item.ticket ?? null }); poke();
      return { ok: true };
    },
    // JB asks about a card and decides nothing yet: a bot of its ticket answers on the card.
    '/api/door/ask': async (q, body) => {
      const item = typeof body.id === 'string' ? findDoor(store.get(), body.id) : null; if (!item || item.answer) refuse(400, 'that is not waiting at the door');
      if (typeof body.text !== 'string' || !body.text.trim()) refuse(400, 'write your question first'); if (body.text.length > 4000) refuse(400, 'a question can be at most 4000 characters');
      const r = await dispatcher.ask(item.id, body.text); if (!r.ok) refuse(409, r.why); return r;
    },
    '/api/pause': async (q, body) => { if (typeof body.paused !== 'boolean') refuse(400, 'paused is true or false'); if (body.why != null && (typeof body.why !== 'string' || body.why.length > 200)) refuse(400, 'why is a sentence of at most 200 characters'); await dispatcher.pause(body.paused, body.why ?? null); return { ok: true, paused: body.paused }; },
    '/api/offices': async (q, body) => {
      const r = body.kind === 'company' ? await addCompany(store, { name: body.name, folder: body.folder }, env)
        : body.kind === 'repo' ? await addRepoOffice(store, { name: body.name, company: body.company, folder: body.folder }, env)
          : { ok: false, why: 'an office is a company or a repo office' };
      if (!r.ok) refuse(400, r.why);
      announce({ type: 'offices' });
      return r;
    },
    '/api/office': async (q, body) => { const r = await renameOffice(store, officeId(q), body.name, env); if (!r.ok) refuse(400, r.why); announce({ type: 'offices' }); return r; },
    // JB hides an office, or shows it again. Only what the page draws changes.
    '/api/office/hidden': async (q, body) => { const r = await hideOffice(store, officeId(q), body?.hidden, env); if (!r.ok) refuse(400, r.why); announce({ type: 'offices' }); return r; },
    '/api/limits/refresh': async () => { if (!limits) refuse(404, 'the limits are not read here'); const r = await limits.refresh(); if (r.busy) refuse(409, r.why); return { ...r, limits: limits.get() }; },
  };

  const DELETE = {
    '/api/queue': async (q) => { const r = await dispatcher.unqueue(idOf(q)); if (!r.ok) refuse(409, r.why ?? 'that ticket is not waiting in the queue'); return r; },
    '/api/office': async (q) => { const r = await removeOffice(store, officeId(q), env); if (!r.ok) refuse(400, r.why); announce({ type: 'offices' }); return r; },
  };
  // An office id from a URL is only ever looked up among the offices there are.
  function officeId(q) { const id = q.get('id'); if (!id || !OFFICE_ID.test(id)) refuse(400, 'that is not an office id'); return id; }

  // ---------- one request ----------

  const send = (res, status, body, headers = {}) => {
    const text = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...headers });
    res.end(text);
  };

  function readBody(req) {
    return new Promise((resolve, reject) => {
      if (Number(req.headers['content-length'] ?? 0) > MAX_BODY) { reject(new Refusal(413, 'the request is too big')); req.resume(); return; }
      const chunks = []; let size = 0; let over = false;
      req.on('data', (d) => { size += d.length; if (size > MAX_BODY) { over = true; chunks.length = 0; } else if (!over) chunks.push(d); });
      req.on('error', reject);
      req.on('end', () => {
        if (over) return reject(new Refusal(413, 'the request is too big'));
        const text = Buffer.concat(chunks).toString('utf8').trim();
        if (!text) return resolve({});
        let body; try { body = JSON.parse(text); } catch { return reject(new Refusal(400, 'the request is not JSON')); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return reject(new Refusal(400, 'the request is not a JSON object'));
        resolve(body);
      });
    });
  }

  // A file of the page, from office/ and from nowhere else.
  function file(res, name) {
    let rel; try { rel = decodeURIComponent(name); } catch { return send(res, 404, { why: 'not found' }); }
    const full = path.join(officeDir, rel);
    if (rel.includes('\0') || rel.split(/[\\/]/).includes('..') || !full.startsWith(officeDir) || !TYPES[path.extname(full)]) return send(res, 404, { why: 'not found' });
    let st; try { st = fs.lstatSync(full); } catch { return send(res, 404, { why: 'not found' }); }
    if (!st.isFile()) return send(res, 404, { why: 'not found' });
    return send(res, 200, fs.readFileSync(full), { 'content-type': TYPES[path.extname(full)], 'content-security-policy': CSP });
  }

  // What a browser without the key is shown. It says where the link is; the key itself is never on it.
  function lockedPage(port) {
    const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const cmd = keyFile ? `xdg-open "http://localhost:${port}/enter?key=$(cat '${String(keyFile).replaceAll("'", "'\\''")}')"` : '';
    return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>The office is locked</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0e1020;color:#eef0f7;font:15px/1.55 system-ui,sans-serif}main{max-width:620px;padding:28px}h1{font-size:21px;margin:0 0 10px}p{margin:0 0 12px;color:#a3a9c2}pre{margin:0;padding:12px 14px;border:1px solid rgba(255,255,255,.14);border-radius:10px;background:rgba(255,255,255,.06);color:#eef0f7;font:12.5px/1.5 ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-all}</style>
<main><h1>This office opens with its link</h1>
<p>The link is printed in the terminal where the company was started. It ends in a key, and this browser keeps the key after the first visit.</p>
${cmd ? `<p>To open it from a terminal on this PC:</p><pre>${esc(cmd)}</pre>` : ''}</main></html>`;
  }

  async function handle(req, res) {
    const port = req.socket.localPort; const host = String(req.headers.host ?? '');
    if (host !== `localhost:${port}` && host !== `127.0.0.1:${port}`) return send(res, 403, { why: 'this is not the office' });
    // The raw path decides: nothing is resolved or normalized before the route is known.
    // A browser keeps one jar of cookies for localhost, whatever the port. The cookie is named after the port, so
    // that the demo and the real company, side by side, do not lock JB out of each other.
    const jar = `office_key_${port}`;
    const raw = String(req.url ?? '/'); const cut = raw.indexOf('?'); const pathname = cut === -1 ? raw : raw.slice(0, cut); const q = new URLSearchParams(cut === -1 ? '' : raw.slice(cut + 1));
    const method = req.method ?? 'GET';

    if (pathname === '/enter') {
      if (method !== 'GET') return send(res, 405, { why: 'not allowed' });
      if (!sameText(q.get('key') ?? '', key)) return send(res, 403, { why: 'that key does not open the office' });
      return send(res, 302, '', { location: '/', 'set-cookie': `${jar}=${key}; HttpOnly; SameSite=Strict; Path=/` });
    }
    const cookie = String(req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${jar}=`))?.slice(jar.length + 1) ?? '';
    if (!sameText(cookie, key)) {
      // A person who opens the page without the key reads how to get in; a program gets the short answer.
      if (method === 'GET' && pathname === '/' && /\btext\/html\b/.test(String(req.headers.accept ?? ''))) return send(res, 403, lockedPage(port), { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
      return send(res, 403, { why: 'open the office with its link first' });
    }

    if (method === 'GET') {
      if (pathname === '/') return file(res, 'index.html');
      if (pathname.startsWith('/office/')) return file(res, pathname.slice('/office/'.length));
      if (pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', connection: 'keep-alive' });
        res.write(': the office\n\n'); streams.add(res);
        req.on('close', () => { streams.delete(res); });
        return undefined;
      }
      if (pathname === '/api/ticket/proof-picture') {
        const full = review?.picture(String(q.get('card') ?? ''), String(q.get('name') ?? '')); if (!full) refuse(404, 'that is not part of what waits for you');
        return send(res, 200, fs.readFileSync(full), { 'content-type': TYPES[path.extname(full).toLowerCase()] });
      }
      if (pathname === '/api/ticket/picture') {
        const id = idOf(q); const name = String(q.get('file') ?? '');
        if (!PICTURE.test(name)) refuse(400, 'that is not the name of a picture');
        const own = taken(id); const dir = picturesDir(id); const full = own ? own.find((s) => s.file === name)?.full ?? null : dir ? path.join(dir, name) : null;
        let st = null; try { st = full ? fs.lstatSync(full) : null; } catch { st = null; }
        if (!st?.isFile() || st.size > 20_000_000) refuse(404, 'there is no such picture');
        return send(res, 200, fs.readFileSync(full), { 'content-type': TYPES[path.extname(name).toLowerCase()] });
      }
      const route = GET[pathname];
      if (!route) return send(res, POST[pathname] || DELETE[pathname] ? 405 : 404, { why: POST[pathname] || DELETE[pathname] ? 'not allowed' : 'not found' });
      return send(res, 200, await route(q));
    }

    const routes = method === 'POST' ? POST : method === 'DELETE' ? DELETE : null;
    if (!routes) return send(res, 405, { why: 'not allowed' });
    // Proof of where the request comes from: the office's own page, as the browser itself reports it.
    const origin = req.headers.origin; const site = req.headers['sec-fetch-site'];
    if (origin !== `http://${host}` || (site !== undefined && site !== 'same-origin')) return send(res, 403, { why: 'this request does not come from the office page' });
    const route = routes[pathname];
    if (!route) return send(res, GET[pathname] || POST[pathname] || DELETE[pathname] ? 405 : 404, { why: 'not found' });
    if (!dispatcher.ready()) return send(res, 503, { why: 'starting' });
    const body = method === 'POST' ? await readBody(req) : {};
    return send(res, 200, await route(q, body));
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent) { try { res.end(); } catch { /* closed */ } return; }
      if (e instanceof Refusal) send(res, e.status, { why: e.message, ...e.more });
      else send(res, 500, { why: 'the office could not answer' });
    });
  });
  server.announce = announce;
  server.on('close', () => { for (const res of streams) { try { res.end(); } catch { /* closed */ } } streams.clear(); });
  return server;
}
