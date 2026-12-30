// The conflicts of a finished ticket with `development`, from "a bot shall solve them" to a solution JB can approve.
// The Development Claude works in a folder of the company's own (src/mergedir.mjs), never in JB's repository. What it
// leaves is read back, looked through and checked by the company. The landing (src/landing.mjs) asks here what to do
// with a conflict; all that takes long runs beside its rounds, so another ticket of the repository goes on meanwhile.
//
// land.solve = { id, round, development, tip, print, files, types, tries, fails, attempt, session, said: [], wrong: [],
//   report, checks: { tree, list } | null, want: { development, tree, files } | null, spare, gaveUp }
// land.solution: what the bot left and git accepted. id is new whenever the two sides are other ones, and names the folder.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { botAsk } from './asks.mjs';
import { solveBrief } from './briefs.mjs';
import { readCapped } from './handoff.mjs';
import { solutionId } from './merge.mjs';

export const SOLVER = 'dev-branch';
const TRIES = 3; const SOON = 60_000; const ANSWER_MAX = 64 * 1024;
const clean = (v, max) => { const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''; return s.length > max ? `${s.slice(0, max - 1)}…` : s; };
const rows = (v, key) => (Array.isArray(v) ? v : []).slice(0, 400).map((x) => ({ file: path.posix.normalize(typeof x?.file === 'string' && x.file ? x.file : '.'), [key]: clean(x?.[key], 600) })).filter((x) => x.file !== '.');
// What JB said on a merge. Before 860c99e it was saved as plain text: his instructions count on, and an answer to a question is
// history, because nobody knows any more which files it was about.
function saidOn(s) {
  const all = s?.said ?? []; const old = all.filter((x) => typeof x === 'string'); const asked = (x) => /^You asked: "[\s\S]*" My answer: /.test(x);
  return { said: [...old.filter((x) => !asked(x)).map((text) => ({ text, asked: false })), ...all.filter((x) => typeof x !== 'string')], past: [...(s?.past ?? []), ...old.filter(asked)] };
}
// Did it stop only because the disk has no room? Before this had a mark of its own, the reason said it.
export const isFull = (s) => s?.full ?? /^The disk has /.test(s?.gaveUp ?? '');
const wordsOf = (answer) => [answer?.choice ? `${answer.choice}.` : '', answer?.text ?? ''].filter(Boolean).join(' ');

// The bot's result file. → { question, ask } | { summary, files: [{ file, how }], extra: [{ file, why }] } | null
export function readAnswer(text) {
  let v = null; try { v = JSON.parse(text); } catch { return null; } if (!v || typeof v !== 'object') return null;
  if (v.outcome === 'question') { const question = clean(v.question, 600); return question ? { question, ask: botAsk(v) } : null; }
  return v.outcome === 'solved' ? { summary: clean(v.summary, 1500), files: rows(v.files, 'how'), extra: rows(v.extra, 'why') } : null;
}
// Is every check as good as it was when JB pressed?
export const asGood = (now, then) => (then ?? []).every((c) => c.ok !== true || (now ?? []).some((x) => x.name === c.name && x.ok === true));

