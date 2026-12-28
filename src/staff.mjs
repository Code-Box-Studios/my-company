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
