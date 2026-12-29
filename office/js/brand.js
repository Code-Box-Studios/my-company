// The head card: whether the company is live, what JB tracks his time on, and how full the PC and the two
// subscriptions are. It is built as one string, so the card is written again only when what it shows differs.
// It is kept short: one line of counts, one line for Hubstaff, one row of gauges. What does not fit is in the
// title of each part, and a line of words appears only when something is not as usual.
import { esc } from './md.js';
import { usageRows } from './usage.js';
import { trackingLine } from './tracking.js';

const R = 15; const ROUND = 2 * Math.PI * R; // the ring of a gauge, in the units of its 36 by 36 drawing
const ring = (fill, words) => `<span class="ring"><svg viewBox="0 0 36 36" aria-hidden="true"><circle class="bg" cx="18" cy="18" r="${R}"/>${fill > 0 ? `<circle class="fg" cx="18" cy="18" r="${R}" stroke-dasharray="${(fill * ROUND).toFixed(1)} ${ROUND.toFixed(1)}"/>` : ''}</svg><b>${words}</b></span>`;

// One gauge: the share as a ring with its figure inside, the name under it, then the note in short. A subscription
// with no reading is a button that opens the panel which says what to do.
function gauge(u) {
  const body = `${ring(u.fill, u.pct == null ? (u.open ? '?' : '–') : `${u.pct}<small>%</small>`)}<span class="k">${esc(u.label)}</span><span class="n">${esc(u.short)}</span>`;
  if (u.open) return `<button type="button" class="g none" data-limits data-k="limits-${esc(u.key)}" title="${esc(`${u.label}: ${u.title || u.note}. Press to see what to do.`)}">${body}</button>`;
  const figure = u.pct == null ? u.note || 'no figure' : `${u.pct} percent used`;
  const tip = [`${u.label}: ${u.pct == null ? u.note || 'no figure' : `${u.pct}%`}`, u.pct == null ? '' : u.note, u.title].filter(Boolean).join(' · ');
  return `<div class="g ${u.tone}" role="img" aria-label="${esc([`${u.label}: ${figure}`, u.pct == null ? '' : u.note].filter(Boolean).join(', '))}" title="${esc(tip)}">${body}</div>`;
}

// What JB tracks his time on in Hubstaff, when this PC has it: one line. A task that is in the list opens its ticket.
function tracked(trk) {
  if (!trk) return '';
  const what = trk.code || trk.name ? `${trk.code ? `<span class="code">${esc(trk.code)}</span>` : ''}<span class="tt">${esc(trk.name)}</span>` : '';
  const tip = ['Hubstaff', trk.head.replace(/[.:]+$/, ''), `${trk.code} ${trk.name}`.trim(), trk.project, trk.today].filter(Boolean).join(' · ');
  const head = trk.tone === 'on' ? '<span class="sr">Tracking</span>' : `<span class="h">${trk.tone === 'off' ? 'stopped' : esc(trk.head)}</span>`;
  return `<div class="trk ${trk.tone}" title="${esc(tip)}"><i></i><span class="hb">Hubstaff</span>${head}${
    !what ? '<span class="tw"></span>' : trk.ticket ? `<button type="button" class="tw" data-ticket="${esc(trk.ticket)}" data-k="tracked" title="${esc(`${tip}. Press to open this ticket.`)}">${what}</button>` : `<span class="tw">${what}</span>`}${
    trk.today ? `<span class="td">${esc(trk.today)}</span>` : ''}</div>`;
}

// st = the state of the office. → the HTML of the head card.
export function brandHtml(st, { connected = true, limits = null, rows = [], now = Date.now() } = {}) {
  const working = st.staff.filter((b) => b.status === 'working').length; const needs = (st.door ?? []).filter((d) => d.blocking).length; const inWork = Object.values(st.tickets ?? {}).filter((t) => !['built', 'dropped'].includes(t.stage)).length;
  const setup = (st.setup ?? []).map((s) => `<div>${esc(s.what)}${s.fix ? `<code>${esc(s.fix)}</code>` : ''}</div>`).join('');
  // As usual the company is live, and one word says so. Anything else gets its sentence.
  const [word, tone, sentence] = !connected ? ['offline', 'off', 'The line to the office server dropped. It connects again by itself.'] : !st.ready ? ['starting', 'held', 'The company is starting…'] : st.paused ? ['paused', 'held', st.pausedWhy ? `Paused: ${st.pausedWhy}` : 'Paused: running turns finish, no new one starts.'] : ['live', 'on', ''];
  const use = usageRows(st.pc, limits, now); const room = Boolean(st.room?.ok);
  const dot = (colour) => `<i style="background:${colour}"></i>`;
  return `<div class="top"><div class="t">CEO JB · the office</div><span class="live ${tone}" title="${esc(sentence || 'Your company, live.')}">${word}</span></div>
    ${sentence ? `<div class="s">${esc(sentence)}</div>` : ''}
    <div class="stats"><span>${dot('var(--green)')}${working} working</span><span>${dot('var(--accent)')}${inWork} ticket${inWork === 1 ? '' : 's'}</span><span>${dot(needs ? 'var(--red)' : 'var(--dim)')}${needs} need${needs === 1 ? 's' : ''} you</span><span title="${room ? 'The PC has room for another bot team.' : esc(`The PC is full: ${(st.room?.why ?? []).join(', ')}. New work waits.`)}">${dot(room ? 'var(--green)' : 'var(--amber)')}${room ? 'PC free' : 'PC full'}</span></div>
    ${tracked(trackingLine(st.hubstaff, rows))}
    <div class="use" aria-label="Usage of the PC and of the two subscriptions">${use.map((u, i) => `${i && use[i - 1].group !== u.group ? '<i class="sep"></i>' : ''}${gauge(u)}`).join('')}</div>
    ${room ? '' : `<div class="pc">The PC is full: ${esc((st.room?.why ?? []).join(', '))}. New work waits.${(st.room?.why ?? []).length && (st.room.why).every((w) => /^load /.test(w)) ? ' Your chat with a bot does not.' : ' So does a chat with a bot.'}</div>`}
    ${setup ? `<div class="setup"><b>Not ready yet</b>${setup}</div>` : ''}`;
}
