// The CEO door: everything the bots need JB for. One list in the state; an item stays until JB answers it.
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { saidOf } from './asks.mjs';

// item = { ticket, bot, kind, key?, question, choices?, ask?, blocking }. ask: the card JB reads (src/asks.mjs). Raising again for the same ticket, kind and key
// while the first is unanswered keeps the one item (with the newest words) and gives its id back.
export async function raise(store, item, now = Date.now()) {
  let id; await store.update((s) => { id = raiseIn(s, item, now); }); return id;
}
// The same, inside an update of the state that changes something else with it.
export function raiseIn(s, item, now) {
  s.door ??= [];
  const same = s.door.find((d) => !d.answer && d.ticket === (item.ticket ?? null) && d.kind === item.kind && (d.key ?? null) === (item.key ?? null));
  if (same) { same.question = item.question; same.choices = item.choices ?? null; if (item.ask) same.ask = item.ask; else delete same.ask; same.blocking = Boolean(item.blocking) || same.blocking; return same.id; }
  const id = `door-${crypto.randomUUID()}`;
  s.door.push({ id, ticket: item.ticket ?? null, bot: item.bot ?? null, kind: item.kind, ...(item.key ? { key: item.key } : {}), question: String(item.question ?? ''), choices: item.choices ?? null, ...(item.ask ? { ask: item.ask } : {}), blocking: Boolean(item.blocking), raisedAt: now, answer: null });
  return id;
}

export async function answer(store, id, { text, choice } = {}, now = Date.now()) {
  let out;
  await store.update((s) => {
    const item = (s.door ?? []).find((d) => d.id === id);
    if (!item) throw new Error(`there is no item ${id} at the door`);
    if (item.answer) throw new Error('that item was already answered');
    if (choice != null && !(item.choices ?? []).includes(choice)) throw new Error(`"${choice}" is not one of the choices`);
    const said = typeof text === 'string' ? text.trim() : '';
    if (choice == null && !said) throw new Error('an answer needs a choice or some text');
    item.answer = { text: said || null, choice: choice ?? null, at: now };
    out = structuredClone(item);
  });
  return out;
}

// Unanswered items: the blocking ones first, then the oldest first.
// A bot's question that comes after words JB already gave the same bot on the same ticket carries them:
// after = { text, at }, the most recent such answer, whole. With it the page can show a second question as what it
// is, and not as the first one asked again. Only a question counts, answered in words or with one of its options: a
// note that was seen, or a failure JB answered, say nothing the next question follows from.
export function open(state) {
  const all = state?.door ?? [];
  const after = (d) => {
    if (d.kind !== 'question' || !d.bot || d.ticket == null) return null;
    let last = null;
    for (const x of all) if (x !== d && x.kind === 'question' && x.ticket === d.ticket && x.bot === d.bot && (x.answer?.text || x.answer?.choice) && x.answer.at <= d.raisedAt && (!last || x.answer.at > last.answer.at)) last = x;
    return last ? { text: saidOf(last.answer), at: last.answer.at } : null;
  };
  return all.map((d, i) => [d, i]).filter(([d]) => !d.answer)
    .sort(([a, i], [b, j]) => Number(b.blocking) - Number(a.blocking) || a.raisedAt - b.raisedAt || i - j)
    .map(([d]) => { const a = after(d); return a ? { ...d, after: a } : d; });
}

export const find = (state, id) => (state?.door ?? []).find((d) => d.id === id) ?? null;

// A desktop notification, once per item for as long as this Dispatcher runs. The words go in as arguments of the
// program, never through a shell.
const told = new Set();
export function notify(item, exec = execFile) {
  if (told.has(item.id)) return false;
  told.add(item.id);
  const title = `${item.blocking ? 'A bot is waiting for you' : 'A note from a bot'}${item.ticket ? ` (${item.ticket})` : ''}`;
  try { exec('notify-send', ['--app-name=my-company', '--', title, String(item.question ?? '').slice(0, 300)], () => {}); } catch { /* no desktop: the door itself still shows it */ }
  return true;
}
