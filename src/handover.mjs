// A ticket that is in `development`, from there to QA: its pull request, its QA briefs, and the status. The Senior of its team
// writes the texts and the company sends them (src/draft.mjs says whether they may go out). Before each write everything it
// is about is read again, and one update of the state says yes and writes down what is about to be sent (begin). What became
// of a write is read back, never guessed: a comment whose end is not known is not sent again before JB says so.
//
// ticket.qa: docs/superpowers/plans/2026-12-30-pr-and-brief.md, "The state".
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { actOf, qaCard } from './asks.mjs';
import { handoverBrief } from './briefs.mjs';
import { find, raiseIn } from './door.mjs';
import { checkDraft, commentOf, isBrief, isSame, layPapers, namedPrs, readDraft } from './draft.mjs';
import { rmNoFollow } from './git.mjs';
import { repoGit } from './gitrun.mjs';
import { FILES, readCapped, ticketDir } from './handoff.mjs';
import { SOLVER } from './solver.mjs';
import { team } from './staff.mjs';
import { family, mayGo, mayWrite, needsQa, toQa, withQa } from './status.mjs';

const min = (m) => m * 60_000; const WAITS = [1, 2, 5, 15].map(min); // after somebody did not answer
const READS = [1, 5, 15, 60].map(min); // when a comment nobody heard the end of is looked for once more
const TRIES = 3; const PLAN_MAX = 200_000; const BRIEF_MAX = 15_000;
const norm = (s) => String(s ?? '').trim().toLowerCase(); const short = (sha) => String(sha ?? '').slice(0, 9);
const clip = (s, n) => { const v = String(s ?? '').trim(); return v.length > n ? `${v.slice(0, n - 1)}…` : v; };
const called = (t, task) => (task.id === t.id ? task.name.replace(/^\[[^\]]*\]\s*/, '') : task.name); // the card of a ticket names its code already
const clear = (q) => Object.assign(q, { why: null, nextAt: null, waits: 0 });
const saidBy = (a) => [a?.choice ? `${a.choice}.` : '', a?.text ?? ''].filter(Boolean).join(' ');
// In development, at rest, and nobody works on it: only then is anything sent about a ticket.
const rests = (x) => x?.stage === 'built' && x.team == null && !x.waiting && x.land?.state === 'done' && Boolean(x.merged?.tip);

