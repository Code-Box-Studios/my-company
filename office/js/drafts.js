// Replies JB has begun and not sent, one for each box. They stay when a box is built again, when he looks at another bot,
// and when the page is loaded again in this tab.
const KEY = 'office-drafts'; const MOST = 40;
export function createDrafts(store) {
  let map = new Map();
  try { const v = JSON.parse(store?.getItem(KEY) ?? 'null'); if (v && typeof v === 'object' && !Array.isArray(v)) map = new Map(Object.entries(v).filter(([, x]) => typeof x === 'string')); } catch { /* the drafts of this visit only */ }
  const save = () => { try { store?.setItem(KEY, JSON.stringify(Object.fromEntries(map))); } catch { /* the drafts of this visit only */ } };
  const get = (key) => map.get(key) ?? '';
  const set = (key, text) => { if (get(key) === text) return; map.delete(key); if (text) map.set(key, text); while (map.size > MOST) map.delete(map.keys().next().value); save(); };
  // Cards at the door. Each has its own reply. A card that goes with a reply still in it leaves that to the next card of
  // the same bot on the same ticket.
  const next = (d) => (d.ticket && d.bot ? `next:${d.ticket}:${d.bot}` : null);
  return {
    get, set,
    ofCard(d) { const left = next(d); if (!get(`door:${d.id}`) && left && get(left)) { set(`door:${d.id}`, get(left)); set(left, ''); } return get(`door:${d.id}`); },
    draftOf: (d) => get(`door:${d.id}`),
    setCard: (d, text) => set(`door:${d.id}`, text),
    cardGone(d) { const text = get(`door:${d.id}`); if (!text) return; set(`door:${d.id}`, ''); if (next(d)) set(next(d), text); },
  };
}
let one = null;
export const drafts = () => { if (!one) { let shelf = null; try { shelf = window.sessionStorage; } catch { /* not allowed here */ } one = createDrafts(shelf); } return one; };
