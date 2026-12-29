// The meters of the head card: how busy the PC is, and how much of the two subscriptions is used. The
// subscription rows come from the same rule as the board in the CEO room, so the two never disagree.
import { limitRows } from './limits.js';

const SHORT = { '5-hour': '5h', Weekly: 'week' };
const NAMES = { ChatGPT: 'Codex' }; // the plan is ChatGPT's; what it limits here is Codex
const num = (n) => (typeof n === 'number' && Number.isFinite(n) ? n : null);

// pc = the PC reading of the state ({ availGb, memPct, load1, cores, cpuPct? }) or null.
// limits = { claude, codex } as GET /api/limits gives them.
// → [{ key, group: 'pc' | 'plan', label, pct (null: no figure), fill (0 to 1), tone: '' | 'hot' | 'full', note,
//      short (the note in the few words that fit under a gauge), title, open? (true: no reading, and the limits
//      panel says what to do) }]
export function usageRows(pc, limits, now) {
  const rows = [];
  const add = (key, group, label, pct, note, title = '', more = {}) => {
    const fill = pct == null ? 0 : Math.min(1, Math.max(0, pct / 100));
    const said = note ?? '';
    rows.push({ key, group, label, pct: pct == null ? null : Math.round(pct), fill, tone: fill >= 1 ? 'full' : fill >= 0.8 ? 'hot' : '', note: said, short: /^resets in /.test(said) ? said.replace(/^resets in /, '↻ ').replace(/(\d+) (d|h|min)\b/g, (_, n, unit) => `${n}${unit[0]}`) : said.replace(/^(load \S+) of \d+$/, '$1'), title, ...more });
  };
  if (!pc) add('pc', 'pc', 'PC', null, 'could not be read');
  else {
    const load = num(pc.load1); const cores = num(pc.cores) > 0 ? pc.cores : null; const busy = num(pc.cpuPct);
    // The share of processor time in use when the server measures it; else the load of the last minute against
    // the thread count, which can pass the whole and is held at it.
    const cpu = busy ?? (load != null && cores ? Math.min(100, (load / cores) * 100) : null);
    add('cpu', 'pc', 'CPU', cpu, load != null && cores ? `load ${load} of ${cores}` : '', busy != null ? 'Processor time in use. Load: what ran or waited to run in the last minute, against the thread count.' : 'What ran or waited to run in the last minute, against the thread count.');
    add('mem', 'pc', 'Memory', num(pc.memPct), num(pc.availGb) != null ? `${pc.availGb} GB free` : '', 'Memory in use. Free: what programs can still take.');
  }
  for (const r of limitRows(limits, now)) {
    const name = NAMES[r.name] ?? r.name; const key = name.toLowerCase();
    if (!r.windows.length) { add(key, 'plan', name, null, String(r.why ?? 'not read yet').split(':')[0], r.why ?? '', { open: true }); continue; }
    for (const w of r.windows) add(`${key}-${w.label}`, 'plan', `${name} ${SHORT[w.label] ?? w.label}`, w.pct, w.resets, [r.plan, r.age].filter(Boolean).join(' · '));
  }
  return rows;
}
