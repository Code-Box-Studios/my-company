// A finished ticket, from "look at it" to "it is in development". JB is asked once for each commit, his press is kept
// with what he was shown, and every write to GitHub passes begin(): one update of the state that says yes and writes
// down what is about to be sent. What became of a write is asked at the address, never guessed (src/merge.mjs).
import crypto from 'node:crypto';
import fs from 'node:fs';
import * as realGit from './git.mjs';
import { actOf, landCard } from './asks.mjs';
import { find, raiseIn } from './door.mjs';
import { TARGET, solutionId } from './merge.mjs';
import { asGood, createSolver, isFull } from './solver.mjs';
import { mayGo } from './status.mjs';

const WAITS = [1, 2, 5, 15].map((m) => m * 60_000); // after GitHub or ClickUp did not answer
const LOST = 60 * 60_000; // so long after a write nobody heard the end of, an address without it proves nothing any more
const MOVES = 3; // how often development may move under the merge before JB is told
const OPEN_FOR = ['dev review', 'ready for qa']; // the statuses in which a ticket may be merged
const norm = (s) => String(s ?? '').trim().toLowerCase();
const same = (a, b) => ['repo', 'url', 'branch', 'work'].every((k) => a?.[k] != null && a[k] === b?.[k]) && JSON.stringify(a.commits) === JSON.stringify(b.commits)
  && [a, b].every((x) => solutionId(x.solution) === (x.sid ?? null)) && (a.sid ?? null) === (b.sid ?? null) && JSON.stringify(a.checks ?? null) === JSON.stringify(b.checks ?? null);
const approvedOf = (of) => (of ? { repo: of.repo, url: of.url, branch: of.branch, work: of.work, commits: of.commits, against: of.against, trunk: of.trunk, solution: of.solution ?? null, sid: of.sid ?? null, checks: of.checks?.map(({ name, ok }) => ({ name, ok })) ?? null, policy: of.policy ?? null } : null);

const sameAt = (a, b) => Boolean(a && b) && a.repo === b.repo && a.url === b.url; const atOf = (at) => ({ repo: at.repo, url: at.url });
export const landOf = (cfg, t) => cfg.repos.find((r) => r.name === t?.repo)?.land ?? null;

// ---------- inside an update of the state ----------

function away(st, x, why, at) { const d = (st.door ?? []).find((y) => y.id === x.land?.card); if (d && !d.answer) d.answer = { text: null, choice: null, at, gone: why }; }
const blank = (l, more) => ({ gen: crypto.randomUUID(), state: 'look', tip: null, approved: null, card: null, why: null, moves: 0, tries: 0, nextAt: null, writing: l?.writing ?? null, written: l?.written ?? [], at: l?.at ?? null, may: l?.may ?? null, ...(l?.doubt ? { doubt: true } : {}), ...(l?.solve ? { solve: l.solve, solution: l.solution ?? null } : {}), ...more });
// The ticket is built, with this commit. A card about that very commit that is still open stays: a talk without changes
// does not cost JB the card, and an answer nobody has read yet is not lost with it. What he wrote with "Send it back"
// holds for a later commit too. Anything else is looked at anew.
export function landed(st, x, tip, at) {
  if (x.land?.state === 'solve' && tip && x.land.tip === tip) return; // its conflicts are being solved, and that is still what is needed
  const card = x.land?.state === 'ask' ? find(st, x.land.card) : null; if (card && !card.answer?.gone && ((tip && x.land.tip === tip) || (card.answer?.text && actOf(card) === 'back'))) return;
  away(st, x, 'what it was about has changed', at); x.land = blank(x.land, { tip });
}
// The ticket goes back to work. What was sent, and the address it was read at, are remembered.
export function unland(st, x, at) { away(st, x, 'the ticket went back to its bots', at); x.land = x.land?.writing || x.land?.written?.length || x.land?.at ? blank({ ...x.land, doubt: false, solve: null }, { state: 'away' }) : null; }
// The state came from an older copy of it. A press it holds may have been used after that copy was made, so it counts no
// more: JB is asked again, unless the commit is in development. What was on its way is still asked for at the address.
export function doubted(st) {
  for (const x of Object.values(st.tickets)) { const l = x.land; const card = l?.card ? find(st, l.card) : null; if (l?.state === 'go' || (l?.state === 'ask' && card?.answer && !card.answer.gone && actOf(card) === 'merge')) x.land = blank(l, { doubt: true }); }
}

