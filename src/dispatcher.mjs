// The Dispatcher: the one program that moves tickets. It gives a free team the next ticket, sets the ticket up,
// starts each step's bot, reads what the bot left, makes the commits, moves the ClickUp status, and brings to JB
// what the bots cannot decide. Bots never start each other and never decide what comes next: this file does,
// from facts it reads itself.
//
// Everything outside comes in as a dependency, so the whole loop runs in tests with no model and no ClickUp.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import * as realGit from './git.mjs';
import { staffedRepos } from './offices.mjs';
import { worktreeGit, repoGit, movedAt } from './gitrun.mjs';
import { STEPS, nextMove, placeTicket, aboutOf } from './stages.mjs';
import { inputsOf, snapshotOf, judgedOn, changedIn, lastVerdict } from './sessions.mjs';
import { INSTRUCTIONS_MAX, brief, seatBrief, cardBrief, whileWorking } from './briefs.mjs';
import { readFacts, ticketDir, FILES, clear, sha, readCapped, carryPapers } from './handoff.mjs';
import { ASIDE, moveTo, askFor, actOf, saidOf, upgraded, whyFailed, ACCEPT_WORK, CARD, KEEP_PLAN, TAKE_PICTURES } from './asks.mjs';
import { wordsFor, answerFor } from './words.mjs';
import { team, teamFor, settings, bot as staffBot, nameOf, writable } from './staff.mjs';
import { setStatus, owned } from './status.mjs';
import { raise, raiseIn, find } from './door.mjs';
import { papersOf, solvedPapers } from './papers.mjs';
import { collect } from './memory.mjs';
import { landed, landOf, unland } from './landing.mjs';
import { createProof } from './proof.mjs';
import { changesOf } from './work.mjs';
import { sandboxed as realSandboxed } from './sandbox.mjs';
import { stopAttempt as realStopAttempt } from './runner/turn.mjs';
import * as realContext from './context.mjs';

const OPEN = ['queued', 'setup', 'steps', 'finish']; // the stages of a ticket the bots still have; then built or dropped
const AFTER_CODE = new Set(['review-code', 'double-check', 'fix-instructions', 'answer-junior']); // steps that must leave the code alone
const DROP = new Set(['Drop it', 'Leave this ticket to me']);
const REPLACE = "Replace them with the company's copies";
const TEAM_ROLES = ['senior', 'junior', 'taqa'];
// What is changed in a worktree and not committed, as one hash: the names git lists as changed, new or deleted,
// and what is in each. Two readings that are equal mean nobody touched the project in between.
function treePrint(worktree) {
  const names = worktreeGit(worktree, ['ls-files', '-z', '-m', '-o', '-d', '--exclude-standard']).out.split('\0').filter(Boolean).sort();
  const h = crypto.createHash('sha256');
  for (const name of [...new Set(names)]) {
    h.update(`${name}\0`);
    try { const st = fs.lstatSync(path.join(worktree, name)); if (st.isFile() && st.size < 5_000_000) h.update(fs.readFileSync(path.join(worktree, name))); else h.update(`${st.size}:${st.mtimeMs}`); } catch { h.update('gone'); }
  }
  return h.digest('hex');
}

// The uncommitted files of a worktree, each with a mark of what it holds: name → mark. Two of these compared say
// which files changed in between, whoever changed them.
function treeMap(worktree) {
  const map = new Map();
  let names = []; try { names = worktreeGit(worktree, ['ls-files', '-z', '-m', '-o', '-d', '--exclude-standard']).out.split('\0').filter(Boolean); } catch { return map; }
  for (const name of new Set(names)) {
    try {
      const st = fs.lstatSync(path.join(worktree, name));
      map.set(name, st.isFile() && st.size < 1_000_000 ? crypto.createHash('sha256').update(fs.readFileSync(path.join(worktree, name))).digest('hex') : `${st.size}:${st.mtimeMs}`);
    } catch { map.set(name, 'gone'); }
  }
  return map;
}

const clip = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

