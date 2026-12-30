// What stands behind a finished commit, kept outside the worktree: what the check said, what the bot reported and the
// pictures it took. The bots' own files are replaced by the next turn; a proof belongs to its commit for good.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { FILES, insideWorktree, readCapped, ticketDir } from './handoff.mjs';
import { worktreeGit } from './gitrun.mjs';
import { rmNoFollow } from './git.mjs';

export const PICTURE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(png|jpe?g|webp)$/;
const SHA = /^[0-9a-f]{40}$/; const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MOST = 60; const BYTES = 20_000_000; const ALL = 200_000_000; const KEEP = 2;
const words = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const object = (r) => { if (!r || r.clipped) return null; try { const v = JSON.parse(r.text); return v && typeof v === 'object' ? v : null; } catch { return null; } };
// A point of a verdict, as a bot may have written it: a sentence, or an object with sentences in it.
export const pointsOf = (list) => (Array.isArray(list) ? list : []).map((p) => (typeof p === 'string' ? p : p && typeof p === 'object' ? Object.values(p).filter((x) => typeof x === 'string').join(' — ') : '')).map((p) => p.trim().slice(0, 2000)).filter(Boolean).slice(0, 30);

export function createProof({ stateDir, now = Date.now }) {
  const root = path.join(stateDir, 'proof'); const dirOf = (id, work) => (ID.test(id ?? '') && SHA.test(work ?? '') ? path.join(root, id, work) : null);
  const proofOf = (id, work) => { const dir = dirOf(id, work); if (!dir) return null; try { return JSON.parse(fs.readFileSync(path.join(dir, 'proof.json'), 'utf8')); } catch { return null; } };

  // facts: readFacts of the ticket as it stands now (visible). Made once for a commit: a later turn changes nothing in
  // it, except that a commit nobody had checked gets its check, and that the pictures are the ones that count now.
  // evidence: as in readFacts; its pictures are the company's own, of the turn that t.shots names.
  function keepProof(t, facts = {}, evidence = undefined) {
    const g = worktreeGit(t.worktree, ['log', '-1', '--format=%H %ct']); const [work, ct] = g.ok ? g.out.split(' ') : []; const dir = dirOf(t.id, work); if (!dir) return null;
    const there = proofOf(t.id, work); const source = evidence !== undefined && t.shots?.head === work ? t.shots.attempt : null; const moved = Boolean(there) && evidence !== undefined && (there.source ?? null) !== source;
    if (there && there.check !== 'missing' && !moved) return there;
    const from = ticketDir(t.worktree, t.code); const read = (name, max = 400_000) => readCapped(t.worktree, path.join(from, name), max);
    const cv = object(read(FILES.check)); const about = cv?.head === work; const recorded = t.attempts?.check ?? null;
    const check = about && cv.verdict === 'clean' && recorded && cv.attempt === recorded ? 'clean' : t.taken?.work === work ? 'accepted' : 'missing';
    if (there && check === 'missing' && !moved) return there; const said = about && check !== 'missing' && Boolean(recorded) && cv.attempt === recorded; // what the TA/QA wrote is about the commit it checked, in the turn the company took
    fs.mkdirSync(path.dirname(dir), { recursive: true, mode: 0o700 }); for (const n of fs.readdirSync(path.dirname(dir))) if (n.endsWith('.new')) rmNoFollow(path.join(path.dirname(dir), n)); // what a stop left half done
    const fresh = `${dir}.${crypto.randomUUID()}.new`; fs.mkdirSync(path.join(fresh, 'pictures'), { recursive: true, mode: 0o700 });
    const names = []; let size = 0; const shots = path.join(from, FILES.pictures); let list = []; if (insideWorktree(t.worktree, shots)) try { list = fs.readdirSync(shots).filter((n) => PICTURE.test(n)).sort(); } catch { /* it took none */ }
    if (evidence !== undefined) list = (evidence?.sheets ?? []).map((s) => path.basename(s.file)).filter((n) => PICTURE.test(n)); const at = evidence?.sheets.length ? path.dirname(evidence.sheets[0].file) : shots;
    for (const n of list) {
      if (names.length === MOST || size > ALL) break; let fd = null;
      try {
        fd = fs.openSync(path.join(at, n), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW); const st = fs.fstatSync(fd); if (!st.isFile() || st.size > BYTES || (evidence === undefined && st.mtimeMs < Number(ct) * 1000 + 1000)) continue; // git keeps whole seconds
        fs.writeFileSync(path.join(fresh, 'pictures', n), fs.readFileSync(fd), { mode: 0o600 }); names.push(n); size += st.size;
      } catch { /* a link, or gone */ } finally { if (fd != null) fs.closeSync(fd); }
    }
    const proof = { work, attempt: check === 'clean' ? recorded : null, check, points: said ? pointsOf(cv.points) : [], summary: said && t.checked?.attempt === recorded ? words(t.checked.summary, 4000) : '', // not from its file: a later turn that stopped writes that anew
      pictures: names.length ? 'taken' : facts.visible ? 'waived' : 'not needed', why: said ? words(cv.noPictures, 500) : '', names, source, at: now() };
    if (moved && check === 'missing') for (const k of ['attempt', 'check', 'points', 'summary', 'why']) proof[k] = there[k]; // only the pictures are other ones
    fs.writeFileSync(path.join(fresh, 'proof.json'), JSON.stringify(proof), { mode: 0o600 }); if (there) rmNoFollow(dir); fs.renameSync(fresh, dir); keep(t.id, KEEP);
    return proof;
  }

  // Only the newest n commits of a ticket keep their proof.
  function keep(id, n) {
    if (!ID.test(id ?? '')) return; let all = []; try { all = fs.readdirSync(path.join(root, id)).filter((x) => SHA.test(x)); } catch { return; }
    for (const { work } of all.map((work) => ({ work, at: proofOf(id, work)?.at ?? 0 })).sort((a, b) => b.at - a.at).slice(n)) rmNoFollow(path.join(root, id, work));
  }

  // → the file of a picture the proof names, or null
  const pictureOf = (id, work, name) => (proofOf(id, work)?.names.includes(name) && PICTURE.test(name) ? path.join(dirOf(id, work), 'pictures', name) : null);
  return { keepProof, proofOf, pictureOf, keep };
}
