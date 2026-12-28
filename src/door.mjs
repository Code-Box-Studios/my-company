// The CEO door: everything the bots need JB for. One list in the state; an item stays until JB answers it.
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';

// item = { ticket, bot, kind, key?, question, choices?, blocking }. Raising again for the same ticket, kind and key
// while the first is unanswered keeps the one item (with the newest words) and gives its id back.
export async function raise(store, item, now = Date.now()) {
  let id;
  await store.update((s) => {
    s.door ??= [];
    const same = s.door.find((d) => !d.answer && d.ticket === (item.ticket ?? null) && d.kind === item.kind && (d.key ?? null) === (item.key ?? null));
    if (same) { id = same.id; same.question = item.question; same.choices = item.choices ?? null; same.blocking = Boolean(item.blocking) || same.blocking; return; }
    id = `door-${crypto.randomUUID()}`;
    s.door.push({ id, ticket: item.ticket ?? null, bot: item.bot ?? null, kind: item.kind, ...(item.key ? { key: item.key } : {}), question: String(item.question ?? ''), choices: item.choices ?? null, blocking: Boolean(item.blocking), raisedAt: now, answer: null });
  });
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
export function open(state) {
  return (state?.door ?? []).map((d, i) => [d, i]).filter(([d]) => !d.answer)
    .sort(([a, i], [b, j]) => Number(b.blocking) - Number(a.blocking) || a.raisedAt - b.raisedAt || i - j).map(([d]) => d);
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
