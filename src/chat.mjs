// JB's words to his bots. A message is kept in the state from the moment he sends it until a bot has taken it, and
// is never dropped: it is written into a running turn, or starts a turn of its own, or waits and says why.
//
// A message in `state.chat`:
//   { id, to: botId|null, role, ticket: id|null, text, at, state: 'waiting'|'sent'|'acked'|'failed', attempt, tries }
// `role` is who on a ticket's team it is for. `to` is the bot: for a message about a ticket no team holds it is
// filled in when a team takes the ticket.
import crypto from 'node:crypto';
import { bot as staffBot, team, writable } from './staff.mjs';
import { STEPS } from './stages.mjs';
import { find, answer as answerDoor } from './door.mjs';

export const MAX_CHARS = 20000;
const TEAM_ROLES = ['senior', 'junior', 'taqa'];
const quote = (s) => (/^[A-Za-z0-9_/.:=@%+-]+$/.test(s) ? s : `'${String(s).replace(/'/g, `'\\''`)}'`);
const holderOf = (state, b) => (b?.team == null ? null : Object.values(state.tickets ?? {}).find((t) => t.team === b.team) ?? null);

// Who a message is for. Throws with the reason when it cannot be for anyone.
function target(state, { bot, ticket }) {
  if (!bot && !ticket) throw new Error('a message needs a bot or a ticket');
  let b = null; let t = null;
  if (bot) {
    b = staffBot(bot);
    if (!b) throw new Error(`there is no bot ${bot}`);
    // The Development and the QA Claude are written to like any other bot, at their seats. They are on no team, so
    // no ticket reaches them: that is refused below. The PR checker stays shut until its phase.
    if (!writable(b)) throw new Error(`${b.id} starts its work in phase ${b.phase}: it cannot be written to yet`);
  }
  if (ticket) {
    t = state.tickets?.[ticket];
    if (!t?.code) throw new Error('the company does not have that ticket: put it in the queue first');
    if (t.stage === 'dropped') throw new Error(`${t.code} was dropped`);
    if (b && !TEAM_ROLES.includes(b.role)) throw new Error(`${b.id} does not work on tickets`);
  }
  // A message about a ticket goes to that role on the team that holds the ticket, whichever team that is.
  const role = t ? (b?.role ?? 'senior') : (TEAM_ROLES.includes(b.role) ? b.role : null);
  if (t) b = t.team != null ? team(t.team)[role] : null;
  return { b, t, role };
}

function whyWaiting(state, ticketId) {
  const t = state.tickets?.[ticketId];
  if (!t) return 'the ticket is gone';
  if (t.turn) return `${t.turn.bot} is working on ${t.code}: the message is delivered when that turn ends`;
  if (t.waiting?.jb) return 'you have taken the ticket over: it is delivered when you give it back';
  if (t.waiting?.hold) return 'the ticket is on hold';
  if (t.waiting?.door) return 'the ticket waits for you at the door';
  if (t.team == null) return t.why ? `${t.code} has no team yet (${t.why})` : `${t.code} has no team yet: the next free team takes it`;
  if (t.pending?.why) return t.pending.why;
  return 'it is delivered before the next step';
}

async function deliver(d, store, id) {
  const read = () => (store.get().chat ?? []).find((m) => m.id === id);
  const m = read(); const state = store.get();
  const t = m.ticket ? state.tickets[m.ticket] : holderOf(state, staffBot(m.to));
  const b = t?.team != null && m.role ? team(t.team)[m.role] : (m.to ? staffBot(m.to) : null);

  // The bot is in a turn right now. Claude takes the words while it works; Codex gets them when its turn ends.
  const now = b ? d.working(b.id) : null;
  if (now && (m.ticket == null || now.ticket === m.ticket)) {
    if (await d.inject(b.id, id)) return { how: 'now' };
    if (d.working(b.id)) return { how: 'queued', why: `${b.id} is working: it gets the message when its turn ends` };
  }
  if (t) {
    if (t.team == null && t.stage === 'built') await d.bringBack(t.id);
    await d.nudge(t.id);
    return read().state === 'waiting' ? { how: 'queued', why: whyWaiting(store.get(), t.id) } : { how: 'started' };
  }
  const r = await d.seat(b.id);
  return read().state === 'waiting' ? { how: 'queued', why: r?.why ?? `${b.id} takes it when it is free` } : { how: 'started' };
}

// → { id, how: 'now'|'started'|'queued'|'answered', why? }. Rejects when the message cannot be for anyone.
export async function say(d, store, { bot = null, ticket = null, text } = {}, now = Date.now) {
  const words = typeof text === 'string' ? text.trim() : '';
  if (!words) throw new Error('a message needs some text');
  if (words.length > MAX_CHARS) throw new Error(`a message can be at most ${MAX_CHARS} characters`);
  const { b, t, role } = target(store.get(), { bot, ticket });
  const id = `msg-${crypto.randomUUID()}`;
  const message = { id, to: b?.id ?? null, role, ticket: t?.id ?? null, text: words, at: now(), state: 'waiting', attempt: null, tries: 0 };

  // A bot that waits at the door with a question is answered by writing to it: that is the same thing.
  const held = t ?? holderOf(store.get(), b);
  const item = held?.waiting?.door && !held.waiting.hold && !held.waiting.jb ? find(store.get(), held.waiting.door) : null;
  if (item && !item.answer && item.kind === 'question' && b && item.bot === b.id) {
    await answerDoor(store, item.id, { text: words }, now());
    await store.update((st) => { st.chat = [...(st.chat ?? []), { ...message, ticket: held.id, state: 'acked', answers: item.id }]; });
    await d.nudge(held.id);
    return { id, how: 'answered', door: item.id };
  }

  await store.update((st) => { st.chat = [...(st.chat ?? []), message]; });
  return { id, ...(await deliver(d, store, id)) };
}

// Stops what the bot is doing so that JB's waiting messages reach it at once. What it was doing starts again after.
export async function interrupt(d, store, botId) {
  if (!staffBot(botId)) throw new Error(`there is no bot ${botId}`);
  return d.stopBot(botId);
}

// JB takes a ticket into his own terminal. → { command, bot, session }: the line that opens the bot's conversation.
export async function takeOver(d, store, ticketId, botId = null) {
  const t = store.get().tickets?.[ticketId];
  if (!t?.code || t.team == null) throw new Error('no team is working on that ticket');
  // The bot whose turn runs now, else the bot of the ticket's step.
  const b = botId ? staffBot(botId) : team(t.team)[t.turn?.role ?? STEPS[t.step]?.bot ?? 'senior'];
  if (!b || b.team !== t.team) throw new Error(`${botId} is not on the team that holds ${t.code}`);
  const r = await d.takeOver(ticketId);
  if (!r.ok) throw new Error(r.why);
  const now = store.get().tickets[ticketId]; const session = now.sessions?.[b.role]?.id ?? null;
  const cd = `cd ${quote(now.worktree)}`;
  // The TA/QA's conversations are kept in the company's own Codex home, so the command has to name it.
  const command = b.engine === 'codex'
    ? `${cd} && CODEX_HOME=${quote(d.codexHome)} codex${session ? ` resume ${quote(session)}` : ''}`
    : `${cd} && claude${session ? ` --resume ${quote(session)}` : ''}`;
  return { command, bot: b.id, session };
}

// JB is done. Changes he left are committed by the Dispatcher and the ticket goes on from where its facts put it.
export async function giveBack(d, store, ticketId) {
  const r = await d.giveBack(ticketId);
  if (!r.ok) throw new Error(r.why);
  return r;
}

// The conversation with one bot, oldest first: JB's messages to it, on any ticket or at its seat.
export function conversation(state, botId) {
  return (state.chat ?? []).filter((m) => m.to === botId).sort((a, b) => a.at - b.at);
}
