// The screen on JB's desk: what waits for him, in the order he should take it. No DOM in this file.

const TITLES = [[/^senior-|^dev-branch$|^qa-branch$/, 'Senior Software Engineer'], [/^junior-/, 'Junior Software Engineer'], [/^taqa-/, 'TA/QA'], [/^pr-checker$/, 'PR checker'], [/^listener$/, 'Ticket listener']];
export const titleOf = (botId) => TITLES.find(([re]) => re.test(String(botId ?? '')))?.[1] ?? null;

// What a bot that is on no team keeps, in two words: it sets the Development and the QA Claude apart from the seniors
// of the teams, who carry the same title. null for a bot of a team.
const DUTIES = { 'dev-branch': 'Development branch', 'qa-branch': 'QA branch', 'pr-checker': 'Pull requests', listener: 'ClickUp' };
export const dutyOf = (bot) => DUTIES[bot?.id] ?? null;
// The one name every list uses for a bot: its nickname, else its title.
export const displayName = (bot) => bot?.nickname || bot?.title || titleOf(bot?.id) || 'Bot';

// The badge a bot's name wears wherever the office writes it: its role in a word or two. `key` colours the badge.
const ROLES = [[/^senior-/, 'Senior', 'senior'], [/^junior-/, 'Junior', 'junior'], [/^taqa-/, 'TA/QA', 'taqa'], [/^dev-branch$/, 'Dev branch', 'branch'], [/^qa-branch$/, 'QA branch', 'branch'], [/^pr-checker$/, 'PR checker', 'pr'], [/^listener$/, 'Listener', 'listener']];
// bot: a bot of the staff, or its id. → { word, key } | null for what is no bot of the staff (JB, a session by hand).
export function roleOf(bot) { const id = String((typeof bot === 'string' ? bot : bot?.id) ?? ''); const hit = ROLES.find(([re]) => re.test(id)); return hit ? { word: hit[1], key: hit[2] } : null; }
// Whether a name already is the role in words ("Senior 1", "TA/QA", "Ticket listener"): a badge beside it would say it twice.
export const saysRole = (name, role) => Boolean(role) && String(name ?? '').toLowerCase().includes(role.word.toLowerCase());
// A bot's name where only plain words fit (a status line, a hover text, the screen on JB's desk): "Kevin (TA/QA)".
export function nameWithRole(bot, name = displayName(bot)) { const r = roleOf(bot); return r && !saysRole(name, r) ? `${name} (${r.word})` : name; }

// The name a bot wears over its head on the floor, where room is short and three seniors stand side by side:
// its nickname, else its job with its number.
const SHORT = [[/^senior-(\d+)$/, 'Senior $1'], [/^junior-(\d+)$/, 'Junior $1'], [/^taqa-(\d+)$/, 'TA/QA $1'], [/^dev-branch$/, 'Dev branch'], [/^qa-branch$/, 'QA branch'], [/^pr-checker$/, 'PR checker'], [/^listener$/, 'Listener']];
export function shortName(bot) {
  if (bot?.nickname) return bot.nickname;
  const id = String(bot?.id ?? ''); const hit = SHORT.find(([re]) => re.test(id));
  return hit ? id.replace(hit[0], hit[1]) : displayName(bot);
}

