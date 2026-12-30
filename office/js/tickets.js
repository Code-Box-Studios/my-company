// The left side: JB's tickets for the view he is in, or the sessions he runs by hand where no ClickUp list is.
import { post } from './api.js';
import { esc } from './md.js';
import { roleBadgeHtml } from './badge.js';
import { sidebarFor } from './sidebar.js';
import { inTheWorks, followWords, betweenWords } from './follow.js';
import { displayName } from './ceo-screen.js';
import { landWords } from './land.js';

const CODE = /\[([A-Z][A-Z0-9]*-\d+(?:-[A-Z0-9]+)*)\]/;
export const codeOf = (name) => CODE.exec(String(name ?? ''))?.[1] ?? '';
// The status of a ticket as it was last heard of: from the ticket itself, read at readAt, or from the list since then.
// row.at: the company moved it at that time. A colour belongs to the status it came with. → { status, color }
export function statusNow(d, readAt, row, listAt) {
  const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
  if (d && !(row?.status && !same(row.status, d.status) && Math.max(row.at ?? 0, listAt ?? 0) > (readAt ?? 0))) return { status: d.status ?? '', color: d.statusColor ?? null };
  return { status: row?.status ?? '', color: null };
}
export const titleOf = (name) => String(name ?? '').replace(/^(\s*\[[^\]]*\])+\s*/, '').trim() || String(name ?? '');

// The order JB works in: what is being worked on, what came back, what is new, what waits for others.
const ORDER = ['in progress', 'qa failed', 'to do', 'open', 'dev review', 'ready for qa', 'approved', 'deployed on qa'];
const TONE = { 'in progress': '#7aa2ff', 'qa failed': '#ff5d5d', 'to do': '#a3a9c2', open: '#a3a9c2', 'dev review': '#ffb84d', 'ready for qa': '#4fd69c', approved: '#4fd69c', 'deployed on qa': '#8e6ad8' };
const rank = (s) => { const i = ORDER.indexOf(s); return i < 0 ? ORDER.length : i; };
const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);
// How long until the list is read again by itself: "next read in 12:34". next: a time, or null when unknown.
// What Refresh said when it failed is true until the list is read: a read that came after it, by the button or by
// itself, takes the line away.
export const keptSaid = (said, saidAt, at) => (said && Number(at) > Number(saidAt ?? 0) ? '' : said ?? '');

export function untilNext(next, now) {
  if (typeof next !== 'number' || !Number.isFinite(next)) return '';
  const s = Math.ceil((next - now) / 1000);
  if (s <= 0) return 'next read is due now';
  const two = (n) => String(n).padStart(2, '0');
  return s >= 3600 ? `next read in ${Math.floor(s / 3600)} h ${two(Math.floor((s % 3600) / 60))} min` : `next read in ${Math.floor(s / 60)}:${two(s % 60)}`;
}
// The same count in the few characters that fit in the Refresh button: "14:38", "1 h 02", "now".
export function nextShort(next, now) {
  if (typeof next !== 'number' || !Number.isFinite(next)) return '';
  const s = Math.ceil((next - now) / 1000);
  if (s <= 0) return 'now';
  const two = (n) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)} h ${two(Math.floor((s % 3600) / 60))}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}
const everyWords = (ms) => { const min = ms / 60_000; return min >= 1 ? `${Math.round(min)} minute${Math.round(min) === 1 ? '' : 's'}` : `${Math.round(ms / 1000)} seconds`; };

// The tickets of the three teams when none of them is free for this one, else null. A team has one ticket until that is
// merged into development and ready for qa; a ticket that kept its team goes back to it.
export function teamsTaken(tickets, id) {
  const own = tickets?.[id]; if (own && own.kept != null && own.stage !== 'dropped') return null;
  const has = [1, 2, 3].map((n) => Object.values(tickets ?? {}).find((t) => t.id !== id && (t.team === n || t.kept === n)) ?? null);
  return has.every(Boolean) ? has.map((t) => t.code) : null;
}

