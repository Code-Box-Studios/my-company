// What JB said about a ticket, for the brief of a bot: his answers at the door and his messages in the chat. Both
// are kept in the state for good, so a conversation that starts new, or another bot's, can be told all of it.
// Nothing here reads a file or changes the state.
import { actOf, saidOf, ACCEPT_WORK } from './asks.mjs';
import { bot as staffBot } from './staff.mjs';

const ON_A_VERSION = new Set(['deadlock', 'pictures']); // cards about one plan or one commit, also when an old one does not say which
const GOES_ON = new Set(['setup', 'status', 'taken-away', 'failed']); // their buttons only let the company go on: nothing about the work

// A question of a review or a check, from before a card said which plan or commit it is about.
const unbound = (item) => item?.kind === 'question' && ((item.ask?.options ?? []).some((o) => o?.label === ACCEPT_WORK) || (staffBot(item.bot)?.role === 'taqa' && (item.ask?.v ?? 0) < 3));

// Whether what JB said on a card counts for the plan and the commit that are there now.
function stillAbout(item, of, { planSha, head }) {
  if (of && 'plan' in of) return Boolean(of.plan) && of.plan === planSha;
  if (of && 'work' in of) return Boolean(of.work) && of.work === head;
  return !ON_A_VERSION.has(item?.kind) && !unbound(item);
}
const answeredOn = (state, ticketId) => (state?.door ?? []).filter((d) => d.ticket === ticketId && d.answer && !d.answer.gone && (d.answer.text || d.answer.choice));

// had: the ids this conversation has had already. skip: the item that stands in the brief as JB's present answer.
// attempt: the turn the brief is for; the messages it delivers stand elsewhere in it.
// → [{ id, at, from: 'door' | 'chat', to, question, choice, carried, text, now }], oldest first. carried: the company
//   did what the button says, so it is no order for a bot. now: false when it was about another plan or commit.
export function wordsFor(state, ticketId, { had = [], attempt = null, planSha = null, head = null, skip = null } = {}) {
  const items = answeredOn(state, ticketId); const known = new Set(items.map((d) => d.id)); const seen = new Set([...had, ...(skip ? [skip] : [])]);
  const door = items.filter((d) => d.answer.text || !GOES_ON.has(d.kind)).map((d) => ({
    id: d.id, at: d.answer.at ?? d.raisedAt ?? 0, from: 'door', to: d.bot ?? null, question: d.question ?? null, choice: d.answer.choice ?? null,
    carried: Boolean(d.answer.choice) && (d.kind !== 'question' || Boolean(actOf(d))), text: d.answer.text ?? null, now: stillAbout(d, d.ask?.of, { planSha, head }),
  }));
  const chat = (state?.chat ?? []).filter((m) => m.ticket === ticketId && ['sent', 'acked'].includes(m.state) && !(attempt && m.attempt === attempt) && !(m.answers && known.has(m.answers)))
    .map((m) => ({ id: m.id, at: m.at ?? 0, from: 'chat', to: m.to ?? m.role ?? null, question: null, choice: null, carried: false, text: m.text, now: true }));
  return [...door, ...chat].filter((w) => !seen.has(w.id)).sort((a, b) => a.at - b.at);
}

// Whether JB really wrote these words about a ticket, and they are about its screenshots: at the door, in the chat or in
// his instructions. Spaces and line ends do not count. → what he wrote, as the bot named it | null
const ABOUT_PICTURES = /screen\s?-?shots?|pictures?|photos?|images?/i;
export function saidOnPictures(state, ticketId, quote) {
  const flat = (x) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : ''); const words = flat(quote); if (words.length < 12 || !ABOUT_PICTURES.test(words)) return null;
  const his = [...answeredOn(state, ticketId).map((d) => d.answer.text), ...(state?.chat ?? []).filter((m) => m.ticket === ticketId && (m.from == null || m.from === 'jb')).map((m) => m.text), state?.tickets?.[ticketId]?.instructions?.text];
  return his.some((x) => flat(x).includes(words)) ? words : null;
}

// The answer a step goes on with, when it counts for what is there now. An answer saved before it named its item is
// found by its question and its words, and only when exactly one item fits.
// → { id, answer: { question, text } } | { id: null, answer: null }
export function answerFor(state, ticket, { planSha = null, head = null } = {}) {
  const none = { id: null, answer: null }; const a = ticket?.answer; if (!a?.text) return none;
  let { item: id, of } = a; let item = null;
  if (id) item = (state?.door ?? []).find((d) => d.id === id) ?? null;
  else {
    const fit = answeredOn(state, ticket.id).filter((d) => [a.question, `${ticket.code}: ${a.question}`].includes(d.question) && [saidOf(d.answer), d.answer.text].includes(a.text));
    if (fit.length !== 1) return none;
    [item] = fit; id = item.id; of = item.ask?.of;
  }
  return stillAbout(item, of, { planSha, head }) ? { id, answer: { question: a.question, text: a.text } } : none;
}
