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
  const both = (first, then) => (first.trim() && then.trim() ? `${first}\n${then}` : first.trim() ? first : then);
  return {
    get, set,
    ofCard(d) { const left = next(d); if (!get(`door:${d.id}`) && left && get(left)) { set(`door:${d.id}`, get(left)); set(left, ''); } return get(`door:${d.id}`); },
    draftOf: (d) => get(`door:${d.id}`),
    setCard: (d, text) => set(`door:${d.id}`, text),
    cardGone(d) { const text = get(`door:${d.id}`); if (!text) return; set(`door:${d.id}`, ''); const left = next(d); if (left) set(left, both(get(left), text)); },
    // An answer of card d was refused. open: the cards that are there now and take a reply, and d itself. The words come back in front of what he wrote
    // since: on the card itself, else on the newest one of the same bot and ticket that came after it, else they wait for
    // the next. → the card that has them now | null
    refused(d, sent, open) {
      const heir = open.find((x) => x.id === d.id) ?? (sent && next(d) ? open.filter((x) => next(x) === next(d) && (x.raisedAt ?? 0) >= (d.raisedAt ?? 0)).sort((a, b) => (b.raisedAt ?? 0) - (a.raisedAt ?? 0))[0] : null) ?? null;
      const key = heir ? `door:${heir.id}` : next(d); if (key && sent) set(key, both(sent, get(key))); return heir;
    },
  };
}
let one = null;
export const drafts = () => { if (!one) { let shelf = null; try { shelf = window.sessionStorage; } catch { /* not allowed here */ } one = createDrafts(shelf); } return one; };
