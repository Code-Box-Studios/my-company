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
  // the same bot on the same ticket. way: the answer the reply goes with, on a card where more than one takes words. Each has
  // its own: a note for the bot that merges must not become one for the team only because he looked at the other box.
  const at = (d, way) => `door:${d.id}${way ? `#${way}` : ''}`; const next = (d, way) => (d.ticket && d.bot ? `next:${d.ticket}:${d.bot}${way ? `#${way}` : ''}` : null);
  // The ways of a card he has begun a reply for. null: the card's one box.
  const waysOf = (d) => [...map.keys()].filter((k) => k === at(d) || k.startsWith(`${at(d)}#`)).map((k) => k.slice(at(d).length + 1) || null);
  const both = (first, then) => (first.trim() && then.trim() ? `${first}\n${then}` : first.trim() ? first : then);
  return {
    get, set, waysOf,
    // first: it is the first way of its card, so it also takes what was written on a card without ways, and what this card
    // had before each way kept its own.
    ofCard(d, way = null, first = false) { for (const left of [next(d, way), ...(first && way ? [next(d)] : [])]) if (!get(at(d, way)) && left && get(left)) { set(at(d, way), get(left)); set(left, ''); }
      if (first && way && get(at(d))) { set(at(d, way), both(get(at(d)), get(at(d, way)))); set(at(d), ''); } return get(at(d, way)); },
    draftOf: (d, way = null) => get(at(d, way)),
    setCard: (d, text, way = null) => set(at(d, way), text),
    cardGone(d) { for (const way of waysOf(d)) { const text = get(at(d, way)); set(at(d, way), ''); const left = next(d, way); if (left) set(left, both(get(left), text)); } },
    // An answer of card d was refused. open: the cards that are there now and take a reply, and d itself. The words come back in front of what he wrote
    // since: on the card itself, else on the newest one of the same bot and ticket that came after it, else they wait for
    // the next. way: the one they were for. wayOn: which way of another card takes them, undefined when none does.
    // → the card that has them now | null
    refused(d, sent, open, way = null, wayOn = () => way) {
      const heir = open.find((x) => x.id === d.id) ?? (sent && next(d) ? open.filter((x) => next(x) === next(d) && wayOn(x) !== undefined && (x.raisedAt ?? 0) >= (d.raisedAt ?? 0)).sort((a, b) => (b.raisedAt ?? 0) - (a.raisedAt ?? 0))[0] : null) ?? null;
      const key = heir ? at(heir, heir.id === d.id ? way : wayOn(heir)) : next(d, way); if (key && sent) set(key, both(sent, get(key))); return heir;
    },
  };
}
let one = null;
export const drafts = () => { if (!one) { let shelf = null; try { shelf = window.sessionStorage; } catch { /* not allowed here */ } one = createDrafts(shelf); } return one; };
