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
