// What JB said about a ticket, for the brief of a bot: his answers at the door and his messages in the chat. Both
// are kept in the state for good, so a conversation that starts new, or another bot's, can be told all of it.
// Nothing here reads a file or changes the state.
import { actOf, saidOf } from './asks.mjs';

const ON_A_VERSION = new Set(['deadlock', 'pictures']); // cards about one plan or one commit, also when an old one does not say which
const GOES_ON = new Set(['setup', 'status', 'taken-away', 'failed']); // their buttons only let the company go on: nothing about the work

// Whether what JB said on a card counts for the plan and the commit that are there now.
function stillAbout(kind, of, { planSha, head }) {
  if (of && 'plan' in of) return Boolean(of.plan) && of.plan === planSha;
  if (of && 'work' in of) return Boolean(of.work) && of.work === head;
  return !ON_A_VERSION.has(kind);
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
    carried: Boolean(d.answer.choice) && (d.kind !== 'question' || Boolean(actOf(d))), text: d.answer.text ?? null, now: stillAbout(d.kind, d.ask?.of, { planSha, head }),
  }));
  const chat = (state?.chat ?? []).filter((m) => m.ticket === ticketId && ['sent', 'acked'].includes(m.state) && !(attempt && m.attempt === attempt) && !(m.answers && known.has(m.answers)))
    .map((m) => ({ id: m.id, at: m.at ?? 0, from: 'chat', to: m.to ?? m.role ?? null, question: null, choice: null, carried: false, text: m.text, now: true }));
  return [...door, ...chat].filter((w) => !seen.has(w.id)).sort((a, b) => a.at - b.at);
}

// The answer a step goes on with, when it counts for what is there now. An answer saved before it named its item is
// found by its question and its words, and only when exactly one item fits.
// → { id, answer: { question, text } } | { id: null, answer: null }
export function answerFor(state, ticket, { planSha = null, head = null } = {}) {
  const none = { id: null, answer: null }; const a = ticket?.answer; if (!a?.text) return none;
  let { item: id, of } = a; let kind = null;
  if (id) kind = (state?.door ?? []).find((d) => d.id === id)?.kind ?? null;
  else {
    const fit = answeredOn(state, ticket.id).filter((d) => [a.question, `${ticket.code}: ${a.question}`].includes(d.question) && [saidOf(d.answer), d.answer.text].includes(a.text));
    if (fit.length !== 1) return none;
    id = fit[0].id; kind = fit[0].kind; of = fit[0].ask?.of;
  }
  return stillAbout(kind, of, { planSha, head }) ? { id, answer: { question: a.question, text: a.text } } : none;
}
