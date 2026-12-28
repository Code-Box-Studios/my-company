// What a bot does on its break. It does not stand in one place: every minute or so it picks something else to do,
// in the game room or outside in the park. No DOM and no Three.js in this file.
//
// Nothing here is random: what a bot picks comes from its id and the time, so a page that is loaded again shows
// the same bots in the same places, and two windows agree.

export const hash = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; };

// How long one bot stays with one thing: 50 to 98 seconds, its own length, so the bots do not all move at once.
export const stay = (botId) => 50_000 + (hash(botId) % 9) * 6000;
export const slotOf = (botId, now) => { const p = stay(botId); return Math.floor((now + (hash(`${botId}/start`) % p)) / p); };

// bots: [{ id, near? }] in a fixed order; a bot with `near` (its ticket is with a teammate, it is called back
// any moment) takes only what is close by: nothing outdoor and nothing far. kinds: [{ act, outdoor, far?, peaks?: [[from, to]], spots: [spot] }], a spot is any object.
// held: Map botId → the spot it is at now. still: reduced motion, nobody roams and nobody leaves the game room.
// night: the park is less liked. hours: JB's clock as a number (12.5 is 12:30); inside a kind's `peaks` it is liked
// much more, so the canteen fills at lunch.
// → Map botId → spot. No two bots get the same spot. A bot keeps the spot it has while it still wants that thing.
export function breakPlan(bots, kinds, { now = 0, still = false, night = false, hours = null, held = new Map() } = {}) {
  const open = (kinds ?? []).filter((k) => k.spots?.length && !(still && (k.outdoor || k.far)));
  const peak = (k) => hours != null && (k.peaks ?? []).some(([from, to]) => hours >= from && hours < to);
  const wants = new Map((bots ?? []).map((b) => {
    const slot = still ? 0 : slotOf(b.id, now);
    return [b.id, { slot, order: open.filter((k) => !(b.near && (k.outdoor || k.far))).map((k) => [(hash(`${b.id}/${slot}/${k.act}`) % 1000) + (k.outdoor && night ? 650 : 0) - (peak(k) ? 320 : 0), k]).sort((p, q) => p[0] - q[0] || (p[1].act < q[1].act ? -1 : 1)).map(([, k]) => k) }];
  }));
  const taken = new Set(); const got = new Map();
  for (const b of bots ?? []) { const top = wants.get(b.id).order[0]; const cur = held.get(b.id); if (top && cur && top.spots.includes(cur) && !taken.has(cur)) { taken.add(cur); got.set(b.id, cur); } }
  for (const b of bots ?? []) {
    if (got.has(b.id)) continue; const { slot, order } = wants.get(b.id);
    for (const k of order) {
      const n = k.spots.length; const first = hash(`${b.id}/${slot}/place`) % n; let s = null;
      for (let i = 0; i < n && !s; i++) { const c = k.spots[(first + i) % n]; if (!taken.has(c)) s = c; }
      if (s) { taken.add(s); got.set(b.id, s); break; }
    }
  }
  return got;
}
