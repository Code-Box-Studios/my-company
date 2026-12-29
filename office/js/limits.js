// The one rule for which subscription figure may be shown. The server uses it when it gives a reading out and the
// page uses it every time it draws one, so a figure cannot outlive its window or its reading. No DOM in this file:
// src/limits.mjs imports it.

export const MAX_AGE_MS = 60 * 60_000; // a reading older than this shows no number

// 125 000 → "2 min", 7 300 000 → "2 h", 3 days → "3 d". Whole units, rounded down.
export function span(ms) {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`;
}

// reading = { at, ok, windows: [{ name, used, resetsAt|null }], plan?, why? }
// → { ok: true, at, plan?, windows } | { ok: false, at?, why }
export function shown(reading, now) {
  if (!reading || typeof reading !== 'object') return { ok: false, why: 'not read yet' };
  if (!reading.ok) return reading; // it already says why there is nothing to show
  const { at } = reading;
  if (typeof at !== 'number' || !Number.isFinite(at)) return { ok: false, why: 'the reading has no time' };
  if (now - at > MAX_AGE_MS) return { ok: false, at, why: `the last reading is ${span(now - at)} old` };
  const windows = (Array.isArray(reading.windows) ? reading.windows : [])
    .map((w) => (w.resetsAt != null && w.resetsAt < now ? { name: w.name, used: null, reset: true, resetsAt: w.resetsAt } : w));
  if (!windows.length) return { ok: false, at, why: 'the reading has no usable figures' };
  return { ok: true, at, ...(reading.plan ? { plan: reading.plan } : {}), windows };
}

// "resets in 2 h 10 min", "resets in 3 d 4 h": two units, so a window that ends tomorrow does not read like one
// that ends in a week.
function until(ms) {
  const min = Math.max(0, Math.floor(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  return h % 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : `${Math.floor(h / 24)} d`;
}

// limits = { claude, codex } as GET /api/limits gives them. Every row goes through `shown` with the clock of now,
// so a number leaves the board at its reset time, and a whole reading after an hour, with no new answer.
// → [{ name, plan, windows: [{ label, pct, fill, resets }], age, why, setup?, how? }]
export function limitRows(limits, now) {
  return [['Claude', limits?.claude], ['ChatGPT', limits?.codex]].map(([name, reading]) => {
    const r = shown(reading, now);
    const age = typeof r.at === 'number' ? `read ${span(now - r.at)} ago` : '';
    if (!r.ok) return { name, plan: null, windows: [], age, why: r.why ?? 'not read yet', ...(reading?.setup ? { setup: reading.setup, ...(reading.how ? { how: reading.how } : {}) } : {}) };
    const windows = r.windows.map((w) => {
      const pct = w.reset || typeof w.used !== 'number' ? null : w.used;
      return { label: w.name, pct, fill: pct == null ? 0 : Math.min(1, Math.max(0, pct / 100)), resets: w.reset ? 'has reset' : w.resetsAt == null ? '' : `resets in ${until(w.resetsAt - now)}` };
    });
    return { name, plan: r.plan ?? null, windows, age, why: null };
  });
}

// What the page keeps after an answer: the new limits, or the ones it had when the answer is not a good one.
export const limitsAfter = (prev, reply) => (reply?.ok && reply.limits ? reply.limits : prev);
