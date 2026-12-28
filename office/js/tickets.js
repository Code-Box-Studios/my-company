// The left side: JB's tickets for the view he is in, or the sessions he runs by hand where no ClickUp list is.
import { post } from './api.js';
import { esc } from './md.js';
import { sidebarFor } from './sidebar.js';

const CODE = /\[([A-Z][A-Z0-9]*-\d+(?:-[A-Z0-9]+)*)\]/;
export const codeOf = (name) => CODE.exec(String(name ?? ''))?.[1] ?? '';
export const titleOf = (name) => String(name ?? '').replace(/^(\s*\[[^\]]*\])+\s*/, '').trim() || String(name ?? '');

// The order JB works in: what is being worked on, what came back, what is new, what waits for others.
const ORDER = ['in progress', 'qa failed', 'to do', 'open', 'dev review', 'ready for qa', 'approved', 'deployed on qa'];
const TONE = { 'in progress': '#7aa2ff', 'qa failed': '#ff5d5d', 'to do': '#a3a9c2', open: '#a3a9c2', 'dev review': '#ffb84d', 'ready for qa': '#4fd69c', approved: '#4fd69c', 'deployed on qa': '#8e6ad8' };
const rank = (s) => { const i = ORDER.indexOf(s); return i < 0 ? ORDER.length : i; };
const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);

// What the company is doing with a ticket, in two or three words.
export function companyWords(t) {
  if (!t) return null;
  if (t.waiting?.door) return ['waits for you', 'var(--red)'];
  if (t.waiting?.jb) return ['you have it', 'var(--amber)'];
  if (t.stage === 'queued') return ['in the queue', 'var(--amber)'];
  if (t.stage === 'built') return ['built', 'var(--green)'];
  if (t.stage === 'dropped') return ['dropped', 'var(--dim)'];
  return [t.step ?? t.stage, 'var(--green)'];
}

const SEEN = 'office.seen-tickets';
function seenSet() { try { const v = JSON.parse(localStorage.getItem(SEEN) ?? 'null'); return Array.isArray(v) ? new Set(v) : null; } catch { return null; } }
function keep(set) { try { localStorage.setItem(SEEN, JSON.stringify([...set].slice(-2000))); } catch { /* the marks last for this visit only */ } }

export function createTickets({ head, list, app }) {
  let seen = seenSet(); let busy = false; let said = ''; let key = ''; const shut = new Set(); const open = new Set();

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
      const src = busy ? 'Reading the list from ClickUp…' : said ? said : tk?.error ? `The last read failed: ${tk.error}` : tk?.at ? `ClickUp · read ${clock(tk.at)}${age >= 2 ? ` · ${age >= 120 ? `${Math.floor(age / 60)} h` : `${age} min`} ago` : ''}` : 'The list has not been read yet.';
      h = `<h4>${esc(side.title)}<span class="n">${n}</span><button data-refresh${busy ? ' disabled' : ''}>Refresh</button></h4><div class="src${said || tk?.error || age > 90 ? ' stale' : ''}" role="status">${esc(src)}</div>`;
      body = side.groups.map((g) => group(g, side.groups.length === 1 && app.view.at !== 'campus' && app.view.at !== 'ceo')).join('') || `<p class="none">${tk?.at ? 'No ticket of yours is in this list.' : 'No tickets yet.'}</p>`;
    }
    const next = h + body; if (next === key) return; key = next;
    const had = document.activeElement?.closest?.('#tix-list [data-t]')?.dataset.t;
    head.innerHTML = h; list.innerHTML = body;
    if (had) list.querySelector(`[data-t="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
  }

  async function refresh() {
    if (busy) return; busy = true; said = ''; render();
    const r = await post('/api/tickets/refresh');
    busy = false; if (r.ok) app.setTickets(r.data); else said = `The list was not read: ${r.why}`;
    render();
  }

  function act(e) {
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    const more = e.target.closest('[data-parent]');
    if (more) { if (e.type === 'keydown') return; const p = more.dataset.parent; if (!open.delete(p)) open.add(p); return render(); }
    if (e.target.closest('[data-refresh]')) { if (e.type === 'keydown') return; return refresh(); }
    const h5 = e.target.closest('.tg[data-g] h5');
    if (h5) { e.preventDefault(); const g = h5.parentElement.dataset.g; if (!shut.delete(g)) shut.add(g); return render(); }
    const hand = e.target.closest('[data-hand]');
    if (hand) { e.preventDefault(); return app.select(`hand-${hand.dataset.hand}`); }
    const r = e.target.closest('.tr[data-t]');
    if (r) { e.preventDefault(); if (seen && !seen.has(r.dataset.t)) { seen.add(r.dataset.t); keep(seen); } app.openTicket(r.dataset.t); }
  }
  for (const el of [head, list]) { el.addEventListener('click', act); el.addEventListener('keydown', act); }

  return { render, refresh, redraw() { key = ''; render(); } };
}