// ask(t, card, more, also): the landing puts a card at the door, unless also(land, state) says no in the same update.
export function createSolver({ cfg, store, dispatcher, merge, work, dir, ask, now = Date.now, log = () => {}, poke = () => {}, emit = () => {}, record = () => {} }) {
  let stopped = false; const busy = new Map(); // solve id → what runs for it beside the rounds
  const repoOf = (t) => cfg.repos.find((r) => r.name === t?.repo) ?? null; const checksOf = (repo) => repo?.land?.checks ?? [];
  // What the settings ask to be run. Checks are worth something only for the settings they were run for.
  const policyOf = (repo) => JSON.stringify(checksOf(repo).map(({ name, run }) => [name, run])); const fits = (checks, tree, repo) => checks?.tree === tree && checks.policy === policyOf(repo);
  const mine = (st, t, id) => { const l = st.tickets[t.id]?.land; return l?.solve?.id === id ? l : null; };
  // Changes the landing while it is still about this solve. fn says false when it is not what it was. → whether it did
  async function change(t, id, fn) {
    let hit = false; await store.update((st) => { const l = mine(st, t, id); if (l) hit = fn(l, st) !== false; }); if (hit) emit({ type: 'ticket', id: t.id }); return hit;
  }
  const plain = (why) => (why === `${SOLVER} already has a process` ? 'the Development Claude is busy with something else' : why);
  // Why it waits, on the ticket. Nothing is written when it says so already. → false: the next tick tries again.
  async function waits(t, id, reason, ms = 0) {
    const why = plain(reason); const l = mine(store.get(), t, id); if (l && (l.why !== why || ms)) await change(t, id, (x) => { x.why = why; x.nextAt = ms ? now() + ms : null; }); return false;
  }
  // Looked at once more, unless a card of another kind is open meanwhile.
  const again = (l) => { if (l.state === 'solve') Object.assign(l, { state: 'look', why: null, nextAt: null }); };
  // Is it still about the two commits its folder was laid for? A check that is red on newer ones may be red because of what
  // is new in them, and the bot has to see that: `stale` makes look() begin with them.
  const current = (l, development) => l.solve.development === development && l.solve.tip === l.tip;
  // A turn that brought no solution. After the third one the last solution that only failed a check is shown, else JB
  // gets the conflict with the reason.
  function tried(l, wrong) {
    const s = l.solve; s.tries += 1; s.wrong = wrong; l.why = null; l.nextAt = null; if (s.tries < TRIES) return;
    if (s.spare) { l.solution = s.spare.solution; s.report = s.spare.report; } else s.gaveUp = clean(`The Development Claude tried ${TRIES} times. The last time: ${wrong.join(' ')}`, 900);
    again(l);
  }

  // ---------- what the landing asks ----------

  // A conflict, and what was made of it so far. v: merge.preview() with `sides`, what the two sides are, and `problems`.
  // → { solved: { solution, sid, tree, checks, report } }, for JB | { why }, it is his to merge | { go: true }, this works on it
  async function look(t, at, { development, tip, v }) {
    const repo = repoOf(t); const l = t.land; const s = l.solve; const still = Boolean(s) && s.print === v.sides; let same = still && !s.stale && s.tip === tip; const published = repo.land.published ?? [];
    if (v.problems.length) return { why: null }; const not = await work.unsolvable(at, { preview: v, development, depFiles: repo.setup.depFiles ?? [] }); if (not) return { why: not };
    if (same && s.gaveUp) return { why: s.gaveUp, retry: true, full: isFull(s) };
    if (l.solution && s) {
      const a = await merge.applied(at, { development, tip, solution: l.solution }); if (!a.ok && !a.stale) throw new Error(a.why);
      if (a.ok) {
        const bad = await work.candidate(at, { development, tree: a.tree, solution: l.solution, published }); if (bad.length) return { why: bad.join(' '), retry: true };
        if (fits(s.checks, a.tree, repo)) return { solved: { solution: l.solution, sid: solutionId(l.solution), tree: a.tree, checks: s.checks, policy: s.checks.policy, report: s.report } };
        await change(t, s.id, (x) => { x.state = 'solve'; want(x, repo, { development, tree: a.tree, solution: x.solution }); }); return { go: true };
      }
      same = false; // it was made for something else than what is there now
    }
    await store.update((st) => {
      const x = st.tickets[t.id]?.land; if (x?.gen !== l.gen) return;
      // An answer to a bot's question was about the two sides as they were. Once they are others it is history.
      const { said, past } = saidOn(s); const old = still ? [] : said.filter((y) => y.asked).map((y) => y.text);
      const fresh = { id: crypto.randomUUID(), round: s?.round ?? 0, development, tip, print: v.sides, files: v.conflicts, types: v.types.filter((y) => y.type.startsWith('CONFLICT')).map((y) => `${y.type}: ${y.paths.join(', ')}`), attempt: null, session: null, said: said.filter((y) => still || !y.asked), past: [...past, ...old].slice(-20), wrong: s?.stale ? s.wrong : [] };
      Object.assign(x, { state: 'solve', card: null, solution: null, why: null, nextAt: null, solve: same ? { ...x.solve, want: null } : { ...fresh, tries: 0, fails: 0, report: null, checks: null, want: null, spare: null, gaveUp: null, full: false } });
    });
    emit({ type: 'ticket', id: t.id }); return { go: true };
  }
  // The tree that has to be checked, or its record right away when the settings name no check.
  function want(l, repo, { development, tree, solution }) {
    if (!checksOf(repo).length) { l.solve.checks = { tree, list: [], policy: policyOf(repo) }; l.solve.want = null; if (l.state === 'solve') again(l); return; }
    l.solve.want = { development, tree, files: [...Object.keys(solution.files), ...Object.keys(solution.extra ?? {})] };
  }
  // JB pressed, and the merge is `tree` now. → its checks | null: they are not there yet, and run beside the round
  async function checked(t, at, { development, tree }) {
    const s = t.land.solve; const repo = repoOf(t); if (fits(s?.checks, tree, repo)) return s.checks; if (!s) return { tree, list: [] };
    if (s.want?.tree !== tree && !busy.has(s.id)) await change(t, s.id, (l) => want(l, repo, { development, tree, solution: l.approved.solution }));
    const n = store.get().tickets[t.id]?.land; if (fits(n?.solve?.checks, tree, repo)) return n.solve.checks; if (n?.solve?.want) aside(t, () => check(t, at)); return null;
  }
  // A merge that stopped at a full disk: is there room now? It is looked at twice a minute.
  const seen = new Map(); // solve id → when
  async function roomy(t, where) {
    const s = t.land.solve; if (!isFull(s) || now() - (seen.get(s.id) ?? 0) < 30_000) return false; seen.set(s.id, now());
    const at = await where(); return Boolean(at) && !dir.room(repoOf(t), { git: at.dir, base: s.development });
  }
  // The next piece of work for a ticket in the state `solve`. It never waits for it.
  function step(t, where) {
    const s = t.land.solve; if (busy.has(s.id)) return 'wait'; const rec = s.attempt ? store.get().attempts[s.attempt] : null; if (rec && !rec.receipt) return 'wait';
    aside(t, async () => { const at = await where(); if (!at) return change(t, s.id, again); return rec ? read(t, at, rec) : s.want ? check(t, at) : start(t, at); }); return 'wait';
  }

  // JB's words on a card of this merge. question: what he was asked, when a bot asked him. The next round looks whether
  // the two sides are still the ones he was asked about, before a bot reads his answer.
  function told(l, answer, { question = null, anew = false } = {}) {
    const s = l.solve; const words = question ? `You asked: "${question}" My answer: ${wordsOf(answer)}` : answer?.text; const had = saidOn(s); s.past = had.past; s.said = [...had.said, ...(words ? [{ text: words, asked: Boolean(question) }] : [])].slice(-20);
    if (anew) { if (s.checks?.list.some((c) => c.ok === false) && !current(l, l.seen)) s.stale = true; Object.assign(s, { round: s.round + 1, tries: 0, fails: 0, wrong: [], spare: null, gaveUp: null, full: false, want: null, checks: null }); l.solution = null; }
    Object.assign(l, { state: 'look', card: null, approved: null, why: null, nextAt: null });
  }

  // ---------- beside the rounds ----------

  // fn → whether something changed, so that the ticket is looked at right away and not at the next tick
  function aside(t, fn) {
    const { id } = t.land.solve; if (busy.has(id) || stopped) return;
    const p = Promise.resolve().then(fn).catch(async (e) => { log(e); return waits(t, id, `an error: ${e?.message ?? e}`, SOON); }).catch(log).then((moved) => { busy.delete(id); if (moved) poke(); });
    busy.set(id, p);
  }

  async function start(t, at) {
    const s = t.land.solve; const { id } = s; const repo = repoOf(t); const result = (attempt) => `.superpowers/${t.code}/solve-${attempt}.json`; let full = null;
    const r = await dispatcher.job(SOLVER, {
      ticket: t.id, code: t.code, solve: id, step: 'solve', session: s.session,
      mark: (st, attempt) => { const l = mine(st, t, id); if (l?.state === 'solve') { l.solve.attempt = attempt; l.why = null; l.nextAt = null; } },
      prepare: async (attempt) => {
        if (mine(store.get(), t, id)?.solve.attempt !== attempt) return { ok: false, why: 'JB decided something else', gone: true };
        full = fs.existsSync(dir.dirOf(id)) ? null : dir.room(repo, { git: at.dir, base: s.development }); return full ? { ok: false, why: full } : dir.lay(at, { solve: id, code: t.code, development: s.development, tip: s.tip, repoCfg: repo, attempt });
      },
      prompt: ({ attempt, messages, preamble, nickname }) => solveBrief({
        code: t.code, title: t.title, ticketText: clean20(t.text), repoName: repo.name, conflicts: s.files, types: s.types, development: s.development, tip: s.tip, run: repo.run, preamble, nickname, messages,
        result: result(attempt), said: [...(t.instructions?.text ? [t.instructions.text] : []), ...saidOn(s).said.map((x) => x.text)], past: saidOn(s).past, wrong: s.wrong, checks: checksOf(repo).map((c) => c.name),
      }),
      onSession: (session, attempt) => change(t, id, (l) => { if (l.solve.attempt !== attempt) return false; l.solve.session = { id: session, live: true }; }),
    });
    if (r.ok) { record('solve', { ticket: t.id, solve: id, attempt: r.attempt, round: s.round, tries: s.tries }); return false; }
    if (r.made?.gone) return false;
    if (r.busy) { await change(t, id, (l) => { if (!l.solve.attempt) return false; l.solve.attempt = null; }); return waits(t, id, r.why); }
    await change(t, id, (l) => {
      l.solve.attempt = null; if (r.made?.clean) { again(l); return; }
      l.solve.fails += 1; if (full || (r.made && !r.made.retry) || l.solve.fails >= TRIES) { l.solve.full = Boolean(full); l.solve.gaveUp = full ?? `The folder for the merge could not be made ready: ${clean(r.why, 600)}`; again(l); } else { l.why = clean(r.why, 600); l.nextAt = now() + SOON * l.solve.fails; }
    });
    return true;
  }

  // The turn has ended. Its receipt is used up in the update that changes something because of it.
  async function read(t, at, { receipt }) {
    const s = t.land.solve; const { id, attempt } = s; const repo = repoOf(t);
    const close = (l, st) => { if (l.solve.attempt !== attempt || !st.attempts[attempt]) return false; delete st.attempts[attempt]; l.solve.attempt = null; return true; };
    const end = (fn) => change(t, id, (l, st) => (close(l, st) ? fn(l, st) : false));
    // Stopped, by JB, a hold or the PC: that is no try, and what it left is not read.
    if (!receipt.ok && ['stopped', 'busy'].includes(receipt.error)) return end(() => {});
    if (!receipt.ok) return end((l) => { if (!receipt.spoke) l.solve.session = null; tried(l, [`The turn ended with an error: ${clean(receipt.error, 400)}. What was written is still in the files.`]); });
    const file = path.join(dir.dirOf(id), '.superpowers', t.code, `solve-${attempt}.json`); const got = readCapped(dir.dirOf(id), file, ANSWER_MAX); const said = got ? readAnswer(got.text) : null; // one that is cut is no JSON any more
    if (!said) return end((l) => tried(l, ['There was no answer in the form that is asked for, in the file that is named below.']));
    if (said.question) {
      const cards = { of: { ...t.land.at, branch: t.branch, work: s.tip, gen: t.land.gen, base: t.base, against: s.development, commits: t.base ? await work.ownLine(at, { base: t.base, tip: s.tip }) : [] }, question: said.question, bot: said.ask, conflicts: s.files };
      return Boolean(await ask(t, 'merge-question', cards, {}, close));
    }
    const c = await dir.collect(at, { dir: dir.dirOf(id), development: s.development, tip: s.tip, named: said.extra.map((x) => x.file), repoCfg: repo }); const wrong = c.ok ? [] : [...c.wrong];
    for (const n of s.files) if (!said.files.some((x) => x.file === n && x.how)) wrong.push(`Say in "files" how you solved ${n}.`);
    for (const x of said.extra) if (!x.why) wrong.push(`Say in "extra" why the merge needs ${x.file}.`);
    if (!wrong.length) wrong.push(...await work.candidate(at, { development: s.development, tree: c.tree, solution: c.solution, published: repo.land.published ?? [] }));
    if (wrong.length) return end((l) => tried(l, wrong));
    return end((l) => { l.solution = c.solution; l.solve.report = { summary: said.summary, files: said.files.filter((x) => x.file in c.solution.files), extra: said.extra.filter((x) => x.file in c.solution.extra) }; again(l); });
  }

  // The checks of the settings, on the tree that would be sent.
  async function check(t, at) {
    const s = store.get().tickets[t.id]?.land?.solve; const { id, want: w } = s ?? {}; if (!w) return false; const repo = repoOf(t);
    const r = await dispatcher.slot(SOLVER, { ticket: t.id, solve: id }, (attempt) => dir.check(at, { solve: id, tree: w.tree, files: w.files, repoCfg: repo, development: w.development, attempt }));
    if (!r.ok) return waits(t, id, r.why); if (r.stopped) return false; const red = r.value.list.filter((c) => c.ok === false); record('merge-checked', { ticket: t.id, solve: id, tree: w.tree, list: r.value.list.map(({ name, ok }) => ({ name, ok })) });
    return change(t, id, (l) => {
      if (l.solve.want?.tree !== w.tree) return false; l.solve.want = null; l.solve.checks = { ...r.value, policy: policyOf(repo) }; l.why = null; l.nextAt = null; if (l.state !== 'solve') return;
      // A check that could not be run is nothing the bot can put right: JB sees it. So does he what is red to the end.
      if (!red.length || l.solve.tries + 1 >= TRIES) { again(l); return; }
      const wrong = red.map((c) => `The company ran its check "${c.name}" on the merged files, and it failed. If it fails without your change too, say so in the summary and leave the files as they are. The end of what it said:\n${c.said}`);
      if (!current(l, w.development)) { l.solution = null; l.solve.stale = true; l.solve.wrong = wrong; again(l); return; }
      l.solve.spare = { solution: l.solution, report: l.solve.report }; l.solution = null; tried(l, wrong);
    });
  }

  // What belongs to a merge nobody works on any more: its turn is stopped, then its record and its folder go.
  async function tidy() {
    const live = () => new Set(Object.values(store.get().tickets).map((t) => t.land?.solve?.id).filter(Boolean)); const known = live();
    const dead = new Set([...busy.keys(), ...Object.values(store.get().attempts).filter((a) => a.kind === 'job').map((a) => a.solve)].filter((id) => !known.has(id)));
    for (const id of dead) { await dispatcher.stopJob(id); await busy.get(id); }
    if (Object.values(store.get().attempts).some((a) => a.kind === 'job' && a.receipt && dead.has(a.solve))) await store.update((st) => { for (const [k, a] of Object.entries(st.attempts)) if (a.kind === 'job' && a.receipt && dead.has(a.solve)) delete st.attempts[k]; });
    dir.sweep(new Set([...live(), ...busy.keys(), ...Object.values(store.get().attempts).filter((a) => a.kind === 'job').map((a) => a.solve)]));
  }
  const idle = async () => { while (busy.size) await Promise.all(busy.values()); };
  // What the company runs itself is ended. A turn of the bot ends with the company, and starts again with it.
  async function stop() { stopped = true; for (const id of [...busy.keys()]) await dispatcher.stopJob(id); await idle(); }
  return { policyOf, look, checked, roomy, step, told, tidy, idle, stop, busy: () => busy.size > 0 };
}
const clean20 = (v) => { const s = String(v ?? ''); return s.length > 20_000 ? `${s.slice(0, 20_000)}\n[cut]` : s; };
