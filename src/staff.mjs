// The fixed staff. A session is a bot: thirteen of them, Browns Office only.
const seat = (id, role, engine, teamNo, title, phase = 1) => ({ id, role, engine, team: teamNo, title, phase });

export const STAFF = [
  ...[1, 2, 3].map((n) => seat(`senior-${n}`, 'senior', 'claude', n, 'Senior Software Engineer')),
  ...[1, 2, 3].map((n) => seat(`junior-${n}`, 'junior', 'claude', n, 'Junior Software Engineer')),
  ...[1, 2, 3].map((n) => seat(`taqa-${n}`, 'taqa', 'codex', n, 'TA/QA')),
  // Reserved: on no team, never given a ticket. Each starts its work in the phase named. The Development Claude solves
  // what conflicts with development when a finished ticket is merged (src/solver.mjs).
  seat('dev-branch', 'branch', 'claude', null, 'Senior Software Engineer'),
  seat('qa-branch', 'branch', 'claude', null, 'Senior Software Engineer', 3),
  seat('pr-checker', 'pr-checker', 'codex', null, 'PR checker', 4),
  seat('listener', 'listener', 'claude', null, 'Ticket listener', 1),
];

export const bot = (id) => STAFF.find((b) => b.id === id) ?? null;

export function team(n) {
  if (![1, 2, 3].includes(n)) throw new Error(`there is no team ${n}`);
  return { senior: bot(`senior-${n}`), junior: bot(`junior-${n}`), taqa: bot(`taqa-${n}`) };
}

// A team is held by any ticket whose `team` is set.
export function freeTeam(state) {
  const held = new Set(Object.values(state.tickets ?? {}).map((t) => t.team).filter((t) => t != null));
  return [1, 2, 3].find((n) => !held.has(n)) ?? null;
}

// Which team a ticket takes. A ticket keeps its bots from the moment a team takes it until it is merged into
// development and ClickUp shows it as ready for qa (`kept`): the bots that know the ticket are the ones that go on with
// it, and JB knows whose it is. A team has one ticket: while it keeps one it takes no other, also when that one is
// finished and only waits for JB. So a ticket that keeps a team takes that team and no other, and a ticket that keeps
// none takes a free team, the one that worked on it last when that is free (`lastTeam`), or waits for one.
// Two tickets can keep one team only from before this rule. Each of them may still come back to it, one at a time: if one
// that waits for JB stopped the other, neither could ever be finished by the bots that know it.
// → { team } | { team: null, why }
export function teamFor(state, ticket) {
  const all = Object.values(state.tickets ?? {}).filter((t) => t && t !== ticket && t.id !== ticket.id);
  const onNow = (n) => all.find((t) => t.team === n) ?? null;
  if (ticket.kept != null) { const other = onNow(ticket.kept); return other ? { team: null, why: `its own team works on ${other.code ?? 'another ticket'} and takes it after that` } : { team: ticket.kept }; }
  const has = (n) => onNow(n) ?? all.find((t) => t.kept === n) ?? null; const free = [1, 2, 3].filter((n) => !has(n));
  if (!free.length) return { team: null, why: `no free team: each one keeps its ticket until that is merged into development and ready for qa (${[1, 2, 3].map((n) => has(n).code ?? 'a ticket').join(', ')})` };
  return { team: free.includes(ticket.lastTeam) ? ticket.lastTeam : free[0] };
}

// The bot's own setting, else the config's default for it, else the CLI's own default (null).
export function settings(state, cfg, botId) {
  const own = state.bots?.[botId] ?? {}; const dflt = cfg.staffDefaults?.[botId] ?? {};
  return { model: own.model ?? dflt.model ?? null, effort: own.effort ?? dflt.effort ?? null };
}

// codex: proof P6 writes down which values `codex exec` takes on this PC; until it has run, these are the
// values of Codex's `model_reasoning_effort` (JB's own config uses "xhigh").
export const EFFORTS = { claude: ['low', 'medium', 'high', 'xhigh', 'max'], codex: ['low', 'medium', 'high', 'xhigh'] };

