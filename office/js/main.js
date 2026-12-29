// The office page: it reads the company from its own server, draws it, and sends JB's decisions back.
import { get, post, events } from './api.js';
import { esc } from './md.js';
import { ceoScreen, displayName, nameWithRole } from './ceo-screen.js';
import { botScreen } from './bot-screen.js';
import { limitRows } from './limits.js';
import { usageRows } from './usage.js';
import { trackingLine } from './tracking.js';
import { povState } from './pov.js';
import { followTarget, followWords } from './follow.js';
import { campus, standOf } from './campus.js';
import { createTickets } from './tickets.js';
import { createTicketDetail } from './ticket-detail.js';
import { createBotPanel } from './bot-panel.js';
import { createRoster } from './roster.js';
import { createDoor } from './door.js';
import { createMemory } from './memory.js';
import { createLimitsPanel } from './limits-panel.js';
import { createOffices } from './offices-dialog.js';
import { avatar } from './avatar.js';
import { createPick, chevron } from './pick.js';
import { shownOffices, hiddenCount, placeChoices, placeLabel } from './sidebar.js';

const $ = (id) => document.getElementById(id);
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const narrow = () => window.matchMedia('(max-width: 1150px)').matches;
// The focus is given without a jump of the page, and the control is brought on the screen where a bar or a list scrolls.
const focusOn = (el) => { if (!el) return; el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); };

// follow = { ticket, bot, state }: the ticket JB follows, the bot whose eyes he has for it, and how the ticket stands.
const app = { state: null, tickets: null, limits: null, view: { at: 'campus' }, selected: null, ticketId: null, follow: null };
let floor = null; let pov = { of: null }; let tab = 'tickets'; let connected = true; let limitsAt = 0; let lastFocus = null; let footKey = '';

const who = $('who'); const back = $('back');
const tickets = createTickets({ head: $('tix-head'), list: $('tix-list'), app });
const roster = createRoster({ head: $('tix-head'), list: $('tix-list'), app });
const memory = createMemory({ head: $('tix-head'), list: $('tix-list'), app });
const detail = createTicketDetail({ el: $('tdetail'), app });
const panel = createBotPanel({ el: who, app });
const door = createDoor({ el: $('door'), app });
const limitsPanel = createLimitsPanel({ app });
const offices = createOffices({ dialog: $('offices'), opener: $('place-btn'), app });
const TABS = { tickets, staff: roster, memory };

// ---------- the drawers of a narrow window ----------

// In a narrow window a closed drawer lies beside the screen. Its controls are taken out of the Tab order, and when
// a drawer closes with the focus in it, the focus goes back to the button that opens it.
const narrowQuery = window.matchMedia('(max-width: 1150px)');
function drawersReach() { for (const side of ['left', 'right']) $(side).inert = narrowQuery.matches && !document.body.classList.contains(`${side}-open`); }
function drawer(side, open) {
  const other = side === 'left' ? 'right' : 'left'; const lost = [side, other].find((s) => (s === side ? !open : open) && $(s).contains(document.activeElement));
  document.body.classList.toggle(`${side}-open`, open); if (open) document.body.classList.remove(`${other}-open`);
  drawersReach(); if (lost && narrowQuery.matches) focusOn($(`open-${open ? side : lost}`));
  $('open-left').setAttribute('aria-expanded', String(document.body.classList.contains('left-open'))); $('open-right').setAttribute('aria-expanded', String(document.body.classList.contains('right-open')));
}
narrowQuery.addEventListener('change', drawersReach); drawersReach();
$('open-left').addEventListener('click', () => drawer('left', !document.body.classList.contains('left-open')));
$('open-right').addEventListener('click', () => drawer('right', !document.body.classList.contains('right-open')));

// ---------- the width of the two sides ----------

