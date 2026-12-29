// The papers of a door item: what the two sides wrote when they could not agree, what a bot reported when its step
// failed. JB reads them in the office, and so does a bot he asks about the card. A bot wrote them, so they are data: read
// without following a link, never more than PAPER_MAX bytes of a file, and given as text.
import path from 'node:path';
import { FILES, readCapped, sha as fileSha, ticketDir } from './handoff.mjs';

const PAPER_MAX = 60_000;
// How the Development Claude solved the conflicts a card is about, and what a check said that is not ok.
export function solvedPapers(of) {
  if (!of?.report) return []; const { summary, files, extra } = of.report;
  return [{ title: 'How the conflicts were solved', points: [...(summary ? [summary] : []), ...files.map((x) => `${x.file}: ${x.how}`), ...extra.map((x) => `${x.file}, changed beside them: ${x.why}`)] },
    ...(of.checks ?? []).filter((c) => c.ok !== true && c.said).map((c) => ({ title: `What the check "${c.name}" said`, text: c.said, clipped: false }))];
}
export function papersOf(t, item) {
  if (!t?.worktree || !t.code) return [];
  let dir; try { dir = ticketDir(t.worktree, t.code); } catch { return []; }
  const read = (name) => readCapped(t.worktree, path.join(dir, name), PAPER_MAX);
  const whole = (title, name) => { const r = read(name); return r && r.text.trim() ? [{ title, text: r.text, clipped: r.clipped }] : []; };
  const parsed = (name) => { const r = read(name); if (!r || r.clipped) return null; try { const v = JSON.parse(r.text); return v && typeof v === 'object' ? v : null; } catch { return null; } };
  const points = (title, name) => {
    const list = (Array.isArray(parsed(name)?.points) ? parsed(name).points : [])
      .map((p) => (typeof p === 'string' ? p : p && typeof p === 'object' ? Object.values(p).filter((x) => typeof x === 'string').join(' — ') : ''))
      .map((p) => p.trim().slice(0, 2000)).filter(Boolean).slice(0, 30);
    return list.length ? [{ title, points: list }] : [];
  };
  const of = item.ask?.of;
  if (item.kind === 'deadlock' && t.step === 'review-plan') return [...points("The TA/QA's points", FILES.planVerdict), ...whole(of?.plan && fileSha(path.join(dir, FILES.plan)) !== of.plan ? 'The plan as it is now: it was changed after this was asked' : 'The plan', FILES.plan)];
  if (item.kind === 'deadlock' && t.step === 'double-check') return points("The double check's points", FILES.check);
  if (['failed', 'pictures', 'question'].includes(item.kind) && typeof t.step === 'string' && /^[a-z-]+$/.test(t.step)) { const said = parsed(`${t.step}.json`)?.summary; return typeof said === 'string' && said.trim() ? [{ title: 'What the bot reported', text: said.trim().slice(0, 4000), clipped: false }] : []; }
  return [];
}
