// The Ticket listener. It reads JB's list (through clickup.list, a read-only run), and code compares the answer
// with the last one. No model decides what an event means or where it goes.
import { staffedRepos } from './offices.mjs';
import { owned, MERGED } from './status.mjs';
import { raise } from './door.mjs';

export const TAG = 'qa-deploy-approved';
const norm = (s) => String(s ?? '').trim().toLowerCase();

// prev: the rows of the last good read, or null on the first read, which only seeds.
export function diffTickets(prev, next) {
  if (!prev) return [];
  const before = new Map(prev.map((r) => [r.id, r])); const now = new Map(next.map((r) => [r.id, r])); const events = [];
  for (const r of next) {
    const was = before.get(r.id);
    if (!was) events.push({ type: 'new', id: r.id });
    else if (norm(was.status) !== norm(r.status)) events.push({ type: 'status', id: r.id, from: was.status, to: r.status });
    if ((r.tags ?? []).includes(TAG) && !(was?.tags ?? []).includes(TAG)) events.push({ type: 'tag', id: r.id, tag: TAG });
  }
  for (const r of prev) if (!now.has(r.id)) events.push({ type: 'gone', id: r.id });
  return events;
}

const STOPS = ['paused', 'backlog'];
const GONE_EVERY = 6 * 3_600_000;
const held = (state, id) => state.tickets?.[id]?.team != null;

export function route(event, state) {
  const { id } = event; const t = state.tickets?.[id];
  if (event.type === 'new') return { do: 'announce', id };
  if (event.type === 'gone') return held(state, id) ? { do: 'check-held', id } : { do: 'update', id };
  if (event.type === 'tag') return { do: 'note', id, question: 'This ticket is approved for qa. The merge into qa is not automated yet (phase 3): merge it yourself.' };
  if (event.type === 'status') {
    if (held(state, id) && STOPS.includes(norm(event.to))) return { do: 'check-held', id };
    if (norm(event.to) === 'qa failed') return t && t.team == null && t.stage === 'built' ? { do: 'rework', id } : held(state, id) ? { do: 'update', id } : { do: 'announce', id };
  }
  return { do: 'update', id };
}

// Why a held ticket must stop, from a fresh read of it, or null when it is still JB's and still in work.
export function whyStop(ticket, me, cfg) {
  const own = owned(ticket, me, cfg);
  if (!own.ok) return own.why === "no longer JB's" ? 'it was reassigned in ClickUp: JB is no longer one of its assignees' : 'it was moved to a list no repo of the company names';
  const status = norm(ticket.status);
  if (STOPS.includes(status)) return `it was moved to ${status} in ClickUp`;
  if ((ticket.closedStatuses ?? []).map(norm).includes(status) || ['done', 'closed', 'ready for release'].includes(status)) return `it was closed in ClickUp (${status})`;
  return null;
}