// Each side has a grip on its inner edge. Dragged, or moved with the arrow keys, it sets the side's width; a double
// click gives the usual width back. The widths are kept in this browser.
const SIDES = { left: { v: '--lw', usual: 330, key: 'office.width.left' }, right: { v: '--rw', usual: 320, key: 'office.width.right' } };
const SIDE_MIN = 260; const VIEW_MIN = 420; // the least a side is, and the least that stays between the two
const widthOf = (side) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(SIDES[side].v)) || SIDES[side].usual;
function setWidth(side, px, keep = true) {
  const other = side === 'left' ? 'right' : 'left'; const most = Math.max(SIDE_MIN, Math.min(760, window.innerWidth - widthOf(other) - VIEW_MIN));
  const w = Math.round(Math.min(most, Math.max(SIDE_MIN, Number(px) || SIDES[side].usual)));
  document.documentElement.style.setProperty(SIDES[side].v, `${w}px`);
  const grip = document.querySelector(`.grip[data-side="${side}"]`); if (grip) { grip.setAttribute('aria-valuenow', String(w)); grip.setAttribute('aria-valuemin', String(SIDE_MIN)); grip.setAttribute('aria-valuemax', String(most)); grip.setAttribute('aria-valuetext', `${w} pixels wide`); }
  if (keep) { try { localStorage.setItem(SIDES[side].key, String(w)); } catch { /* the width lasts for this visit only */ } }
  return w;
}
for (const side of Object.keys(SIDES)) {
  let saved = null; try { saved = Number(localStorage.getItem(SIDES[side].key)) || null; } catch { saved = null; }
  setWidth(side, saved ?? SIDES[side].usual, false);
  const grip = document.querySelector(`.grip[data-side="${side}"]`); if (!grip) continue;
  const at = (e) => (side === 'left' ? e.clientX - 18 : window.innerWidth - e.clientX - 18); // the width that puts the edge under the pointer
  grip.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.preventDefault(); grip.setPointerCapture(e.pointerId); grip.classList.add('on'); document.body.classList.add('sizing'); });
  grip.addEventListener('pointermove', (e) => { if (grip.hasPointerCapture(e.pointerId)) setWidth(side, at(e)); });
  const drop = (e) => { if (grip.hasPointerCapture?.(e.pointerId)) grip.releasePointerCapture(e.pointerId); grip.classList.remove('on'); document.body.classList.remove('sizing'); };
  grip.addEventListener('pointerup', drop); grip.addEventListener('pointercancel', drop); grip.addEventListener('lostpointercapture', drop);
  grip.addEventListener('dblclick', () => setWidth(side, SIDES[side].usual));
  grip.addEventListener('keydown', (e) => {
    const wider = side === 'left' ? 'ArrowRight' : 'ArrowLeft'; const narrower = side === 'left' ? 'ArrowLeft' : 'ArrowRight'; const step = e.shiftKey ? 64 : 16;
    if (e.key === wider) setWidth(side, widthOf(side) + step); else if (e.key === narrower) setWidth(side, widthOf(side) - step); else if (e.key === 'Home') setWidth(side, SIDE_MIN); else if (e.key === 'End') setWidth(side, 760); else if (e.key === 'Enter') setWidth(side, SIDES[side].usual); else return;
    e.preventDefault();
  });
}
// A window made smaller keeps room for the view between the two sides.
window.addEventListener('resize', () => { for (const side of Object.keys(SIDES)) setWidth(side, widthOf(side), false); });

// ---------- the left side ----------