// What the company is doing with a ticket, in two or three words.
export function companyWords(t) {
  if (!t) return null;
  if (t.waiting?.door) return ['waits for you', 'var(--red)'];
  if (t.waiting?.jb) return ['you have it', 'var(--amber)'];
  if (t.stage === 'queued') return ['in the queue', 'var(--amber)'];
  if (t.stage === 'built') { const l = landWords(t); return l ? [l.short, `var(--${l.tone})`] : ['built', 'var(--green)']; }
  if (t.stage === 'dropped') return ['dropped', 'var(--dim)'];
  return [t.step ?? t.stage, 'var(--green)'];
}

const EYE = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill-rule="evenodd" d="M8 3.5c3.3 0 5.9 2.2 7 4.5-1.1 2.3-3.7 4.5-7 4.5S2.1 10.3 1 8c1.1-2.3 3.7-4.5 7-4.5zM8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"/></svg>';
// The tickets the bots have now, on top of the list. A press on one follows it: JB's view goes to the bot that works
// on it, and on to the next bot when the ticket goes on.
export function worksHtml(state, view, following) {
  const rows = inTheWorks(state, view, following); if (!rows.length) return '';
  const nameOf = (id) => `${esc(displayName(state.staff?.find((b) => b.id === id)))}${roleBadgeHtml(id)}`; // markup: the name and its role badge
  return `<div class="works"><h5>With the bots<span>${rows.length}</span></h5>${rows.map((w) => {
    const [words, tone, why] = w.state === 'between' ? betweenWords(w) : followWords(w.state); const on = following?.ticket === w.id;
    const line = w.state === 'working' ? `${nameOf(w.bot)} · ${esc(w.step ?? words)}` : w.state === 'between' && w.bot ? `${nameOf(w.bot)} · ${esc(words)}` : esc(words);
    return `<button type="button" class="fw${on ? ' on' : ''}" data-follow="${esc(w.id)}" aria-pressed="${on}" title="${esc(on ? `You follow ${w.code}. Press to stop and go back to the office.` : `Follow ${w.code}: see it through the eyes of the bot that works on it. Your view goes with it to the next bot.`)}">`
      + `<span class="code">${esc(w.code)}</span><span class="tt">${esc(w.title)}</span>`
      + `<span class="at ${tone}"${why ? ` title="${esc(why)}"` : ''}>${line}</span><span class="go">${EYE}${on ? 'Following' : 'Follow'}</span></button>`;
  }).join('')}</div>`;
}

const SEEN = 'office.seen-tickets';
function seenSet() { try { const v = JSON.parse(localStorage.getItem(SEEN) ?? 'null'); return Array.isArray(v) ? new Set(v) : null; } catch { return null; } }
function keep(set) { try { localStorage.setItem(SEEN, JSON.stringify([...set].slice(-2000))); } catch { /* the marks last for this visit only */ } }
// Which groups JB has folded, and which tickets he has opened to see their subtasks: kept in this browser, so the
// list looks after a reload as he left it.
const SHUT = 'office.tickets.folded'; const OPEN = 'office.tickets.opened';
function savedSet(name) { try { const v = JSON.parse(localStorage.getItem(name) ?? 'null'); return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []); } catch { return new Set(); } }
function saveSet(name, set) { try { localStorage.setItem(name, JSON.stringify([...set].slice(-500))); } catch { /* it lasts for this visit only */ } }

