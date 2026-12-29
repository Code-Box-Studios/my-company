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
export const kindOf = (item) => (!item.blocking ? 'note' : Array.isArray(item.choices) && item.choices.length ? 'approve' : 'ask');
const oneLine = (text, max) => { const t = String(text ?? '').replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };

// door: the items of /api/state. names: { botId: nickname }.
// → { lines: [{ id, kind, who, ticket, text }], more }
export function ceoScreen(door, names = {}) {
  const open = (door ?? []).filter((d) => d && !d.answer).map((d) => ({ d, kind: kindOf(d) }))
    .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.d.raisedAt ?? 0) - (b.d.raisedAt ?? 0));
  const lines = open.slice(0, 6).map(({ d, kind }) => ({ id: d.id, kind, who: names?.[d.bot] ? nameWithRole(d.bot, names[d.bot]) : titleOf(d.bot) || 'Dispatcher', ticket: d.ticket ?? null, text: oneLine(d.question, 90) }));
  return { lines, more: Math.max(0, open.length - 6) };
}
