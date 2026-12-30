// The status moves the company makes, by the table of JB's clickup-task-status skill. Decided here, in code:
// the model that carries a move out is told one id and one status and decides nothing.
const norm = (s) => String(s ?? '').trim().toLowerCase();
const FROM = {
  'in progress': ['backlog', 'selected for development', 'paused', 'qa failed'],
  'dev review': ['backlog', 'selected for development', 'paused', 'qa failed', 'in progress'],
};
const QA = 'ready for qa'; const TO_QA = [...FROM['dev review'], 'dev review']; // only toQa() makes this move, never setStatus()
const LINE = ['in progress', 'dev review', QA, 'approved', 'deployed on qa', 'qa in progress', 'ready for release', 'done', 'closed']; // the way of a ticket, in order

export const decide = (current, target) => (FROM[norm(target)]?.includes(norm(current)) ? 'set' : 'leave');

// The status is the target or further along. `closed` are the list's own closed statuses, whatever they are called.
export function reached(current, target, closed = []) {
  const c = norm(current); const t = norm(target);
  return c === t || ((Boolean(FROM[t]) || t === QA) && (LINE.slice(LINE.indexOf(t) + 1).includes(c) || closed.map(norm).includes(c)));
}

// The statuses a ticket has only after its merge into development, once it is with QA or past QA: its bots are free of it.
export const MERGED = LINE.slice(LINE.indexOf(QA));
// Is a task with QA, or past it? The one answer to that: `closed` are the closed statuses of its own list, whatever they are called.
export const withQa = (status, closed = []) => MERGED.includes(norm(status)) || (closed ?? []).map(norm).includes(norm(status));
// Is the team of a merged ticket free? Its task is with QA, and where the company opens the pull request and posts the brief,
// that is done too, or JB does it himself. The one place that says so.
export function mayGo(t, cfg, status, closed = []) {
  const pr = cfg?.repos?.find((r) => r.name === t?.repo)?.land?.pr;
  return withQa(status, closed) && (!pr || (['done', 'mine'].includes(t.qa?.state) && t.qa.tip === t.merged?.tip));
}
// A task that still has to go to QA: one of JB's that is not there yet. It gets a brief of its own.
export const needsQa = (task) => task.own === true && !withQa(task.status, task.closed);

// JB is among the task's assignees, and the task's list is one a configured repo names.
export function owned(ticket, me, cfg) {
  if (me?.id == null || !(ticket?.assignees ?? []).some((a) => String(a.id) === String(me.id))) return { ok: false, why: "no longer JB's" };
  const lists = (cfg?.repos ?? []).flatMap((r) => r.clickupLists ?? []).map(String);
  if (!ticket.listId || !lists.includes(String(ticket.listId))) return { ok: false, why: 'not on a configured list' };
  return { ok: true };
}

// → { ok: true, moved: [{ id, from, to }], left: [{ id, status, why }] } | { ok: false, busy?, why }
// Every call names `id` as the ticket it is made for, so a hold on that ticket refuses the next call.
export async function setStatus(id, target, clickup, cfg) {
  const pass = (r) => ({ ok: false, ...(r.busy ? { busy: true } : {}), why: r.why });
  const who = await clickup.me();
  if (!who.ok) return pass(who);
  const moved = []; const left = [];

  // Moves one task when the table says so, and reads it back. → 'ok' | { stop: result }
  async function move(t) {
    if (decide(t.status, target) === 'leave') {
      const there = reached(t.status, target, t.closedStatuses);
      left.push({ id: t.id, status: t.status, why: there ? 'it is already there or further along' : `the company does not move a task from "${t.status}"` });
      return there ? 'ok' : { stop: { ok: false, why: `${t.id} is "${t.status}", which is not a status this move starts from` } };
    }
    // The name as the task's own list spells it. A similar name is never picked.
    const name = (t.statuses ?? []).find((s) => s.trim().toLowerCase() === target.toLowerCase());
    if (!name) return { stop: { ok: false, why: t.statuses ? `the list of ${t.id} has no status "${target}"` : `the statuses of ${t.id} did not come back` } };
    const u = await clickup.update(t.id, name, id);
    if (!u.ok) return { stop: pass(u) };
    const back = await clickup.ticket(t.id, id);
    if (!back.ok) return { stop: pass(back) };
    if (!reached(back.ticket.status, target, back.ticket.closedStatuses)) return { stop: { ok: false, why: `the status of ${t.id} is still "${back.ticket.status}" after the update${u.blocked?.length ? ` (${u.blocked[0]})` : ''}` } };
    moved.push({ id: t.id, from: t.status, to: back.ticket.status });
    return 'ok';
  }

  const first = await clickup.ticket(id, id);
  if (!first.ok) return pass(first);
  const mine = owned(first.ticket, who.me, cfg);
  if (!mine.ok) return { ok: false, why: mine.why };
  const done = await move(first.ticket);
  if (done !== 'ok') return done.stop;

  // The parents, by the same rules. The walk stops at the first parent that is not JB's. A parent goes to
  // dev review only when every subtask under it is there. A parent that cannot be moved never undoes the ticket.
  const seen = new Set([String(id)]);
  for (let parent = first.ticket.parentId; parent && !seen.has(String(parent)); ) {
    seen.add(String(parent));
    const r = await clickup.ticket(parent, id);
    if (!r.ok) { if (r.busy) return pass(r); left.push({ id: String(parent), status: null, why: `the parent could not be read: ${r.why}` }); break; }
    const p = r.ticket; const own = owned(p, who.me, cfg);
    if (!own.ok) { left.push({ id: p.id, status: p.status, why: `the parent is ${own.why}` }); break; }
    if (target.toLowerCase() === 'dev review' && !p.subtasks.every((s) => reached(s.status, target, p.closedStatuses))) { left.push({ id: p.id, status: p.status, why: 'not every subtask is at dev review yet' }); break; }
    const before = left.length; const res = await move(p);
    if (res !== 'ok') { if (res.stop.busy) return res.stop; if (left.length === before) left.push({ id: p.id, status: p.status, why: res.stop.why }); break; }
    parent = p.parentId;
  }
  return { ok: true, moved, left };
}