// One round. deps: { store, clickup, dispatcher, cfg, now?, notify? }.
export async function listenOnce({ store, clickup, dispatcher, cfg = { repos: [] }, now = Date.now, notify = () => {} }) {
  const r = await clickup.list();
  if (!r.ok) {
    // Nothing changes: no events, and the last good list stays with its age. Only the reason is kept, for the office.
    if (!r.busy) await store.update((st) => { st.listener = { rows: null, at: null, pending: [], news: {}, ...st.listener, error: { why: r.why, at: now() } }; });
    return { events: 0 };
  }
  const last = store.get().listener; const state = store.get();
  const fresh = diffTickets(last?.rows ?? null, r.rows);
  // A held ticket whose fresh read failed last round is looked at again, whatever the list says now.
  const waiting = (last?.pending ?? []).filter((id) => held(state, id) && !fresh.some((e) => e.id === id && route(e, state).do === 'check-held')).map((id) => ({ type: 'gone', id }));
  const events = [...waiting, ...fresh]; const routes = events.map((e) => ({ event: e, ...route(e, state) }));
  const name = (id) => r.rows.find((x) => x.id === id)?.name ?? last?.rows?.find((x) => x.id === id)?.name ?? id;
  const pending = []; const news = { ...last?.news };

  // Held tickets first: a ticket that was taken away is stopped before any other work is admitted.
  for (const x of routes.filter((y) => y.do === 'check-held')) {
    const who = await clickup.me(); const read = who.ok ? await clickup.ticket(x.id, x.id) : who;
    if (!read.ok) { pending.push(x.id); continue; } // left for the next round
    const why = whyStop(read.ticket, who.me, cfg);
    if (!why) continue; // it only fell off a page, or the list was behind
    await store.update((st) => { if (st.tickets[x.id]) st.tickets[x.id].clickupStatus = read.ticket.status; });
    await dispatcher.hold(x.id, { kind: 'taken-away', question: `${name(x.id)}: ${why}. Its bots were stopped.`, choices: ['Carry on with it', 'Drop it'] });
  }

  for (const x of routes.filter((y) => y.do !== 'check-held')) {
    if (x.do === 'announce') {
      const failed = x.event.type === 'status';
      news[x.id] = { at: now(), why: failed ? 'qa failed' : 'new' };
      notify({ id: `${failed ? 'failed' : 'new'}:${x.id}`, ticket: null, blocking: false, question: `${failed ? 'QA failed a ticket you built by hand' : 'A new ticket is assigned to you'}: ${name(x.id)}` });
    } else if (x.do === 'note') {
      await raise(store, { ticket: x.id, bot: 'listener', kind: 'qa-approved', blocking: false, choices: ['OK'], question: `${name(x.id)}: ${x.question}` }, now());
    } else if (x.do === 'rework') {
      const who = await clickup.me(); const read = who.ok ? await clickup.ticket(x.id, x.id) : who;
      if (!read.ok) { pending.push(x.id); continue; }
      // QA's words: the newest comment that somebody other than JB wrote after the bots handed the ticket over.
      const since = store.get().tickets[x.id]?.builtAt ?? 0;
      const theirs = (read.ticket.comments ?? []).filter((c) => c.at > since && c.by !== who.me.username && c.text.trim()).sort((a, b) => b.at - a.at)[0];
      if (theirs) await dispatcher.rework(x.id, theirs.text);
      else await raise(store, { ticket: x.id, bot: 'listener', kind: 'qa-failed', blocking: false, choices: ['OK'], question: `${name(x.id)} was moved to qa failed, and ${read.ticket.comments ? 'no comment of QA was found' : 'its comments could not be read'}. Write to its Senior what has to be fixed, and the ticket comes back to a team.` }, now());
    } else if (store.get().tickets[x.id]) {
      const row = r.rows.find((y) => y.id === x.id);
      if (row) await store.update((st) => { if (st.tickets[x.id]) st.tickets[x.id].clickupStatus = row.status; });
    }
  }

  // A finished ticket that is merged into development and with QA lets its bots go. The list is asked, not the change, so
  // what happened while the company was off is seen too. Where the company merges, development itself has to hold the
  // ticket as well (src/landing.mjs): the status alone frees nobody there.
  const gone = [];
  for (const t of Object.values(store.get().tickets ?? {})) {
    if (t.kept == null || t.team != null || t.stage !== 'built' || (cfg.repos.find((r) => r.name === t.repo)?.land && t.land?.state !== 'done')) continue;
    const row = r.rows.find((y) => y.id === t.id);
    if (row) {
      if (t.goneReadAt || t.goneTurn) await store.update((st) => { const x = st.tickets[t.id]; if (x) { delete x.goneReadAt; delete x.goneTurn; } });
      if (MERGED.includes(norm(row.status))) await dispatcher.release?.(t.id, `ClickUp shows it as ${norm(row.status)}`);
      continue;
    }
    if (now() - (t.goneReadAt ?? -Infinity) >= GONE_EVERY) gone.push(t);
  }
  // Those that left the list: it holds no closed ticket and not every status after the merge. They are read one by
  // one, each at most every six hours and two in a round, the one that was tried longest ago first: a ticket that
  // cannot be read does not keep the others from their turn.
  let round = Math.max(0, ...gone.map((t) => t.goneTurn ?? 0));
  for (const t of gone.sort((a, b) => (a.goneTurn ?? 0) - (b.goneTurn ?? 0)).slice(0, 2)) {
    round += 1; const tried = round; await store.update((st) => { const x = st.tickets[t.id]; if (x) x.goneTurn = tried; });
    const read = await clickup.ticket(t.id, t.id); if (!read.ok) continue;
    const status = norm(read.ticket.status);
    if (MERGED.includes(status) || (read.ticket.closedStatuses ?? []).map(norm).includes(status)) await dispatcher.release?.(t.id, `ClickUp shows it as ${status}`);
    await store.update((st) => { const x = st.tickets[t.id]; if (x) { x.goneReadAt = now(); x.clickupStatus = read.ticket.status; } });
  }

  // A rework whose read failed is tried again from the pending list.
  const again = (last?.pending ?? []).filter((id) => !held(state, id) && !events.some((e) => e.id === id));
  for (const id of again) {
    const row = r.rows.find((y) => y.id === id); const t = state.tickets?.[id];
    if (!row || norm(row.status) !== 'qa failed' || !t || t.stage !== 'built') continue;
    const who = await clickup.me(); const read = who.ok ? await clickup.ticket(id, id) : who;
    if (!read.ok) { pending.push(id); continue; }
    const theirs = (read.ticket.comments ?? []).filter((c) => c.at > (t.builtAt ?? 0) && c.by !== who.me.username && c.text.trim()).sort((a, b) => b.at - a.at)[0];
    if (theirs) await dispatcher.rework(id, theirs.text);
  }

  for (const id of Object.keys(news)) if (!r.rows.some((x) => x.id === id)) delete news[id];
  await store.update((st) => { st.listener = { rows: r.rows, at: now(), error: null, pending: [...new Set(pending)], news }; });
  return { events: events.length };
}