export function createHandover({ cfg, store, dispatcher, clickup, pulls, merge, proof, now = Date.now, log = () => {}, poke = () => {}, emit = () => {} }) {
  let stopped = false; let running = null; const root = path.join(cfg.stateDir, 'handover'); const dirOf = (id) => path.join(root, id);
  const tk = (id) => store.get().tickets[id] ?? null; const home = (t) => cfg.repos.find((r) => r.name === t?.repo) ?? null; const prOf = (t) => home(t)?.land?.pr ?? null;
  const record = (type, more) => store.log({ type, ...more }).catch(() => {}); const github = (t) => ({ slug: t.qa.at.slug, as: prOf(t)?.as ?? t.qa.at.as });
  // Changes the hand-over of a ticket while it is still the one this work was begun for. fn says false when it is not what it
  // was. → whether it did
  async function patch(t, fn) { let hit = false; await store.update((st) => { const x = st.tickets[t.id]; if (x?.qa && x.qa.id === t.qa.id) hit = fn(x.qa, x, st) !== false; }); if (hit) emit({ type: 'ticket', id: t.id }); return hit; }
  // Somebody did not answer: no try is lost, the ticket says why it waits, and it is tried again.
  const later = async (t, why) => { await patch(t, (q) => { q.why = clip(why, 600); q.nextAt = now() + WAITS[Math.min(q.waits ?? 0, WAITS.length - 1)]; q.waits = (q.waits ?? 0) + 1; }); return 'wait'; };
  const gone = (st, q, why) => { const d = q.card ? find(st, q.card) : null; if (d && !d.answer) d.answer = { text: null, choice: null, at: now(), gone: why }; q.card = null; };

  // Which tasks still need a brief. One JB must not be asked about, or that is left alone, is in `left`.
  const mine = (q) => { const out = new Set(q.left.map((x) => x.id)); return q.tasks.filter((x) => !out.has(x.id)); };
  const wanted = (q) => mine(q).filter((x) => needsQa(x) && !q.posted[x.id]); const inOrder = (list) => [...list.filter((x) => x.line.length), ...list.filter((x) => !x.line.length)]; // the ticket itself comes last
  // text: of a comment on ClickUp that counts; without it, it is the company's own. pr: which pull request the brief names.
  // forPr: which one JB was asked about when he said that it counts.
  const names = (q, text) => { const all = namedPrs(text, q.at.slug); return all.includes(q.pr?.number) ? q.pr.number : all.at(-1) ?? null; };
  const count = (q, x, task, comment, text = null, forPr = null) => { q.posted[task] = { comment, at: now(), pr: text ? names(q, text) : q.pr?.number ?? null, forPr, ...(text ? { text: clip(text, BRIEF_MAX) } : {}) }; x.briefed = [...(x.briefed ?? []).filter((b) => !(b.tip === q.tip && b.task === task)), { tip: q.tip, task, comment }]; };
  const leave = (q, task, why) => { q.left = [...q.left.filter((x) => x.id !== task.id), { id: task.id, name: task.name, status: task.status, why }]; };
  const isOut = (q) => [q.pr ? `Pull request #${q.pr.number} is there.` : 'There is no pull request yet.', ...(Object.keys(q.posted).length ? [`The QA brief is posted on ${q.tasks.filter((x) => q.posted[x.id]).map((x) => `"${x.name}"`).join(', ')}.`] : ['No QA brief is posted yet.'])];

  // The card and the state behind it, in one update. also(q, ticket, state): what else changes with it; false calls it off.
  async function ask(t, card, also = null) {
    let id = null;
    await patch(t, (q, x, st) => {
      if (!rests(x) || q.state !== t.qa.state || also?.(q, x, st) === false) return false; gone(st, q, 'what it was about has changed');
      id = raiseIn(st, { ticket: t.id, bot: null, kind: card.kind, key: q.id, question: `${t.code}: ${card.question}`, choices: card.choices, ask: card.ask, blocking: true }, now()); clear(q);
      q.card = id; if (q.state !== 'done') { q.then = q.state; q.state = 'ask'; }
    });
    if (id) { record('qa-asked', { ticket: t.id, kind: card.kind, door: id }); emit({ type: 'door', id, ticket: t.id }); }
    return 'wait';
  }
  const held = (t, why, { done = isOut(t.qa), also = null } = {}) => ask(t, qaCard('qa-held', { of: { id: t.qa.id }, why, done }), also);
  const stood = (t, s) => (s.again ? 'again' : s.card ? ask(t, s.card) : s.held ? held(t, s.held, { done: s.done }) : later(t, s.wait));
  const next = async (t, state, fn = null) => { await patch(t, (q, x, st) => { if (q.state !== t.qa.state) return false; clear(q); q.state = state; fn?.(q, x, st); }); return 'again'; };

  // ---------- how things stand, read now ----------

  // Is the commit JB approved still what this is about? → { ok, at, merged } | { held: why } | { wait: why }
  // merged: the pull request for this very commit, when a colleague has merged it into main already.
  // Once a pull request is on record it has to be open still, at this commit. Another one may have taken its place:
  // { again } when no brief names the first one, or { card }. done: what the card of a `held` says is out.
  async function standing(t) {
    const q = t.qa; const repo = home(t); const p = await merge.place(repo.path, repo.land); if (!p.ok) return { held: `${p.why}.` };
    if (p.at.repo !== q.at.repo || p.at.url !== q.at.url || t.branch !== q.at.branch) return { held: 'The settings name another address, folder or branch for it than when it was merged.' };
    const f = await merge.fetchTips(p.at, q.at.branch); if (!f.ok) return f.offline ? { wait: `GitHub could not be read: ${f.why}` } : { held: `${f.why}.` };
    const inside = async (of) => { const r = await merge.git(p.at, ['merge-base', '--is-ancestor', q.tip, of]); if (r.code > 1) throw new Error(`git merge-base: ${r.err.trim().split('\n').at(-1)}`); return r.ok; };
    if (!(await inside(f.development))) return { held: 'development on GitHub does not have the commit you approved any more: somebody put it back.' };
    const main = Boolean(f.trunk) && await inside(f.trunk); const known = q.pr && ['post', 'move', 'done'].includes(q.state) ? q.pr.number : null; const same = f.remote === q.tip && !main; if (same && !known) return { ok: true, at: p.at, merged: null };
    const l = await pulls.find(github(t), q.at.branch); if (!l.ok) return l.refused ? { held: l.why } : { wait: l.why };
    const done = l.pulls.find((x) => x.state === 'MERGED' && x.head === q.tip); const there = l.pulls.find((x) => x.state === 'OPEN'); const counts = done ?? (same && there?.head === q.tip ? there : null);
    if (known && counts && counts.number !== known) { const card = replaced(t, counts); if (card) return { card }; await patch(t, (y) => has(y, counts)); return { again: true }; }
    if (counts) return { ok: true, at: p.at, merged: done ?? null };
    if (same) {
      if (there) return { wait: `GitHub shows pull request #${there.number} at another commit than its branch.` }; const shut = l.pulls.find((x) => x.number === known && x.state === 'CLOSED'); return shut ? { held: closedWhy(shut), done: isOut(q).slice(1) } : { wait: `GitHub does not show pull request #${known} right now.` };
    }
    const shows = there ? ` Pull request #${there.number} shows it.` : ' There is no pull request for it yet.';
    return { held: main ? 'main has this commit already, and there is no merged pull request for it.' : !f.remote ? `Its branch ${q.at.branch} is not on GitHub any more, and the pull request needs it.`
      : `Its branch ${q.at.branch} on GitHub has another commit than the one you approved: ${short(f.remote)} and not ${short(q.tip)}.${shows} A newer commit has to be approved and merged into development first.` };
  }

  // Did JB post the brief of this task himself? Each comment of his since the commit was made is looked at by itself.
  // → { brief: comment } | { ask: comment }, only he knows | { wait: why } | {}
  async function ownBrief(t, me, at, task) {
    const q = t.qa; const made = await merge.git(at, ['log', '-1', '--format=%ct', q.tip]); if (!made.ok) throw new Error(`git log: ${made.err.trim()}`);
    const r = await clickup.commentsSince(task.id, { since: Number(made.out.trim()) * 1000, by: me.id }, t.id); if (!r.ok) return { wait: `The comments of "${task.name}" could not be read: ${r.why}` }; let unsure = null;
    for (const c of r.comments) {
      const known = (t.briefed ?? []).find((b) => b.comment === c.id); if (known) { if (known.tip === q.tip) return { brief: c }; continue; } // of an earlier round
      const said = q.said[c.id]; if (said === 'brief') return { brief: c }; if (said) continue;
      const is = isBrief(c.text, { slug: q.at.slug, pr: q.pr?.number ?? null }); if (is === 'no') continue; if (is === 'yes' && c.at > t.merged.at) return { brief: c }; unsure ??= c;
    }
    return unsure ? { ask: unsure } : r.whole ? {} : { wait: `Not all comments of "${task.name}" came back, so the company cannot see whether its brief is there.` };
  }
  const askBrief = (t, task, c) => ask(t, qaCard('qa-question', { of: { id: t.qa.id, pr: t.qa.pr?.number ?? null, comment: c.id, task: task.id, text: clip(c.text, BRIEF_MAX) }, brief: { name: called(t, task), text: clip(c.text, 700), names: names(t.qa, c.text), now: t.qa.pr?.number ?? null } }));

  // ---------- the states ----------

  // Everything there is to know before the first text is written. Nothing is sent here.
  async function read(t) {
    const q = t.qa; const repo = home(t); const who = await clickup.me(); if (!who.ok) return later(t, `ClickUp could not be read: ${who.why}`);
    const s = await standing(t); if (!s.ok) return stood(t, s);
    const l = await pulls.find(github(t), q.at.branch); if (!l.ok) return l.refused ? held(t, l.why) : later(t, l.why);
    const pull = l.pulls.find((x) => x.state === 'OPEN') ?? s.merged; if (!pull && l.pulls[0]?.state === 'CLOSED') return closed(t, l.pulls[0]); const other = pull ? replaced(t, pull) : null; if (other) return ask(t, other);
    const f = await family(t.id, clickup, who.me, cfg); if (!f.ok) return later(t, `ClickUp could not be read: ${f.why}`); const [first] = f.tasks; const { ticket } = f;
    if (!first.own) return held(t, `The company does not write on this ticket: ${first.why}.`); if (!(repo.clickupLists ?? []).map(String).includes(String(ticket.listId))) return held(t, `The ticket is on a ClickUp list that does not belong to ${repo.name}.`);
    if (norm(first.status) === 'qa failed') return later(t, 'ClickUp shows the ticket as qa failed');
    if (!f.whole && !q.part) return ask(t, qaCard('qa-held', { of: { id: q.id }, partial: true, why: f.missing.length ? `ClickUp did not give back ${f.missing.length} of its subtasks.` : 'It has more than 60 subtasks.' }));
    const names = pull ? { ok: true, names: [] } : await pulls.labels(github(t)); if (!names.ok) return names.refused ? held(t, names.why) : later(t, names.why);
    const known = { ...t, qa: { ...q, pr: pull ? { number: pull.number, url: pull.url } : null } }; const briefs = [];
    for (const task of f.tasks.filter((x) => needsQa(x) && !q.posted[x.id])) { const b = await ownBrief(known, who.me, s.at, task); if (b.wait) return later(t, b.wait); if (b.ask) return askBrief(known, task, b.ask); if (b.brief) briefs.push([task.id, b.brief]); }
    let papers = null; const plain = (x) => ({ ...q, tasks: f.tasks, left: [], posted: { ...q.posted, ...Object.fromEntries(briefs) }, pr: x });
    const need = wanted(plain(known.qa.pr)); const usable = q.draft && !checkDraft({ ...q.draft, briefs: Object.fromEntries(need.map((x) => [x.id, q.draft.briefs?.[x.id]])) }, { code: t.code, labels: names.names, tasks: need, pr: !pull }).length;
    const write = !usable && (!pull || need.length > 0); if (write) papers = lay(t, ticket);
    return next(t, write ? 'write' : 'open', (y, x) => {
      Object.assign(y, { pictures: proof.proofOf(t.id, q.tip)?.pictures === 'taken', tasks: f.tasks.map(({ why, ...task }) => task), labels: names.names, pr: known.qa.pr, left: [], tries: 0, ...(papers ? { papers, draft: null } : {}) });
      for (const task of f.tasks) if (!task.own && !withQa(task.status, task.closed)) leave(y, task, task.why);
      for (const id of f.missing) leave(y, { id, name: id, status: null }, 'ClickUp did not give it back'); for (const [id, c] of briefs) count(y, x, id, c.id, c.text);
    });
  }
  const closedWhy = (p) => `Pull request #${p.number} for this branch was closed without a merge. To go on with it, open it again on GitHub first.`; const closed = (t, p) => held(t, closedWhy(p), { done: isOut(t.qa).slice(1) });
  // A brief that is out names another pull request than this one, and JB has not said that it may. → the card that asks, or null
  function replaced(t, p) {
    const q = t.qa; const on = q.tasks.filter((x) => { const b = q.posted[x.id]; return b?.pr && b.pr !== p.number && b.forPr !== p.number; }); if (!on.length) return null;
    return qaCard('qa-held', { of: { id: q.id, pr: { number: p.number, url: p.url }, redo: q.redo ?? null }, swap: { to: p.number, on: on.map((x) => ({ name: called(t, x), pr: q.posted[x.id].pr })) } });
  }

  // The papers of the one who writes, in a folder of this hand-over. → their names
  function lay(t, ticket) {
    const q = t.qa; const repo = home(t); const read = (name) => { try { return t.worktree && readCapped(t.worktree, path.join(ticketDir(t.worktree, t.code), name), PLAN_MAX)?.text; } catch { return null; } };
    return layPapers(dirOf(q.id), {
      ticket: { code: t.code, title: t.title, text: ticket.description || t.text, comments: [...(ticket.comments ?? [])].sort((a, b) => a.at - b.at), instructions: t.instructions?.text ?? null },
      plan: read(FILES.plan), proof: proof.proofOf(t.id, q.tip), merge: t.merged.how?.report ? t.merged.how : null, before: q.last ?? null, base: t.base, tip: q.tip, git: (args) => repoGit(repo.path, args),
      rules: { pr: path.join(path.dirname(cfg.skillsDir), 'CLAUDE.md'), brief: path.join(cfg.skillsDir, 'feature-qa-brief', 'SKILL.md') },
    });
  }

  async function write(t) {
    const q = t.qa; const rec = q.attempt ? store.get().attempts[q.attempt] : null; if (rec) return rec.receipt ? took(t, rec.receipt) : 'wait';
    if (q.attempt) { await patch(t, (y) => { if (y.attempt === q.attempt) y.attempt = null; }); return 'again'; } // the company was stopped while it wrote
    const dir = dirOf(q.id); if (!q.papers || !fs.existsSync(dir)) return next(t, 'read'); const s = await standing(t); if (!s.ok) return stood(t, s);
    const n = t.kept ?? t.lastTeam; if (n == null) return held(t, 'No team of the company built this ticket, so nobody can write about it.'); const repo = home(t);
    const r = await dispatcher.job(team(n).senior.id, {
      ticket: t.id, code: t.code, solve: q.id, step: 'write', inTicket: true,
      check: (st) => { const x = st.tickets[t.id]; return !stopped && x?.qa?.id === q.id && x.qa.state === 'write' && rests(x) && x.merged.tip === q.tip ? null : 'something else was decided for the ticket'; },
      mark: (st, attempt) => { const y = st.tickets[t.id]?.qa; if (y?.id === q.id) { y.attempt = attempt; clear(y); } },
      prepare: async (attempt) => { const out = path.join(dir, 'out', attempt); fs.mkdirSync(out, { recursive: true, mode: 0o700 }); return { ok: true, dir, out }; },
      prompt: ({ resume, out, messages, preamble, nickname }) => handoverBrief({ code: t.code, title: t.title, repoName: repo.name, nickname, resume, dir, papers: q.papers, out, tasks: wanted(q), labels: q.labels, pr: !q.pr, number: q.pr?.number ?? null, follow: q.follow, tip: q.tip, wrong: q.wrong, words: q.words, messages, preamble }),
    });
    if (r.ok) { record('handover-write', { ticket: t.id, attempt: r.attempt, tries: q.tries }); return 'wait'; }
    await patch(t, (y, x, st) => { if (!y.attempt || st.attempts[y.attempt]) return false; y.attempt = null; }); return later(tk(t.id), /already has a process/.test(r.why) ? 'its Senior is busy with something else' : r.why);
  }
  // The turn has ended. Its record goes in the update that changes something because of it.
  async function took(t, receipt) {
    const q = t.qa; const close = (y, x, st) => { if (y.attempt !== q.attempt || !st.attempts[q.attempt]) return false; delete st.attempts[q.attempt]; y.attempt = null; return true; }; const end = async (fn) => { await patch(t, (y, x, st) => { if (!close(y, x, st)) return false; clear(y); fn?.(y, x, st); }); return 'again'; };
    const tried = (wrong, wait = false) => { if (q.tries + 1 >= TRIES) return held(t, `The texts were not right after three tries. The last time: ${clip(wrong.join(' '), 1200)}`, { also: (y, x, st) => { if (!close(y, x, st)) return false; y.tries = 0; y.wrong = wrong; } }); return end((y) => { y.tries += 1; y.wrong = wrong; if (wait) y.nextAt = now() + WAITS[y.tries - 1]; }); };
    if (!receipt.ok && ['stopped', 'busy'].includes(receipt.error)) return end(); if (!receipt.ok) return tried([`The turn ended with an error: ${clip(receipt.error, 400)}`], true); // stopped is no try, and nothing it left is read
    const what = { tasks: wanted(q), pr: !q.pr }; const got = readDraft(dirOf(q.id), q.attempt, what); if (got.question) return ask(t, qaCard('qa-question', { of: { id: q.id }, question: got.question, bot: got.ask }), close);
    const wrong = got.wrong ?? checkDraft(got.draft, { code: t.code, labels: q.labels, ...what }); if (wrong.length) return tried(wrong);
    record('handover-draft', { ticket: t.id, attempt: q.attempt }); return end((y) => { y.draft = got.draft; y.wrong = []; y.tries = 0; y.state = 'open'; });
  }

  // ---------- writing ----------

  // May this very write happen? One update says yes and remembers it, on the disk before anything is sent.
  async function begin(t, what, more = {}) {
    let ok = false;
    await store.update((st) => {
      const x = st.tickets[t.id]; const q = x?.qa; if (st.paused || stopped || !q || q.id !== t.qa.id || q.state !== t.qa.state || q.writing || !rests(x) || x.merged.tip !== q.tip || x.branch !== q.at.branch || !prOf(x)) return;
      q.writing = { what, at: now(), reads: 0, ...more }; ok = true;
    }, { sure: true }); return ok;
  }
  // What came of it. `writing` goes in the same update.
  async function end(t, outcome, fn = null) { let w = null; await patch(t, (q, x, st) => { if (!q.writing) return false; w = q.writing; q.writing = null; clear(q); fn?.(q, x, w, st); }); record('handover-sent', { ticket: t.id, what: w?.what, task: w?.task, outcome }); if (w?.what === 'status') emit({ type: 'tickets' }); return 'again'; }
  const has = (q, p) => { q.pr = { number: p.number, url: p.url }; };
  const another = (t, p) => held(tk(t.id), `Pull request #${p.number} shows another commit than the one you approved: ${short(p.head)} and not ${short(t.qa.tip)}. Somebody pushed to its branch. Nothing was posted and nothing was moved.`);

  async function publish(t) {
    const q = t.qa; if (!q.pr && q.draft?.title) { const no = await stillHis(t); if (no) return no; } // before the branch is looked at: that has to be as short before the opening as it can
    const s = await standing(t); if (!s.ok) return stood(t, s); if (s.merged) return replaced(t, s.merged) ? next(t, 'read') : next(t, 'post', (y) => has(y, s.merged));
    const l = await pulls.find(github(t), q.at.branch); if (!l.ok) return l.refused ? held(t, l.why) : later(t, l.why); const there = l.pulls.find((x) => x.state === 'OPEN');
    if (there) return there.head !== q.tip ? another(t, there) : replaced(t, there) ? next(t, 'read') : next(t, 'post', (y) => has(y, there)); if (l.pulls[0]?.state === 'CLOSED') return closed(t, l.pulls[0]);
    if (!q.draft?.title) return next(t, 'read'); if (!(await begin(t, 'pr'))) return 'wait';
    const r = await pulls.open(github(t), { branch: q.at.branch, tip: q.tip, title: q.draft.title, body: q.draft.body, labels: q.draft.labels });
    if (r.ok) return end(t, 'opened', (y) => { has(y, r.pull); y.state = 'post'; });
    if (r.moved) { await end(t, 'another commit', (y) => { has(y, r.pull); y.pr.moved = r.pull.head; }); return another(t, r.pull); }
    if (r.refused) { await end(t, 'refused'); return held(tk(t.id), `GitHub did not take the pull request. ${r.why}`); } return later(t, r.why); // it may be there: settle() looks
  }

  // Is the ticket itself still JB's, and on a list of its repository? → null, or what the ticket does now
  async function stillHis(t) {
    const who = await clickup.me(); if (!who.ok) return later(t, `ClickUp could not be read: ${who.why}`); const r = await mayWrite(t.id, { line: [], clickup, me: who.me, cfg, repo: home(t), forTicket: t.id });
    return r.ok ? null : r.unread ? later(t, `ClickUp could not be read: ${r.why}`) : held(t, `Nothing more is sent for it: ${r.why}.`);
  }

  // Reads one task and its parents right before something is written on it. → { task } | what the ticket does now
  async function fresh(t, task, me) {
    const r = await mayWrite(task.id, { line: task.line, clickup, me, cfg, repo: home(t), forTicket: t.id }); if (r.unread) return { out: await later(t, `ClickUp could not be read: ${r.why}`) };
    if (r.ok) { if (withQa(r.task.status, r.task.closedStatuses)) { await patch(t, (q) => { const x = q.tasks.find((y) => y.id === task.id); Object.assign(x, { status: r.task.status, closed: r.task.closedStatuses ?? [], seen: q.state === 'move' ? now() : null }); clear(q); }); return { out: 'again' }; } return { task: r.task }; } // seen: the team is freed by it, so only what was read after the last brief counts, and in `move` the ticket is the last one
    if (!task.line.length) return { out: await held(t, `Nothing more is sent for it: ${r.why}.`) };
    await patch(t, (q) => { leave(q, task, r.why); clear(q); }); return { out: 'again' };
  }

  async function post(t) {
    const q = t.qa; const [task] = inOrder(wanted(q)); if (!task) return next(t, 'move'); const who = await clickup.me(); if (!who.ok) return later(t, `ClickUp could not be read: ${who.why}`);
    const s = await standing(t); if (!s.ok) return stood(t, s); const f = await fresh(t, task, who.me); if (f.out) return f.out;
    const b = await ownBrief(t, who.me, s.at, task); if (b.wait) return later(t, b.wait); if (b.ask) return askBrief(t, task, b.ask); if (b.brief) { await patch(t, (y, x) => { count(y, x, task.id, b.brief.id, b.brief.text); clear(y); }); return 'again'; }
    const brief = q.draft?.briefs?.[task.id]; if (!brief || !q.pr) return next(t, 'read'); const text = commentOf({ pr: q.pr, slug: q.at.slug, brief, cc: prOf(t).cc ?? [] });
    const last = await standing(t); if (!last.ok) return stood(t, last); // ClickUp took its time: the branch and the pull request are what is looked at last
    if (!(await begin(t, 'brief', { task: task.id, text }))) return 'wait'; const r = await clickup.comment(task.id, text, t.id);
    if (r.ok) return end(t, 'posted', (y, x) => count(y, x, task.id, r.id)); if (!r.sent) { await end(t, 'not sent'); return later(tk(t.id), r.why); } return 'again'; // nobody knows: settle() looks right away
  }

  async function move(t) {
    const q = t.qa; const [first] = q.tasks; const [task] = inOrder(mine(q).filter((x) => needsQa(x))); const who = await clickup.me(); if (!who.ok) return later(t, `ClickUp could not be read: ${who.why}`);
    if (!task && first.seen) return finish(t); const s = await standing(t); if (!s.ok) return stood(t, s);
    if (!task) { // the ticket was with QA before its turn came: is it still?
      const r = await mayWrite(first.id, { line: [], clickup, me: who.me, cfg, repo: home(t), forTicket: t.id }); if (r.unread) return later(t, `ClickUp could not be read: ${r.why}`); if (!r.ok) return held(t, `Nothing more is sent for it: ${r.why}.`);
      const there = withQa(r.task.status, r.task.closedStatuses); return next(t, there ? 'move' : 'read', (y) => { if (there) Object.assign(y.tasks[0], { status: r.task.status, seen: now() }); });
    }
    if (!q.posted[task.id]) return next(t, 'post'); const f = await fresh(t, task, who.me); if (f.out) return f.out;
    const last = await standing(t); if (!last.ok) return stood(t, last);
    if (!(await begin(t, 'status', { task: task.id, from: f.task.status }))) return 'wait'; const r = await toQa(f.task, clickup, t.id); if (r.ok && r.moved) return end(t, 'moved', (y, x, w, st) => moved(y, w, r.moved.to, st));
    if (r.ok && r.left == null) return end(t, 'there', (y, x, w, st) => moved(y, w, 'ready for qa', st)); // somebody was quicker
    if (r.ok) { await end(t, 'left', (y) => { if (task.line.length) leave(y, { ...task, status: f.task.status }, r.left); }); return task.line.length ? 'again' : held(tk(t.id), `The ticket cannot be set to ready for qa: ${r.left}.`); }
    if (r.busy) return later(t, r.why); const tries = q.tries + 1; if (tries < TRIES) { await end(t, 'not known', (y) => { y.tries = tries; }); return later(tk(t.id), r.why); }
    await end(t, 'not known', (y) => { y.tries = 0; }); return held(tk(t.id), `The status could not be set. ${r.why}.`);
  }
  // JB's list shows it right away, and not only after its next reading.
  function moved(q, w, to, st) {
    const x = q.tasks.find((y) => y.id === w.task); if (x) Object.assign(x, { status: to, seen: now() }); q.moved.push({ id: w.task, name: x?.name ?? w.task, from: w.from, to, at: now() }); q.tries = 0; q.redo = null; const row = st.listener?.rows?.find((r) => r.id === w.task); if (row) Object.assign(row, { status: to, at: now() });
  }

  // Everything is out: the team is free of it, in the update that says so.
  async function finish(t) {
    let freed = false;
    const hit = await patch(t, (q, x) => { if (q.state !== 'move' || q.writing || !rests(x) || x.merged.tip !== q.tip) return false; clear(q); Object.assign(q, { state: 'done', doneAt: now(), draft: q.draft ? { briefs: q.draft.briefs } : null, papers: null, words: [], wrong: [] }); x.clickupStatus = q.tasks[0].status; if (x.kept != null) { x.kept = null; x.releasedAt = now(); freed = true; } });
    if (!hit) return 'wait'; record('with-qa', { ticket: t.id, pr: t.qa.pr?.number ?? null, moved: t.qa.moved.length, left: t.qa.left.length }); if (freed) record('released', { ticket: t.id, why: 'its pull request, its QA brief and its status are done' }); rmNoFollow(dirOf(t.qa.id)); poke(); return 'wait';
  }

  // ---------- a write nobody heard the end of ----------

  // It is looked for and never sent again from here. After a restart, a stop or a round that JB called off as well.
  async function settle(t) {
    const q = t.qa; const w = q.writing; const about = rests(t) && t.merged.tip === q.tip && Boolean(prOf(t));
    if (w.what === 'pr') { // GitHub allows one open pull request for a branch, so another try cannot make a second one
      const l = await pulls.find(github(t), q.at.branch); if (!l.ok) return later(t, l.why); const p = l.pulls.find((x) => x.state === 'OPEN') ?? l.pulls.find((x) => x.state === 'MERGED' && x.head === q.tip);
      if (!p) { await end(t, 'not there'); return later(tk(t.id), 'GitHub does not show the pull request yet. It is tried again.'); } return end(t, 'found', (y) => { has(y, p); if (p.head !== q.tip) y.pr.moved = p.head; });
    }
    if (w.what === 'status') { const r = await clickup.ticket(w.task, t.id); if (!r.ok) return later(t, `ClickUp could not be read: ${r.why}`); if (withQa(r.ticket.status, r.ticket.closedStatuses)) return end(t, 'found', (y, x, z, st) => moved(y, z, r.ticket.status, st)); return end(t, 'not there'); }
    const who = await clickup.me(); const r = who.ok ? await clickup.commentsSince(w.task, { since: w.at - min(5), by: who.me.id }, t.id) : who; if (!r.ok) return later(t, `ClickUp could not be read: ${r.why}`);
    const other = (id) => q.said[id] === 'other' || (t.briefed ?? []).some((b) => b.comment === id && b.tip !== q.tip); const c = r.comments.find((x) => isSame(w.text, x.text) && !other(x.id)); if (c) return end(t, 'found', (y, x) => count(y, x, w.task, c.id)); const reads = (w.reads ?? 0) + 1;
    if (reads <= READS.length) { await patch(t, (y) => { if (!y.writing) return false; y.writing.reads = reads; y.why = 'It is not known yet whether the QA brief arrived on ClickUp. The company looks for it again.'; y.nextAt = now() + READS[reads - 1]; }); return 'wait'; }
    if (!about) return end(t, 'never found'); const task = q.tasks.find((x) => x.id === w.task); return ask(t, qaCard('qa-held', { of: { id: q.id }, lost: { name: task ? called(t, task) : w.task }, done: q.pr ? [`Pull request #${q.pr.number} is there.`] : [] }));
  }

  // ---------- JB's answers, and what comes after ----------

  async function answered(t, card) {
    const q = t.qa; const a = card?.answer ?? null; const of = card?.ask?.of ?? {}; const act = !a || a.gone ? null : actOf(card); let free = false;
    const word = (y, s) => { y.words = [...y.words, s].slice(-20); y.draft = null; };
    await patch(t, (y, x) => {
      if (y.card !== q.card) return false; y.card = null; const then = y.then ?? 'read'; y.then = null; clear(y); const go = (state) => { if (y.state === 'ask') y.state = state; };
      if (!a || a.gone) return go(then); if (act === 'qa-mine') { y.state = 'mine'; y.writing = null; free = mayGo(x, cfg, y.tasks[0]?.status, y.tasks[0]?.closed) && x.kept != null; if (free) { x.kept = null; x.releasedAt = now(); } return; }
      if (act === 'qa-there' || act === 'qa-resend') { if (act === 'qa-there' && y.writing) count(y, x, y.writing.task, null); y.writing = null; return go('post'); }
      if (act === 'qa-brief') { y.said[of.comment] = 'brief'; count(y, x, of.task, of.comment, of.text, of.pr ?? null); return go(then); } if (act === 'qa-other') { y.said[of.comment] = 'other'; return go(then); }
      if (act === 'qa-ready') { y.redo = of.task; return; } if (act === 'qa-leave') return; if (act === 'qa-part') y.part = true;
      if (act === 'qa-swap') { has(y, of.pr); for (const b of Object.values(y.posted)) b.forPr = of.pr.number; } if ((act === 'qa-again' || act === 'qa-swap') && y.state === 'done') { y.redo = of.redo ?? null; y.tries = 0; return; } if (act === 'qa-swap') return go(then); if (act === 'qa-again' || act === 'qa-part') { if (a.text) word(y, a.text); y.tries = 0; return go('read'); }
      word(y, `You asked: "${card.ask?.need}" My answer: ${saidBy(a)}`); go('write');
    });
    record('qa-answered', { ticket: t.id, kind: card?.kind ?? null, act }); if (free) { record('released', { ticket: t.id, why: 'JB does the rest himself, and it is with QA' }); poke(); } return 'again';
  }

  // After it is done: somebody may move a task back to dev review, as ClickUp's gatekeeper does when a brief lacks something.
  async function watch(t) {
    const q = t.qa; const l = store.get().listener; const read = l?.at ?? 0;
    if (q.redo) {
      const task = q.tasks.find((x) => x.id === q.redo); const who = await clickup.me(); if (!who.ok) return later(t, `ClickUp could not be read: ${who.why}`); const r = await mayWrite(q.redo, { line: task?.line ?? [], clickup, me: who.me, cfg, repo: home(t), forTicket: t.id }); if (r.unread) return later(t, `ClickUp could not be read: ${r.why}`);
      if (!r.ok || withQa(r.task.status, r.task.closedStatuses)) { await patch(t, (y) => { y.redo = null; clear(y); if (!r.ok) leave(y, task ?? { id: q.redo, name: q.redo, status: null }, r.why); }); return 'again'; }
      const at = await standing(t); const card = at.card ?? (at.held ? qaCard('qa-held', { of: { id: q.id, redo: q.redo }, why: at.held, done: at.done ?? isOut(q) }) : null); if (card) return ask(t, card, (y) => { y.redo = null; }); if (!at.ok) return stood(t, at);
      if (!(await begin(t, 'status', { task: q.redo, from: r.task.status }))) return 'wait'; const s = await toQa(r.task, clickup, t.id); if (s.ok && s.moved) return end(t, 'moved', (y, x, w, st) => moved(y, w, s.moved.to, st)); if (s.ok) return end(t, 'left', (y) => { y.redo = null; if (s.left) leave(y, { ...task, status: r.task.status }, s.left); }); if (s.busy) return later(t, s.why); const tries = q.tries + 1;
      if (tries < TRIES) { await end(t, 'not known', (y) => { y.tries = tries; }); return later(tk(t.id), s.why); }
      await end(t, 'not known', (y) => { y.tries = 0; y.redo = null; }); return ask(tk(t.id), qaCard('qa-back', { of: { id: q.id, task: q.redo }, back: { name: task ? called(t, task) : q.redo, why: `The status could not be set. ${s.why}.` } }));
    }
    const m = [...q.moved].reverse().find((x, i, all) => all.findIndex((y) => y.id === x.id) === i && !x.asked && read > Math.max(x.at, x.seen ?? 0) && norm(l.rows?.find((r) => r.id === x.id)?.status) === 'dev review'); if (!m) return 'wait';
    const same = (y) => y.moved.find((x) => x.id === m.id && x.at === m.at); const r = await clickup.ticket(m.id, t.id); if (!r.ok) return later(t, `ClickUp could not be read: ${r.why}`); // the list may be older than the move
    if (norm(r.ticket.status) !== 'dev review') { await patch(t, (y) => { same(y).seen = read; clear(y); }); return 'again'; } const me = store.get().me; const [c] = (r.ticket.comments ?? []).filter((x) => x.at > m.at && x.by !== me?.username && x.text.trim()).sort((x, y) => y.at - x.at);
    return ask(t, qaCard('qa-back', { of: { id: q.id, task: m.id }, back: { name: called(t, m), comment: c ? { by: c.by, text: clip(c.text, 700) } : null } }), (y) => { same(y).asked = true; });
  }

  // The merged commit is a new one: a new round. What is on record about the rounds before stays, and their briefs are told
  // to the one who writes. The settings of now say where it is published.
  async function make(t) {
    const old = t.qa ?? null; const { land, path: at } = home(t); if (old?.attempt) await cut(t); let repo = at; try { repo = fs.realpathSync(at); } catch { /* standing() says it */ } const { tip } = t.merged;
    const told = old ? Object.entries(old.posted).map(([id, p]) => ({ name: old.tasks.find((x) => x.id === id)?.name ?? id, text: p.text ?? old.draft?.briefs?.[id] })).filter((b) => b.text) : []; const id = crypto.randomUUID(); let made = false;
    await store.update((st) => {
      const x = st.tickets[t.id]; if ((x?.qa?.id ?? null) !== (old?.id ?? null) || x.qa?.writing || !rests(x) || x.merged.tip !== tip) return; if (x.qa) gone(st, x.qa, 'there is a newer merge'); made = true;
      x.qa = { id, tip, follow: (x.briefed ?? []).some((b) => b.tip !== tip), state: 'read', then: null, tries: 0, attempt: null, papers: null, words: [], wrong: [], why: null, nextAt: null, waits: 0, card: null, part: false, at: { url: land.url, repo, slug: land.pr.slug, branch: x.branch, as: land.pr.as },
        tasks: [], labels: [], pr: null, draft: null, writing: null, posted: {}, said: Object.fromEntries(Object.entries(old?.said ?? {}).filter(([, v]) => v === 'other')), moved: [], left: [], redo: null, last: told.length ? { tip: old.tip, briefs: told } : old?.last ?? null, doneAt: null };
    });
    if (made && old) rmNoFollow(dirOf(old.id)); if (made) { record('handover', { ticket: t.id, qa: id, tip }); emit({ type: 'ticket', id: t.id }); } return made ? 'again' : 'wait';
  }
  // Ends the turn of the one who writes. What it left is not read.
  async function cut(t) { await dispatcher.stopJob(t.qa.id); await patch(t, (q, x, st) => { if (!q.attempt) return false; delete st.attempts[q.attempt]; q.attempt = null; }); }

  // ---------- the loop ----------

  // One piece of work for one ticket. → 'again' when there may be more to do right away
  async function one(id) {
    const t = tk(id); if (!t) return 'wait'; const q = t.qa ?? null; const pr = prOf(t); const due = !(q?.nextAt > now()); const on = rests(t) && Boolean(pr);
    if (!on && q) { // JB only talks to its bots, or it is on hold: it goes on after that. Sent back, merged anew or not wanted any more: it ends here.
      const over = !pr || t.stage === 'dropped' || !['done', 'look'].includes(t.land?.state); if (over && q.attempt) { await cut(t); return 'again'; }
      if (over && q.card) { await patch(t, (y, x, st) => { gone(st, y, 'the ticket went back to its bots'); if (y.state === 'ask') y.state = y.then ?? 'read'; y.then = null; }); return 'again'; }
      if (over && !pr && !q.writing && q.state !== 'done') { await patch(t, (y, x) => { x.qa = null; }); return 'wait'; }
    }
    if (q?.writing && q.state !== 'ask') return due ? settle(t) : 'wait'; if (!on) return 'wait';
    if (!q || (q.tip !== t.merged.tip && !q.writing)) return q || t.kept != null || t.merged.at > (t.releasedAt ?? Infinity) ? make(t) : 'wait'; // what was through before this existed is left alone
    if (q.card) { const c = find(store.get(), q.card); return !c || c.answer ? answered(t, c) : 'wait'; } if (q.state === 'ask') return answered(t, null);
    if (store.get().paused || !due || q.state === 'mine') return 'wait';
    return { read, write, open: publish, post, move, done: watch }[q.state](t);
  }

  async function round() {
    for (const id of Object.keys(store.get().tickets)) for (let i = 0; i < 200 && !stopped; i += 1) {
      let more; try { more = await one(id); } catch (e) { log(e); const t = tk(id); more = t?.qa ? await later(t, `an error: ${e?.message ?? e}`) : 'wait'; } if (more !== 'again') break;
    }
    if (stopped) return; const live = new Set(Object.values(store.get().tickets).map((t) => t.qa).filter((q) => q && !['done', 'mine'].includes(q.state)).map((q) => q.id)); let dirs = []; try { dirs = fs.readdirSync(root); } catch { /* nothing was written yet */ }
    for (const [attempt, a] of Object.entries(store.get().attempts).filter(([, x]) => x.kind === 'job' && x.bot !== SOLVER && !live.has(x.solve))) { await dispatcher.stopJob(a.solve); await store.update((st) => { delete st.attempts[attempt]; }); }
    for (const n of dirs) if (!live.has(n)) rmNoFollow(path.join(root, n));
  }
  // One worker for all tickets, one after the other: ClickUp takes one run at a time anyway.
  function tick() { if (stopped || running || !dispatcher.ready()) return; running = round().catch(log).finally(() => { running = null; }); }
  const idle = async () => { while (running) await running; };
  // Nothing new begins. A write that is on its way is waited for.
  return { tick, idle, stop: async () => { stopped = true; await idle(); } };
}
