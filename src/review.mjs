// What JB reads to judge a finished ticket: its commits, what the check said, the pictures, and what `development`
// would get, file by file. All of it is about the commit and the state of `development` that the card names, so a card
// says the same however often it is opened, and a card that was replaced says nothing any more. Git only reads here,
// in the company's own repository (src/merge.mjs), and one reading at a time.
import fs from 'node:fs';
import { find } from './door.mjs';
import { LANDING } from './asks.mjs';

const FILES_MAX = 300; const CARDS = 8;

export function createReview({ store, merge, work, proof }) {
  const kept = new Map(); // card → what development gets: it never changes for a card
  let line = Promise.resolve(); const turn = (fn) => { const p = line.then(fn); line = p.catch(() => {}); return p; };

  // The card, while it is the one JB is asked with now. → { item, t, of } | null
  function cardOf(id) {
    const st = store.get(); const item = find(st, String(id ?? '')); const t = item?.ticket ? st.tickets?.[item.ticket] : null;
    return item && !item.answer && LANDING.has(item.kind) && t?.land?.card === item.id && item.ask?.of?.work ? { item, t, of: item.ask.of } : null;
  }
  const place = async (of) => { const p = await merge.reach({ repo: of.repo, url: of.url }); if (!p.ok) throw new Error(p.why); return p.at; };
  function gain(item, of) {
    if (!kept.has(item.id)) {
      const p = turn(async () => work.gainOf(await place(of), { base: of.base, against: of.against, tip: of.work, tree: of.tree ?? null }));
      kept.set(item.id, p); p.catch(() => { kept.delete(item.id); }); while (kept.size > CARDS) kept.delete(kept.keys().next().value);
    }
    return kept.get(item.id);
  }

  // The papers of a card, as door.js draws them. What cannot be read says so instead of being left out.
  async function papers(item) {
    const c = cardOf(item.id); if (!c) return []; const { t, of } = c; const p = proof.proofOf(t.id, of.work); const out = [];
    if (p?.points?.length) out.push({ title: p.check === 'accepted' ? 'Open points you took with it' : 'What the check wrote down', points: p.points });
    if (p?.names?.length) out.push({ title: 'Screenshots', pictures: p.names });
    else if (p?.pictures === 'waived') out.push({ title: 'Screenshots', note: `There are none.${p.why ? ` The TA/QA wrote: ${p.why}` : ''}` });
    if (of.report) {
      const { summary, files, extra } = of.report; const how = [...files.map((x) => `${x.file}: ${x.how}`), ...extra.map((x) => `${x.file}, changed beside them: ${x.why}`)];
      out.push({ title: 'How the conflicts were solved', points: [...(summary ? [summary] : []), ...how] }); for (const c of of.checks ?? []) if (c.ok !== true && c.said) out.push({ title: `What the check "${c.name}" said`, text: c.said, clipped: false });
    }
    if (of.against) {
      const both = new Set(item.ask.files ?? []); const title = 'What changes in development';
      try {
        const g = await gain(item, of); const files = g.files.map((f) => ({ ...f, both: both.has(f.name) })).sort((a, b) => Number(b.both) - Number(a.both));
        out.push({ title, files: files.slice(0, FILES_MAX), left: Math.max(0, files.length - FILES_MAX), added: g.added, removed: g.removed });
      } catch (e) { out.push({ title, note: `It could not be read: ${e?.message ?? e}` }); }
      try { const list = await turn(async () => work.commitsOf(await place(of), of.commits)); if (list.length) out.push({ title: 'Commits', commits: list.map(({ sha, subject, at }) => ({ sha: sha.slice(0, 7), subject, at })) }); }
      catch (e) { out.push({ title: 'Commits', note: `They could not be read: ${e?.message ?? e}` }); }
    }
    if (p?.summary) out.push({ title: 'What the TA/QA reported', text: p.summary, clipped: false });
    return cardOf(item.id) ? out : []; // it can be replaced while git reads
  }

  // One file of the card's list. → { card, work, file, text, clipped } | null when the card or the file is not there
  async function diff(id, file) {
    const c = cardOf(id); if (!c?.of.against) return null; const f = (await gain(c.item, c.of)).files.find((x) => x.name === file); if (!f) return null;
    const d = f.binary ? { text: '', clipped: false } : await turn(async () => work.diffOf(await place(c.of), { against: c.of.against, tip: c.of.work, file: f.name, from: f.from, tree: c.of.tree ?? null }));
    return cardOf(id) ? { card: id, work: c.of.work, file, binary: f.binary, ...d } : null; // it can be replaced while git reads
  }

  // → the file of a picture of the card's own commit, or null
  function picture(id, name) {
    const c = cardOf(id); const full = c ? proof.pictureOf(c.t.id, c.of.work, name) : null;
    try { return full && fs.lstatSync(full).isFile() ? full : null; } catch { return null; }
  }
  return { papers, diff, picture };
}