// Why a ticket may not be merged now, from a fresh read of it. → null | a sentence
export function whyNot(ticket, me, repo) {
  if (me?.id == null || !(ticket.assignees ?? []).some((a) => String(a.id) === String(me.id))) return 'You are no longer one of its assignees in ClickUp.';
  if (!(repo?.clickupLists ?? []).map(String).includes(String(ticket.listId))) return `It is on a ClickUp list that does not belong to ${repo?.name ?? 'its repository'}.`;
  return OPEN_FOR.includes(norm(ticket.status)) ? null : `ClickUp shows it as "${ticket.status}". It can be merged while it is in ${OPEN_FOR.join(' or ')}.`;
}

// dir: the folders in which conflicts are solved (src/mergedir.mjs). Without it every conflict is JB's.
export function createLanding({ cfg, store, dispatcher, clickup, merge, work, proof, dir = null, git = realGit, now = Date.now, log = () => {}, poke = () => {}, emit = () => {} }) {
  let stopped = false; const jobs = new Map(); // repository → the work under way in it: one ticket at a time
  const tk = (id) => store.get().tickets[id] ?? null; const repoOf = (t) => cfg.repos.find((r) => r.name === t?.repo) ?? null;
  const record = (type, more) => store.log({ type, ...more }).catch(() => {});
  // Changes the landing of a ticket when it is still the one this work was begun for. → whether it was
  const patch = async (id, gen, fn) => { let hit = false; await store.update((st) => { const x = st.tickets[id]; if (x?.land && x.land.gen === gen) { hit = true; fn(x, st, x.land); } }); if (hit) emit({ type: 'ticket', id }); return hit; };
  const readAt = () => store.get().listener?.at ?? 0;

  const later = async (t, why) => { await patch(t.id, t.land.gen, (x, st, l) => { l.why = why; l.nextAt = now() + WAITS[Math.min(l.tries, WAITS.length - 1)]; l.tries += 1; }); return 'wait'; };
  const anew = async (t, more = {}) => { await patch(t.id, t.land.gen, (x, st) => { away(st, x, 'what it was about has changed', now()); x.land = blank(x.land, more); }); return 'again'; };
  const inside = async (at, development, tip) => { const r = await merge.git(at, ['merge-base', '--is-ancestor', tip, development]); if (r.code > 1) throw new Error(`git merge-base: ${r.err.trim().split('\n').at(-1)}`); return r.ok; };

  // Puts the card at the door and the ticket behind it, in one update. also(land, state): what else changes with it; false calls it off.
  async function ask(t, card, more = {}, also = null) {
    let id = null;
    await patch(t.id, t.land.gen, (x, st, l) => {
      if (x.stage !== 'built' || x.team != null || also?.(l, st) === false) return;
      away(st, x, 'what it was about has changed', now()); id = raiseIn(st, { ticket: t.id, bot: null, kind: card.kind, key: l.gen, question: `${t.code}: ${card.question}`, choices: card.choices, ask: card.ask, blocking: true }, now());
      Object.assign(l, { state: 'ask', card: id, why: null, nextAt: null, tries: 0, moves: 0, readAt: readAt() }, more);
    });
    if (id) { record('land-asked', { ticket: t.id, kind: card.kind, door: id }); emit({ type: 'door', id, ticket: t.id }); }
    return 'wait';
  }
  const held = (t, why, more = {}) => ask(t, landCard('merge-held', { why, of: { gen: t.land.gen, work: t.land.tip, ...more } }));

  // Everything said about a ticket belongs to the repository and address it was first read at (land.at). When the
  // settings name another one, nothing is read there before JB says so on a card (land.may), and what was on record
  // about the old address counts no longer. → null when it is the same one | what the ticket does now
  async function settled(t, at) {
    const l = t.land; if (sameAt(l.at, at)) return null; const yes = sameAt(l.may, at);
    if (l.at && !yes) return held(t, 'The settings name another address, or another folder, for this repository than when the company looked at the ticket. "Try again" goes on with the new one.', { moved: atOf(at) });
    await patch(t.id, l.gen, (x, st, y) => { y.at = atOf(at); y.may = null; if (yes) { y.written = []; x.merged = null; } }); return 'again';
  }

  const solver = dir ? createSolver({ cfg, store, dispatcher, merge, work, dir, now, log, poke, emit, record, ask: (t, kind, o, more, also) => ask(t, landCard(kind, o), more, also) }) : null;
  // The company's repository, as long as the settings name the address this ticket was read at.
  const where = async (t) => { const repo = repoOf(t); const p = repo?.land ? await merge.place(repo.path, repo.land) : null; return p?.ok && sameAt(t.land.at, p.at) ? p.at : null; };

  // The newest merge into development that the address confirmed to the company.
  const sentOf = (l, tip = null) => [...(l?.written ?? [])].reverse().find((e) => e.name === TARGET && (tip == null || e.work === tip)) ?? null;
  // The commit is in development. Is something of the ticket left? → 'here', a newer commit in its folder | 'there',
  // one on its branch at the address | 'gone', the branch the company sent is not there any more | null
  async function more(t, at, f, tip) {
    const head = t.worktree && fs.existsSync(t.worktree) ? git.head(t.worktree) : null; if (head && head !== tip && !(await inside(at, f.development, head))) return 'here';
    if (!f.remote) return sentOf(t.land, tip) ? 'gone' : null; // JB may merge a branch that was never sent, or take it away after
    return f.remote !== tip && !(await inside(at, f.development, f.remote)) ? 'there' : null;
  }
  // The one update that ends a ticket: it is in development, and the record says how it got there. Its bots are free of it
  // when JB's list shows it as ready for qa too, else as soon as it does (src/listener.mjs). With `pr` in the settings
  // src/handover.mjs goes on with it from here.
  // rest: what more() found. Then the merge is on record and the ticket goes on: JB is asked about the rest. The folder is
  // read once more in the update itself: a commit made while the address was being read is newer work too.
  async function done(t, tip, rest = null) {
    let merged = null; let known = false;
    await patch(t.id, t.land.gen, (x, st, l) => {
      if (x.stage !== 'built' || x.team != null) return; known = x.merged?.tip === tip; if (x.worktree && fs.existsSync(x.worktree) && git.head(x.worktree) !== tip) rest = 'here';
      const w = sentOf(l, tip); merged = { tip, commit: w?.sha ?? null, by: w ? 'company' : 'hand', at: now(), ...(w && l.approved?.solution ? { solved: Object.keys(l.approved.solution.files).length, how: { report: l.solve?.report ?? null, checks: (l.solve?.checks?.list ?? []).map(({ name, ok }) => ({ name, ok })) } } : {}) };
      if (known) merged = x.merged; x.merged = merged; if (rest) { if (rest === 'here') { away(st, x, 'there is a newer commit', now()); x.land = blank(l); } return; }
      away(st, x, 'it is in development', now()); x.land = { ...blank(null), state: 'done', tip }; if (mayGo(x, cfg, st.listener?.rows?.find((r) => r.id === x.id)?.status)) { x.kept = null; x.releasedAt = now(); }
    });
    if (merged && !known) record('merged', { ticket: t.id, ...merged }); if (!merged) return 'wait'; if (rest === 'here') return 'again';
    if (rest) return held(t, rest === 'gone' ? `Its branch ${t.branch} is not on GitHub any more, and the pull request needs it. Put it back, or finish the ticket without it.` : `Its branch ${t.branch} on GitHub has commits that development does not have.`, { work: tip, rest });
    proof.keep(t.id, 1); poke(); return 'wait';
  }

  // The commit was in development and is not any more: somebody put development back. What was on record about it goes,
  // so that JB is asked again, and a merge he makes himself then counts as his.
  async function undone(t, tip) {
    await patch(t.id, t.land.gen, (x, st, l) => { l.written = (l.written ?? []).filter((e) => !(e.name === TARGET && e.work === tip)); if (x.merged?.tip === tip) x.merged = null; }); record('merge-undone', { ticket: t.id, tip }); return anew(tk(t.id));
  }
  // JB finished a ticket of which something is left. Development has to have the commit still, or there is nothing to finish.
  async function finish(t) {
    const repo = repoOf(t); const { tip } = t.land; if (fs.existsSync(t.worktree ?? '') && git.head(t.worktree) !== tip) return anew(t);
    const p = await merge.place(repo.path, repo.land); if (!p.ok) return held(t, `${p.why}.`); const other = await settled(t, p.at); if (other) return other;
    const f = await merge.fetchTips(p.at, t.branch); if (!f.ok) return f.offline ? later(t, `GitHub could not be read: ${f.why}`) : held(t, `${f.why}.`);
    return await inside(p.at, f.development, tip) ? done(t, tip) : undone(t, tip);
  }

  // What JB would be asked about this commit against development as it is now.
  async function view(at, t, f, tip) {
    const v = await merge.preview(at, { development: f.development, tip }); if (!v.ok) throw new Error(v.why);
    const problems = await work.problems(at, { base: t.base, against: f.development, trunk: f.trunk, tip, published: landOf(cfg, t)?.published ?? [] });
    return { ...v, kind: v.clean ? 'review' : 'conflict', problems, print: JSON.stringify([v.clean, v.conflicts, problems]), sides: JSON.stringify([v.stages, v.types]) };
  }

  async function look(t) {
    const repo = repoOf(t); if (!t.worktree || !fs.existsSync(t.worktree)) return held(t, 'Its folder is not on this PC any more.');
    const tip = git.head(t.worktree); if (!git.isClean(t.worktree)) return held(t, 'There are changes in its folder that are not committed.');
    if (tip !== t.land.tip) { await patch(t.id, t.land.gen, (x, st, l) => { l.tip = tip; }); return 'again'; }
    const p = await merge.place(repo.path, repo.land); if (!p.ok) return held(t, `${p.why}.`); const { at } = p; const other = await settled(t, at); if (other) return other;
    const f = await merge.fetchTips(at, t.branch); if (!f.ok) return f.offline ? later(t, `GitHub could not be read: ${f.why}`) : held(t, `${f.why}.`);
    if (await inside(at, f.development, tip)) return done(t, tip, await more(t, at, f, tip)); if (t.merged?.tip === tip || sentOf(t.land, tip)) return undone(t, tip);
    const v = await view(at, t, f, tip); const based = Boolean(t.base) && (await merge.git(at, ['merge-base', '--is-ancestor', t.base, tip])).ok;
    const told = { tip, seen: f.development, print: v.print }; const s = v.kind === 'conflict' && solver ? await solver.look(t, at, { development: f.development, tip, v }) : null;
    if (s?.go) { await patch(t.id, t.land.gen, (x, st, l) => { Object.assign(l, told, { readAt: readAt() }); }); return 'again'; }
    const got = s?.solved ?? null; const kind = got ? 'solved' : v.kind; const commits = based ? await work.ownLine(at, { base: t.base, tip }) : []; const gain = based && kind !== 'conflict' ? await work.gainOf(at, { base: t.base, against: f.development, tip, tree: got?.tree ?? null }) : null;
    const known = proof.proofOf(t.id, tip) ?? dispatcher.prove?.(t.id) ?? null; // a ticket from before the company kept proofs gets it now, while its files are there
    const of = { repo: at.repo, url: at.url, branch: t.branch, work: tip, commits, gen: t.land.gen, base: t.base, against: f.development, trunk: f.trunk, ...(solver ? { solver: true } : {}), ...(got ? { solution: got.solution, sid: got.sid, tree: got.tree, checks: got.checks.list, policy: got.policy, report: got.report } : {}) };
    return ask(t, landCard(kind, { of, problems: v.problems, conflicts: v.conflicts, gain, proof: known, commits: commits.length, doubt: Boolean(t.land.doubt), why: s?.why ?? '', retry: Boolean(s?.retry), full: Boolean(s?.full), solved: got, pr: Boolean(repo.land.pr) }), got || s?.retry ? told : { ...told, solve: null, solution: null }); // nothing for the bot to do any more
  }

  async function answered(t, card) {
    const act = card.answer.gone ? null : actOf(card); const gen = t.land.gen; const of = card.ask?.of;
    if (act === 'merge' && of?.gen === gen && of.work === t.land.tip) { await patch(t.id, gen, (x, st, l) => { l.state = 'go'; delete l.doubt; l.approved = approvedOf(of); l.why = null; l.nextAt = null; l.tries = 0; }); record('land-approved', { ticket: t.id, work: of.work }); return 'again'; }
    if (act === 'finish' && of?.gen === gen && of.rest && of.work === t.land.tip) { await patch(t.id, gen, (x, st, l) => { Object.assign(l, { state: 'end', card: null, why: null, nextAt: null, tries: 0 }); }); return 'again'; }
    if (of?.moved && of.gen === gen && card.answer.choice && !card.answer.gone) await patch(t.id, gen, (x, st, l) => { l.may = of.moved; });
    if (act === 'mine') { await patch(t.id, gen, (x, st, l) => { Object.assign(l, { state: 'mine', card: null, approved: null, solve: null, solution: null, readAt: readAt() }); }); return 'wait'; }
    const said = card.answer.text || (card.kind === 'merge-question' && card.answer.choice); const words = card.kind === 'merge-question' ? { question: card.ask.need } : act === 'differently' ? { anew: true } : null;
    if (solver && words && of?.gen === gen && t.land.solve && !card.answer.gone && (said || words.anew)) { await patch(t.id, gen, (x, st, l) => { solver.told(l, card.answer, words); }); return 'again'; }
    if (act === 'back' && card.answer.text) { const r = await dispatcher.rework(t.id, card.answer.text, { by: 'JB' }); if (r.ok) return 'wait'; }
    return anew(t);
  }

  // JB has the card, or merges it himself: after each read of the ticket list the address is asked how things stand.
  async function recheck(t) {
    const l = t.land; const seen = () => patch(t.id, l.gen, (x, st, y) => { y.readAt = readAt(); }).then(() => 'wait'); const card = l.card ? find(store.get(), l.card) : null; const plain = card?.kind === 'merge-held' || l.state === 'mine'; const repo = repoOf(t);
    if (!plain && git.head(t.worktree) !== l.tip) return anew(t);
    const p = await merge.place(repo.path, repo.land); if (!p.ok) return plain ? seen() : anew(t);
    if (card?.ask?.of?.moved && !card.answer) return sameAt(card.ask.of.moved, p.at) ? seen() : anew(t); // he was told about this address
    const other = await settled(t, p.at); if (other) return other; if (l.approved && l.approved.branch !== t.branch) return seen(); // approved for another branch: this one says nothing about it
    const f = await merge.fetchTips(p.at, t.branch); if (!f.ok) return seen(); const tip = l.state === 'mine' ? git.head(t.worktree) ?? l.tip : l.tip;
    if (tip && await inside(p.at, f.development, tip)) { const rest = l.state === 'mine' ? null : await more(t, p.at, f, tip); return rest && rest === card?.ask?.of?.rest && !card.answer ? seen() : done(t, tip, rest); } // he takes care of it himself, or has been told already
    if (card?.ask?.of?.rest && !card.answer) return undone(t, tip); // the card says that it is in development
    if (plain || f.development === l.seen) return seen();
    const v = await view(p.at, t, f, l.tip); if (v.print !== l.print || ((l.state === 'solve' || card?.kind === 'merge-question') && v.sides !== l.solve?.print)) return anew(t);
    if (card?.kind === 'solved' && !(await merge.applied(p.at, { development: f.development, tip: l.tip, solution: card.ask.of.solution })).ok) return anew(t);
    await patch(t.id, l.gen, (x, st, y) => { y.seen = f.development; }); return seen(); // it moved, and what JB was told still holds
  }

  // ---------- writing ----------

  // May this very write happen? ClickUp is read for it, and the state says yes and remembers it in one update.
  // → { ok } | { held: why } | { wait: why } | { newer: true }, a commit JB has not seen | { stale: true }
  async function begin(t, plan) {
    const who = await clickup.me(); const read = who.ok ? await clickup.ticket(t.id, t.id) : who; if (!read.ok) return { wait: `ClickUp could not be read: ${read.why}` };
    const no = whyNot(read.ticket, who.me, repoOf(t)); if (no) return { held: no };
    let r = { stale: true };
    await store.update((st) => {
      const x = st.tickets[t.id]; const l = x?.land; const card = l?.card ? find(st, l.card) : null; if (!l || l.gen !== t.land.gen || l.state !== 'go' || l.writing || stopped) return;
      if (st.paused) { r = { wait: 'the company is paused' }; return; } if (x.stage !== 'built' || x.team != null || x.waiting) { r = { wait: 'its bots are working on it' }; return; }
      if (l.tip !== plan.approved.work || !same(l.approved, plan.approved) || card?.answer?.gone || actOf(card) !== 'merge' || !same(approvedOf(card.ask?.of), plan.approved)) return;
      if (landOf(cfg, x)?.url !== plan.approved.url || x.branch !== plan.approved.branch) { r = { held: 'The repository, its address or the branch is not the one you approved.' }; return; }
      if (git.head(x.worktree) !== plan.approved.work) { r = { newer: true }; return; }
      l.writing = { name: plan.name, sha: plan.sha, expected: plan.expected, work: plan.approved.work, repo: plan.approved.repo, url: plan.approved.url, at: now() }; r = { ok: true };
    }, { sure: true }); // on the disk before it is sent: a power cut must not make the company forget that it was
    return r;
  }
  // unknown: the write stays where it is, and nothing else happens before it is settled.
  async function end(id, w, outcome) {
    await store.update((st) => { const l = st.tickets[id]?.land; if (l?.writing?.sha !== w.sha || l.writing.name !== w.name || outcome === 'unknown') return; if (outcome === 'written') l.written = [...(l.written ?? []), { name: w.name, sha: w.sha, work: w.work }]; l.writing = null; });
    record('land-write', { ticket: id, name: w.name, sha: w.sha, outcome }); emit({ type: 'ticket', id });
  }

  // → null when it is written, else what the ticket does now
  async function send(t, at, plan) {
    if ((await work.extraOf(at, { ...plan, branch: t.branch })).length) return anew(t); // JB was not shown all of it
    const go = await begin(t, plan); if (go.stale) return 'wait'; if (go.newer) return anew(t); if (go.held) return held(t, go.held); if (go.wait) return later(t, go.wait);
    const r = await merge.write(at, plan); await end(t.id, { ...plan, work: plan.approved.work }, r.outcome);
    if (r.outcome === 'written') return null; if (r.outcome === 'unknown') return later(t, `It is not known yet whether GitHub took it: ${r.why}`);
    if (r.moved) { if ((t.land.moves ?? 0) + 1 >= MOVES) return held(t, `The branch ${plan.name} on GitHub moved ${MOVES} times while it was being merged.`); await patch(t.id, t.land.gen, (x, st, l) => { l.moves = (l.moves ?? 0) + 1; }); return 'again'; }
    return r.refused ? held(t, `GitHub did not take it: ${r.why}`) : later(t, `GitHub could not be reached: ${r.why}`);
  }

  // The repository has no `land` in the settings any more: nothing is asked and nothing is sent. A merge that got
  // through still ends its ticket, or is on record when there is newer work.
  async function withdrawn(t) {
    const w = sentOf(t.land); if (w && t.stage === 'built' && t.team == null && (!fs.existsSync(t.worktree ?? '') || git.head(t.worktree) === w.work)) return done(t, w.work);
    let merged = null;
    await patch(t.id, t.land.gen, (x, st) => { away(st, x, 'the company does not merge for this repository any more', now()); if (w && x.merged?.tip !== w.work) x.merged = merged = { tip: w.work, commit: w.sha, by: 'company', at: now() }; x.land = null; });
    if (merged) record('merged', { ticket: t.id, ...merged }); poke(); return 'wait';
  }

  async function settle(t) {
    const w = t.land.writing; const p = await merge.reach({ repo: w.repo, url: w.url }); if (!p.ok) return later(t, p.why);
    const r = await merge.settle(p.at, w); if (r.outcome === 'unknown') return later(t, `It is not known yet whether GitHub took it: ${r.why}`);
    await end(t.id, w, r.outcome); if (!landOf(cfg, t)) return withdrawn(tk(t.id));
    // It may have been there and been taken back while nobody looked. One press is one merge: JB says it again.
    if (r.outcome === 'not written' && w.name === TARGET && t.land.state === 'go' && now() - (w.at ?? 0) > LOST) return anew(tk(t.id), { doubt: true });
    await patch(t.id, t.land.gen, (x, st, l) => { l.why = null; l.nextAt = null; l.tries = 0; }); poke();
    return 'again';
  }

  async function go(t) {
    if (store.get().paused) return 'wait'; const repo = repoOf(t); const ap = t.land.approved;
    // The place first: nothing is fetched from, compared with or finished at an address JB did not approve.
    const p = await merge.place(repo.path, repo.land); if (!p.ok) return held(t, `${p.why}.`); const { at } = p;
    if (at.repo !== ap.repo || at.url !== ap.url || t.branch !== ap.branch) return held(t, 'The repository, its address or the branch is not the one you approved.', sameAt(t.land.at, at) ? {} : { moved: atOf(at) });
    const f = await merge.fetchTips(at, ap.branch); if (!f.ok) return f.offline ? later(t, `GitHub could not be read: ${f.why}`) : held(t, `${f.why}.`);
    if (await inside(at, f.development, ap.work)) return done(t, ap.work, await more(t, at, f, ap.work)); if (sentOf(t.land, ap.work)) return undone(t, ap.work); // one press is one merge
    if (git.head(t.worktree) !== ap.work) return anew(t);
    const v = await view(at, t, f, ap.work); if (v.problems.length) return anew(t);
    const a = await merge.applied(at, { development: f.development, tip: ap.work, solution: ap.solution }); if (!a.ok) return a.stale || a.conflicts ? anew(t) : later(t, a.why);
    if (ap.solution && solver && ap.policy !== solver.policyOf(repo)) return anew(t); // the settings ask for other checks than the ones he saw
    if (ap.solution) { // these very files were never merged by git alone: looked through and checked as they are now, before anything is sent
      if ((await work.candidate(at, { development: f.development, tree: a.tree, solution: ap.solution, published: repo.land.published ?? [] })).length) return anew(t);
      const c = solver ? await solver.checked(t, at, { development: f.development, tree: a.tree }) : null; if (!c) return 'wait'; if (!asGood(c.list, ap.checks)) return anew(t);
    }
    const plan = { ticket: { code: t.code, branch: t.branch }, approved: ap };
    if (f.remote !== ap.work) {
      if (f.remote && !(await inside(at, ap.work, f.remote))) return held(t, `The branch ${ap.branch} on GitHub has commits that this version does not have.`);
      const stop = await send(t, at, { ...plan, name: ap.branch, sha: ap.work, expected: f.remote }); if (stop) return stop;
      if (stopped) return 'wait';
    }
    const m = await merge.makeMerge(at, { development: f.development, tip: ap.work, branch: ap.branch, solution: ap.solution }); if (!m.ok) return m.conflicts || m.stale ? anew(t) : later(t, m.why);
    const stop = await send(t, at, { ...plan, name: TARGET, sha: m.sha, expected: f.development }); if (stop) return stop;
    return 'again'; // the next round reads development again, finds the commit in it, and ends the ticket
  }

  // ---------- the loop ----------

  // One piece of work for one ticket. → 'again' when there may be more to do right away
  async function one(id) {
    const t = tk(id); if (!t) return 'wait'; const l = t.land; const due = !(l?.nextAt > now());
    if (l?.writing) return due ? settle(t) : 'wait';
    if (!landOf(cfg, t)) return l && l.state !== 'done' ? withdrawn(t) : 'wait';
    if (t.stage !== 'built' || t.team != null) { if (l?.card && t.worktree && fs.existsSync(t.worktree) && !find(store.get(), l.card)?.answer && git.head(t.worktree) !== l.tip) await patch(id, l.gen, (x, st) => away(st, x, 'what it was about has changed', now())); return 'wait'; }
    // Its bots may be free already, because JB let them go: what waits for him about the merge goes on all the same.
    if (t.waiting || (t.kept == null && (!l || l.state === 'away'))) return 'wait';
    if (!l || l.state === 'away') { await store.update((st) => { const x = st.tickets[id]; if (x?.stage === 'built' && x.team == null) landed(st, x, null, now()); }); return 'again'; }
    if (l.state === 'done' || !due) return 'wait';
    if (l.state === 'ask') { const card = find(store.get(), l.card); if (!card) return anew(t); if (card.answer) return answered(t, card);
      if (solver && card.kind === 'solved' && card.ask?.of?.policy !== solver.policyOf(repoOf(t))) return anew(t);
      if (solver && card.kind === 'conflict' && (!card.ask?.of?.solver || (isFull(l.solve) && (!card.ask.full || (card.ask.run && !card.ask.first))))) return anew(t); // from before there was a bot for it, or before a full disk had its own card
      if (solver && card.ask?.full && await solver.roomy(t, () => where(t))) { await patch(id, l.gen, (x, st, y) => { if (y.card !== card.id || find(st, card.id)?.answer) return; away(st, x, 'there is room on the disk now', now()); solver.told(y, null, { anew: true }); }); return 'again'; } }
    if (l.state === 'look') return look(t); if (l.state === 'go') return go(t); if (l.state === 'end') return finish(t);
    if (readAt() > (l.readAt ?? 0)) return recheck(t); if (l.state !== 'solve') return 'wait'; return solver && l.solve ? solver.step(t, () => where(tk(id))) : anew(t);
  }

  async function round(name) {
    for (const { id } of Object.values(store.get().tickets).filter((t) => t.repo === name)) for (let i = 0; i < 20 && !stopped; i += 1) {
      let next; try { next = await one(id); } catch (e) { log(e); const t = tk(id); next = t?.land ? await later(t, `an error: ${e?.message ?? e}`) : 'wait'; } if (next !== 'again') break;
    }
  }
  function tick() {
    if (stopped || !dispatcher.ready()) return;
    const names = new Set([...cfg.repos.filter((r) => r.land).map((r) => r.name), ...Object.values(store.get().tickets).filter((t) => t.land && t.land.state !== 'done').map((t) => t.repo)]);
    const job = (name, fn) => { if (!jobs.has(name)) jobs.set(name, fn().catch(log).finally(() => jobs.delete(name))); };
    if (solver) job('', () => solver.tidy()); for (const name of names) job(name, () => round(name));
  }
  const idle = async () => { while (jobs.size || solver?.busy()) { await Promise.all(jobs.values()); await solver?.idle(); } };
  // Nothing new begins. A write that is on its way is waited for: it is short, and what it did is known then.
  return { tick, idle, stop: async () => { stopped = true; await solver?.stop(); await idle(); } };
}