const CODE = /\[([A-Z][A-Z0-9]*-\d+(?:-[A-Z0-9]+)*)\]/;
export const codeOf = (name) => CODE.exec(String(name ?? ''))?.[1] ?? null;
export const titleOf = (name) => String(name ?? '').replace(/^(\s*\[[^\]]*\])+\s*/, '').trim();

// What the bots get as the ticket: its description and the newest comments. All of it is other people's text.
function textOf(t) {
  const comments = (t.comments ?? []).slice().sort((a, b) => a.at - b.at).slice(-10).map((c) => `${c.by || 'someone'}: ${c.text}`);
  return [t.description.trim(), comments.length ? `Comments, oldest first:\n${comments.join('\n\n')}` : ''].filter(Boolean).join('\n\n');
}

// From a ticket id to what the Dispatcher queues. The id must be in the last good list; everything else is
// decided from one fresh read of the ticket. home(id, code, repos): which repository to begin in when more than one takes
// tickets of its list and JB chose none. Without it he is asked.
export async function resolveTarget(id, { cfg, snapshot, clickup, me, repo = null, offices = undefined, home = null }) {
  if (!(snapshot ?? []).some((r) => r.id === id)) return { ok: false, why: "that ticket is not in JB's list" };
  const read = await clickup.ticket(id);
  if (!read.ok) return { ok: false, ...(read.busy ? { busy: true } : {}), why: read.why };
  const t = read.ticket;
  if (!(t.assignees ?? []).some((a) => String(a.id) === String(me?.id))) return { ok: false, why: "the ticket is no longer JB's" };
  const code = codeOf(t.name);
  if (!code) return { ok: false, why: 'the ticket name has no code like [OE-123]' };
  // Only a repository the bots work in can be a target: an office JB added from the page never is.
  const repos = staffedRepos(cfg, offices).filter((r) => (r.clickupLists ?? []).map(String).includes(String(t.listId)));
  if (!repos.length) return { ok: false, why: `no repo is configured for the list of this ticket (${t.list || t.listId})` };
  let chosen = repos[0]; let placed = null;
  if (repos.length > 1) {
    placed = repo == null && home ? 'bots' : 'JB';
    chosen = placed === 'bots' ? home(id, code, repos) : repos.find((r) => r.name === repo);
    if (!chosen) return { ok: false, why: 'more than one repo takes tickets of this list', choices: repos.map((r) => r.name) };
  } else if (repo && repo !== chosen.name) return { ok: false, why: `this ticket belongs to ${chosen.name}`, choices: [chosen.name] };
  return { ok: true, target: { id, code, title: titleOf(t.name) || code, repo: chosen.name, list: t.listId == null ? null : String(t.listId), placed, text: textOf(t) } };
}
