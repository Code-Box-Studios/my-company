// The two status moves the company makes, by the table of JB's clickup-task-status skill. Decided here, in code:
// the model that carries a move out is told one id and one status and decides nothing.
const norm = (s) => String(s ?? '').trim().toLowerCase();
const FROM = {
  'in progress': ['backlog', 'selected for development', 'paused', 'qa failed'],
  'dev review': ['backlog', 'selected for development', 'paused', 'qa failed', 'in progress'],
};
const FURTHER = ['dev review', 'ready for qa', 'deployed on qa', 'qa in progress', 'ready for release', 'done', 'closed'];

export const decide = (current, target) => (FROM[norm(target)]?.includes(norm(current)) ? 'set' : 'leave');

// The status is the target or further along. `closed` are the list's own closed statuses, whatever they are called.
export function reached(current, target, closed = []) {
  const c = norm(current); const t = norm(target);
  return c === t || (Boolean(FROM[t]) && (FURTHER.includes(c) || closed.map(norm).includes(c)));
}

// The statuses a ticket has only after its merge into development, once it is with QA or past QA: its bots are free of it.
export const MERGED = ['ready for qa', 'approved', 'deployed on qa', 'qa in progress', 'ready for release', 'done', 'closed'];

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