function renderTab() { for (const b of document.querySelectorAll('#tix .tabs button')) b.setAttribute('aria-pressed', String(b.dataset.tab === tab)); TABS[tab].render(); }
document.querySelector('#tix .tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (!b || b.dataset.tab === tab) return; tab = b.dataset.tab; TABS[tab].redraw(); renderTab(); });

let brandHtml = ''; // what the head card shows: it is written again only when it differs
function renderBrand() {
  const st = app.state; const el = $('brand');
  if (!st) { brandHtml = ''; el.innerHTML = `<div class="t">CEO JB · the office</div><div class="s">${connected ? 'Opening the office…' : 'The office server does not answer. Start it again and open its link.'}</div>`; return; }
  const working = st.staff.filter((b) => b.status === 'working').length; const needs = (st.door ?? []).filter((d) => d.blocking).length; const inWork = Object.values(st.tickets ?? {}).filter((t) => !['built', 'dropped'].includes(t.stage)).length;
  const setup = (st.setup ?? []).map((s) => `<div>${esc(s.what)}${s.fix ? `<code>${esc(s.fix)}</code>` : ''}</div>`).join('');
  // How busy the PC is, and how much of the two subscriptions is used. A subscription with no reading opens the
  // panel that says what to do.
  const use = usageRows(st.pc, app.limits, Date.now());
  const meter = (u, i) => `${i && use[i - 1].group !== u.group ? '<i class="sep"></i>' : ''}<div class="u ${u.tone}"${u.title ? ` title="${esc(u.title)}"` : ''}><span class="k">${esc(u.label)}</span>${u.open
    ? `<span class="none"><button type="button" class="lnk" data-limits data-k="limits-${esc(u.key)}">${esc(u.note)}</button></span>`
    : u.pct == null && u.group === 'pc' ? `<span class="none">${esc(u.note)}</span>`
    : `<span class="bar" role="img" aria-label="${esc(u.label)}: ${u.pct == null ? esc(u.note || 'no figure') : `${u.pct} percent used`}"><i style="width:${Math.round(u.fill * 100)}%"></i></span><span class="p">${u.pct == null ? '' : `${u.pct}%`}</span><span class="n" title="${esc(u.note)}">${esc(u.note)}</span>`}</div>`;
  // What JB tracks his time on in Hubstaff, when this PC has it. A task that is in the list opens its ticket.
  const trk = trackingLine(st.hubstaff, app.tickets?.rows);
  const what = trk && (trk.code || trk.name) ? `${trk.code ? `<span class="code">${esc(trk.code)}</span>` : ''}<span class="tt">${esc(trk.name)}</span>` : '';
  const tracked = !trk ? '' : `<div class="trk ${trk.tone}"><div class="th"><i></i><span class="hb">Hubstaff</span><span class="h">${esc(trk.head)}</span>${trk.today ? `<span class="td" title="Tracked today on this project">${esc(trk.today)}</span>` : ''}</div>${
    !what ? '' : trk.ticket ? `<button type="button" class="tw" data-ticket="${esc(trk.ticket)}" data-k="tracked" title="${esc(`${trk.code} ${trk.name}`.trim())}. Press to open this ticket.">${what}</button>` : `<div class="tw" title="${esc(`${trk.code} ${trk.name}`.trim())}">${what}</div>`}${
    trk.project ? `<div class="tp" title="${esc(trk.project)}">${esc(trk.project)}</div>` : ''}</div>`;
  const html = `<div class="t">CEO JB · the office</div>
    <div class="s">${!connected ? 'The line to the office server dropped. It connects again by itself.' : !st.ready ? 'The company is starting…' : st.paused ? 'Paused: running turns finish, no new one starts.' : 'Your company, live.'}</div>
    <div class="stats"><span><i style="background:var(--green)"></i>${working} working</span><span><i style="background:var(--accent)"></i>${inWork} ticket${inWork === 1 ? '' : 's'}</span><span><i style="background:${needs ? 'var(--red)' : 'var(--dim)'}"></i>${needs} need${needs === 1 ? 's' : ''} you</span></div>
    ${tracked}
    <div class="use" aria-label="Usage of the PC and of the two subscriptions">${use.map(meter).join('')}</div>
    <div class="pc">${st.room?.ok ? 'The PC has room for another bot team.' : `<span style="color:var(--amber)">The PC is full: ${esc((st.room?.why ?? []).join(', '))}. New work waits.</span>`}</div>
    ${setup ? `<div class="setup"><b>Not ready yet</b>${setup}</div>` : ''}`;
  if (html !== brandHtml) {
    // the focus stays on what it was on
    const had = el.contains(document.activeElement) ? document.activeElement.dataset.k : null;
    brandHtml = html; el.innerHTML = html;
    if (had) el.querySelector(`[data-k="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
  }
  const n = (st.door ?? []).length; $('open-right').textContent = n ? `Needs you (${n})` : 'Needs you';
  const p = $('pause'); const pk = String(Boolean(st.paused)); if (p.dataset.key !== pk) { p.dataset.key = pk; p.classList.toggle('on', st.paused); p.innerHTML = st.paused ? `${ICON.play}<span>Paused: resume</span>` : `${ICON.pause}<span>Pause</span>`; p.title = st.paused ? 'No new turn starts. Press to let the bots go on.' : 'Running turns finish, no new one starts.'; }
}

// ---------- the views bar ----------

// Small pictures for the bar, drawn here: nothing is fetched.
const svg = (d) => `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill-rule="evenodd" d="${d}"/></svg>`;
const ICON = {
  campus: svg('M1.5 2.5h5.5v4.5H1.5zM9 2.5h5.5v4.5H9zM1.5 9h5.5v4.5H1.5zM9 9h5.5v4.5H9z'),
  ceo: svg('M8 1.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM2 14.5c.4-3.4 2.9-5.5 6-5.5s5.6 2.1 6 5.5z'),
  company: svg('M2.5 14.5v-12h7v12zM10.5 14.5v-8h3v8zM4.5 4.5v1.5H6V4.5zM4.5 7.5V9H6V7.5zM4.5 10.5V12H6v-1.5zM7 4.5v1.5h1.5V4.5zM7 7.5V9h1.5V7.5zM7 10.5V12h1.5v-1.5z'),
  park: svg('M8 1.5c2.2 0 4 1.8 4 4 0 .5-.1 1-.3 1.4 1 .6 1.8 1.8 1.8 3.1 0 2-1.6 3.5-3.5 3.5H9v1.5H7V13.5H6C4.1 13.5 2.5 12 2.5 10c0-1.3.7-2.5 1.8-3.1C4.1 6.5 4 6 4 5.5c0-2.2 1.8-4 4-4z'),
  eye: svg('M8 3.5c3.3 0 5.9 2.2 7 4.5-1.1 2.3-3.7 4.5-7 4.5S2.1 10.3 1 8c1.1-2.3 3.7-4.5 7-4.5zM8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'),
  pause: svg('M4 2.5h3v11H4zM9 2.5h3v11H9z'),
  play: svg('M4.5 2.5l8.5 5.5-8.5 5.5z'),
};

// Who works where right now: the green count on a company and on a repo office.
function census(st) {
  const co = {}; const repo = {}; const add = (o, k) => { if (k) o[k] = (o[k] ?? 0) + 1; };
  for (const b of st?.staff ?? []) { if (b.status !== 'working') continue; const at = standOf(b, b.ticketId ? st.tickets?.[b.ticketId] : null, st.offices); add(co, at.company); add(repo, at.repo); }
  const shown = new Set((st?.offices?.companies ?? []).map((c) => c.id)); // a session in an office JB hid is not counted
  for (const h of st?.hand ?? []) if (h.working && shown.has(h.office)) { add(co, h.office); add(repo, h.repo); }
  return { co, repo };
}

let barAt = null; // the place the views bar was last scrolled to
// The offices are one button in the bar, however many there are: it says where JB is, and opens the list of every
// company with its repo offices under it. The last line of the list opens the dialog that adds, renames and removes.
const EDIT_OFFICES = 'edit';
const placeBtn = $('place-btn');
createPick({
  trigger: placeBtn, label: 'Offices',
  options: () => [...placeChoices(app.state?.offices, census(app.state)), { value: EDIT_OFFICES, label: `Add, rename, hide or remove an office…${hiddenCount(app.state?.allOffices) ? ` (${hiddenCount(app.state.allOffices)} hidden)` : ''}`, action: true }],
  value: () => (pov.of ? '' : placeLabel(app.view, app.state?.offices).value),
  onPick: (v) => (v === EDIT_OFFICES ? offices.open() : setView(JSON.parse(v))),
});
const pressedView = () => $('views').querySelector('.v[aria-pressed="true"]');
function renderViews() {
  const st = app.state; const cos = st?.offices?.companies ?? []; const v = app.view; const held = pov.of;
  const busy = census(st); const door = (st?.door ?? []).length; const needs = (st?.door ?? []).filter((d) => d.blocking).length;
  const eyes = !held ? null : held === 'ceo' ? 'your own eyes' : held === 'coderabbit' ? 'CodeRabbit' : held.startsWith('hand-') ? 'a session by hand' : nameWithRole(st?.staff?.find((b) => b.id === held));
  const fol = app.follow; const folCode = fol ? st?.tickets?.[fol.ticket]?.code ?? 'a ticket' : null;
  const key = JSON.stringify([cos.map((c) => [c.id, c.name, c.repos.map((r) => [r.id, r.name])]), v, eyes, busy, door, needs, fol, folCode]); const box = $('view-btns'); if (box.dataset.key === key) return; box.dataset.key = key;
  const had = document.activeElement?.closest?.('#view-btns button')?.dataset.v;
  const count = (n, words, cls = '') => { if (!n) return null; const c = document.createElement('span'); c.className = `ct ${cls}`; const num = document.createElement('span'); num.setAttribute('aria-hidden', 'true'); num.textContent = String(n); const sr = document.createElement('span'); sr.className = 'sr'; sr.textContent = `, ${n} ${words}`; c.append(num, sr); c.title = `${n} ${words}`; return c; };
  const btn = (label, view, { icon = '', cls = '', badge = null } = {}) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = `v ${cls}`; b.dataset.v = JSON.stringify(view);
    b.setAttribute('aria-pressed', String(!held && view.at === v.at && view.id === v.id));
    if (icon) b.insertAdjacentHTML('beforeend', icon);
    const l = document.createElement('span'); l.className = 'lb'; l.textContent = label; b.append(l); if (badge) b.append(badge);
    return b;
  };
  const all = [];
  if (eyes || fol) { const e = document.createElement('button'); e.type = 'button'; e.className = `v eye${fol ? ' fol' : ''}`; e.dataset.release = '1'; e.insertAdjacentHTML('beforeend', ICON.eye); const l = document.createElement('span'); l.className = 'lb';
    // following a ticket: its code, and whose eyes JB has for it now (or why he has none)
    l.textContent = fol ? `${folCode} · ${held && held === fol.bot ? `eyes of ${eyes}` : followWords(fol.state)[0]}` : held === 'ceo' ? 'Your own eyes' : `Eyes of ${eyes}`;
    if (fol) e.title = `You follow ${folCode}: the view goes to the bot that works on it. Press to stop.`; const x = document.createElement('span'); x.className = 'x'; x.setAttribute('aria-hidden', 'true'); x.textContent = '×'; const sr = document.createElement('span'); sr.className = 'sr'; sr.textContent = ', back to the office'; e.append(l, x, sr); all.push(e); }
  all.push(btn('Campus', { at: 'campus' }, { icon: ICON.campus }));
  all.push(btn('Park', { at: 'park' }, { icon: ICON.park }));
  all.push(btn('CEO room', { at: 'ceo' }, { icon: ICON.ceo, badge: count(door, needs ? 'wait for you' : 'notes for you', needs ? 'need' : 'note') }));
  box.replaceChildren(...all);
  // the office button: where JB is, and how many work there (in all the offices, when he is in none)
  const at = placeLabel(v, st?.offices); const n = at.in ? (v.at === 'company' ? busy.co[v.id] : busy.repo[v.id]) ?? 0 : Object.values(busy.co).reduce((a, b) => a + b, 0);
  const lb = document.createElement('span'); lb.className = 'lb';
  if (at.repo) { for (const [cls, text] of [['co', at.company], ['sl', '/'], ['rp', at.repo]]) { const s = document.createElement('span'); s.className = cls; s.textContent = text; lb.append(s); } } else lb.textContent = at.text;
  placeBtn.setAttribute('aria-pressed', String(at.in && !held)); placeBtn.dataset.v = at.value;
  placeBtn.replaceChildren(); placeBtn.insertAdjacentHTML('beforeend', ICON.company); placeBtn.append(lb, ...[count(n, at.in ? 'working here' : 'working in the offices')].filter(Boolean)); placeBtn.insertAdjacentHTML('beforeend', chevron);
  if (had) [...box.querySelectorAll('button')].find((b) => b.dataset.v === had)?.focus({ preventScroll: true });
  // On a narrow window the bar scrolls sideways. When JB goes to another place the bar follows him there. It does not
  // move otherwise: it stays where he scrolled it, and a control that has the focus stays on the screen.
  const here = pressedView(); const place = here?.dataset.v ?? null;
  if (narrow() && here && place !== barAt) here.scrollIntoView({ block: 'nearest', inline: 'center' });
  barAt = place;
}
function setView(v) {
  app.view = v; floor?.setView(v);
  if (pov.of || app.selected) release({ toView: true });
  renderViews(); TABS[tab].redraw(); TABS[tab].render();
}
$('view-btns').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.release) return release(); setView(JSON.parse(b.dataset.v)); });
$('pause').addEventListener('click', async () => { const r = await post('/api/pause', { paused: !app.state?.paused }); if (r.ok) refresh(); });

// ---------- the right side: who JB looks at ----------

const isBot = (id) => Boolean(app.state?.staff?.some((b) => b.id === id));
const closeBtn = '<button class="x" data-close aria-label="Close this panel and go back to the office">×</button>';

// The head every panel of the right side has: a portrait, a name, one line about it.
function whoHead(actor, name, role, status = null) {
  who.innerHTML = `<div class="bp-head"><span data-av></span><div class="id"><div class="nm"></div><div class="role"></div></div>${closeBtn}</div>`;
  who.querySelector('[data-av]').replaceWith(avatar(actor, 44)); who.querySelector('.nm').textContent = name; who.querySelector('.role').textContent = role;
  if (status) { const now = document.createElement('div'); now.className = 'bp-now'; now.style.margin = '0 0 4px'; now.innerHTML = `<div class="line"><span class="st ${status[1]}"></span><span class="what"></span></div>`; now.querySelector('.st').textContent = status[0]; now.querySelector('.what').textContent = status[2] ?? ''; who.append(now); }
}
const hint = (text) => { const p = document.createElement('p'); p.className = 'hint'; p.style.marginTop = '10px'; p.textContent = text; who.append(p); };

function renderWho() {
  const id = app.selected;
  if (isBot(id)) return panel.show(id);
  panel.hide();
  if (id === 'ceo' || id === 'limits') {
    const n = (app.state?.door ?? []).length;
    whoHead({ id: 'ceo' }, 'CEO JB', 'This is you. The screen on your desk lists what waits for you.', n ? [`${n} wait${n > 1 ? '' : 's'} for you`, 'need', 'the details and your answer are in "Needs you" above'] : ['Nothing waits for you', '', '']);
    limitsPanel.render(); who.append(limitsPanel.el); return;
  }
  if (id?.startsWith('hand-')) {
    const h = (app.state?.hand ?? []).find((x) => `hand-${x.pid}` === id);
    whoHead({ id, kind: h?.kind, pid: h?.pid }, `${h?.kind === 'codex' ? 'Codex' : 'Claude'} by hand`, 'A session you run yourself. The company shows it and never touches it.', [h?.working ? 'Working' : 'Idle', h?.working ? '' : 'idle', '']);
    who.insertAdjacentHTML('beforeend', '<h5>Folder</h5><div class="cmd"></div>'); who.querySelector('.cmd').textContent = h?.cwd ?? 'this session has ended'; return;
  }
  if (id === 'coderabbit') { whoHead({ id }, 'CodeRabbit', 'It reviews pull requests on GitHub.'); hint('The PR checker reads what CodeRabbit finds and hands it to TA/QA. That work starts in phase 4; until then the rabbit only keeps the PR checker company.'); return; }
  who.innerHTML = '<p class="hint">Click a bot, or yourself, to see the office from its eyes, with what it thinks, does and codes. The Staff tab on the left lists every bot.</p>';
}
who.addEventListener('click', (e) => { if (e.target.closest('[data-close]') && !isBot(app.selected)) select(null); });

// Give the view back: to the view from above that was there before, or to the view JB just chose.
function release({ toView = false } = {}) {
  pov = povState(pov, { type: toView ? 'view' : 'escape' }); floor?.setPov(null, { toView }); floor?.select(null);
  const followed = app.follow; app.follow = null;
  app.selected = null; back.hidden = true; $('right')?.classList.remove('desk'); renderWho(); door?.render(); renderViews(); if (tab === 'staff') roster.render(); if (followed && tab === 'tickets') tickets.redraw();
  // The focus goes back to where it was. If that place lies in a drawer that is closed now, it goes to the drawer's button.
  const f = lastFocus; lastFocus = null; const shut = f?.isConnected ? f.closest('[inert]') : null;
  if (shut) focusOn($(`open-${shut.id}`)); else if (f?.isConnected) focusOn(f); else if (document.activeElement === document.body || document.activeElement === back) focusOn(pressedView());
}

// following: the view goes to this bot because the ticket JB follows went to it. Then the ticket stays followed, and
// the focus stays where JB has it. Any other choice of a bot or a place ends the following.
function select(id, { following = false } = {}) {
  if (!id) return release();
  if (!following && app.follow) { app.follow = null; if (tab === 'tickets') tickets.redraw(); }
  if (id !== app.selected && !lastFocus) lastFocus = document.activeElement && document.activeElement !== document.body ? document.activeElement : null;
  app.selected = id; renderWho(); door?.render(); $('right')?.classList.toggle('desk', id === 'ceo'); if (tab === 'staff') roster.render();
  if (id === 'limits') { floor?.select(null); if (narrow()) drawer('right', true); return; }
  const stands = floor?.has(id);
  // On a narrow window a drawer would cover the view just taken, and "Back to the office" with it: both drawers
  // close first, so that the button is on the screen when it takes the focus. The panel opens from "Needs you".
  if (narrow()) { if (stands) { drawer('left', false); drawer('right', false); } else drawer('right', true); }
  if (stands) { const first = back.hidden; pov = povState(pov, { type: 'click', id }); floor.setPov(id); back.hidden = false; if (!following || first) back.focus({ preventScroll: true }); } else { floor?.select(null); }
  renderViews();
}

// ---------- following a ticket ----------

// A short line under the views bar, for what happened by itself: the ticket JB follows went on to another bot.
let saidTimer = null;
function said(text) { const el = $('said'); if (!el) return; el.textContent = text; el.hidden = !text; clearTimeout(saidTimer); if (text) saidTimer = setTimeout(() => { el.hidden = true; el.textContent = ''; }, 6000); }
// JB's view is with the bot that works on the ticket he follows. Called for every new state of the company.
function followStep(first = false) {
  const f = app.follow; if (!f) return;
  const st = app.state; const t = st?.tickets?.[f.ticket]; const at = followTarget(t, st?.staff, f.bot); const code = t?.code ?? f.code ?? 'The ticket';
  if (at.over) { app.follow = null; said(`${code} is ${followWords(at.state)[0]}. You no longer follow it.`); renderViews(); if (tab === 'tickets') tickets.redraw(); return; }
  const moved = Boolean(at.bot) && at.bot !== f.bot; const changed = moved || at.state !== f.state; f.state = at.state; f.code = code;
  if (at.bot && (moved || app.selected !== at.bot)) {
    const was = f.bot; f.bot = at.bot; const b = st.staff.find((x) => x.id === at.bot);
    if (was && moved) said(`${code} went on to ${nameWithRole(b)}${b?.step ? `: ${b.step}` : ''}. Your view went with it.`);
    select(at.bot, { following: true });
  } else if (first && !at.bot) said(`${code} is ${followWords(at.state)[0]}. Your view goes to the first bot that takes it.`);
  if (changed) { renderViews(); if (tab === 'tickets') tickets.redraw(); }
}
// Follow a ticket, or stop following the one that is followed.
function followTicket(id) {
  if (!id) return;
  if (app.follow?.ticket === id) { if (app.selected || pov.of) return release(); app.follow = null; renderViews(); if (tab === 'tickets') tickets.redraw(); return; }
  if (!app.state?.tickets?.[id]) return said('The bots do not have this ticket. Queue it first, then follow it.');
  if (app.ticketId) detail.close();
  app.follow = { ticket: id, bot: null, state: null, code: app.state.tickets[id].code }; said(''); followStep(true); renderViews(); if (tab === 'tickets') tickets.redraw();
}
back.addEventListener('click', () => release());

// ---------- tickets ----------

function openTicket(id) { if (narrow()) { drawer('left', false); drawer('right', false); } detail.open(id); }
app.select = select; app.openTicket = openTicket; app.followTicket = followTicket;
// JB's own desk: his eyes, his screen, and "Needs you" with everything open. On a narrow window the view stays as it
// is, because taking a view shuts the drawer he answers in.
app.toDesk = ({ following = false } = {}) => { if (!narrow() && app.selected !== 'ceo') select('ceo', { following }); };
// A bot that newly needs JB brings him to his desk with that item open. What already waited when the page opened
// brings him nowhere, and neither does anything while he writes or has a dialog open: then one line says who waits.
let doorKnown = null;
function needsYou(st) {
  const waiting = (st.door ?? []).filter((d) => d && d.blocking && !d.answer);
  if (!doorKnown) { doorKnown = new Set(waiting.map((d) => d.id)); return; }
  const fresh = waiting.filter((d) => !doorKnown.has(d.id)); for (const d of waiting) doorKnown.add(d.id);
  const d = fresh[0]; if (!d) return;
  const b = st.staff?.find((x) => x.id === d.bot); const code = st.tickets?.[d.ticket]?.code; const who = `${b ? nameWithRole(b) : 'The company'} needs you${code ? ` on ${code}` : ''}.`;
  const a = document.activeElement; const writing = Boolean(a && (/^(TEXTAREA|SELECT)$/.test(a.tagName) || (a.tagName === 'INPUT' && !/^(button|checkbox|radio|range)$/.test(a.type)) || a.isContentEditable));
  if (writing || document.querySelector('dialog[open]') || narrow()) return said(`${who} It is in "Needs you".`);
  door.open(d.id); app.toDesk({ following: Boolean(app.follow && app.follow.ticket === d.ticket) }); door.render();
  said(`${who} You are at your desk: the details and your answer are top right.`);
}
app.doingOf = (id) => floor?.doingOf(id) ?? null;
// What the panel read about a bot is also what is on that bot's own screen, for the view from its eyes.
app.onBotData = (id, data) => floor?.setBotScreen(id, data ? botScreen(data) : null);
app.ticketChanged = (id) => { app.ticketId = id; footKey = ''; if (tab === 'tickets') tickets.redraw(); };
app.setTickets = (t) => { app.tickets = t; if (tab === 'tickets') tickets.render(); if (app.state) renderBrand(); };
app.setLimits = (l, fresh) => { app.limits = l; if (fresh) limitsAt = Date.now(); drawLimits(); };
app.refresh = () => refresh(); app.loadTickets = () => loadTickets();

function drawLimits() { const rows = limitRows(app.limits, Date.now()); floor?.setLimits(rows); if (app.selected === 'ceo' || app.selected === 'limits') limitsPanel.render(); if (app.state) renderBrand(); }
$('brand').addEventListener('click', (e) => { if (e.target.closest('[data-limits]')) return select('limits'); const t = e.target.closest('[data-ticket]'); if (t) openTicket(t.dataset.ticket); });

// ---------- reading the server ----------

let stateBusy = false; let stateAgain = false; let soon = null;
async function refresh() {
  if (stateBusy) { stateAgain = true; return; } stateBusy = true;
  const r = await get('/api/state'); stateBusy = false;
  if (r.ok) { connected = true; apply(r.data); } else if (r.status === 0) { connected = false; renderBrand(); } else if (r.status === 403) { connected = true; brandHtml = ''; $('brand').innerHTML = '<div class="t">CEO JB · the office</div><div class="s">This tab has no key. Open the link the company printed when it started.</div>'; }
  if (stateAgain) { stateAgain = false; refresh(); }
}
const refreshSoon = () => { clearTimeout(soon); soon = setTimeout(refresh, 150); };

function apply(st) {
  // What JB hid is out of sight everywhere but in the Offices dialog, which lists every office.
  st.allOffices = st.offices; st.offices = shownOffices(st.offices);
  app.state = st;
  // an office that is gone gives its view back
  const cos = st.offices?.companies ?? [];
  if ((app.view.at === 'company' && !cos.some((c) => c.id === app.view.id)) || (app.view.at === 'repo' && !cos.some((c) => c.repos.some((r) => r.id === app.view.id)))) { app.view = { at: 'campus' }; floor?.setView(app.view); TABS[tab].redraw(); }
  const names = Object.fromEntries(st.staff.filter((b) => b.nickname).map((b) => [b.id, b.nickname]));
  const codes = Object.fromEntries(Object.values(st.tickets ?? {}).map((t) => [t.id, t.code]));
  if (floor) { floor.setState(st); floor.setCeoScreen(ceoScreen(st.door, names), codes); }
  followStep();
  if (app.selected?.startsWith('hand-') && !(st.hand ?? []).some((h) => `hand-${h.pid}` === app.selected)) release();
  renderBrand(); renderViews(); door.render(); TABS[tab].render(); offices.render(); needsYou(st);
  if (!isBot(app.selected)) { const k = JSON.stringify([app.selected, (st.door ?? []).length, st.hand]); if (who.dataset.key !== k) { who.dataset.key = k; renderWho(); } } else delete who.dataset.key;
  if (app.ticketId) { const k = JSON.stringify([st.tickets?.[app.ticketId], st.queue, st.room]); if (k !== footKey) { footKey = k; detail.render(); } }
}

async function loadTickets() { const r = await get('/api/tickets'); if (r.ok) { app.setTickets(r.data); if (app.ticketId) detail.render(); } }
async function loadLimits() { const r = await get('/api/limits'); if (r.ok) app.setLimits(r.data, true); }

events((e) => {
  if (e.type === 'tickets') return loadTickets();
  if (e.type === 'limits') return loadLimits();
  if ((e.type === 'turn' || e.type === 'edit' || e.type === 'turn-ended') && e.bot === panel.id()) panel.poke();
  if (e.type === 'turn' && e.event?.kind !== 'end') return; // the words of a turn change nothing on the floor
  refreshSoon();
}, (up) => { if (up !== connected) { connected = up; renderBrand(); } if (up) refreshSoon(); });

setInterval(() => { if (!document.hidden) refresh(); }, 3000);
setInterval(() => { if (!document.hidden) { loadTickets(); loadLimits(); } }, 60_000);
setInterval(() => { if (!document.hidden) drawLimits(); }, 15_000); // a figure leaves the board at its reset time with no new answer
document.addEventListener('visibilitychange', () => { if (!document.hidden) { refresh(); loadLimits(); loadTickets(); } });

// ---------- keys ----------

window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || $('offices').open) return;
  if (app.ticketId) return detail.close();
  if (narrow() && (document.body.classList.contains('left-open') || document.body.classList.contains('right-open'))) { drawer('left', false); drawer('right', false); return; }
  if (app.selected) release();
});

// ---------- the floor ----------

async function start() {
  renderBrand(); renderWho(); renderTab();
  try {
    const { createFloor } = await import('./floor.js');
    floor = createFloor({ stage: $('stage'), labels: $('labels'), reduced, onPick: (p) => { if (p.type === 'actor') select(p.id); else if (p.type === 'ceo-screen') select('ceo'); else if (p.type === 'limits') select('limits'); else if (p.type === 'gone' && app.selected === p.id) release(); } });
    floor.start();
  } catch (err) { console.error(err); $('fail').style.display = 'flex'; $('fail').style.pointerEvents = 'none'; }
  window.__office = { calls: () => floor?.calls() ?? 0, frames: () => floor?.frames() ?? 0, view: () => (pov.of ? { at: 'pov', id: pov.of } : app.view), limitsAt: () => limitsAt, plan: () => campus(app.state?.offices), flying: () => floor?.flying() ?? false, shown: (id) => floor?.shown(id) ?? null, placeOf: (id) => floor?.placeOf(id) ?? null, selected: () => app.selected, following: () => (app.follow ? { ...app.follow } : null), follow: (id) => followTicket(id), botScreenOn: () => floor?.botScreenOn() ?? false, typing: () => floor?.typing() ?? false, showOnBotScreen: (id, data) => floor?.setBotScreen(id, botScreen(data)) };
  await refresh(); loadTickets(); loadLimits();
}
start();
