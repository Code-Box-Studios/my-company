// The fixed staff. A session is a bot: thirteen of them, Browns Office only.
const seat = (id, role, engine, teamNo, title, phase = 1) => ({ id, role, engine, team: teamNo, title, phase });

export const STAFF = [
  ...[1, 2, 3].map((n) => seat(`senior-${n}`, 'senior', 'claude', n, 'Senior Software Engineer')),
  ...[1, 2, 3].map((n) => seat(`junior-${n}`, 'junior', 'claude', n, 'Junior Software Engineer')),
  ...[1, 2, 3].map((n) => seat(`taqa-${n}`, 'taqa', 'codex', n, 'TA/QA')),
  // Reserved: on no team, never given a ticket. Each starts its work in the phase named.
  seat('dev-branch', 'branch', 'claude', null, 'Senior Software Engineer', 2),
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

// The bot's own setting, else the config's default for it, else the CLI's own default (null).
export function settings(state, cfg, botId) {
  const own = state.bots?.[botId] ?? {}; const dflt = cfg.staffDefaults?.[botId] ?? {};
  return { model: own.model ?? dflt.model ?? null, effort: own.effort ?? dflt.effort ?? null };
}

// codex: proof P6 writes down which values `codex exec` takes on this PC; until it has run, these are the
// values of Codex's `model_reasoning_effort` (JB's own config uses "xhigh").
export const EFFORTS = { claude: ['low', 'medium', 'high', 'xhigh', 'max'], codex: ['low', 'medium', 'high', 'xhigh'] };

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
