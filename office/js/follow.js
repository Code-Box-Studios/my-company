// Following a ticket: JB looks through the eyes of whichever bot works on it now, and goes with the ticket when it
// goes on to the next bot. No DOM in this file.

import { nameWithRole } from './ceo-screen.js';
import { nextBot, doesOf, heldBack } from './waits.js';

const OVER = new Set(['built', 'dropped']);
// The bots of a built ticket are done with it. It goes on while the company looks whether it fits development, and while
// its conflicts are solved: then one more bot has it. Once it is merged its Senior writes what QA needs and the company sends it.
const SOLVER = 'dev-branch'; const solving = (t) => t?.stage === 'built' && t.land?.state === 'solve'; const looking = (t) => t?.stage === 'built' && t.land?.state === 'look'; const handing = (t) => t?.stage === 'built' && t.land?.state === 'done' && Boolean(t.qa) && !['done', 'mine'].includes(t.qa.state); const over = (t) => OVER.has(t.stage) && !solving(t) && !looking(t) && !handing(t);
const writer = (t, staff) => (staff ?? []).find((b) => b.role === 'senior' && b.status === 'working' && b.step === 'write' && b.ticketId === t.id) ?? null;
const HANDING = { read: 'the company looks at what QA needs', write: 'its Senior writes the pull request and the QA brief', open: 'the company opens the pull request', post: 'the company posts the QA brief', move: 'the company moves it to ready for qa' };

// ticket = what /api/state gives for it (nothing, when the company has it no longer); staff = the staff of that
// state; last = the bot whose eyes JB has for this ticket now, or null.
// → { bot, state, over }
// bot: whose eyes to take. null: no bot has the ticket yet, so the view stays where it is.
// state: 'working' (that bot works on it now), 'door' (it waits for JB), 'jb' (JB has taken it), 'between' (its team
// has it and nobody works on it this moment), 'queue' (no team has it yet), 'built', 'dropped', 'gone'.
// over: there is nothing to follow any more.
export function followTarget(ticket, staff, last = null) {
  if (!ticket) return { bot: last, state: 'gone', over: true };
  if (over(ticket)) return { bot: last, state: ticket.stage, over: true };
  if (solving(ticket)) return { bot: SOLVER, state: (staff ?? []).some((b) => b.id === SOLVER && b.status === 'working' && b.ticketId === ticket.id) ? 'working' : 'between', over: false };
  if (looking(ticket)) return { bot: last, state: 'between', over: false };
  if (handing(ticket)) { const b = writer(ticket, staff); return b ? { bot: b.id, state: 'working', over: false } : { bot: last, state: ticket.qa.card ? 'door' : 'between', over: false }; }
  const team = (staff ?? []).filter((b) => b.ticketId === ticket.id);
  const workers = team.filter((b) => b.status === 'working');
  const worker = workers.find((b) => b.id === ticket.turn?.bot) ?? workers[0] ?? null;
  if (worker) return { bot: worker.id, state: 'working', over: false };
  // Nobody works on it this moment: JB stays with the bot he was with, as long as that bot's team still has it.
  const of = (id) => (id && team.some((b) => b.id === id) ? id : null);
  const bot = of(last) ?? of(ticket.turn?.bot) ?? team[0]?.id ?? null;
  const state = ticket.waiting?.jb ? 'jb' : ticket.waiting?.door || ticket.waiting?.hold ? 'door' : team.length ? 'between' : 'queue';
  return { bot, state, over: false };
}

// An item of the followed ticket brought JB to his desk. While it waits for his answer and he is still at the desk,
// his view stays there; it goes back to the ticket's bot when the item is answered or gone.
export const deskHolds = (selected, itemId, door) => selected === 'ceo' && Boolean(itemId) && (door ?? []).some((d) => d?.id === itemId && !d.answer);

// What a state is called where JB reads it: a few words, and the tone of its dot.
const WORDS = { working: ['works on it', 'green'], door: ['waits for you', 'red'], jb: ['you have it', 'amber'], between: ['waits for its next turn', 'dim'], queue: ['in the queue', 'amber'], built: ['built', 'green'], dropped: ['dropped', 'dim'], gone: ['no longer with the bots', 'dim'] };
export const followWords = (state) => WORDS[state] ?? [String(state ?? ''), 'dim'];

const nextWords = (t, staff) => { if (handing(t)) return HANDING[t.qa.state] ?? ''; if (looking(t)) return 'the company looks whether it fits development'; if (solving(t)) return t.land.solve?.checking ? 'the company checks the solved files' : `${nameWithRole(staff?.find((x) => x.id === SOLVER) ?? { id: SOLVER })} ${doesOf('solve')}`; const b = nextBot(t, staff); return b ? `${nameWithRole(b)} ${doesOf(t.step)}` : ''; };
const RANK = { working: 0, door: 1, jb: 2, between: 3, queue: 4 };
// The tickets the bots have now, for the list JB follows from: the ones being worked on first, then the ones that
// wait for him, then the rest; the queue keeps its order. A view of one office shows the tickets of that office.
// state = /api/state; view = { at, id? }; following = { ticket, bot } | null
// → [{ id, code, title, step, bot, state, wait, next, held }]
// next: who takes the next turn and what it does ("Kevin (TA/QA) checks the plan"), or ''. held: what holds it back.
// wait: for a ticket whose next turn has not started, what holds it ({ what, why }), or null when nothing does and
// the turn starts in a moment.
export function inTheWorks(state, view = null, following = null) {
  const queue = state?.queue ?? []; const place = (id) => { const i = queue.indexOf(id); return i < 0 ? queue.length : i; };
  return Object.values(state?.tickets ?? {})
    .filter((t) => t?.id && !over(t))
    .filter((t) => (view?.at === 'company' ? t.office?.company === view.id : view?.at === 'repo' ? t.office?.repo === view.id : true))
    .map((t) => { const at = followTarget(t, state.staff, following?.ticket === t.id ? following.bot : null); return { id: t.id, code: t.code, title: t.title ?? '', step: at.state === 'working' ? (state.staff.find((b) => b.id === at.bot)?.step ?? t.turn?.step ?? t.step ?? null) : t.step ?? null, bot: at.bot, state: at.state, wait: at.state === 'between' && handing(t) ? (t.qa.why ? { what: 'the way to QA', why: t.qa.why } : null) : at.state === 'between' && (solving(t) || looking(t)) ? (t.land.why ? { what: 'the merge', why: t.land.why } : null) : at.state === 'between' && t.pending?.why ? { what: String(t.pending.what ?? 'the next turn'), why: String(t.pending.why) } : null, ...(at.state === 'between' ? { next: nextWords(t, state.staff), held: heldBack(t, state) } : { next: '', held: '' }) }; })
    .sort((a, b) => (RANK[a.state] ?? 9) - (RANK[b.state] ?? 9) || place(a.id) - place(b.id) || String(a.code).localeCompare(String(b.code)));
}

// The words for a ticket whose next turn has not started. → [words, tone, title]
// A turn is one run of a bot for one step. Between two of them the ticket is with its team and nobody works on it:
// for a moment, or for as long as the PC has no room for the next run.
export function betweenWords(w) {
  const next = w?.next ? `Next: ${w.next}. ` : '';
  if (w?.held && !w.wait) return ['waits: paused', 'amber', `${next}${w.held}`];
  if (w?.wait) return [`waits: ${w.wait.why}`, 'amber', `${next}${w.held}`];
  return [w?.next ? `next: ${w.next}` : w?.step ? `next: ${w.step}` : 'waits for its next turn', 'dim', `${next}The last turn has ended. The next one starts in a moment.`];
}