export function createTickets({ head, list, app }) {
  let seen = seenSet(); let busy = false; let said = ''; let saidAt = 0; let key = ''; const shut = savedSet(SHUT); const open = savedSet(OPEN);

  function row(t, kids, kid) {
    const code = codeOf(t.name); const mine = app.state?.tickets?.[t.id]; const says = companyWords(mine);
    const fresh = seen && !seen.has(t.id);
    return `<div class="tr${kid ? ' kid' : ''}${t.id === app.ticketId ? ' on' : ''}" data-t="${esc(t.id)}" tabindex="0" role="button" title="${esc(titleOf(t.name))}">`
      + `<span class="code">${esc(code || 'open')}</span>`
      + `<span class="tt${t.priority === 'high' || t.priority === 'urgent' ? ' hi' : ''}">${fresh ? '<span class="new">new</span>' : ''}${esc(titleOf(t.name))}</span>`
      + `<span class="end">${says ? `<em class="bot" style="color:${says[1]}">${esc(says[0])}</em>` : ''}${kids?.length ? `<button class="more" data-parent="${esc(t.id)}" aria-expanded="${open.has(t.id)}" aria-label="${kids.length} subtasks of ${esc(code || titleOf(t.name))}">${open.has(t.id) ? '−' : '+'}${kids.length}</button>` : ''}</span></div>`;
  }

  function group(g, single) {
    const statuses = [...new Set(g.tickets.map((t) => t.status))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    let html = single ? '' : `<div class="tg co"><h5><i style="background:var(--accent)"></i>${esc(g.name)}<span>${g.tickets.length}</span></h5></div>`;
    for (const status of statuses) {
      const rows = g.tickets.filter((t) => t.status === status); const ids = new Set(rows.map((t) => t.id)); const k = `${g.company}:${status}`;
      // a subtask folds under its parent when both are in this group
      const kids = new Map(); const tops = [];
      for (const t of rows) { if (t.parentId && ids.has(t.parentId)) kids.set(t.parentId, [...(kids.get(t.parentId) ?? []), t]); else tops.push(t); }
      html += `<div class="tg${shut.has(k) ? ' shut' : ''}" data-g="${esc(k)}"><h5 tabindex="0" role="button" aria-expanded="${!shut.has(k)}"><i style="background:${TONE[status] ?? '#a3a9c2'}"></i>${esc(status || 'no status')}<span>${rows.length}</span></h5><div class="rows">`;
      for (const t of tops) { const own = kids.get(t.id) ?? []; html += row(t, own, false); if (own.length && open.has(t.id)) html += own.map((c) => row(c, null, true)).join(''); }
      html += '</div></div>';
    }
    return html;
  }

  function render() {
    const tk = app.tickets; const side = sidebarFor(app.view, app.state?.offices, tk?.rows ?? [], app.state?.hand ?? []);
    if (tk?.rows && !seen) { seen = new Set(tk.rows.map((r) => r.id)); keep(seen); } // the first list JB ever sees has nothing new in it
    let h = ''; let body = '';
    if (side.kind === 'sessions') {
      h = `<h4>${esc(side.title)}<span class="n">${side.sessions.length}</span></h4><div class="src">No ClickUp list belongs to this office. These are the sessions you run here by hand.</div>`;
      body = side.sessions.length ? side.sessions.map((s) => `<div class="sess" data-hand="${s.pid}" tabindex="0" role="button"><i style="background:${s.working ? 'var(--green)' : 'var(--dim)'}"></i><span><b>${s.kind === 'codex' ? 'Codex' : 'Claude'}</b> ${s.working ? 'working' : 'idle'}</span><span class="cwd">${esc(String(s.cwd ?? '').split('/').slice(-2).join('/'))}</span></div>`).join('')
        : '<p class="none">No session runs here right now.</p>';
    } else {
      const n = side.groups.reduce((sum, g) => sum + g.tickets.length, 0);
      const age = tk?.at ? Math.floor((Date.now() - tk.at) / 60000) : null;
      said = keptSaid(said, saidAt, tk?.at);
      const src = busy ? 'Reading the list from ClickUp…' : said ? said : tk?.error ? `The last read failed: ${tk.error}` : tk?.at ? `ClickUp · read ${clock(tk.at)}${age >= 2 ? ` · ${age >= 120 ? `${Math.floor(age / 60)} h` : `${age} min`} ago` : ''}` : 'The list has not been read yet.';
      // One line as usual: the office, how many, when ClickUp was read, and the button with the time to the next read
      // in it. A line of words comes under it only when something is not as usual: a read on its way, a read that
      // failed, a list that was never read or is old. The count in the button is filled in every second by
      // drawNext(), and is not announced.
      const usual = !busy && !said && !tk?.error && Boolean(tk?.at) && !(age > 90); const counts = tk?.next != null && !busy;
      h = `<h4><span class="tt" title="${esc(side.title)}">${esc(side.title)}</span><span class="n">${n}</span>${usual ? `<span class="rd" title="${esc(src)}">read ${clock(tk.at)}</span>` : ''}<button data-refresh${busy ? ' disabled' : ''} title="Read the list from ClickUp now.${counts ? ` By itself it is read every ${esc(everyWords(tk.everyMs ?? 900_000))}: the count is the time to the next read, and Refresh starts it again.` : ''}">Refresh${counts ? '<b data-next aria-hidden="true"></b>' : ''}</button></h4>${
        usual ? `<span class="sr" role="status">${esc(src)}</span>` : `<div class="src${said || tk?.error || age > 90 ? ' stale' : ''}" role="status">${esc(src)}</div>`}`;
      body = side.groups.map((g) => group(g, side.groups.length === 1 && app.view.at !== 'campus' && app.view.at !== 'ceo')).join('') || `<p class="none">${tk?.at ? 'No ticket of yours is in this list.' : 'No tickets yet.'}</p>`;
    }
    h += worksHtml(app.state, app.view, app.follow);
    const next = h + body; if (next === key) return; key = next;
    const had = document.activeElement?.closest?.('#tix-list [data-t]')?.dataset.t; const hadFollow = document.activeElement?.closest?.('#tix-head [data-follow]')?.dataset.follow;
    head.innerHTML = h; list.innerHTML = body; drawNext();
    if (had) list.querySelector(`[data-t="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
    if (hadFollow) head.querySelector(`[data-follow="${CSS.escape(hadFollow)}"]`)?.focus({ preventScroll: true });
  }

  // The countdown to the next read, written without drawing the list again.
  function drawNext() { const el = head.querySelector('[data-next]'); if (!el) return; const words = nextShort(app.tickets?.next, Date.now()); if (el.textContent !== words) el.textContent = words; }
  setInterval(() => { if (!document.hidden) drawNext(); }, 1000);

  async function refresh() {
    if (busy) return; busy = true; said = ''; render();
    const r = await post('/api/tickets/refresh');
    busy = false; if (r.ok) app.setTickets(r.data); else { said = `The list was not read: ${r.why}`; saidAt = app.tickets?.at ?? 0; }
    render();
  }

  function act(e) {
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    const more = e.target.closest('[data-parent]');
    if (more) { if (e.type === 'keydown') return; const p = more.dataset.parent; if (!open.delete(p)) open.add(p); saveSet(OPEN, open); return render(); }
    if (e.target.closest('[data-refresh]')) { if (e.type === 'keydown') return; return refresh(); }
    const fw = e.target.closest('[data-follow]');
    if (fw) { if (e.type === 'keydown') return; return app.followTicket(fw.dataset.follow); } // a button: the keys press it by themselves
    const h5 = e.target.closest('.tg[data-g] h5');
    if (h5) { e.preventDefault(); const g = h5.parentElement.dataset.g; if (!shut.delete(g)) shut.add(g); saveSet(SHUT, shut); return render(); }
    const hand = e.target.closest('[data-hand]');
    if (hand) { e.preventDefault(); return app.select(`hand-${hand.dataset.hand}`); }
    const r = e.target.closest('.tr[data-t]');
    if (r) { e.preventDefault(); if (seen && !seen.has(r.dataset.t)) { seen.add(r.dataset.t); keep(seen); } app.openTicket(r.dataset.t); }
  }
  for (const el of [head, list]) { el.addEventListener('click', act); el.addEventListener('keydown', act); }

  return { render, refresh, redraw() { key = ''; render(); } };
}