export function createDispatcher({ cfg, store, admission, runner, clickup, git = realGit, now = Date.now, memory = null,
  sandboxed = realSandboxed, stopAttempt = realStopAttempt, poke = null, log = () => {}, blockers = () => [], context = realContext, fetch = globalThis.fetch, proof = createProof({ stateDir: cfg.stateDir, now }), pictures = null }) {
  let ready = false;
  admission.setReady(() => ready);

  const listeners = [];
  const emit = (e) => { for (const fn of listeners) { try { fn(e); } catch (err) { log(err); } } };
  const ended = new Map();   // attempt → the result of a turn that has ended and is not applied yet
  const running = new Map(); // attempt → { stop, ticket, bot }: the processes this run of the Dispatcher started
  const turns = new Map();   // bot id → { turn, ticket, attempt, step }
  const feeds = new Map();   // bot id → what it last said, thought and did, for the office
  const jobs = new Map();    // ticket id → the work under way for it; never two at once for one ticket
  const seatJobs = new Map(); // bot id → a seat chat being started
  const snaps = new Map();   // ticket id → { due, at, map }: what a refresh of its ClickUp snapshot has read so far
  const ends = new Set();    // what is still being written down for turns that have ended
  const again = () => { if (poke) poke(); };
  // One Setup at a time in one repository: git does not take two worktrees being made in it at once.
  const repoTurn = new Map();
  const inRepo = (name, fn) => { const next = (repoTurn.get(name) ?? Promise.resolve()).then(fn, fn); repoTurn.set(name, next.catch(() => {})); return next; };

  const tk = (id) => store.get().tickets[id] ?? null;
  const patch = (id, fn) => store.update((st) => { const t = st.tickets[id]; if (t) fn(t, st); });
  const repoOf = (t) => cfg.repos.find((r) => r.name === t?.repo) ?? null;
  const onHold = (id) => Boolean(tk(id)?.waiting?.hold);
  const pend = async (id, what, why) => { await patch(id, (t) => { t.pending = { what, why }; }); return 'wait'; };
  const record = (type, more) => store.log({ type, ...more }).catch(() => {});

  // A bot as JB knows it: its nickname, else its role.
  const whoOf = (id) => nameOf(store.get(), id) ?? ({ senior: 'the Senior', junior: 'the Junior', taqa: 'the TA/QA' })[staffBot(id)?.role] ?? 'the bot';

  // A blocking item at the CEO door, and the ticket waits behind it. The card says what JB is asked, why, what each
  // answer does and which one is recommended (src/asks.mjs).
  async function toDoor(t, kind, question, { choices = null, bot = null, step = null, facts = null, turn = null, left = null, used = null, goes = null } = {}) {
    const card = askFor({ kind, question, choices, step, facts, turn, left, used, goes, who: whoOf(bot) });
    const id = await raise(store, { ticket: t.id, bot, kind, question: `${t.code}: ${card.question}`, choices: card.choices, ask: card.ask, blocking: true }, now());
    // A ticket that is on hold stays behind the hold's own item: answering this one must not let it go.
    await patch(t.id, (x) => { if (!x.waiting?.hold) x.waiting = { ...(x.waiting?.jb ? { jb: true } : {}), door: id }; x.pending = null; });
    emit({ type: 'door', id, ticket: t.id });
    return 'wait';
  }

  // ---------- JB's messages ----------

  const msgs = () => store.get().chat ?? [];
  const roleOf = (m) => { const r = m.role ?? staffBot(m.to)?.role; return TEAM_ROLES.includes(r) ? r : 'senior'; };
  // The ticket a bot's team holds now, if any.
  const holderOf = (b) => (b?.team == null ? null : Object.values(store.get().tickets).find((t) => t.team === b.team) ?? null);

  // Inside a state update. Messages a turn has taken are answered when the turn ended ok. One written into a
  // running turn counts only when the bot did something after it went in; else it waits again.
  function ack(st, attempt, unseen = []) {
    for (const m of st.chat ?? []) {
      if (m.attempt !== attempt || m.state !== 'sent') continue;
      if (unseen.includes(m.id)) { m.state = 'waiting'; m.attempt = null; } else m.state = 'acked';
      delete m.counted;
    }
  }
  // Inside a state update. The messages of an attempt wait again. A turn that failed counts as a try, and the
  // second try that fails makes the message `failed`; a turn that was cut off or never ran does not count.
  function unsend(st, attempt, failedTurn) {
    const failed = [];
    for (const m of st.chat ?? []) {
      if (m.attempt !== attempt || m.state !== 'sent') continue;
      if (!failedTurn && m.counted) m.tries = Math.max(0, (m.tries ?? 1) - 1);
      delete m.counted; m.attempt = null;
      if (failedTurn && (m.tries ?? 0) >= 2) { m.state = 'failed'; failed.push({ ...m }); } else m.state = 'waiting';
    }
    return failed;
  }
  // A message is never dropped: one that could not be delivered is shown to JB with its words.
  async function chatFailed(m) {
    const id = await raise(store, { ticket: m.ticket ?? null, bot: m.to ?? null, kind: 'chat-failed', key: m.id, question: `A message to ${m.to ?? 'the bot'} could not be delivered after two tries: ${clip(m.text, 600)}`, choices: ['OK'], blocking: false }, now());
    emit({ type: 'door', id, ticket: m.ticket ?? null });
  }
  // Inside a state update: these messages go into the turn of `attempt`, in its brief.
  function take(st, ids, attempt, to) {
    for (const m of st.chat ?? []) if (ids.includes(m.id)) Object.assign(m, { state: 'sent', attempt, tries: (m.tries ?? 0) + 1, counted: true, ...to });
  }

  // What waits for a ticket: messages about it, and messages to a bot of the team that holds it. One role at a
  // time, the oldest message first.
  function dueChat(t) {
    if (!t.worktree) return null;
    const mine = msgs().filter((m) => m.state === 'waiting' && (m.ticket === t.id || (m.ticket == null && m.to && staffBot(m.to)?.team === t.team))).sort((a, b) => a.at - b.at);
    if (!mine.length) return null;
    const role = roleOf(mine[0]);
    return { role, messages: mine.filter((m) => roleOf(m) === role) };
  }

  // ---------- tickets in and out ----------

  // target = { id, code, title, repo, text }, made by resolveTarget (src/listener.mjs).
  // JB's instructions for a ticket: his own words, which every bot of the ticket gets in every brief.
  const tooLong = (text) => (typeof text === 'string' && text.trim().length > INSTRUCTIONS_MAX ? `instructions can be at most ${INSTRUCTIONS_MAX} characters` : null);
  const instructionsOf = (text) => { const words = typeof text === 'string' ? text.trim() : ''; return words ? { text: words, at: now() } : null; };

  // target.instructions: what JB wrote for the bots. Left out, a ticket that comes back keeps the ones it had.
  async function queue(target) {
    const { id, code, title, repo, text, instructions, list = null, placed = null } = target ?? {};
    if (!id || !code) return { ok: false, why: 'that is not a ticket' };
    if (tooLong(instructions)) return { ok: false, why: tooLong(instructions) };
    if (!repoOf({ repo })) return { ok: false, why: `no repo named ${repo} is configured` };
    if (!staffedRepos(cfg).includes(repoOf({ repo }))) return { ok: false, why: `the bots do not work in ${repo}: its office in the config file is not Browns Office` };
    let why = null;
    await store.update((st) => {
      const old = st.tickets[id]; const here = old?.repo === repo ? old : null; // what belongs to a folder stays with the repository it was made in
      if (old && OPEN.includes(old.stage)) { why = 'the bots already have this ticket'; return; }
      // Finished, and not yet in development: its card, and what is known about where it goes, are JB's to answer first.
      if (old?.stage === 'built' && old.land && old.land.state !== 'done') { why = 'the bots finished this ticket, and it is not in development yet: answer its card in "Needs you", where "Send it back" gives it to the bots again'; return; }
      if ((old?.land?.writing || old?.qa?.writing) && !here) { why = `${old.land?.writing ? 'a merge' : 'the pull request or the QA brief'} of this ticket in ${old.repo} is not settled yet: try again in a minute`; return; }
      st.tickets[id] = {
        id, code, title: String(title ?? code), repo, text: String(text ?? ''), branch: here?.branch ?? null, worktree: here?.worktree ?? null, base: here?.base ?? null,
        // Put on again, it goes on with the bots that had it and with their conversations: they know the ticket.
        stage: 'queued', step: null, team: null, kept: old?.kept ?? null, lastTeam: old?.lastTeam ?? null, rounds: {}, asks: 0, failures: 0, returnTo: null, sessions: here?.sessions ?? {}, attempts: {}, turn: null, waiting: null, pending: null,
        returning: null, reworkNote: null, reworkBy: null, why: null, queuedAt: now(), costUsd: 0,
        list: list ?? old?.list ?? null, placed, // the ClickUp list it is on, and who chose the repository: 'JB', 'bots', or null when there was no choice
        noPictures: old?.noPictures ?? null, // JB said it about the ticket
        ...(here?.land?.writing || here?.land?.state === 'away' ? { land: here.land } : {}), // what was sent, and the address it was read at, stay known
        ...(here?.qa ? { qa: here.qa, briefed: here.briefed ?? [] } : {}), // and what QA was told: its next brief is a later round
        instructions: instructions === undefined ? old?.instructions ?? null : instructionsOf(instructions),
      };
      st.queue = [...(st.queue ?? []).filter((x) => x !== id), id];
    });
    if (why) return { ok: false, why };
    emit({ type: 'ticket', id }); again();
    return { ok: true };
  }

  // ---------- a ticket goes to another repository ----------

  const MOVING = 'it goes to another repository'; const movingNow = new Set();
  // Where a ticket may go from the repository it is in: the bots work there too, and take tickets of the ClickUp list it is
  // on, by the last reading of JB's list, else by what was read when he gave it to them.
  const listOf = (t) => { const l = store.get().listener; const row = l?.rows?.find((r) => r.id === t.id); return String((row && !(t.listAt > (l.at ?? 0)) ? row.listId : t.list ?? row?.listId) ?? ''); };
  const others = (t) => { const list = listOf(t); return list ? staffedRepos(cfg).filter((r) => r.name !== t.repo && (r.clickupLists ?? []).map(String).includes(list)) : []; };
  // A Senior sends a ticket on once, so that two repositories never pass it to each other, and never out of the one JB
  // chose himself. In both cases the company asks him with a card of its own (kind 'move'): only that button moves it.
  const mayGo = (t) => (t.moved || t.placed === 'JB' ? [] : others(t));
  // Where a ticket begins when JB leaves that to the bots: where they had it, else where a branch of it is, else in the
  // first. Its Senior reads the code before anything is written, and takes it to the right one. repos: those of its list.
  function homeOf(id, code, repos) {
    const had = repos.find((r) => r.name === tk(id)?.repo); if (had) return had;
    const at = (found) => repos.find((r) => { try { const b = git.findBranch(r.path, code); return Boolean(b) && found(b); } catch (e) { log(e); return false; } });
    return at((b) => b === 'ambiguous' || b.local) ?? at(() => true) ?? repos[0];
  }
  // The ticket as it begins in the other repository: the same bots, with what JB said and his instructions. What
  // belongs to the folder it had (branch, commits, conversations, verdicts) stays there, on this PC.
  const elsewhere = (t, { repo, by, why }) => ({
    id: t.id, code: t.code, title: t.title, repo, text: t.text, branch: null, worktree: null, base: null,
    stage: t.team == null ? 'queued' : 'setup', step: null, team: t.team ?? null, kept: t.kept ?? null, lastTeam: t.lastTeam ?? null, rounds: {}, asks: 0, failures: 0, returnTo: null, sessions: {}, attempts: {}, turn: null, waiting: null, pending: null,
    returning: null, reworkNote: null, reworkBy: null, why: null, queuedAt: t.queuedAt ?? now(), startedAt: t.startedAt ?? null, costUsd: t.costUsd ?? 0, noPictures: t.noPictures ?? null, list: t.list ?? null, listAt: t.listAt ?? null, placed: t.placed ?? null, instructions: t.instructions ?? null, clickupStatus: t.clickupStatus ?? null, ...(t.team == null ? {} : { contextDue: 'setup' }),
    moved: { from: t.repo, by, why: why || null, at: now(), folder: t.worktree ?? null },
  });
  const unmovable = (t, name) => (!t?.code || !OPEN.includes(t.stage) ? 'the bots do not have that ticket' : t.moveTo ? `the ticket is on its way to ${t.moveTo.repo}` : t.repo === name ? `the ticket is in ${name} already` : !others(t).some((r) => r.name === name) ? `the bots do not take a ticket of this list to ${name}`
    : t.waiting?.hold ? 'the ticket is on hold: answer that in "Needs you" first' : t.waiting?.jb ? 'you have the ticket in your own terminal: give it back first'
      : t.returning || t.reworkNote || t.land || t.merged ? `finished work of this ticket belongs to ${t.repo}` : null);
  // The one update that moves it. moveTo was written before anything was stopped, so a start after a stop finds it. What
  // JB did since then counts for more: a card he answered with "Drop it", a hold, a ticket that has left the bots.
  // of: only this very move. → { out: 'moved' | 'later' (a turn is not taken in yet) } | { out: 'stays', why }
  async function finishMove(id, of = null) {
    let went = null; let r = null;
    await store.update((st) => {
      const x = st.tickets[id]; const to = x?.moveTo; went = null; r = { out: 'stays', why: x?.waiting?.hold ? 'the ticket was put on hold' : 'the bots do not have it any more' }; if (!to || (of && to.id !== of)) return;
      if (x.turn) { r = { out: 'later' }; return; }
      const card = (st.door ?? []).find((d) => d.id === x.waiting?.door); const dropped = card?.answer && DROP.has(card.answer.choice) && card.kind !== 'question';
      const why = !OPEN.includes(x.stage) ? 'the bots do not have it any more' : x.waiting?.jb ? 'you have the ticket in your own terminal' : x.waiting?.hold && x.waiting.hold !== MOVING ? 'the ticket was put on hold' : dropped ? 'you dropped the ticket'
        : !others(x).some((y) => y.name === to.repo) ? `the bots do not take a ticket of this list to ${to.repo}` : null;
      if (why) { delete x.moveTo; if (x.waiting?.hold === MOVING) x.waiting = x.waiting.door ? { door: x.waiting.door } : null; r = { out: 'stays', why }; return; }
      const next = elsewhere(x, to);
      for (const d of st.door ?? []) if (d.ticket === id && d.blocking && !d.answer) d.answer = { text: null, choice: null, at: now(), gone: 'the ticket went to another repository' };
      for (const k of Object.keys(x)) delete x[k]; Object.assign(x, next); went = to; r = { out: 'moved' };
    });
    if (went) record('moved', { ticket: id, repo: went.repo, by: went.by });
    if (went || r.out === 'stays') { emit({ type: 'ticket', id }); again(); }
    return r;
  }
  // JB moves it: a bot that works on it is stopped first. The move and the hold are one update in the ticket's own line,
  // so that a second move, a hold and a take-over find it there. → { ok: true, repo } | { ok: false, why }
  async function move(id, name) {
    let why = null; const to = { id: crypto.randomUUID(), repo: name, by: 'JB', why: null };
    const attempts = await admission.holdTicket(id, MOVING, (x) => { why = unmovable(x, name); if (why) return false; x.moveTo = to; movingNow.add(id); return true; }); if (why) return { ok: false, why };
    try {
      for (const a of attempts) await stopOne(a); await jobs.get(id); await kick(id); // what the stopped turn left is taken in first
      const r = await finishMove(id, to.id); return r.out === 'stays' ? { ok: false, why: r.why } : { ok: true, repo: name }; // 'later': unit() moves the ticket after that turn
    } finally { movingNow.delete(id); }
  }

  // JB writes, changes or removes his instructions for a ticket the bots have. Every brief from now on carries
  // them. A turn that is running goes on with the ones it was started with.
  // → { ok: true, instructions: { text, at } | null, running } | { ok: false, why }
  async function instruct(id, text) {
    if (typeof text !== 'string') return { ok: false, why: 'instructions are text' };
    if (tooLong(text)) return { ok: false, why: tooLong(text) };
    let why = null; let made = null;
    await store.update((st) => {
      const t = st.tickets[id];
      if (!t?.code || !OPEN.includes(t.stage)) { why = 'the bots do not have that ticket'; return; }
      made = instructionsOf(text); t.instructions = made;
    });
    if (why) return { ok: false, why };
    record('instructions', { ticket: id, chars: made?.text.length ?? 0 });
    emit({ type: 'ticket', id });
    return { ok: true, instructions: made, running: Boolean(tk(id)?.turn) };
  }

  async function unqueue(id) {
    let done = false; const tip = tipOf(tk(id));
    await store.update((st) => {
      const t = st.tickets[id];
      if (!t || t.stage !== 'queued' || t.team != null) return;
      st.queue = (st.queue ?? []).filter((x) => x !== id);
      if (t.returning) { t.returning = null; t.reworkNote = null; built(st, t, tip); } else delete st.tickets[id]; // returning work goes back to where it was
      done = true;
    });
    if (done) emit({ type: 'ticket', id });
    return done ? { ok: true } : { ok: false, why: 'the ticket is not waiting in the queue' };
  }

  // A built ticket comes back with the words of QA, or of JB when he looked at it (by: 'JB'). The team that had it takes
  // it, before the queue.
  async function rework(id, note, { by = 'QA' } = {}) {
    let done = false;
    await store.update((st) => {
      const t = st.tickets[id];
      if (!t || t.stage !== 'built' || t.team != null) return;
      Object.assign(t, { stage: 'queued', returning: 'rework', reworkNote: clip(note, 8000), reworkBy: by, rounds: {}, asks: 0, failures: 0, taken: null, lastTry: null, askedPictures: false, attempts: {}, step: null, returnTo: null, why: null, returnedAt: now() }); unland(st, t, now());
      done = true;
    });
    if (done) { emit({ type: 'ticket', id }); again(); }
    return done ? { ok: true } : { ok: false, why: 'the ticket is not one the bots have built' };
  }

  // JB wrote about a ticket no team works on. Its own team takes it, before the queue, only to be talked about.
  async function bringBack(id) {
    let done = false;
    await store.update((st) => {
      const t = st.tickets[id];
      if (!t || t.stage !== 'built' || t.team != null) return;
      Object.assign(t, { stage: 'queued', returning: 'chat', why: null, returnedAt: now() });
      done = true;
    });
    if (done) { emit({ type: 'ticket', id }); again(); }
    return done ? { ok: true } : { ok: false, why: 'the ticket is not one the bots have built' };
  }

  // why: a sentence for JB, when it was not he who paused.
  async function pause(on, why = null) { await store.update((st) => { st.paused = Boolean(on); st.pausedWhy = on && typeof why === 'string' && why.trim() ? why.trim() : null; }); emit({ type: 'paused', on: Boolean(on) }); if (!on) again(); }

  // The ticket is merged into development and with QA: its bots are free of it, and take the next one. They stay the ones
  // that take it if it comes back and they are free then (`lastTeam`).
  async function release(id, why = 'merged into development and ready for qa') {
    let done = false;
    await store.update((st) => { const t = st.tickets[id]; if (!t || t.kept == null || t.team != null || t.stage !== 'built') return; t.kept = null; t.releasedAt = now(); done = true; });
    if (done) { record('released', { ticket: id, why }); emit({ type: 'ticket', id }); again(); }
    return done ? { ok: true } : { ok: false, why: 'no team keeps that ticket, or its bots work on it now' };
  }

  // Returning work first, then the queue. Each ticket takes the team `teamFor` names: its own team when it keeps one,
  // else a free one. A ticket whose repository lacks something the company knows of (`blockers`) keeps waiting with
  // that reason and takes no team: its Setup would only fail, and the team is free for a repository that lacks
  // nothing.
  async function assignTeams() {
    // A move that was written down for a ticket no team has yet, when the company stopped in the middle of it: it is done
    // first, because what stops a ticket in the repository it leaves says nothing about the one it goes to.
    for (const t of Object.values(store.get().tickets)) if (t.moveTo && t.team == null && !movingNow.has(t.id)) await finishMove(t.id);
    const given = []; const stops = new Map();
    const stopOf = (t) => { if (!stops.has(t.repo)) { let s = null; try { s = blockers(t.repo)[0] ?? null; } catch (e) { log(e); } stops.set(t.repo, s); } return stops.get(t.repo); };
    await store.update((st) => {
      if (st.paused) return;
      const open = (t) => Boolean(t) && t.stage === 'queued' && !stopOf(t) && !t.land?.writing; // while something of it may be on its way to GitHub, no bot touches it
      for (const t of Object.values(st.tickets)) if (t.stage === 'queued' && stopOf(t)) t.why = `the bots cannot work on it yet: ${stopOf(t)}`;
      const back = Object.values(st.tickets).filter((t) => open(t) && t.returning).sort((x, y) => (x.returnedAt ?? 0) - (y.returnedAt ?? 0));
      const line = [...back, ...(st.queue ?? []).map((id) => st.tickets[id]).filter((t) => open(t) && !back.includes(t))];
      for (const next of line) {
        const r = teamFor(st, next);
        if (r.team == null) { next.why = r.why; continue; } // the next in line may keep a team that is free
        // Its ClickUp snapshot is owed. A ticket that came back only to be talked about leaves ClickUp alone.
        Object.assign(next, { team: r.team, kept: r.team, lastTeam: r.team, stage: 'setup', why: null, pending: null, ...(next.returning === 'chat' ? {} : { contextDue: 'setup' }) });
        st.queue = (st.queue ?? []).filter((id) => id !== next.id);
        given.push(next.id);
      }
    });
    for (const id of given) { emit({ type: 'ticket', id }); record('team', { ticket: id, team: tk(id)?.team }); }
  }

  // ---------- Setup ----------

  // Project code of Setup (the install, the check) passes the gate like everything else and carries its attempt
  // id, so a hold finds it and stops it.
  function gated(t) {
    const state = { busy: null };
    const run = async (argv, o = {}) => {
      const r = await admission.start({ kind: 'setup', ticket: t.id }, (attempt) => {
        const done = sandboxed(argv, { ...o, env: { ...o.env, COMPANY_ATTEMPT: attempt } });
        running.set(attempt, { stop: () => stopAttempt(attempt), ticket: t.id, bot: null });
        return { done, attempt };
      });
      if (!r.ok) { if (r.busy) state.busy = r.why; return { code: 75, signal: null, out: r.why }; }
      try { return await r.handle.done; } catch (e) { return { code: 1, signal: null, out: String(e?.message ?? e) }; } finally {
        r.release(); running.delete(r.attempt);
        await store.update((st) => { delete st.attempts[r.attempt]; });
      }
    };
    return { run, state };
  }

  // The worktree, its settings file and its dependencies. → { made } or { out } when the ticket cannot go on now.
  async function prepare(t, repo) {
    const gate = gated(t);
    let made;
    try {
      made = await inRepo(repo.name, () => git.setupWorktree(repo, { code: t.code, title: t.title, replace: Boolean(t.replace), aside: Boolean(t.aside) }, {
        stateDir: cfg.stateDir, sandboxed: gate.run, tools: cfg.tools,
        recorded: (wt) => store.get().worktrees?.[wt] ?? null,
        record: (wt, key) => store.update((st) => { st.worktrees = { ...st.worktrees, [wt]: { depsKey: key, ticket: t.id, at: now() } }; }),
      }));
    } catch (e) { made = { ok: false, why: `Setup broke: ${e?.message ?? e}` }; }
    if (t.aside) await patch(t.id, (x) => { x.aside = false; }); // his press counts for what he was shown, once
    if (onHold(t.id)) return { out: 'wait' };
    if (!made.ok) {
      if (gate.state.busy) return { out: await pend(t.id, 'setup', gate.state.busy) };
      return { out: await toDoor(t, 'setup', `Setup failed: ${made.why}`, { choices: made.choices ?? ['Try again', 'Drop it'], left: made.left ?? null, used: made.used ?? null }) };
    }
    await patch(t.id, (x) => { x.worktree = made.worktree; x.branch = made.branch; x.base = made.base; x.replace = false; });
    return { made };
  }

  async function runSetup(t) {
    const repo = repoOf(t);
    if (!repo) return toDoor(t, 'setup', `no repo named ${t.repo} is configured.`, { choices: ['Drop it'] });
    if (t.returning === 'chat') {
      // Back only to be talked about: its worktree is made ready again, and ClickUp is left alone.
      const ready = await prepare(t, repo);
      if (ready.out) return ready.out;
      await patch(t.id, (x) => { x.stage = 'steps'; x.step = null; x.pending = null; });
      emit({ type: 'ticket', id: t.id });
      return 'again';
    }
    // 1. The ticket as it is now. It may have been reassigned while it waited.
    const who = await clickup.me();
    if (!who.ok) return who.busy ? pend(t.id, 'setup', who.why) : toDoor(t, 'setup', `ClickUp could not be read (${who.why}). Nothing was set up.`, { choices: ['Try again', 'Drop it'] });
    const read = await clickup.ticket(t.id, t.id);
    if (!read.ok) return read.busy ? pend(t.id, 'setup', read.why) : toDoor(t, 'setup', `the ticket could not be read (${read.why}). Nothing was set up.`, { choices: ['Try again', 'Drop it'] });
    const mine = owned(read.ticket, who.me, cfg);
    if (!mine.ok) return toDoor(t, 'setup', `the ticket is ${mine.why}. Nothing was set up.`, { choices: ['Try again', 'Drop it'] });
    // The list as ClickUp gives it now says whether this office takes the ticket: it can have moved since JB's list was read.
    await patch(t.id, (x) => { x.list = String(read.ticket.listId); x.listAt = now(); });
    if (!(repo.clickupLists ?? []).map(String).includes(String(read.ticket.listId))) {
      const [to] = others(tk(t.id)); if (to) return toDoor(tk(t.id), 'move', '', { goes: { from: repo.name, to: to.name, by: 'list' } });
      return toDoor(t, 'setup', `ClickUp has the ticket on a list that ${repo.name} does not take. Nothing was set up.`, { choices: ['Try again', 'Drop it'] });
    }
    if (onHold(t.id)) return 'wait';

    // 2. The worktree, its settings file and its dependencies.
    const ready = await prepare(t, repo);
    if (ready.out) return ready.out;
    const made = ready.made;

    // 3. What ClickUp holds about the ticket, saved in the worktree for the bots. A later pass of Setup owes none.
    if (tk(t.id)?.contextDue && (await refresh(tk(t.id))) === 'wait') return 'wait';
    if (onHold(t.id)) return 'wait';

    // 4. The status. setStatus reads the task again before it writes.
    const moved = await setStatus(t.id, 'in progress', clickup, cfg);
    if (onHold(t.id)) return 'wait';
    if (!moved.ok) return moved.busy ? pend(t.id, 'the move to in progress', moved.why) : toDoor(t, 'status', `the status could not be moved to in progress: ${moved.why}`, { choices: ['Try again', 'Drop it'] });
    record('status', { ticket: t.id, to: 'in progress', moved: moved.moved, left: moved.left });

    // 5. The first step. Work that came back from QA is planned again, on the same branch.
    if (tk(t.id)?.returning === 'rework') {
      const dir = ticketDir(made.worktree, t.code);
      try { fs.renameSync(path.join(dir, FILES.plan), path.join(dir, `plan.before-rework-${now()}.md`)); } catch { /* no plan yet */ }
      for (const name of ['planVerdict', 'review', 'check', 'instructions', 'answers', 'commitMsg']) clear(made.worktree, t.code, name);
    }
    const m = tk(t.id)?.moved; let files = m?.files ?? null;
    if (m?.folder && !files) { try { git.trust(m.folder, cfg.repos.find((r) => r.name === m.from)?.path); files = carryPapers(m.folder, made.worktree, t.code, m.from); } catch (e) { log(e); files = []; } }
    await patch(t.id, (x) => { x.stage = 'steps'; x.step = 'plan'; x.pending = null; x.returning = null; x.startedAt ??= now(); if (files && x.moved) x.moved.files = files; });
    emit({ type: 'ticket', id: t.id });
    return 'again';
  }

  // ---------- what ClickUp holds about a ticket ----------

  // A publication of a snapshot that was cut short is put right: the two recorded names are looked for in the
  // ticket's folder, and the record goes when nothing more is owed. Needs nothing from ClickUp. → settled?
  async function settle(t) {
    const swap = tk(t.id)?.contextSwap;
    if (!swap) return true;
    let r; try { r = context.restore(t.worktree, t.code, swap); } catch (e) { log(e); r = { settled: false }; }
    if (r?.settled) await patch(t.id, (x) => { if (x.contextSwap?.old === swap.old) x.contextSwap = null; });
    return Boolean(r?.settled);
  }

  // Saves what ClickUp holds about the ticket (its comments, its parent, the related tickets, the attachments) as
  // one whole snapshot in the ticket's folder. Every wait happens while writing in the company's own folder; the
  // worktree is touched in one stretch with no wait in it, and only while no turn runs on the ticket.
  // The snapshot is help, not a gate: a refresh that fails is written down and the ticket goes on with the last
  // whole snapshot, or with none. Only "no room on the PC" makes it wait. → 'again' | 'wait'
  async function refresh(t) {
    const id = t.id; const due = t.contextDue;
    const stopped = () => { const x = tk(id); return !x || Boolean(x.waiting?.hold || x.waiting?.jb || x.turn) || x.contextDue !== due; };
    const halt = () => { snaps.delete(id); return 'wait'; }; // JB has it, or it is on hold: what was read is stale by the time it goes on
    const wait = (why) => pend(id, 'the ticket in ClickUp', why);
    const end = async (ok, more) => {
      snaps.delete(id);
      await patch(id, (x) => { x.context = { at: now(), for: due, ok, ...more }; x.contextDue = null; if (x.pending?.what === 'the ticket in ClickUp') x.pending = null; });
      record('context', { ticket: id, for: due, ...more }); emit({ type: 'ticket', id });
      return 'again';
    };
    // A new swap is never recorded over one that is not settled.
    if (!(await settle(t))) return end(false, { why: 'the last snapshot could not be put back' });
    let c = snaps.get(id);
    if (!c || c.due !== due || now() - c.at > 10 * 60_000) { c = { due, at: now(), map: new Map() }; snaps.set(id, c); }

    // 1. The ticket itself. Its id is the admission id of this read and of every later one of the refresh, so a
    //    hold or a takeover of the ticket stops them and refuses new ones.
    let root = c.map.get('root');
    if (!root) {
      const r = await clickup.tasks([id], id);
      if (stopped()) return halt();
      if (!r.ok) return r.busy ? wait(r.why) : end(false, { why: 'the ticket could not be read' });
      root = r.tickets[id];
      if (!root) return end(false, { why: r.failed?.[id] ?? 'ClickUp did not return the task' });
      c.map.set('root', root);
    }
    // After an answer of JB's the ticket may have gone to someone else meanwhile: no snapshot of a ticket that is
    // not his is written. What becomes of such a ticket stays the listener's and Setup's business.
    if (due !== 'setup' && due !== 'first') {
      const who = await clickup.me();
      if (stopped()) return halt();
      if (!who.ok) return who.busy ? wait(who.why) : end(false, { why: 'ClickUp did not say who JB is' });
      const mine = owned(root, who.me, cfg);
      if (!mine.ok) return end(false, { why: `the ticket is ${mine.why}` });
    }

    // 2. The related tickets, then everything staged in the company's own folder.
    const g = await context.gather({ clickup, root, forTicket: id, cache: c.map });
    if (stopped()) return halt();
    if (!g.ok) return g.busy ? wait(g.why) : end(false, { why: 'the related tickets could not be read' });
    const s = await context.stage({ stateDir: cfg.stateDir, ticketId: id, snap: g.snap, clickup, forTicket: id, cache: c.map, fetch, now });
    if (stopped()) { if (s.ok) context.discard(s.staging); return halt(); }
    if (!s.ok) return s.busy ? wait(s.why) : end(false, { why: s.why ?? 'the snapshot could not be written' });

    // 3. The two names of the swap are written down, then the snapshot is published with no wait in between.
    const swap = context.newSwap();
    await patch(id, (x) => { x.contextSwap = swap; });
    if (stopped()) { context.discard(s.staging); return halt(); }
    let p; try { p = context.publish({ worktree: tk(id).worktree, code: t.code, staging: s.staging, swap }); } catch (e) { log(e); p = { ok: false, why: 'the snapshot could not be published', settled: false }; }
    if (!p.ok) context.discard(s.staging);
    if (p.ok || p.settled) await patch(id, (x) => { if (x.contextSwap?.old === swap.old) x.contextSwap = null; });
    return p.ok ? end(true, { notes: s.notes }) : end(false, { why: p.why });
  }

  // ---------- one step ----------

  // Every CLI is started here. The company may have begun to stop since the gate let the turn through: then it is not.
  const launch = (o) => { admission.open(); return runner.startTurn(o); };

  // ---------- the screenshots the company takes itself (src/pictures.mjs) ----------

  const pictured = (t) => Boolean(pictures && repoOf(t)?.pictures);
  // Which pictures count for the commit the ticket is at: { attempt, head, sheets } | null. attempt: the turn that is being ended.
  const shotsFor = (t, attempt = null) => pictures.evidence({ worktree: t.worktree, code: t.code, attempt, head: git.head(t.worktree), shots: t.shots ?? null });
  // For the brief of a double check: the guide, or why there can be none now. null: the TA/QA is told as before.
  function shootOf(t, repo, waived) {
    if (!pictured(t) || waived) return null; const r = pictures.ready(repo);
    return r.ok ? { guide: path.join(repo.pictures.tool, 'scenes.md'), example: path.join(repo.pictures.tool, 'example-scenes.mjs') } : { why: r.why };
  }
  // What no ticket stands on any more is not kept.
  const sweepShots = () => { if (pictures) try { const st = store.get(); pictures.sweep(new Set([...Object.keys(st.attempts ?? {}), ...Object.values(st.tickets).filter((t) => t.stage !== 'dropped').flatMap((t) => [t.shots?.attempt, t.turn?.attempt])].filter(Boolean))); } catch (e) { log(e); } };

  function ctxOf(t, repo) {
    return {
      worktree: t.worktree, memoryDir: memory?.dir(repo) ?? path.join(cfg.stateDir, 'no-memory'), skillsDir: cfg.skillsDir,
      repoGit: path.join(repo.path, '.git'), tools: cfg.tools, home: os.homedir(), engineHome: path.join(cfg.stateDir, 'codex-home'),
    };
  }

  // Listens to a turn: keeps the bot's feed for the office, and writes down its end.
  // `dir` is the folder the bot works in. `project` says that it is a ticket's worktree, where a command can change
  // files too: those are found by looking at the tree (a seat has no project to look at).
  // `askedModel` is the model the turn was started with, as JB chose it ("opus"); null when the engine decides.
  function wire(turn, { b, attempt, step, gate, ticket = null, code = null, dir = null, project = false, askedModel = null, card = null, job: solve = null, shots = null, onSession, onEnd }) {
    // `code` is the ticket's code. `edits` is what the bot is coding: the last five changes that happened.
    const feed = { bot: b.id, ticket, code, step, attempt, startedAt: now(), say: '', think: '', thinking: false, acts: [], refused: [], notes: [], edits: [], model: null, spoke: false, events: 0 };
    const cur = { turn, ticket, attempt, step, feed, card, solve, injected: [] }; // card: the one at the door this turn answers on. solve: the job it is
    feeds.set(b.id, feed); turns.set(b.id, cur);
    let handled = Promise.resolve(); const named = []; // the writes of the conversation's id
    running.set(attempt, { stop: async () => { await turn.stop(); await handled; }, ticket, bot: b.id });

    const asked = new Map();   // id → an edit the bot asked for, held back until its result says it happened
    const tools = new Map();   // id → the tool of a call, to know which results are a command's
    const acting = new Map();  // id → the line the office shows for a call, to say when and how it ended
    const closed = (id, ok) => { const act = acting.get(id); if (!act) return; acting.delete(id); act.took = Math.max(0, now() - act.at); act.ok = Boolean(ok); };
    const since = new Set();   // files an edit was shown for since the last look at the tree
    let tree = project && dir ? treeMap(dir) : null; // what lay there before is not this turn's work
    const inDir = (file) => { const f = String(file ?? ''); if (!dir) return path.basename(f); const abs = path.resolve(dir, f); return abs.startsWith(dir + path.sep) ? path.relative(dir, abs) : path.basename(f); };
    const applied = (edit) => {
      const shown = { ...edit, at: now() };
      feed.edits = [...feed.edits.slice(-4), shown]; since.add(shown.file);
      emit({ type: 'edit', bot: b.id, ticket, attempt, edit: shown });
    };
    const happened = (e) => applied({ file: inDir(e.file), change: e.change, ...(e.removed != null ? { removed: e.removed } : {}), ...(e.added != null ? { added: e.added } : {}), ...(e.cut ? { cut: true } : {}), ...(e.hidden ? { hidden: true } : {}) });
    // A command changes files with no edit to show for it (sed, a generator, a formatter): those are listed by name.
    const look = () => {
      if (!tree) return;
      const next = treeMap(dir);
      for (const [name, mark] of next) if (tree.get(name) !== mark && !since.has(name)) applied({ file: name, change: 'command' });
      tree = next; since.clear();
    };

    turn.on((e) => {
      if (e.kind !== 'end') shots?.open(); // it has the heavy lock and works: from now on it can ask for pictures
      // What an edit would write, and how each call ended, stay in here: only a change that happened goes out.
      if (e.kind === 'code') { if (e.applied) happened(e); else if (e.id != null) asked.set(e.id, e); return; }
      if (e.kind === 'result') {
        const edit = asked.get(e.id); asked.delete(e.id); closed(e.id, e.ok);
        if (edit && e.ok) happened(edit);
        if (e.ok && ['Bash', 'command'].includes(tools.get(e.id))) { try { look(); } catch (err) { log(err); } }
        return;
      }
      if (e.kind === 'act' && e.id != null) tools.set(e.id, e.tool);
      if (e.kind === 'refused' && e.id != null) { asked.delete(e.id); closed(e.id, false); }
      if (e.kind === 'session') {
        feed.model = e.model ?? feed.model; if (e.sessionId) named.push(Promise.resolve(onSession(e.sessionId)).catch(log));
        // A name such as "opus" stands for the newest model of its family the CLI knows. The first line of a turn
        // says which one that is; it is written down for the office to show beside the choice.
        const key = `${b.engine}:${askedModel}`;
        if (askedModel && e.model && e.model !== askedModel && store.get().ranAs?.[key] !== e.model) Promise.resolve(store.update((st) => { st.ranAs = { ...(st.ranAs ?? {}), [key]: e.model }; })).catch(log);
      }
      else if (e.kind === 'say') { feed.say = e.text; feed.thinking = false; feed.spoke = true; feed.events += 1; }
      else if (e.kind === 'think') { feed.thinking = true; if (e.text) feed.think = e.text; feed.spoke = true; feed.events += 1; }
      else if (e.kind === 'act') { const act = { tool: e.tool, summary: e.summary, ...(e.line ? { line: e.line } : {}), at: now() }; if (e.id != null) acting.set(e.id, act); feed.acts = [...feed.acts.slice(-19), act]; feed.thinking = false; feed.spoke = true; feed.events += 1; }
      else if (e.kind === 'refused') feed.refused = [...feed.refused.slice(-9), `${e.tool}: ${e.summary}`];
      else if (e.kind === 'note') { feed.notes = [...feed.notes.slice(-4), e.text]; if (e.model) feed.model = e.model; }
      emit({ type: 'turn', bot: b.id, ticket, attempt, event: e });
    });
    handled = turn.done.then((res) => {
      const writing = (async () => {
        try { await shots?.close(); } catch (err) { log(err); } // no picture is taken for a turn that is over
        const release = await gate; release();
        await Promise.all(named); // a turn has ended only when the conversation it was in is written down
        try { look(); } catch (err) { log(err); } // before the Dispatcher's own commit takes the changes out of the tree
        feed.endedAt = now(); feed.ok = res.ok;
        // A message written into the turn that the bot did nothing after has not been seen.
        const unseen = cur.injected.filter((x) => feed.events <= x.events).map((x) => x.id);
        const written = onEnd({ ...res, spoke: feed.spoke, unseen });
        running.delete(attempt); if (turns.get(b.id)?.attempt === attempt) turns.delete(b.id);
        await written;
        emit({ type: 'turn-ended', bot: b.id, ticket, attempt, ok: res.ok });
        again();
      })().catch(log);
      ends.add(writing); writing.finally(() => ends.delete(writing));
      return writing;
    });
  }

  // Starts the turn of the ticket's step, or, with `due`, a chat turn for the messages that wait.
  async function startStep(t, due = null) {
    const step = due ? 'chat' : t.step; const def = STEPS[step]; const repo = repoOf(t);
    if (!def || !repo) return toDoor(t, 'failed', `the ticket is at a step the company does not know (${step}).`, { choices: ['Drop it'] });
    const role = due?.role ?? def.bot ?? 'senior'; const b = team(t.team)[role]; const wt = t.worktree;
    git.trust(wt, repo.path);
    // A snapshot that a stop displaced is put back before the turn looks for it. The brief names the folder only
    // when a whole snapshot is in it.
    await settle(t);
    const sess = t.sessions?.[role]; const judges = role === 'taqa' && step !== 'chat';
    // What is in the worktree, and what follows from it. Read before the turn asks for a place, and again when it has
    // one: a file may have changed while it waited, and the brief sends the bot to the files as they are then.
    // A TA/QA goes on in its conversation only for the same step and the same plan or commit: a check of new work starts
    // small. The Senior and the Junior keep one conversation for the ticket, and a chat goes on in the newest one.
    let headAtStart; let planShaAtStart; let treeAtStart; let snapshot; let about; let resume; let before; let sessionId = null; let clickupDir; const fresh = crypto.randomUUID();
    const look = () => {
      ({ head: headAtStart, planSha: planShaAtStart, tree: treeAtStart, snapshot } = seenIn(t)); clickupDir = snapshot ? `.superpowers/company/${t.code}/clickup` : null; about = aboutOf(step, { planSha: planShaAtStart, head: headAtStart });
      resume = Boolean(sess?.live && sess.id) && (role !== 'taqa' || step === 'chat' || sess.about === about);
      before = judges && !resume ? lastVerdict(wt, t.code, step, { planSha: planShaAtStart, head: headAtStart }) : null;
      sessionId = resume ? sess.id : (b.engine === 'claude' ? fresh : null);
    };
    look(); let inputs = null; let as = t; // the ticket as the brief tells it: read once, with what is compared
    const s = settings(store.get(), cfg, b.id); let jb = { words: [], answer: null };
    const messages = due?.messages ?? []; const ids = messages.map((m) => m.id);
    let admitted; const gate = new Promise((r) => { admitted = r; }); let attemptId = null;

    const r = await admission.start({ kind: 'turn', ticket: t.id, bot: b.id, worktree: wt, messages: ids, turn: { bot: b.id, role, step, headAtStart, planShaAtStart, treeAtStart, session: sessionId } }, async (attempt) => {
      attemptId = attempt;
      clear(wt, t.code, `${step}.json`); // a result file is only ever this attempt's
      look();
      await store.update((st) => {
        const x = st.tickets[t.id]; as = { title: x.title, text: x.text, instructions: x.instructions ? { ...x.instructions } : null };
        inputs = inputsOf(as, { planSha: planShaAtStart, head: headAtStart, tree: treeAtStart, snapshot }); if (x.turn?.attempt === attempt) Object.assign(x.turn, { headAtStart, planShaAtStart, treeAtStart, session: sessionId, inputs });
        if (b.engine === 'claude' && !resume) x.sessions = { ...x.sessions, [role]: { id: sessionId, live: false, about, inputs, had: [], cost: 0, attempt } };
        take(st, ids, attempt, { ticket: t.id, to: b.id });
        // What JB said and this conversation has not had. It counts as had when the bot has answered this brief.
        const at = { planSha: planShaAtStart, head: headAtStart }; const present = answerFor(st, x, at);
        jb = { answer: present.answer, words: wordsFor(st, t.id, { ...at, attempt, skip: present.id, had: resume ? sess.had ?? [] : [] }) };
        if (x.turn?.attempt === attempt) x.turn.words = [...jb.words.map((w) => w.id), ...(present.id ? [present.id] : [])];
      });
      const waived = Boolean(tk(t.id)?.noPictures) || (Boolean(headAtStart) && t.taken?.pictures === headAtStart); const shoot = step === 'double-check' ? shootOf(t, repo, waived) : null;
      const prompt = brief(step, {
        code: t.code, title: as.title, ticketText: as.text, worktree: wt, repoName: repo.name, memoryPreamble: memory?.preamble(repo) ?? '', attempt, planSha: planShaAtStart, head: headAtStart, base: t.base,
        round: step === 'revise-plan' ? t.rounds?.plan : step === 'correct' ? t.rounds?.code : t.rounds?.check, reworkNote: step === 'plan' ? t.reworkNote : null, reworkBy: t.reworkBy ?? null, run: repo.run, role,
        answer: jb.answer, words: jb.words, question: t.question ?? null, answered: Boolean(t.answered), messages: messages.map((m) => m.text), nickname: nameOf(store.get(), b.id), clickupDir, instructions: as.instructions?.text ?? null,
        moved: t.moved ?? null, ahead: aheadOf(t), others: others(t).map((r) => ({ name: r.name, about: r.about ?? null })), mayGo: mayGo(t).length > 0, placed: t.placed ?? null,
        again: judges && resume ? { changed: changedIn(sess.inputs, inputs) } : null, before, cut: Boolean(t.cut) && !due, lastTry: t.failures && !due ? t.lastTry ?? null : null, noPictures: waived, shoot,
      });
      let shots = null; let turn;
      try {
        if (shoot?.guide) { admission.open(); shots = pictures.begin({ worktree: wt, code: t.code, repo, head: headAtStart, attempt }); }
        turn = launch({
          bot: b, kind: b.engine === 'codex' ? 'taqa' : 'worker', ctx: ctxOf(t, repo), cwd: wt, prompt, attempt, sessionId, resume, model: s.model, effort: s.effort,
          minutes: cfg.limits.minutes, usd: cfg.limits.usd, logFile: path.join(cfg.stateDir, 'logs', t.code, `${attempt}.jsonl`),
          ...(step === 'double-check' ? { lock: cfg.heavyLock } : {}), step, ticket: t.id,
        });
      } catch (e) { await shots?.close(); throw e; }
      wire(turn, {
        b, attempt, step, gate, ticket: t.id, code: t.code, dir: wt, project: true, askedModel: s.model ?? null, shots,
        // What a conversation has had goes with it: the one that was resumed, or the one that got its id before the start.
        onSession: (id) => patch(t.id, (x) => { const was = x.sessions?.[role]; const same = resume || was?.id === id; x.sessions = { ...x.sessions, [role]: { ...(same ? was : { about, inputs }), id, live: true, had: (same ? was?.had : null) ?? [], attempt } }; }),
        onEnd: (res) => { ended.set(attempt, res); },
      });
      return turn;
    });
    if (!r.ok) {
      admitted(() => {});
      if (due) {
        // The chat could not start. Its messages wait again; when the CLI itself would not start, that was a try.
        let failed = [];
        if (attemptId) await store.update((st) => { failed = unsend(st, attemptId, !r.busy); });
        for (const m of failed) await chatFailed(m);
        if (r.busy) return pend(t.id, 'the chat', r.why);
        record('chat-not-started', { ticket: t.id, bot: b.id, why: r.why });
        return 'wait';
      }
      if (r.busy) return pend(t.id, `the ${step} step`, r.why);
      // The CLI could not be started at all. That is a failed attempt of the step.
      const fails = (tk(t.id)?.failures ?? 0) + 1;
      if (fails >= 2) return toDoor(t, 'failed', `The ${step} step could not be started twice (${r.why}). Say how to go on.`, { bot: b.id, step, turn: { error: `it could not be started: ${r.why}` }, choices: ['Try again', 'Drop it'] });
      await patch(t.id, (x) => { x.failures = fails; });
      return 'wait';
    }
    admitted(r.release);
    await patch(t.id, (x) => { x.pending = null; });
    record('turn', { ticket: t.id, bot: b.id, step, attempt: r.attempt, resume });
    emit({ type: 'ticket', id: t.id });
    return 'wait';
  }

  // The Dispatcher's own commit for changes no step was meant to make. The message is the Dispatcher's.
  function commitStray(t, why) {
    const file = path.join(cfg.stateDir, 'tmp', `commit-${crypto.randomUUID()}.txt`);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, `chore: ${why}\n`, { mode: 0o600 });
    try { return git.commitAll(t.worktree, file); } finally { fs.rmSync(file, { force: true }); }
  }

  const aheadOf = (t) => { const r = t.base ? worktreeGit(t.worktree, ['rev-list', '--count', '--no-merges', `${t.base}..HEAD`]) : null; return r?.ok ? Number(r.out) || 0 : 0; };
  const factsOf = (t, more = {}) => readFacts(t.worktree, t.code, { proven: t.attempts ?? {}, base: t.base, uiGlobs: repoOf(t)?.uiGlobs ?? [], headAtStart: t.base, taken: { ...t.taken, noPictures: Boolean(t.noPictures) }, ...(pictured(t) && !('evidence' in more) ? { evidence: shotsFor(t) } : {}), ...more });
  // What a review or a check looks at in the worktree, now.
  const seenIn = (t) => ({ head: git.head(t.worktree), planSha: sha(path.join(ticketDir(t.worktree, t.code), FILES.plan)), tree: treePrint(t.worktree), snapshot: snapshotOf(t) });

  async function fileNotes(t, repo, attempt, botId) {
    if (!memory) return;
    for (const note of collect(t.worktree, t.code, attempt)) {
      try { await memory.file(repo, note, { by: botId, ticket: t.code, ticketId: t.id, attempt }); } catch (e) { log(e); }
      fs.rmSync(note.file, { force: true });
    }
  }

  // A turn has ended. First its receipt, then everything else by the receipt, so that a stop at any point can be
  // picked up again without doing anything twice.
  // A CLI says what the whole conversation has cost, every time it goes on: what is new since the last time is counted.
  // One that went on before this was written down begins where it is. A turn that failed early may say less than the
  // one before it: the highest is kept, or the next one would count all of it again.
  function addCost(x, s, end) {
    if (typeof end?.costUsd !== 'number') return; const more = s ? (typeof s.cost === 'number' ? Math.max(0, end.costUsd - s.cost) : 0) : end.costUsd;
    if (s && end.costUsd > 0) s.cost = Math.max(s.cost ?? 0, end.costUsd); x.costUsd = Number(((x.costUsd ?? 0) + more).toFixed(4));
  }

  async function finalize(t) {
    const a = t.turn.attempt; const step = t.turn.step; const def = STEPS[step]; const repo = repoOf(t); const wt = t.worktree;
    const rec = store.get().attempts[a]; const res = ended.get(a);
    const settle = async (fn) => { await store.update((st) => { delete st.attempts[a]; const x = st.tickets[t.id]; if (x) { if (x.turn?.attempt === a) x.turn = null; fn?.(x, st); } }); ended.delete(a); emit({ type: 'ticket', id: t.id }); };
    const role = t.turn.role ?? def?.bot ?? 'senior';
    // Inside the update that settles the turn: the conversation has had JB's words of this brief, and the messages the
    // turn took, once the bot has answered it. A turn that was cut off before a word was said leaves them to be sent again.
    // The conversation of this turn: the one it went on in, or the one that named itself in it.
    const own = (x) => { const s = x.sessions?.[role]; return s && (s.attempt === a || (t.turn.session != null && s.id === t.turn.session)) ? s : null; };
    const spent = (x, end) => addCost(x, own(x), end);
    const heard = (x, st, end) => {
      const s = own(x); if (!s || !(end?.ok || end?.spoke)) return;
      s.had = [...new Set([...(s.had ?? []), ...(t.turn.words ?? []), ...(st.chat ?? []).filter((m) => m.attempt === a && m.state === 'acked').map((m) => m.id)])];
    };
    // Pictures the turn asked for count only when its verdict is taken. Those of an earlier turn do not come back then.
    const shot = step === 'double-check' && pictured(t); const reshot = shot && pictures.asked(a);
    const cutOff = (x, st) => { unsend(st, a, false); heard(x, st, res); if (reshot) x.shots = null; }; // not the bot's failure, so not a try of its messages

    if (!rec?.receipt) {
      if (!res) {
        if (running.has(a)) return 'wait'; // still at work
        await settle(cutOff); return 'again'; // nothing of it is left: it was cut off, and the step runs again
      }
      // Stopped by the company itself (a hold, a take-over), or the heavy lock never came: not the bot's failure.
      if (res.error === 'stopped') { await settle(cutOff); return 'again'; }
      if (res.error === 'busy') { await settle((x, st) => { cutOff(x, st); x.pending = { what: `the ${step} step`, why: 'the heavy lock stayed busy' }; }); return 'wait'; }
    }
    git.trust(wt, repo.path);
    let receipt = rec?.receipt;
    if (!receipt) {
      const said = readFacts(wt, t.code, { step }).result?.result ?? 'none';
      receipt = { ok: Boolean(res.ok), result: said, error: res.error ?? null, costUsd: res.costUsd ?? null, refused: (res.refused ?? []).length, spoke: res.spoke !== false };
      await store.update((st) => { if (st.attempts[a]) st.attempts[a].receipt = receipt; });
      record('turn-ended', { ticket: t.id, bot: t.turn.bot, step, attempt: a, ...receipt });
    }
    const unseen = res?.unseen ?? [];

    if (step === 'chat') {
      // A chat is talk: it is good when the turn ended ok. What it changed is looked at, never what it says it did.
      const ok = receipt.ok && receipt.result !== 'failed';
      let at = null;
      if (ok) {
        const touched = git.head(wt) !== t.turn.headAtStart || treePrint(wt) !== t.turn.treeAtStart || sha(path.join(ticketDir(wt, t.code), FILES.plan)) !== t.turn.planShaAtStart;
        if (touched && !git.isClean(wt)) {
          const made = git.commitAll(wt, path.join(ticketDir(wt, t.code), FILES.commitMsg));
          const sure = made.ok ? made : commitStray(t, `changes made for ${t.code} in a chat with JB`);
          if (sure.ok) record('commit', { ticket: t.id, step, sha: sure.sha });
        }
        clear(wt, t.code, 'commitMsg');
        // Something changed, so the ticket is placed again by what is really there. Nothing changed: it stays where it was.
        if (touched) at = placeTicket(factsOf(t), t, repo);
        await fileNotes(t, repo, a, t.turn.bot);
      }
      let failed = [];
      await settle((x, st) => {
        spent(x, receipt);
        if (!receipt.ok && !receipt.spoke && own(x)) own(x).live = false;
        if (ok) ack(st, a, unseen); else failed = unsend(st, a, true);
        heard(x, st, receipt);
        if (at) Object.assign(x, at === 'finish' ? { stage: 'finish', step: null } : { stage: 'steps', step: at }, { failures: 0, asks: 0, returnTo: null, returning: null, answered: false, question: null });
      });
      for (const m of failed) await chatFailed(m);
      return 'again';
    }

    const good = receipt.ok && receipt.result === 'done';
    if (good && def?.after) {
      // Looked at before committing: a clean tree with a moved HEAD means the commit is already there.
      const there = git.isClean(wt) && git.head(wt) !== t.turn.headAtStart;
      const dirty = !git.isClean(wt);
      if (!there && (def.after === 'commit' || dirty)) {
        const made = git.commitAll(wt, path.join(ticketDir(wt, t.code), FILES.commitMsg));
        const sure = made.ok ? made : (def.after === 'commit-if-changed' && dirty ? commitStray(t, `changes made for ${t.code} in a chat with JB`) : made);
        if (sure.ok) record('commit', { ticket: t.id, step, sha: sure.sha });
      }
      clear(wt, t.code, 'commitMsg');
    }
    // Asked once, and used for all that follows: where the ticket goes, and what it stands on from now on.
    const shown = shot ? shotsFor(t, a) : undefined;
    let facts = factsOf(t, { ...(shot ? { evidence: shown } : {}), step, attempt: good ? a : undefined, headAtStart: t.turn.headAtStart, planShaAtStart: t.turn.planShaAtStart, startedAt: t.turn.startedAt });
    const told = facts.result?.summary ?? ''; const view = { ok: receipt.ok && receipt.result !== 'none', error: receipt.error ?? (receipt.result === 'none' ? 'the bot left no result file' : null) };
    const plans = ['plan', 'revise-plan'].includes(step); const standing = !plans ? t.standing ?? null : facts.result?.built && facts.planSha && facts.head !== t.base && aheadOf(t) ? facts.planSha : null;
    let move = nextMove({ ...t, step, standing }, facts, repo, view); // whether a TA/QA reviews is the repository's setting
    // A step that must leave the code alone changed it: HEAD moved, or what is uncommitted is not what it was when
    // the turn started (a Junior's unfinished work may lie there, and that is not this turn's doing). The change is
    // newer than any review, so the ticket is placed again by what is really there.
    if (good && AFTER_CODE.has(step) && (facts.headMoved || (t.turn.treeAtStart != null && treePrint(wt) !== t.turn.treeAtStart))) {
      if (facts.changed) commitStray(t, `changes made during the ${step} step of ${t.code}`);
      facts = factsOf(t, shot ? { evidence: shown?.head === git.head(wt) ? shown : null } : {});
      const at = placeTicket(facts, t, repo);
      move = at === 'finish' ? { finish: true } : { step: at, rounds: { plan: 0, code: 0, check: 0, ...t.rounds }, asks: 0, returnTo: null };
    }
    if (good) await fileNotes(t, repo, a, t.turn.bot);

    const proof = good && !move.retry && move.escalate?.kind !== 'failed'
      ? (step === 'review-plan' && facts.planVerdict ? { planReview: a } : step === 'review-code' && facts.review ? { review: a } : step === 'double-check' && facts.check ? { check: a } : null) : null;
    const judged = proof ? judgedOn(t.turn.inputs, seenIn(t)) : null;
    const common = (x, st) => {
      spent(x, receipt);
      if (proof) x.attempts = { ...x.attempts, ...proof };
      if (shot && proof?.check) x.shots = shown ? { attempt: shown.attempt, head: shown.head } : null; else if (reshot) x.shots = null;
      if (proof?.check) x.checked = { attempt: a, summary: told.slice(0, 4000) }; // the words of this verdict, for the proof of its commit
      if (proof && own(x)) own(x).inputs = judged; // from this verdict on, the results in the conversation are about these
      x.cut = receipt.error === 'timeout';
      // A turn that failed before the bot said anything left no conversation to pick up.
      if (!receipt.ok && !receipt.spoke && own(x)) own(x).live = false;
      // A message JB wrote into this turn while it ran: taken when the turn ended ok, else it waits again.
      if (receipt.ok) ack(st, a, unseen); else unsend(st, a, false);
      heard(x, st, receipt);
    };

    // The Senior found that the code is in another repository the company works in: the ticket goes there by itself.
    const far = plans && receipt.ok && facts.result?.result === 'blocked' && facts.result.repository && others(t).some((r) => r.name === facts.result.repository) && !unmovable(t, facts.result.repository) ? facts.result.repository : null;
    if (far && !mayGo(t).length) { await settle((x, st) => { common(x, st); }); return toDoor(tk(t.id), 'move', '', { bot: t.turn.bot, step, goes: { from: t.repo, to: far, why: facts.result.why, by: 'senior' } }); }
    const to = far ? { id: crypto.randomUUID(), repo: facts.result.repository, by: t.turn.bot, why: facts.result.why } : null;
    if (to) { await settle((x, st) => { common(x, st); if (!x.waiting?.hold && !x.waiting?.jb) x.moveTo = to; }); await finishMove(t.id, to.id); return 'again'; }

    if (move.escalate) {
      const question = move.escalate.question;
      await settle((x, st) => { common(x, st); if (move.escalate.kind === 'question') x.question = question; });
      return toDoor(tk(t.id), move.escalate.kind, question, { bot: t.turn.bot, step, facts, turn: view, choices: move.escalate.kind === 'question' ? null : ['Try again', 'Drop it'] });
    }
    await settle((x, st) => {
      common(x, st);
      if (move.retry) { x.failures = (x.failures ?? 0) + 1; x.lastTry = whyFailed(step, facts, view); return; } // the next try is told what was missing
      x.failures = 0; x.lastTry = null; x.standing = standing;
      if (move.finish) { x.stage = 'finish'; x.step = null; x.answer = null; x.question = null; x.answered = false; return; }
      x.answered = step === 'answer-junior'; // the Junior goes back to its step and finds the answer file
      x.question = move.step === 'answer-junior' ? (facts.result?.question || facts.result?.summary || '') : null;
      if (move.step !== step) x.answer = null;
      Object.assign(x, { step: move.step, rounds: move.rounds, asks: move.asks, returnTo: move.returnTo });
    });
    return 'again';
  }

  // ---------- the finish ----------

  const keepProof = (t) => { const evidence = pictured(t) ? shotsFor(t) : undefined; return proof.keepProof(t, factsOf(t, evidence === undefined ? {} : { evidence }), evidence); };
  const tipOf = (t) => { try { return t?.worktree ? git.head(t.worktree) : null; } catch { return null; } };
  // Inside a state update: the bots are done with it. Where the company merges, JB is asked next (src/landing.mjs).
  function built(st, x, tip) { Object.assign(x, { stage: 'built', team: null, step: null, pending: null, returning: null, why: null }); if (landOf(cfg, x)) landed(st, x, tip, now()); }

  async function runFinish(t) {
    const moved = await setStatus(t.id, 'dev review', clickup, cfg);
    if (onHold(t.id)) return 'wait';
    if (!moved.ok) return moved.busy ? pend(t.id, 'the move to dev review', moved.why) : toDoor(t, 'status', `the work is done, but the status could not be moved to dev review: ${moved.why}`, { choices: ['Try again', 'I moved it myself', 'Drop it'] });
    record('status', { ticket: t.id, to: 'dev review', moved: moved.moved, left: moved.left });
    try { keepProof(t); } catch (e) { log(e); } sweepShots(); const tip = tipOf(t);
    await patch(t.id, (x, st) => { x.builtAt = now(); built(st, x, tip); });
    emit({ type: 'ticket', id: t.id });
    return 'wait';
  }

  // ---------- JB's answers ----------

  // What a ticket waits for once an item is settled: nothing, or still a hold or a take-over that is not that item's, or
  // the card it waited on before the hold (`under`): that one is still at the door, or JB has answered it meanwhile.
  const past = (x, item) => {
    if (x.waiting?.hold) return !(x.waiting.hold === item.kind && x.waiting.door === item.id) ? x.waiting : x.waiting.under ? { door: x.waiting.under } : null;
    return x.waiting?.jb ? { jb: true } : null;
  };
  // The wait of a ticket on hold, inside a state update: the hold's own card, and the one the ticket waited on before.
  const heldBy = (st, x, kind, id) => { const before = x.waiting?.under ?? x.waiting?.door ?? null; const card = before && (st.door ?? []).find((d) => d.id === before); return { hold: kind, door: id, ...(card && card.kind !== kind && !card.answer?.gone ? { under: before } : {}) }; };

  // Inside a state update: nothing of a dropped ticket waits for JB any more.
  const settled = (st, id) => { for (const d of st.door ?? []) if (d.ticket === id && d.blocking && !d.answer) d.answer = { text: null, choice: null, at: now(), gone: 'the ticket was dropped' }; };

  async function answered(t, item) {
    const choice = item.answer.choice; const words = item.answer.text; const said = saidOf(item.answer) || '';
    if (DROP.has(choice) && item.kind !== 'question') { // a bot's own option may be called anything
      await patch(t.id, (x, st) => {
        Object.assign(x, { stage: 'dropped', team: null, kept: null, step: null, waiting: null, pending: null, why: 'JB dropped it' }); // its bots are free of it
        for (const m of st.chat ?? []) if (m.ticket === t.id && m.state === 'waiting') m.state = 'failed'; // no bot will read them now
        settled(st, t.id);
      });
      emit({ type: 'ticket', id: t.id });
      return 'wait';
    }
    // What JB decides himself: finish without screenshots, take the plan, take the work. It is kept on the ticket, and
    // the ticket is placed again by its facts with that decision among them.
    // It counts for the plan or the commit the card was about, whatever is in the folder by now.
    const act = actOf(item); const of = item.ask?.of ?? {};
    // His words for the next turn, with the item and what it was about: src/words.mjs looks whether they still count.
    const answerOf = (text, question = item.question) => (text ? { item: item.id, question, text, of: item.ask?.of ?? null } : null);
    let taken = act === 'skip-pictures' ? { pictures: of.work ?? null } : act === 'keep-plan' ? { plan: of.plan ?? null } : act === 'accept-work' ? { work: of.work ?? null } : null;
    // A choice about a plan or a check that JB has since overtaken by hand: the ticket goes on from what is there now.
    const stale = outdated(t, item) && ['deadlock', 'pictures'].includes(item.kind);
    if (taken || stale) {
      // Without screenshots: that is about the ticket, so a later version of it does not ask again.
      const noPictures = act === 'skip-pictures' ? { at: now() } : t.noPictures ?? null;
      taken = { ...t.taken, ...taken }; const at = placeTicket(factsOf({ ...t, taken, noPictures }), t, repoOf(t));
      record('decided', { ticket: t.id, choice });
      await patch(t.id, (x) => {
        x.waiting = past(x, item); x.pending = null; x.taken = taken; x.noPictures = noPictures; if (stale) x.rounds = {}; x.failures = 0; x.lastTry = null; x.asks = 0; x.returnTo = null;
        x.answer = words ? answerOf(said) : null;
        Object.assign(x, at === 'finish' ? { stage: 'finish', step: null, answer: null } : { step: at });
      });
      emit({ type: 'ticket', id: t.id });
      return 'again';
    }
    if (item.kind === 'move' && item.ask?.to && choice === moveTo(item.ask.to)) { // unit() moves it next, unless a hold came in between
      await patch(t.id, (x) => { x.waiting = past(x, item); x.pending = null; if (!x.waiting && !x.moveTo) x.moveTo = { id: crypto.randomUUID(), repo: item.ask.to, by: 'JB', why: item.ask.why || null }; });
      record('decided', { ticket: t.id, choice }); emit({ type: 'ticket', id: t.id }); return 'again';
    }
    const tip = tipOf(t);
    await patch(t.id, (x, st) => {
      x.waiting = past(x, item); x.pending = null;
      if (item.kind === 'move') { x.answer = answerOf(said); return; } // it stays, and its Senior plans it here
      if (item.kind === 'question') { x.answer = answerOf(said, x.question ?? item.question); x.contextDue = item.id; } // JB may have added to the ticket: it is read again first
      else if (item.kind === 'failed') { x.failures = 0; if (words) x.answer = answerOf(words); }
      else if (item.kind === 'pictures') { x.failures = 0; x.askedPictures = true; if (choice === TAKE_PICTURES) x.noPictures = null; x.answer = answerOf(choice === TAKE_PICTURES ? said : words); } // the check runs again, with his words
      else if (item.kind === 'deadlock') {
        // JB's word goes to the Senior, and the rounds start again.
        if (x.step === 'review-plan') { x.step = 'revise-plan'; x.rounds = { ...x.rounds, plan: 0 }; } else if (x.step === 'double-check') { x.step = 'fix-instructions'; x.rounds = { ...x.rounds, check: 0 }; }
        x.failures = 0; x.answer = answerOf(said);
      } else if (item.kind === 'setup') { if (choice === REPLACE || (choice === ASIDE && item.ask?.own)) x.replace = true; if (choice === ASIDE) x.aside = true; }
      else if (item.kind === 'status') { if (choice === 'I moved it myself' && x.stage === 'finish') { x.builtAt = now(); built(st, x, tip); } }
      // every other kind is a hold: the answer lets the ticket go on from where it stood
    });
    emit({ type: 'ticket', id: t.id });
    return 'again';
  }

  // Whether the plan or the commit an item is about is no longer the one in the ticket's folder: JB changed it by hand.
  function outdated(t, item) {
    const of = item.ask?.of; if (!of || !t.worktree) return false;
    return 'plan' in of ? sha(path.join(ticketDir(t.worktree, t.code), FILES.plan)) !== of.plan : 'work' in of ? git.head(t.worktree) !== of.work : false;
  }
  // Inside a state update: the item goes without an answer. → false when JB has just answered it: nothing is changed then.
  function leave(x, st, item) {
    const d = (st.door ?? []).find((y) => y.id === item.id); if (!d || d.answer) return false;
    d.answer = { text: null, choice: null, at: now(), gone: 'what it was about has changed' };
    x.waiting = past(x, item); x.pending = null; x.rounds = {}; x.failures = 0; x.lastTry = null;
    return true;
  }
  // The item goes, and the ticket goes on from where its facts put it, with its rounds counted anew.
  async function withdraw(t, item) {
    // In one step with the placing: a hold or a take-over that lands meanwhile stays, and an answer JB gives meanwhile is read.
    const placed = await replace(t.id, (x, st) => leave(x, st, item)); if (!placed.ok) return 'wait';
    if (!find(store.get(), item.id)?.answer?.gone) return 'again';
    record('door-gone', { ticket: t.id, door: item.id }); emit({ type: 'door', id: item.id, ticket: t.id });
    return 'again';
  }

  // ---------- the loop ----------

  // One piece of work for one ticket. → 'again' when there may be more to do right away, 'wait' when not.
  async function unit(id) {
    const t = tk(id);
    if (!t || t.team == null || !['setup', 'steps', 'finish'].includes(t.stage)) return 'wait';
    if (t.turn) return finalize(t);
    if (t.moveTo) { if (movingNow.has(id)) return 'wait'; await finishMove(id); return 'again'; }
    if (t.waiting?.jb) return 'wait'; // JB has it in his own terminal
    if (t.waiting?.door) {
      const item = find(store.get(), t.waiting.door);
      if (!item) { await patch(id, (x) => { x.waiting = x.waiting?.hold ? { hold: x.waiting.hold } : null; }); return 'again'; }
      if (item.answer) return answered(t, item);
      return outdated(t, item) ? withdraw(t, item) : 'wait';
    }
    if (t.waiting) return 'wait'; // on hold, or JB has taken it over
    if (t.stage === 'setup') return runSetup(t);
    // JB's messages come before the next step: the pipeline holds while he is answered.
    const due = dueChat(t);
    // Before any turn of the ticket, what ClickUp holds about it is in its folder: read when a team took it, read
    // again after each answer of JB's, and read once for a ticket that was under way before the company did this.
    if (t.worktree && (due || (t.stage === 'steps' && t.step))) {
      if (!t.context && !t.contextDue) { await patch(id, (x) => { x.contextDue = 'first'; }); return 'again'; }
      if (t.contextDue) return refresh(t);
    }
    if (due) return startStep(t, due);
    if (t.stage === 'steps' && !t.step) {
      // It came back only to be talked about, and the talk changed nothing: it is built, as it was.
      const tip = tipOf(t); await patch(id, (x, st) => built(st, x, tip));
      emit({ type: 'ticket', id });
      return 'wait';
    }
    if (t.stage === 'finish') return runFinish(t);
    return startStep(t);
  }

  function kick(id) {
    if (jobs.has(id)) return jobs.get(id);
    const job = (async () => { for (let i = 0; i < 50; i++) if ((await unit(id)) !== 'again') break; })()
      .catch((e) => { log(e); return pend(id, 'the Dispatcher', `an error: ${e?.message ?? e}`).catch(() => {}); })
      .finally(() => { jobs.delete(id); });
    jobs.set(id, job);
    return job;
  }

  async function tick() {
    if (!ready) return;
    hush();
    await assignTeams();
    // A message kept for a bot that cannot be written to yet (an earlier version of the company took it) is closed as
    // not delivered: it must not start a turn now, nor on the day that bot's phase begins.
    const shut = (m) => m.state === 'waiting' && m.ticket == null && m.to && !writable(staffBot(m.to));
    if (msgs().some(shut)) await store.update((st) => { for (const m of st.chat ?? []) if (shut(m)) m.state = 'failed'; });
    // Bots with no ticket answer from their seat.
    const seats = [...new Set(msgs().filter((m) => m.state === 'waiting' && m.ticket == null && m.to && !ofJob(store.get(), m)).map((m) => m.to))].filter((id) => !turns.has(id) && !holderOf(staffBot(id)));
    await Promise.all([...Object.values(store.get().tickets).filter((t) => t.team != null).map((t) => kick(t.id)), ...seats.map((id) => seat(id)), ...asked().map((id) => talk(id))]);
  }

  // One ticket, now: a team for it when one is free, and its next piece of work.
  async function nudge(ticketId) {
    if (!ready) return;
    await assignTeams();
    if (tk(ticketId)?.team != null) await kick(ticketId);
  }

  // ---------- chat from a seat ----------

  function seat(botId) {
    if (seatJobs.has(botId)) return seatJobs.get(botId);
    const job = runSeat(botId).catch((e) => { log(e); return { ok: false, why: String(e?.message ?? e) }; }).finally(() => { seatJobs.delete(botId); });
    seatJobs.set(botId, job);
    return job;
  }

  // What a bot's team has taken, newest first, for when JB asks the bot at its seat what it worked on: the seat's
  // conversation does not hold that work. `report` is the bot's own last summary on the ticket, read from the step
  // files it wrote (bounded, no link followed). → null for a bot that is never given a ticket.
  const ROLE_NAME = { senior: 'Senior', junior: 'Junior', taqa: 'TA/QA' };
  function workOf(b) {
    if (b?.team == null) return null;
    const role = Object.entries(team(b.team)).find(([, x]) => x?.id === b.id)?.[0] ?? null;
    const when = (t) => t.turn?.startedAt ?? t.builtAt ?? t.returnedAt ?? t.queuedAt ?? 0;
    const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');
    const stateOf = (t) => (t.team != null ? `It is in work now: ${t.step ?? t.stage}${t.waiting?.door ? ', and it waits for JB at his door' : t.waiting?.jb ? ', and JB has taken it over' : ''}.`
      : t.stage === 'built' ? `Its work was finished${t.builtAt ? ` on ${day(t.builtAt)}` : ''}. ${t.kept != null ? `${t.land?.state === 'done' ? 'It is merged into development' : 'It waits for JB\'s review and the merge into development'}, and your team keeps it until ClickUp shows it as ready for qa.` : 'It left your team: it is merged into development and with QA.'}`
      : t.stage === 'dropped' ? 'JB dropped it.' : 'It waits in the queue for your team.');
    const reportOf = (t) => {
      if (!role || !t.worktree || !t.code) return '';
      let dir; try { dir = ticketDir(t.worktree, t.code); } catch { return ''; }
      let best = null;
      for (const [step, def] of Object.entries(STEPS)) {
        if (def.bot !== role) continue;
        const file = path.join(dir, `${step}.json`); let at = 0; try { at = fs.lstatSync(file).mtimeMs; } catch { continue; }
        if (best && at <= best.at) continue;
        const r = readCapped(t.worktree, file, 20_000); if (!r || r.clipped) continue;
        let said = ''; try { said = JSON.parse(r.text)?.summary; } catch { continue; } if (typeof said !== 'string') continue;
        if (said.trim()) best = { at, text: `(${step}) ${said.trim().slice(0, 600)}` };
      }
      return best?.text ?? '';
    };
    return Object.values(store.get().tickets ?? {}).filter((t) => t?.code && (t.team === b.team || t.kept === b.team || t.lastTeam === b.team))
      .sort((x, y) => when(y) - when(x)).slice(0, 8)
      .map((t) => ({ code: t.code, title: t.title ?? '', role: ROLE_NAME[role] ?? 'bot', state: stateOf(t), report: reportOf(t) }));
  }

  // A bot that holds no ticket answers JB from its own folder, on its own conversation.
  async function runSeat(botId) {
    const b = staffBot(botId);
    if (!ready) return { ok: false, busy: true, why: 'the Dispatcher is still starting' };
    if (b && !writable(b)) return { ok: false, why: `${b.id} starts its work in phase ${b.phase}: it cannot be written to yet` };
    if (!b || turns.has(botId) || holderOf(b)) return { ok: false, busy: true, why: `${botId} is not free at its seat` };
    const messages = msgs().filter((m) => m.to === botId && m.ticket == null && m.state === 'waiting' && !ofJob(store.get(), m)).sort((x, y) => x.at - y.at);
    if (!messages.length) return { ok: false, why: 'no message waits' };
    const dir = path.join(cfg.stateDir, 'seats', botId); const none = path.join(cfg.stateDir, 'seats', '.no-memory');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.mkdirSync(none, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(path.join(dir, '.git'))) repoGit(dir, ['init', '-q']); // Codex only runs inside a repository
    const sess = store.get().seats?.[botId]; const resume = Boolean(sess?.live && sess.id);
    const sessionId = resume ? sess.id : (b.engine === 'claude' ? crypto.randomUUID() : null);
    const s = settings(store.get(), cfg, botId); const ids = messages.map((m) => m.id);
    let admitted; const gate = new Promise((r) => { admitted = r; }); let attemptId = null;

    const r = await admission.start({ kind: 'chat', bot: botId, worktree: dir, messages: ids }, async (attempt) => {
      attemptId = attempt;
      await store.update((st) => {
        if (b.engine === 'claude' && !resume) st.seats = { ...st.seats, [botId]: { id: sessionId, live: false } };
        take(st, ids, attempt, {});
      });
      const turn = launch({
        bot: b, kind: b.engine === 'codex' ? 'taqa' : 'worker', cwd: dir, attempt, sessionId, resume, model: s.model, effort: s.effort,
        ctx: { worktree: dir, memoryDir: none, skillsDir: cfg.skillsDir, repoGit: path.join(dir, '.git'), tools: cfg.tools, home: os.homedir(), engineHome: path.join(cfg.stateDir, 'codex-home') },
        prompt: seatBrief({ bot: b, messages: messages.map((m) => m.text), nickname: nameOf(store.get(), botId), work: workOf(b) }),
        minutes: cfg.limits.minutes, usd: cfg.limits.usd, logFile: path.join(cfg.stateDir, 'logs', 'seats', botId, `${attempt}.jsonl`), step: 'chat', ticket: null,
      });
      wire(turn, {
        b, attempt, step: 'chat', gate, dir, askedModel: s.model ?? null,
        onSession: (id) => store.update((st) => { st.seats = { ...st.seats, [botId]: { id, live: true } }; }),
        onEnd: async (res) => {
          let failed = [];
          const cut = res.error === 'stopped' || res.error === 'busy';
          await store.update((st) => {
            delete st.attempts[attempt];
            if (res.ok) ack(st, attempt, res.unseen); else failed = unsend(st, attempt, !cut);
            if (!res.ok && !res.spoke && st.seats?.[botId]) st.seats[botId].live = false;
          });
          for (const m of failed) await chatFailed(m);
          record('chat-ended', { bot: botId, attempt, ok: res.ok, error: res.error ?? null, costUsd: res.costUsd ?? null });
        },
      });
      return turn;
    });
    if (!r.ok) {
      admitted(() => {});
      let failed = [];
      if (attemptId) await store.update((st) => { failed = unsend(st, attemptId, !r.busy); });
      for (const m of failed) await chatFailed(m);
      return { ok: false, busy: Boolean(r.busy), why: r.why };
    }
    admitted(r.release);
    record('chat', { bot: botId, attempt: r.attempt, resume });
    return { ok: true, attempt: r.attempt };
  }

  // ---------- a job of a bot that is on no team ----------
  // Work the company itself gives to a bot: the conflicts of a merge, for the Development Claude, and what is written about
  // a finished ticket, for the Senior of the team that built it (`inTicket`). Nothing is made
  // ready before the slot is taken, so a pause, a hold or a busy PC costs nothing. `solve` names what it is for.
  const slots = new Map(); // attempt → { solve, stopped, over, end }
  // JB wrote it into a merge that is still being solved: it is for that merge, and goes into its next turn. When the merge
  // is solved or nobody's any more, the bot reads it at its seat.
  const ofJob = (st, m) => Boolean(m.solve) && Object.values(st.tickets).some((t) => t.land?.state === 'solve' && t.land.solve?.id === m.solve);

  // mark(st, attempt): written in the very update that takes the slot. check(st) → why it may not begin | null, asked in it.
  async function takeSlot(botId, { ticket = null, solve, mark = null, inTicket = false, check = null, worktree = null }) {
    const b = staffBot(botId); const built = (t) => b.team != null && (t?.kept ?? t?.lastTeam) === b.team; const may = inTicket ? b?.role === 'senior' && built(tk(ticket)) : b?.role === 'branch' && b.team == null;
    if (!may || b.phase > 1) return { ok: false, busy: false, why: `${botId} takes no job${inTicket ? ' of this ticket' : ''}` };
    const free = (st) => { const t = st.tickets[ticket]; return t?.stage === 'built' && t.team == null && built(t) ? check?.(st) ?? null : 'the ticket is in work'; };
    const s = { solve, stopped: false }; s.over = new Promise((done) => { s.end = done; });
    const r = await admission.start({ kind: 'job', bot: botId, ticket, solve, mark, ...(inTicket ? { check: free, light: true } : {}), ...(worktree ? { worktree } : {}) }, async (attempt) => { // it reads and writes texts, so a busy processor does not hold it back
      slots.set(attempt, s); ends.add(s.over); s.over.finally(() => ends.delete(s.over));
      // Until a turn runs in it: what runs is ended, and what would start next is told (`stopped`).
      running.set(attempt, { stop: async () => { s.stopped = true; while (slots.has(attempt)) { await stopAttempt(attempt); await Promise.race([s.over, new Promise((next) => { setTimeout(next, 200); })]); } }, ticket, bot: botId });
      return attempt;
    });
    if (!r.ok) return { ok: false, busy: Boolean(r.busy), why: r.why }; const o = { ok: true, b, s, attempt: r.attempt, release: r.release };
    if (s.stopped) { await dropSlot(o); return CUT; } return o;
  }
  const CUT = { ok: false, busy: true, why: 'it was stopped' };
  const leaveSlot = (attempt, s) => { running.delete(attempt); slots.delete(attempt); s.end(); again(); };
  async function dropSlot({ attempt, s, release }) { release(); try { await store.update((st) => { delete st.attempts[attempt]; }); } finally { leaveSlot(attempt, s); } }

  // The slot alone, for what the company runs itself. fn(attempt, stopped). → { ok, attempt, value, stopped } | { ok: false, busy, why }
  async function slot(botId, opts, fn) {
    const o = await takeSlot(botId, opts); if (!o.ok) return o;
    try { const value = await fn(o.attempt, () => o.s.stopped); return { ok: true, attempt: o.attempt, value, stopped: o.s.stopped }; } finally { await dropSlot(o); }
  }

  // One turn of the bot. prepare(attempt) → { ok, dir } | { ok: false, why }: the folder it works in. prompt({ attempt,
  // messages, preamble, nickname }) → its brief. How the turn ended stays in the attempt's record as `receipt`, until the
  // one who gave the job takes the record away together with what it changes because of it.
  // inTicket: the Senior of a finished ticket goes on in its conversation about it. Claude finds a conversation only from the
  // folder it was held in, so the turn runs in the worktree; when that or the conversation is gone, it begins one in the
  // folder of the papers, which it goes on in at the next try. prepare then gives { dir: the papers, out: where it writes },
  // and its conversations are kept on the ticket: `senior`, or `writer` with its folder.
  // → { ok, attempt }, as soon as it runs | { ok: false, busy, why, made? }
  async function job(botId, { ticket = null, code = null, solve, step, prepare, prompt, session = null, onSession = () => {}, mark = null, inTicket = false, check = null }) {
    const tree = inTicket && tk(ticket)?.worktree && fs.existsSync(tk(ticket).worktree) ? tk(ticket).worktree : null; const o = await takeSlot(botId, { ticket, solve, mark, inTicket, check, worktree: tree }); if (!o.ok) return o; const { b, s, attempt, release } = o;
    let made; try { made = await prepare(attempt); } catch (e) { made = { ok: false, why: String(e?.message ?? e) }; }
    if (s.stopped || !made?.ok) { await dropSlot(o); return s.stopped ? CUT : { ok: false, busy: false, why: made?.why ?? 'its folder could not be made', made }; }
    const own = settings(store.get(), cfg, botId); const repo = ticket ? repoOf(tk(ticket)) : null; let ids = []; let turn; const held = (st) => (inTicket ? st.tickets[ticket]?.sessions ?? {} : {}); let talkOf = null;
    if (inTicket) { const { senior, writer } = held(store.get()); talkOf = tree && senior?.live && senior.id ? 'senior' : 'writer'; session = talkOf === 'senior' ? senior : writer?.dir === made.dir ? writer : null; }
    const resume = Boolean(session?.live && session.id); const dir = talkOf === 'senior' ? tree : made.dir; const sessionId = resume ? session.id : b.engine === 'claude' ? crypto.randomUUID() : null;
    const named = (id) => { if (!inTicket) return onSession(id, attempt); return patch(ticket, (x) => { x.sessions = { ...x.sessions, [talkOf]: { ...(resume ? x.sessions?.[talkOf] : { dir, cost: 0 }), id, live: true } }; }); };
    try {
      await store.update((st) => { const wait = (st.chat ?? []).filter((m) => m.to === botId && m.ticket == null && m.state === 'waiting' && (m.solve === solve || !ofJob(st, m))).sort((x, y) => x.at - y.at); ids = wait.map((m) => m.id); take(st, ids, attempt, { solve }); if (st.attempts[attempt]) st.attempts[attempt].messages = ids; });
      if (s.stopped) { await store.update((st) => { unsend(st, attempt, false); }); await dropSlot(o); return CUT; }
      turn = launch({
        bot: b, kind: inTicket ? 'writer' : b.engine === 'codex' ? 'taqa' : 'worker', cwd: dir, attempt, sessionId, resume, model: own.model, effort: own.effort,
        ctx: inTicket ? { worktree: tree, papers: made.dir, out: made.out, tools: cfg.tools } : { worktree: dir, memoryDir: (repo && memory?.dir(repo)) ?? path.join(cfg.stateDir, 'no-memory'), skillsDir: cfg.skillsDir, repoGit: path.join(dir, '.git'), tools: cfg.tools, home: os.homedir(), engineHome: path.join(cfg.stateDir, 'codex-home') },
        prompt: prompt({ attempt, resume, out: made.out ?? null, messages: msgs().filter((m) => ids.includes(m.id)).map((m) => m.text), preamble: (repo && memory?.preamble(repo)) ?? '', nickname: nameOf(store.get(), botId) }),
        minutes: cfg.limits.minutes, usd: cfg.limits.usd, logFile: path.join(cfg.stateDir, 'logs', code ?? 'jobs', `${attempt}.jsonl`), step, ticket,
      });
    } catch (e) {
      let failed = []; await store.update((st) => { failed = unsend(st, attempt, !e?.busy); }); await dropSlot(o); for (const m of failed) await chatFailed(m);
      return { ok: false, busy: Boolean(e?.busy), why: String(e?.message ?? e) };
    }
    wire(turn, {
      b, attempt, step, gate: Promise.resolve(release), ticket, code, dir, project: !inTicket, askedModel: own.model ?? null, job: solve, onSession: named,
      onEnd: async (res) => {
        let failed = []; const cut = ['stopped', 'busy'].includes(res.error);
        await store.update((st) => { if (res.ok) ack(st, attempt, res.unseen); else failed = unsend(st, attempt, !cut); if (st.attempts[attempt]) st.attempts[attempt].receipt = { ok: res.ok, error: res.error ?? null, spoke: Boolean(res.spoke), at: now() };
          const s = held(st)[talkOf]; if (s) { addCost(st.tickets[ticket], s, res); if (/No conversation found/i.test(res.error ?? '')) s.live = false; } }); // only when it is really gone: what it knows about the ticket is worth more than a try
        for (const m of failed) await chatFailed(m);
        leaveSlot(attempt, s); record('job-ended', { bot: botId, ticket, solve, attempt, ok: res.ok, error: res.error ?? null, costUsd: res.costUsd ?? null });
      },
    });
    record('job', { bot: botId, ticket, solve, attempt, step, resume });
    return { ok: true, attempt };
  }
  // Ends all that runs for one solve. It returns when the processes are gone.
  async function stopJob(solve) { for (const [attempt, s] of [...slots]) if (s.solve === solve) await stopOne(attempt); }

  // ---------- JB asks about a card ----------

  // He writes about a card before he decides it. A bot of its ticket answers him on the card, in a short turn of its own in
  // an empty folder: the card stays open, the ticket waits as before, and nothing in the ticket's folder is touched.
  // item.talk = [{ id, from: 'JB' | bot id, text, at, state?: 'waiting' | 'asked' | 'answered' | 'failed', why? }]
  const talks = new Map(); const TALKS = path.join(cfg.stateDir, 'talks');
  const asked = () => (store.get().door ?? []).filter((d) => !d.answer && (d.talk ?? []).some((m) => m.state === 'waiting')).map((d) => d.id);
  // The bot that raised the card or solved the conflicts it is about, else the Senior of the ticket's team; whoever of them is not at work answers.
  function talkerOf(item) {
    const t = item.ticket ? tk(item.ticket) : null; const n = t?.team ?? t?.kept ?? t?.lastTeam ?? null;
    const all = [staffBot(item.ask?.of?.report ? 'dev-branch' : item.bot), ...(n == null ? [1, 2, 3].map((i) => team(i).senior) : Object.values(team(n)))].filter((b) => b && writable(b));
    return all.find((b) => !turns.has(b.id)) ?? all[0];
  }
  // → { ok: true, how: 'started' | 'queued', why? } | { ok: false, why }
  async function ask(id, text) {
    let gone = true; let ticket = null; const m = { id: `say-${crypto.randomUUID()}`, from: 'JB', text: String(text).trim(), at: now(), state: 'waiting' };
    await store.update((st) => { const d = (st.door ?? []).find((x) => x.id === id); if (!d || d.answer) return; gone = false; ticket = d.ticket; d.talk = [...(d.talk ?? []), m]; });
    if (gone) return { ok: false, why: 'that is not waiting at the door' };
    record('ask', { door: id, ticket }); emit({ type: 'door', id, ticket });
    const r = await talk(id); return r.ok ? { ok: true, how: 'started' } : { ok: true, how: 'queued', why: r.why };
  }
  // What the ticket changes, as of the commit the card is about, without the files that belong on this PC only.
  function evidence(t, item) {
    if (!t?.worktree || !t.base) return ''; const of = item.ask?.of?.work; return changesOf((args) => worktreeGit(t.worktree, args), t.base, /^[0-9a-f]{40}$/.test(of ?? '') ? of : 'HEAD');
  }
  // A card that was decided, or is not there any more, needs no answer: the turn that writes one is stopped.
  function hush() {
    for (const cur of turns.values()) if (cur.card && !cur.hushed) { const d = find(store.get(), cur.card); if (!d || d.answer) { cur.hushed = true; Promise.resolve(cur.turn.stop()).catch(log); } }
  }
  function talk(id) {
    if (talks.has(id)) return talks.get(id);
    const job = runTalk(id).catch((e) => { log(e); return { ok: false, why: String(e?.message ?? e) }; }).then(async (r) => {
      // Why it is not answered yet stands on the card.
      if (!r.ok) await store.update((st) => { for (const m of (st.door ?? []).find((x) => x.id === id)?.talk ?? []) if (m.state === 'waiting') m.why = r.why; }); return r;
    }).finally(() => { talks.delete(id); });
    talks.set(id, job); return job;
  }
  async function runTalk(id) {
    const item = find(store.get(), id); const no = (why) => ({ ok: false, busy: true, why });
    if (!ready) return no('the company is still starting'); if (!item || item.answer) return no('the card is answered');
    if ((item.talk ?? []).some((m) => m.state === 'asked')) return no('your last question is answered first');
    const b = talkerOf(item); const name = nameOf(store.get(), b.id) ?? b.title; if (turns.has(b.id)) return no(`${name} is working and answers after that`);
    const t = item.ticket ? tk(item.ticket) : null; const dir = path.join(TALKS, id); const none = path.join(cfg.stateDir, 'seats', '.no-memory');
    fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.mkdirSync(none, { recursive: true, mode: 0o700 }); repoGit(dir, ['init', '-q']);
    const papers = []; const put = (file, words) => { if (words) { fs.writeFileSync(path.join(dir, file), words); papers.push(file); } };
    try { put('papers.md', [...solvedPapers(item.ask?.of), ...papersOf(t, item)].map((p) => `# ${p.title}\n\n${p.text ?? p.points.map((x, i) => `${i + 1}. ${x}`).join('\n')}`).join('\n\n')); put('ticket.diff', evidence(t, item)); } catch (e) { log(e); }
    const s = settings(store.get(), cfg, b.id); const sessionId = b.engine === 'claude' ? crypto.randomUUID() : null; const away = () => fs.rmSync(dir, { recursive: true, force: true });
    let admitted; const gate = new Promise((r) => { admitted = r; }); let mine = [];
    // Inside a state update: what JB asked in this turn is answered, waits again, or could not be answered in two tries.
    const end = (st, attempt, state, why = null) => { for (const m of (st.door ?? []).find((x) => x.id === id)?.talk ?? []) if (m.attempt === attempt) { delete m.attempt; delete m.why; if (state === 'failed') { m.tries = (m.tries ?? 0) + 1; m.state = m.tries >= 2 ? 'failed' : 'waiting'; if (why) m.why = why; } else m.state = state; } };
    const r = await admission.start({ kind: 'chat', bot: b.id, worktree: dir, messages: [] }, async (attempt) => {
      await store.update((st) => { mine = null; const d = (st.door ?? []).find((x) => x.id === id); if (!d || d.answer) return; for (const m of d.talk ?? []) if (m.state === 'waiting') Object.assign(m, { state: 'asked', attempt, by: b.id }); mine = structuredClone(d.talk ?? []); });
      if (!mine) throw new Error('the card is answered');
      const turn = launch({
        bot: b, kind: b.engine === 'codex' ? 'taqa' : 'reader', cwd: dir, attempt, sessionId, resume: false, model: s.model, effort: 'low',
        ctx: { worktree: dir, memoryDir: none, skillsDir: cfg.skillsDir, repoGit: path.join(dir, '.git'), tools: cfg.tools, home: os.homedir(), engineHome: path.join(cfg.stateDir, 'codex-home') },
        prompt: cardBrief({ bot: b, nickname: nameOf(store.get(), b.id), card: item, talk: mine, papers, ticket: t?.code ? { code: t.code, title: t.title, text: clip(t.text, 20_000), instructions: t.instructions?.text ?? null, repo: t.repo } : null }),
        minutes: Math.min(cfg.limits.minutes, 10), usd: cfg.limits.usd, logFile: path.join(cfg.stateDir, 'logs', 'talks', `${attempt}.jsonl`), step: 'chat', ticket: null,
      });
      wire(turn, {
        b, attempt, step: 'chat', gate, dir, ticket: item.ticket, code: t?.code ?? null, askedModel: s.model ?? null, card: id, onSession: () => {},
        onEnd: async (res) => {
          const said = res.ok ? String(feeds.get(b.id)?.say ?? '').trim() : ''; const cut = ['stopped', 'busy'].includes(res.error);
          await store.update((st) => {
            delete st.attempts[attempt]; end(st, attempt, said ? 'answered' : cut ? 'waiting' : 'failed', said || cut ? null : `${name} could not answer${res.error ? ` (${res.error})` : ''}`);
            const d = (st.door ?? []).find((x) => x.id === id); if (said && d && !d.answer) d.talk.push({ id: `say-${crypto.randomUUID()}`, from: b.id, text: clip(said, 4000), at: now() });
          });
          away(); record('ask-ended', { door: id, bot: b.id, attempt, ok: Boolean(said), error: res.error ?? null, costUsd: res.costUsd ?? null }); emit({ type: 'door', id, ticket: item.ticket });
        },
      });
      return turn;
    });
    if (!r.ok) { admitted(() => {}); await store.update((st) => { for (const m of (st.door ?? []).find((x) => x.id === id)?.talk ?? []) if (m.state === 'asked') { m.state = 'waiting'; delete m.attempt; } }); away(); return { ok: false, busy: Boolean(r.busy), why: r.why }; }
    admitted(r.release); emit({ type: 'door', id, ticket: item.ticket }); return { ok: true, attempt: r.attempt };
  }

  // JB's words into a turn that is running. Only Claude takes them (proof P3). → whether they went in.
  async function inject(botId, id) {
    const cur = turns.get(botId); const m = msgs().find((x) => x.id === id);
    if (!cur || !m || m.state !== 'waiting' || cur.card) return false; // a turn that answers on a card takes no other message: this one waits for the next
    if (staffBot(botId)?.engine !== 'claude') return false; // a Codex turn takes nothing while it runs (proof P3 is Claude's)
    if (!cur.turn.send(whileWorking(m.text))) {
      // It takes no words any more, and they are for what it works on all the same: a job gets them when it goes on.
      if (cur.solve) await store.update((st) => { const x = (st.chat ?? []).find((y) => y.id === id); if (x?.state === 'waiting') x.solve = cur.solve; });
      return false;
    }
    cur.injected.push({ id, events: cur.feed.events });
    await store.update((st) => {
      const a = st.attempts[cur.attempt]; const x = (st.chat ?? []).find((y) => y.id === id);
      if (!a || !x) return; // the turn has ended meanwhile: the message waits and is delivered again
      Object.assign(x, { state: 'sent', attempt: cur.attempt, ...(cur.solve ? { solve: cur.solve } : cur.ticket ? { ticket: cur.ticket } : {}) }); // a bot with a job is on no team: a ticket on the message would leave it with nobody
      a.messages = [...(a.messages ?? []), id];
    });
    return msgs().find((x) => x.id === id)?.state === 'sent';
  }

  // Stops what a bot is doing now. What it was doing starts again afterwards, after JB's messages.
  async function stopBot(botId) {
    const cur = turns.get(botId);
    if (!cur) return { ok: false, why: `${botId} has no turn running` };
    await stopOne(cur.attempt);
    record('interrupt', { bot: botId, ticket: cur.ticket, attempt: cur.attempt });
    if (cur.solve) again(); else if (cur.ticket) { await jobs.get(cur.ticket); await kick(cur.ticket); } else await seat(botId); // the landing starts a job again, with JB's words in it
    return { ok: true };
  }

  // ---------- hold, replace, recover ----------

  async function stopOne(attempt) {
    const mine = running.get(attempt);
    if (mine) { try { await mine.stop(); } catch (e) { log(e); } }
    await stopAttempt(attempt);
  }

  // The ticket is taken out of the bots' hands: whatever runs for it is stopped, nothing new starts, and JB decides.
  async function hold(ticketId, { kind, question, choices = null } = {}) {
    if (!tk(ticketId)?.code) return { ok: false, why: 'the company does not have that ticket' };
    // From here on nothing of the ticket is admitted. A move that is under way gives way.
    const attempts = await admission.holdTicket(ticketId, kind ?? 'held', (x) => { if (!x.code) return false; delete x.moveTo; return true; }); if (!attempts) return { ok: false, why: 'the company does not have that ticket' };
    for (const a of attempts) await stopOne(a);
    let id = null; // the card and the wait are written together, and neither for a ticket JB dropped meanwhile
    await patch(ticketId, (x, st) => {
      x.pending = null; if (x.stage === 'dropped') { x.waiting = null; return; }
      id = raiseIn(st, { ticket: ticketId, bot: null, kind: kind ?? 'held', question: String(question ?? ''), choices, blocking: true }, now()); x.waiting = heldBy(st, x, kind ?? 'held', id);
    });
    record('hold', { ticket: ticketId, kind, stopped: attempts.length });
    if (id) emit({ type: 'door', id, ticket: ticketId });
    emit({ type: 'ticket', id: ticketId });
    // What the stopped processes left is taken in now, so no record of them outlives the hold.
    await jobs.get(ticketId); await kick(ticketId);
    return { ok: true, door: id, stopped: attempts.length };
  }

  // JB takes the ticket into his own terminal: whatever runs for it is stopped, and nothing starts until he gives
  // it back. The team stays held.
  async function takeOver(ticketId) {
    const t = tk(ticketId);
    if (!t?.code || t.team == null || !t.worktree) return { ok: false, why: 'no team is working on that ticket' };
    let why = null; const attempts = await admission.holdTicket(ticketId, 'JB has taken it over', (x) => { why = x.moveTo ? `the ticket is on its way to ${x.moveTo.repo}` : x.waiting?.hold ? 'the ticket is on hold: answer that at the door first' : x.team == null ? 'no team is working on that ticket' : null; return !why; });
    if (why) return { ok: false, why };
    for (const a of attempts) await stopOne(a);
    await patch(ticketId, (x) => { x.waiting = { ...(x.waiting?.door ? { door: x.waiting.door } : {}), jb: true }; x.pending = null; });
    record('take-over', { ticket: ticketId, stopped: attempts.length });
    emit({ type: 'ticket', id: ticketId });
    await jobs.get(ticketId); await kick(ticketId); // what the stopped turn left is taken in now
    return { ok: true };
  }

  async function giveBack(ticketId) {
    if (!tk(ticketId)?.waiting?.jb) return { ok: false, why: 'JB has not taken that ticket over' };
    await jobs.get(ticketId);
    const placed = await replace(ticketId); // while it is still held, so nothing starts on what is being looked at
    if (!placed.ok) return placed;
    await patch(ticketId, (x) => { x.waiting = x.waiting?.door ? { door: x.waiting.door } : null; });
    record('give-back', { ticket: ticketId, step: placed.step });
    emit({ type: 'ticket', id: ticketId }); again();
    return placed;
  }

  // Puts a ticket where its facts say it stands: after a chat, after JB gave it back.
  // also(ticket, state): changed in the same update; when it gives false, nothing is changed.
  async function replace(ticketId, also = null) {
    const t = tk(ticketId); const repo = repoOf(t);
    if (!t?.worktree || !repo || t.turn) return { ok: false, why: 'the ticket cannot be placed now' };
    git.trust(t.worktree, repo.path);
    if (!git.isClean(t.worktree)) {
      const made = git.commitAll(t.worktree, path.join(ticketDir(t.worktree, t.code), FILES.commitMsg));
      if (!made.ok) commitStray(t, `changes made by hand on ${t.code}`);
      clear(t.worktree, t.code, 'commitMsg');
    }
    const at = placeTicket(factsOf(t), t, repo);
    await patch(ticketId, (x, st) => { if (also && also(x, st) === false) return; Object.assign(x, at === 'finish' ? { stage: 'finish', step: null } : { stage: 'steps', step: at }, { failures: 0, asks: 0, returnTo: null, returning: null }); });
    emit({ type: 'ticket', id: ticketId }); again();
    return { ok: true, step: at };
  }

  // For an item of the first form: what it was about, 'plan' or 'work', or null when it is about neither. And whether
  // that is beyond doubt the one of then: the TA/QA's verdict that led to it names this very plan, or git's log says
  // that the worktree has stood at this commit since before the item was raised.
  const boundTo = (t, d) => { const has = (label) => (d.choices ?? []).includes(label);
    return d.kind === 'deadlock' ? (has(KEEP_PLAN) || (!has(ACCEPT_WORK) && t.step === 'review-plan') ? 'plan' : 'work') : d.kind === 'pictures' || (d.kind === 'question' && (has(ACCEPT_WORK) || t.step === 'double-check')) ? 'work' : null; };
  function sameSince(t, about, at) {
    if (t.step !== (about === 'plan' ? 'review-plan' : 'double-check')) return false; // JB gave it back since, and it was placed anew
    if (about === 'plan') return factsOf(t, { taken: {} }).planVerdict === 'CHANGES';
    const moved = movedAt(t.worktree); return moved != null && moved + 1000 <= at && git.isClean(t.worktree);
  }

  // After a start: every process the state still names is stopped, and what it left is sorted by its receipt.
  // Reads the state, /proc and git. Makes no ClickUp call.
  async function recover() {
    for (const [id, a] of Object.entries(store.get().attempts ?? {})) {
      await stopAttempt(id);
      await store.update((st) => {
        // A turn that had ended ok took its messages. Any other was cut off: they wait again, and it was no try.
        if (a.receipt?.ok) ack(st, id); else unsend(st, id, false);
        const t = a.ticket ? st.tickets[a.ticket] : null;
        if (a.receipt && a.kind === 'turn' && t?.turn?.attempt === id) return; // it had ended: finalizing runs again on the first tick
        if (a.receipt && a.kind === 'job') return; // the one who gave the job reads it, and takes it away
        delete st.attempts[id];
        if (t?.turn?.attempt === id) { t.turn = null; if (pictures?.asked(id)) t.shots = null; } // cut off: nothing counts, and the step runs again
      });
    }
    // A ticket that a team works on keeps that team: one that started before the company kept teams gets it now.
    await store.update((st) => { for (const t of Object.values(st.tickets)) if (t.team != null && t.kept == null) { t.kept = t.team; t.lastTeam = t.team; } });
    // Git runs in a ticket's folder only when the folder is known, and a new process knows none. JB can answer an item
    // before any turn has run there, so every folder that is still a worktree of its repository is made known now.
    for (const t of Object.values(store.get().tickets)) { const repo = repoOf(t); if (repo && t.worktree && fs.existsSync(t.worktree)) try { git.trust(t.worktree, repo.path); } catch (e) { log(e); } }
    // A stop in the middle of a hold: a dropped ticket waits for nothing, and one on hold has a card that lets it go.
    await store.update((st) => {
      for (const [id, t] of Object.entries(st.tickets)) {
        if (t.stage === 'dropped') { t.waiting = null; settled(st, id); continue; }
        if (t.moveTo || !t.waiting?.hold || (st.door ?? []).find((d) => d.id === t.waiting.door)?.kind === t.waiting.hold) continue;
        t.waiting = heldBy(st, t, t.waiting.hold, raiseIn(st, { ticket: id, bot: null, kind: t.waiting.hold, question: `${t.code ?? id}: Its bots were stopped just before the company restarted. Go on with it?`, choices: ['Carry on with it', 'Drop it'], blocking: true }, now()));
      }
    });
    // What JB asked about a card and nobody answered before the stop is asked again.
    fs.rmSync(TALKS, { recursive: true, force: true }); if ((store.get().door ?? []).some((d) => (d.talk ?? []).some((m) => m.state === 'asked'))) await store.update((st) => { for (const d of st.door) for (const m of d.talk ?? []) if (m.state === 'asked') { m.state = 'waiting'; delete m.attempt; } });
    // A setup card from before such cards took JB's words, or one that did not say what runs in the folder: the setup runs
    // again and asks anew, with all it has to show.
    await store.update((st) => {
      for (const d of st.door ?? []) { const t = d.ticket ? st.tickets[d.ticket] : null; if (d.kind !== 'setup' || !d.blocking || d.answer || (d.ask?.box && !/ is in use$/.test(d.question)) || t?.stage !== 'setup' || t.waiting?.door !== d.id || t.waiting.hold || t.waiting.jb) continue; d.answer = { text: null, choice: null, at: now(), gone: 'the setup runs again' }; t.waiting = null; }
    });
    // What waits at the door with no card, or with one of an older form, gets its card now, with its own words kept.
    for (const d of store.get().door ?? []) {
      const t = d.ticket ? store.get().tickets[d.ticket] : null; if (d.ask?.v === CARD || !d.blocking || !t?.worktree || !fs.existsSync(t.worktree)) continue;
      if (d.answer && t.waiting?.door !== d.id) continue; // settled long ago
      const bare = d.question.startsWith(`${t.code}: `) ? d.question.slice(t.code.length + 2) : d.question;
      try {
        // It did not say which plan or commit it was about. The one that is there now, when that was there before the
        // item was: any other, and the item goes. An answer that JB has given by then decides nothing by itself.
        // The second form did say it, and only its options could bear the same name twice.
        const said = d.ask?.v === 2; const twice = new Set((d.choices ?? []).map((c) => c.toLowerCase())).size !== (d.choices ?? []).length;
        if (said && (d.answer || !twice)) { await store.update((st) => { st.door.find((y) => y.id === d.id).ask.v = CARD; }); continue; }
        const about = said ? null : boundTo(t, d); const sure = about && sameSince(t, about, d.raisedAt);
        const of = about ? { [about]: !sure ? null : about === 'plan' ? sha(path.join(ticketDir(t.worktree, t.code), FILES.plan)) : git.head(t.worktree) } : null;
        if (d.answer) { await store.update((st) => { const x = st.door.find((y) => y.id === d.id); x.ask = upgraded(x.ask, x.kind, of); }); continue; }
        if (about && !sure) { await patch(t.id, (x, st) => { leave(x, st, d); }); record('door-gone', { ticket: t.id, door: d.id }); continue; }
        const card = askFor({ kind: d.kind, question: bare, choices: d.choices, step: t.step, facts: factsOf(t, { step: t.step }), who: whoOf(d.bot) });
        await store.update((st) => { const x = st.door.find((y) => y.id === d.id); if (x && !x.answer) Object.assign(x, { question: `${t.code}: ${card.question}`, choices: card.choices, ...(card.ask ? { ask: said && d.ask.of ? { ...card.ask, of: d.ask.of } : card.ask } : {}) }); });
      } catch (e) { log(e); } // the item stays as it was
    }
    // A turn the state names with no attempt record behind it cannot be finished.
    await store.update((st) => { for (const t of Object.values(st.tickets)) if (t.turn && !st.attempts[t.turn.attempt]) t.turn = null; });
    // A snapshot that the last stop left displaced is put back, whatever ClickUp does.
    for (const t of Object.values(store.get().tickets)) if (OPEN.includes(t.stage) && t.worktree && t.contextSwap) await settle(t);
    sweepShots(); ready = true;
    emit({ type: 'ready' });
  }

  return {
    tick, recover, ready: () => ready, queue, unqueue, move, homeOf, ask, instruct, pause, hold, rework, replace, release,
    // The proof of a finished ticket whose files are still there, for one that was built before proofs were kept.
    prove: (id) => { const t = tk(id); if (!t?.worktree || t.team != null || t.turn) return null; try { return keepProof(t); } catch (e) { log(e); return null; } },
    // The pictures that count for a ticket, [{ id, file }], or undefined where the company takes none.
    sheets: (id) => { const t = tk(id); if (!t?.worktree || !t.code || !pictured(t)) return undefined; try { return shotsFor(t)?.sheets ?? []; } catch (e) { log(e); return []; } },
    // The company stops. seal: at once, nothing starts any more, no CLI and no picture. drain: what takes pictures now is ended.
    seal: () => { pictures?.seal(); admission.seal(); }, drain: async () => { await pictures?.drain(); },
    // for chat (src/chat.mjs)
    nudge, seat, inject, stopBot, bringBack, takeOver, giveBack,
    // for the merges (src/solver.mjs)
    job, slot, stopJob,
    working: (botId) => { const cur = turns.get(botId); return cur ? { ticket: cur.ticket, attempt: cur.attempt, step: cur.step } : null; },
    codexHome: path.join(cfg.stateDir, 'codex-home'),
    on: (fn) => { listeners.push(fn); },
    turnOf: (botId) => turns.get(botId)?.turn ?? null,
    feedOf: (botId) => feeds.get(botId) ?? null,
    busy: () => jobs.size > 0 || seatJobs.size > 0 || ends.size > 0,
    idle: async () => { while (jobs.size || seatJobs.size || ends.size) await Promise.all([...jobs.values(), ...seatJobs.values(), ...ends]); },
  };
}