const ORDER = ['approve', 'ask', 'note'];
// An item JB decides with a button is an approval, one he answers in words is a question, the rest are notes.
export const kindOf = (item) => (!item.blocking ? 'note' : item.ask?.type === 'answer' ? 'ask' : Array.isArray(item.choices) && item.choices.length ? 'approve' : 'ask');
// How JB answers one item at his door. A fixed choice is a button; a bot's question gets a box. Two kinds take
// both, because the company gives JB's words to the bot: a plan or a double check the bots could not agree on
// (his decision goes to the Senior), and a step that failed (his words go along with the new try).
// → { help, box: null | { placeholder }, buttons: [{ label, choice?, send?, seen?, pri?, enter?, withText?, title? }] }
// An item with a card (`ask`) gives more: `word` (what is wanted of JB: his approval, his choice, his answer), `why`,
// and `options`: the ways to answer, each with what it does, the recommended one with the reason. Dropping the ticket
// is never one of them: it stands apart, as a small button.
const ASKS = { approve: 'Approve', choose: 'Choose', answer: 'Answer', room: 'Make room' };
export const wordsFor = (o) => (o.words === 'may' ? 'Optional: what to do differently. Enter sends it.' : `For "${o.label}": write what has to change. Enter sends it.`);
function cardWays(d) {
  const a = d.ask; const withText = Boolean(a.box);
  const all = Array.isArray(a.options) ? a.options.filter((o) => o && typeof o.label === 'string') : [];
  // An option that lives from his words ("Send it back") takes them alone: the others say that they do not. Of two such
  // options each opens the box under itself. words: 'may' is one that can go without them.
  const takers = all.filter((o) => o.words); const taker = takers.map((o) => o.label).join('" or "') || null;
  const options = all.filter((o) => o.label !== 'Drop it').map((o) => {
    const rec = o.label === a.recommended; const words = taker ? (o.words ? { words: o.words, enter: true } : { alone: taker }) : {};
    return { label: o.label, choice: o.label, means: o.means || '', recommended: rec, because: rec ? a.because || '' : '', withText: taker ? Boolean(o.words) : withText, ...(rec && d.kind === 'failed' ? { enter: true } : {}), ...words };
  });
  const drop = all.find((o) => o.label === 'Drop it');
  const enter = options.some((o) => o.enter);
  const box = a.box === 'answer' ? { placeholder: options.length ? 'Or say it in your own words. Enter sends.' : 'Your answer. Enter sends, Shift+Enter makes a new line.' }
    : a.box === 'note' ? { placeholder: taker ? wordsFor(takers[0]) : enter ? 'Optional: what to do differently. Enter tries again.' : 'Optional: a note for the bots. It goes with the button you press.' } : null;
  const buttons = [...(a.box === 'answer' ? [{ label: options.length ? 'Send my own words' : 'Send answer', send: true, ...(options.length ? {} : { pri: true }) }] : []),
    ...(drop ? [{ label: 'Drop the ticket', choice: 'Drop it', withText, title: drop.means || '' }] : [])];
  // The files of a solved card stand in its papers, each with how it was solved.
  const lines = Array.isArray(a.lines) ? a.lines.filter((l) => typeof l === 'string' && l) : []; const files = Array.isArray(a.files) ? a.files.filter((f) => typeof f === 'string') : [];
  return { word: ASKS[a.type] ?? 'Answer', why: lines.length ? '' : a.why || '', ...(lines.length ? { lines } : {}), ...(typeof a.run === 'string' && a.run ? { run: a.run, first: typeof a.first === 'string' ? a.first : '' } : {}), ...(files.length && d.kind !== 'solved' ? { files, filesTitle: { conflict: 'Files in conflict', 'merge-question': 'Files in conflict' }[d.kind] ?? 'Changed files', filesCount: Math.max(files.length, Number(a.count) || 0) } : {}), options, help: '', box, buttons };
}
// Where JB can ask about a card before he decides it (asks): in the box that is there, whose words go along with a button,
// or in one of its own when that box belongs to one button only. Enter sends in the box a "Send" stands under.
// → ways, with ask: { own: boolean, placeholder }
function askable(ways) {
  const taker = ways.options?.some((o) => o.words); const answers = ways.buttons.some((b) => b.send);
  if (ways.box && !taker && !answers) return { ...ways, options: ways.options?.map(({ enter, ...o }) => o), box: { placeholder: 'Ask about this, or write a note for the button you press. Enter sends it as a question.' }, ask: { own: false } };
  return { ...ways, ask: ways.box && !taker ? { own: false, second: true } : { own: true, placeholder: 'Ask about this. Enter sends.' } };
}
export function answerWays(d, { asks = false } = {}) {
  if (d?.blocking && d.ask) return asks ? askable(cardWays(d)) : cardWays(d);
  const choices = Array.isArray(d?.choices) ? d.choices : []; const has = (c) => choices.includes(c);
  const drop = has('Drop it') ? [{ label: 'Drop the ticket', choice: 'Drop it', title: 'The bots stop working on this ticket. Its branch stays on disk.' }] : [];
  if (d?.kind === 'deadlock') return {
    help: 'Your words go to the Senior, who changes the work to them. The TA/QA then checks it again.',
    box: { placeholder: 'Say how to go on: who is right, or what must change. Enter sends, Shift+Enter makes a new line.' },
    buttons: [{ label: 'Send my decision', send: true, pri: true }, ...(has('Try again') ? [{ label: 'Three more rounds', choice: 'Try again', withText: true, title: 'Without a decision of yours the Senior and the TA/QA go three more rounds on the same points.' }] : []), ...drop],
  };
  if (d?.kind === 'failed' && has('Try again')) return {
    help: 'What you write goes to the bot with the new try.',
    box: { placeholder: 'Optional: what the bot should do differently. Enter tries again.' },
    buttons: [{ label: 'Try again', choice: 'Try again', withText: true, pri: true, enter: true }, ...drop],
  };
  if (choices.length) return { help: '', box: null, buttons: choices.map((c, i) => ({ label: c, choice: c, ...(i === 0 ? { pri: true } : {}) })) };
  if (d?.blocking) return { help: '', box: { placeholder: 'Your answer. Enter sends, Shift+Enter makes a new line.' }, buttons: [{ label: 'Send answer', send: true, pri: true }] };
  return { help: '', box: null, buttons: [{ label: 'OK, seen', seen: true }] };
}
// The newest words a bot said on a ticket, from what /api/bot gives. What it said on another ticket says nothing about
// the item JB reads, so it is left out. An item of no ticket takes the words that belong to none.
// → { text, at } | null
export function lastSaid(data, ticket = null) {
  const ev = Array.isArray(data?.events) ? data.events : []; const on = (x) => (x?.ticket ?? null) === (ticket ?? null);
  for (let i = ev.length - 1; i >= 0; i -= 1) if (ev[i]?.kind === 'say' && on(ev[i]) && typeof ev[i].text === 'string' && ev[i].text.trim()) return { text: ev[i].text.trim(), at: Number(ev[i].at) || 0 };
  const say = on(data?.feed) && typeof data?.feed?.say === 'string' ? data.feed.say.trim() : '';
  return say ? { text: say, at: Number(data.feed.endedAt ?? data.feed.startedAt) || 0 } : null;
}
// Whose last words say what an item is about: the bot that raised it, and for work the bots could not agree on
// the Senior of that team too. → the bots of the staff, the asking one first.
export function sidesOf(d, state) {
  const staff = state?.staff ?? []; const out = []; const add = (b) => { if (b && !out.includes(b)) out.push(b); };
  add(staff.find((b) => b.id === d?.bot));
  if (d?.kind === 'deadlock') { const team = state?.tickets?.[d.ticket]?.team; if (team != null) add(staff.find((b) => b.team === team && /^senior-/.test(b.id))); }
  return out;
}
const oneLine = (text, max) => { const t = String(text ?? '').replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

// door: the items of /api/state. names: { botId: nickname }.
// → { lines: [{ id, kind, word, who, ticket, text }], more }. word: what is wanted of JB, as "Needs you" says it; null without a card.
export function ceoScreen(door, names = {}) {
  const open = (door ?? []).filter((d) => d && !d.answer).map((d) => ({ d, kind: kindOf(d) }))
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.d.raisedAt ?? 0) - (b.d.raisedAt ?? 0));
  const lines = open.slice(0, 6).map(({ d, kind }) => ({ id: d.id, kind, who: names?.[d.bot] ? nameWithRole(d.bot, names[d.bot]) : titleOf(d.bot) || 'Dispatcher', ticket: d.ticket ?? null, word: d.blocking && d.ask ? ASKS[d.ask.type] ?? 'Answer' : null, text: oneLine(d.ask?.need || d.question, 90) }));
  return { lines, more: Math.max(0, open.length - 6) };
}

// What was said on a card, for the page: each message with who said it, and the line under JB's last one while nobody has
// answered it. nameOf(botId) → the bot's name. → { messages: [{ mine, bot, text, at }], state: null | { word, bad } }
export function talkOf(d, nameOf = displayName) {
  const all = Array.isArray(d?.talk) ? d.talk.filter((m) => m && typeof m.text === 'string') : []; const last = all.filter((m) => m.from === 'JB').at(-1); const who = last?.by ? nameOf(last.by) : 'A bot';
  const state = !last || last.state === 'answered' || !last.state ? null : last.state === 'asked' ? { word: `${who} is answering…`, bad: false } : last.state === 'failed' ? { word: `${String(last.why || 'It could not be answered').replace(/[.\s]+$/, '')}. Send it again to try once more.`, bad: true } : { word: last.why ? `Not answered yet: ${last.why}.` : 'It goes to a bot now…', bad: false };
  return { messages: all.map((m) => ({ mine: m.from === 'JB', bot: m.from === 'JB' ? null : m.from, text: m.text, at: Number(m.at) || 0 })), state };
}