// ---------- after the merge ----------

// The ticket and its subtasks at every level, whatever status each has. line: the parents of a task up to the ticket.
// → { ok, tasks: [{ id, name, status, closed, own, why, line }], missing, whole, ticket } | { ok: false, busy?, why }. ticket: all of
// the ticket itself, with its comments. why: what makes a task not JB's.
// whole: false when there are more than MOST, or when one could not be read.
const MOST = 60;
export async function family(id, clickup, me, cfg) {
  const read = new Map(); const missing = []; const seen = new Set([String(id)]); let next = [String(id)]; let more = false;
  while (next.length) {
    const room = MOST - read.size; if (next.length > room) { more = true; next = next.slice(0, room); } if (!next.length) break;
    const r = await clickup.tasks(next, id, { statuses: true }); if (!r.ok) return { ok: false, ...(r.busy ? { busy: true } : {}), why: r.why };
    const found = next.filter((x) => r.tickets[x]); missing.push(...next.filter((x) => !r.tickets[x])); if (!read.size && !found.length) return { ok: false, why: r.failed?.[id] ?? 'ClickUp did not return the ticket' };
    for (const x of found) read.set(x, r.tickets[x]);
    next = found.flatMap((x) => (r.tickets[x].subtasks ?? []).map((s) => String(s.id))).filter((x) => !seen.has(x) && seen.add(x));
  }
  // The parents as each task names them itself. One whose line does not lead to the ticket is left alone.
  const lineOf = (x) => { const line = []; for (let at = x; at !== String(id);) { at = String(read.get(at)?.parentId ?? ''); if (!read.has(at) || line.includes(at)) return null; line.push(at); } return line; };
  const tasks = [...read].map(([x, t]) => { const line = x === String(id) ? [] : lineOf(x); const o = owned(t, me, cfg); return { id: x, name: t.name, status: t.status, closed: t.closedStatuses ?? [], own: line !== null && o.ok, ...(line === null ? { why: 'the tasks above it do not lead to the ticket' } : o.ok ? {} : { why: o.why === "no longer JB's" ? 'it is not assigned to JB' : 'it is on a list that belongs to no repository of the company' }), line: line ?? [] }; });
  return { ok: true, tasks, missing, whole: !more && !missing.length, ticket: read.get(String(id)) };
}

// May the company write on this task now? It and its whole line of parents are read for the answer, up to the ticket.
// → { ok: true, task } | { ok: false, why } | { ok: false, unread: true, busy?, why }: not known, ask again later
export async function mayWrite(id, { line, clickup, me, cfg, repo, forTicket }) {
  const unread = (r) => ({ ok: false, unread: true, ...(r.busy ? { busy: true } : {}), why: r.why }); const no = (why) => ({ ok: false, why });
  const first = await clickup.ticket(id, forTicket); if (!first.ok) return unread(first); const task = first.ticket; const up = {};
  if (line.length) { const r = await clickup.tasks(line, forTicket); if (!r.ok) return unread(r); for (const x of line) { if (!r.tickets[x]) return unread({ why: r.failed?.[x] ?? 'ClickUp did not return a parent' }); up[x] = r.tickets[x]; } }
  const mine = owned(task, me, cfg); if (!mine.ok) return no(mine.why);
  let at = task; for (const x of line) { if (String(at.parentId ?? '') !== String(x)) return no(at === task ? 'it is under another parent now' : `${at.id}, which it is under, has another parent now`); at = up[x]; }
  const root = owned(at, me, cfg); if (!root.ok) return no(`the ticket is ${root.why}`); if (!(repo.clickupLists ?? []).map(String).includes(String(at.listId))) return no('the ticket is on the list of another repository now');
  if (norm(at.status) === 'qa failed') return no('the ticket is at qa failed'); return { ok: true, task };
}

// One task as it was just read, to ready for qa. left: why it stays where it is.
// → { ok: true, moved: { from, to } | null, left: why | null } | { ok: false, busy?, why }
export async function toQa(task, clickup, forTicket) {
  const stays = (left) => ({ ok: true, moved: null, left }); if (withQa(task.status, task.closedStatuses)) return stays(null);
  const name = (task.statuses ?? []).find((s) => norm(s) === QA); if (!task.statuses) return { ok: false, why: `the statuses of ${task.id} did not come back` }; if (!name) return stays(`its list has no status "${QA}"`);
  if (!TO_QA.includes(norm(task.status))) return stays(`the company does not move a task from "${task.status}"`);
  const u = await clickup.update(task.id, name, forTicket); if (!u.ok) return { ok: false, ...(u.busy ? { busy: true } : {}), why: u.why };
  const back = await clickup.ticket(task.id, forTicket); if (!back.ok) return { ok: false, ...(back.busy ? { busy: true } : {}), why: back.why };
  if (!withQa(back.ticket.status, back.ticket.closedStatuses)) return { ok: false, why: `the status of ${task.id} is still "${back.ticket.status}" after the update${u.blocked?.length ? ` (${u.blocked[0]})` : ''}` };
  return { ok: true, moved: { from: task.status, to: back.ticket.status }, left: null };
}
