// What a conversation of a bot was about, and what has changed since: so a check of the same work does only what is
// missing, and a check of new work starts small.
import crypto from 'node:crypto';
import path from 'node:path';
import { FILES, readCapped, ticketDir } from './handoff.mjs';
import { print } from './context.mjs';

const hash = (...parts) => { const h = crypto.createHash('sha256'); for (const p of parts) h.update(`${String(p ?? '').length}\0${p ?? ''}\0`); return h.digest('hex'); };
const NAMES = { ticket: 'the ticket in ClickUp', plan: 'the plan', commit: 'the commit', files: 'files in the worktree', instructions: "JB's instructions for the ticket" };

export const snapshotOf = (ticket) => { try { return print(ticket.worktree, ticket.code); } catch { return null; } }; // null: as good as none
// Everything a review or a check looks at, one print for each part. tree: the print of what is not committed.
// snapshot: from snapshotOf. The ticket is the one the brief is made from, read in the same moment.
export function inputsOf(ticket, { planSha = null, head = null, tree = null, snapshot = null } = {}) {
  return { snapshot, ticket: hash(ticket.title, ticket.text, snapshot), plan: planSha, commit: head, files: tree, instructions: hash(ticket.instructions?.text) };
}
// What a verdict is about: the inputs its turn started with. A file that is not the same at the end may have been read
// either way, so that part is not known (null), and the next look counts it as changed.
export function judgedOn(inputs, { planSha = null, head = null, tree = null, snapshot = null } = {}) {
  if (!inputs) return null; const kept = (was, now, part = was) => ((was ?? null) === now ? part : null);
  return { ...inputs, ticket: kept(inputs.snapshot, snapshot, inputs.ticket), plan: kept(inputs.plan, planSha), commit: kept(inputs.commit, head), files: kept(inputs.files, tree) };
}
// → the names of the parts that are not the same, in words for the bot; [] when nothing changed
export function changedIn(was, now) {
  if (!was) return ['what you look at'];
  return Object.keys(NAMES).filter((k) => (was[k] ?? null) !== (now[k] ?? null)).map((k) => NAMES[k]);
}

const VERDICT = { 'review-plan': [FILES.planVerdict, ['APPROVED', 'CHANGES'], 'planSha'], 'double-check': [FILES.check, ['clean', 'issues'], 'head'] };
const MOST = 20_000;
// The verdict the TA/QA gave at its last turn of this step, for a conversation that has not seen it. A bot wrote the
// file, so it is read as data and cut to size. → { verdict, points, same } | null. same: it is about this very version.
export function lastVerdict(worktree, code, step, { planSha = null, head = null } = {}) {
  const def = VERDICT[step]; if (!def) return null; const [file, allowed, key] = def;
  let v = null; try { v = JSON.parse(readCapped(worktree, path.join(ticketDir(worktree, code), file), 500_000)?.text ?? 'null'); } catch { return null; }
  if (!v || !allowed.includes(v.verdict)) return null;
  const points = []; let left = MOST;
  for (const p of Array.isArray(v.points) ? v.points : []) { const text = (typeof p === 'string' ? p : JSON.stringify(p) ?? '').slice(0, left); if (!text) continue; points.push(text); left -= text.length; if (left <= 0) break; }
  return { verdict: v.verdict, points, same: Boolean(v[key]) && v[key] === (key === 'head' ? head : planSha) };
}