// The models JB can give a bot, by engine: he picks from a list and types no name. For Claude these are the CLI's
// own aliases, each of which follows the newest model of its family. For Codex the names come from the list the
// company's own Codex login keeps (models_cache.json in its home); until that login exists, the names of
// 2026-12-29 stand in. The config file may name its own lists under `models`, and then those are the lists.
export const MODEL_NAME = /^[a-z0-9][a-z0-9.\-[\]]{0,63}$/;
const named = (value, label) => ({ value, label: label || value });
export const MODELS = {
  claude: [named('fable', 'Fable'), named('opus', 'Opus'), named('sonnet', 'Sonnet'), named('haiku', 'Haiku')],
  codex: [['gpt-6.3-astra', 'GPT-6.3-Astra'], ['gpt-6.2-astra', 'GPT-6.2-Astra'], ['gpt-6.2-sol', 'GPT-6.2-Sol'], ['gpt-6.1-terra', 'GPT-6.1 Terra'], ['gpt-6.1-sol', 'GPT-6.1-Sol'], ['gpt-6-astra', 'GPT-6-Astra'], ['gpt-6-sol', 'GPT-6-Sol'], ['gpt-6-luna', 'GPT-6-Luna'], ['gpt-5.6-luna', 'GPT-5.6-Luna']].map(([v, l]) => named(v, l)),
};
const clean = (list) => (Array.isArray(list) ? list : []).map((m) => (typeof m === 'string' ? named(m) : m && typeof m === 'object' ? named(m.value, typeof m.label === 'string' ? m.label.slice(0, 60) : '') : null))
  .filter((m) => m && typeof m.value === 'string' && MODEL_NAME.test(m.value));
// modelsOf(engine, cfg, codexCache, ranAs) → [{ value, label, runs? }]. codexCache is the parsed models_cache.json,
// or null. ranAs is what the turns have shown ({ 'claude:opus': 'claude-opus-5-6' }): a choice whose name stands for
// another model says in `runs` which one it last ran as.
export function modelsOf(engine, cfg = {}, codexCache = null, ranAs = {}) {
  const pick = () => {
    const own = clean(cfg?.models?.[engine]); if (own.length) return own;
    if (engine === 'codex') { const kept = clean((Array.isArray(codexCache?.models) ? codexCache.models : []).filter((m) => m?.visibility === 'list').map((m) => ({ value: m.slug, label: m.display_name }))); if (kept.length) return kept; }
    return MODELS[engine] ?? [];
  };
  return pick().map((m) => { const runs = ranAs?.[`${engine}:${m.value}`]; return typeof runs === 'string' && runs !== m.value && MODEL_NAME.test(runs) ? { ...m, runs } : m; });
}

// Who JB can write to. A bot of a later phase is shut until its phase, except the two that keep a branch: the
// Development and the QA Claude are bots like the others, with settings and chat, only never given a ticket.
export const writable = (b) => Boolean(b) && (!(b.phase > 1) || b.role === 'branch');

// What JB calls a bot. Letters, digits, spaces and . ' - only: the name is shown in the office and told to the bot,
// so it can carry no markup and no line of its own.
export const NICKNAME = /^[\p{L}\p{N} .'-]{1,24}$/u;

export function nameOf(state, botId) {
  const name = state?.bots?.[botId]?.nickname;
  return typeof name === 'string' && NICKNAME.test(name) ? name : null;
}

// → { ok: true, nickname: string|null } | { ok: false, why }. An empty name removes the nickname.
export async function setNickname(store, botId, name) {
  if (!bot(botId)) return { ok: false, why: `there is no bot ${botId}` };
  if (name != null && typeof name !== 'string') return { ok: false, why: 'a nickname is text' };
  const nickname = (name ?? '').trim().replace(/ +/g, ' ');
  if (nickname && !NICKNAME.test(nickname)) return { ok: false, why: "a nickname is 1 to 24 letters, digits, spaces and the marks . ' -" };
  const lower = nickname.toLowerCase();
  if (nickname && STAFF.some((b) => b.id.toLowerCase() === lower)) return { ok: false, why: `${nickname} is the id of a bot` };
  let out = { ok: true, nickname: nickname || null };
  await store.update((st) => {
    const other = nickname ? STAFF.find((b) => b.id !== botId && (nameOf(st, b.id) ?? '').toLowerCase() === lower) : null;
    if (other) { out = { ok: false, why: `${other.id} is already called ${nameOf(st, other.id)}` }; return; }
    st.bots ??= {}; const own = { ...(st.bots[botId] ?? {}) };
    if (nickname) own.nickname = nickname; else delete own.nickname;
    st.bots[botId] = own;
  });
  return out;
}
