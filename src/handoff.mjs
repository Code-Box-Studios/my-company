// The ticket file: what a bot leaves in its worktree for the Dispatcher, and how the Dispatcher reads it. A bot's
// sentence is never proof. A file is, and only when it is bound to the commit, the plan and the attempt it is
// about.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { worktreeGit } from './gitrun.mjs';
import { botAsk } from './asks.mjs';

export const FILES = {
  plan: 'plan.md', planVerdict: 'plan-verdict.json', commitMsg: 'commit-message.txt', review: 'review.json', check: 'check-verdict.json',
  instructions: 'instructions.md', answers: 'answers.md', pictures: 'preview/out/contact',
};

export const ticketDir = (worktree, code) => path.join(worktree, '.superpowers', 'company', code);

// A path a bot may have written is used only when it is what it claims to be: every folder on the way is a real
// folder inside the worktree and the last part is a regular file. A link anywhere counts as absent.
export function insideWorktree(worktree, file) {
  const root = path.resolve(worktree); const full = path.resolve(file);
  if (full !== root && !full.startsWith(root + path.sep)) return false;
  let at = root;
  for (const part of path.relative(root, full).split(path.sep).filter(Boolean)) {
    at = path.join(at, part);
    let st; try { st = fs.lstatSync(at); } catch { return true; } // not there: nothing to follow
    if (st.isSymbolicLink()) return false;
  }
  return true;
}

export function safeStat(worktree, file) {
  if (!insideWorktree(worktree, file)) return null;
  try { const st = fs.lstatSync(file); return st.isFile() ? st : null; } catch { return null; }
}

export function safeRead(worktree, file) {
  if (!safeStat(worktree, file)) return null;
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

// A file a bot wrote, read without following a link and never more than `maxBytes` of it, whatever its size.
// → { text, clipped } | null
export function readCapped(worktree, file, maxBytes) {
  if (!safeStat(worktree, file)) return null;
  let fd = null;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const st = fs.fstatSync(fd); if (!st.isFile()) return null;
    const buf = Buffer.alloc(Math.max(0, Math.min(st.size, maxBytes))); const n = buf.length ? fs.readSync(fd, buf, 0, buf.length, 0) : 0;
    return { text: buf.subarray(0, n).toString('utf8'), clipped: st.size > maxBytes };
  } catch { return null; } finally { if (fd != null) { try { fs.closeSync(fd); } catch { /* it was open: nothing more to do */ } } }
}

export function sha(file) {
  try { const st = fs.lstatSync(file); if (!st.isFile()) return null; return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); } catch { return null; }
}

// Removes one of the ticket's files. A link is unlinked, never followed.
export function clear(worktree, code, name) {
  const file = path.join(ticketDir(worktree, code), FILES[name] ?? name);
  if (!insideWorktree(worktree, path.dirname(file))) return;
  fs.rmSync(file, { recursive: true, force: true });
}

const git = (dir, ...args) => { const r = worktreeGit(dir, args); return r.ok ? r.out : null; };
const json = (text) => { try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : null; } catch { return null; } };
const one = (value, allowed) => (allowed.includes(value) ? value : null);

export function globToRegex(glob) {
  let out = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { if (glob[i + 2] === '/') { out += '(?:.*/)?'; i += 2; } else { out += '.*'; i += 1; } }
    else if (c === '*') out += '[^/]*';
    else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

function changedSince(worktree, base) {
  if (!base) return [];
  const tracked = git(worktree, 'diff', '--name-only', base) ?? '';
  const untracked = git(worktree, 'ls-files', '--others', '--exclude-standard') ?? '';
  return [...new Set(`${tracked}\n${untracked}`.split('\n').filter(Boolean))];
}

function picturesNewerThanHead(worktree, dir) {
  if (!insideWorktree(worktree, dir)) return false;
  const committed = Number(git(worktree, 'log', '-1', '--format=%ct') ?? NaN) * 1000;
  const walk = (d) => {
    let entries; try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return false; }
    return entries.some((e) => {
      const p = path.join(d, e.name);
      if (e.isSymbolicLink()) return false;
      if (e.isDirectory()) return walk(p);
      return e.isFile() && /\.(png|jpe?g|webp)$/i.test(e.name) && fs.statSync(p).mtimeMs >= committed + 1000; // git keeps whole seconds
    });
  };
  return walk(dir);
}

// opts: { step, attempt, proven, headAtStart, planShaAtStart, base, uiGlobs, startedAt }. `attempt` is given only while the turn
// that wrote the files is being finalized with an ok receipt; `proven` is the ticket's recorded attempts.
// taken: what JB decided himself: { pictures: <head>, plan: <planSha>, work: <head> }, each for that very plan or commit,
// and noPictures: true, which is for the ticket: it finishes without screenshots.
// evidence: given where the company takes the pictures itself (src/pictures.mjs): what its record has for this commit, or null.
// Then only that counts. An image in the worktree can be from anyone.
export function readFacts(worktree, code, opts = {}) {
  const { step, attempt, proven = {}, headAtStart, planShaAtStart, base, uiGlobs = [], startedAt, taken = {}, evidence } = opts;
  const dir = ticketDir(worktree, code);
  const read = (name) => safeRead(worktree, path.join(dir, name));
  const fromAttempt = (a, recorded) => typeof a === 'string' && a.length > 0 && (a === attempt || a === recorded);
  const fresh = (name) => { const st = safeStat(worktree, path.join(dir, name)); return Boolean(st) && (startedAt == null || st.mtimeMs >= startedAt); };

  const head = git(worktree, 'rev-parse', 'HEAD');
  const status = git(worktree, 'status', '--porcelain');
  const planText = read(FILES.plan);
  const planSha = planText == null ? null : crypto.createHash('sha256').update(planText).digest('hex');

  const pv = json(read(FILES.planVerdict) ?? '');
  const planVerdict = planSha && taken.plan === planSha ? 'APPROVED' : pv && planSha && pv.planSha === planSha && fromAttempt(pv.attempt, proven.planReview) ? one(pv.verdict, ['APPROVED', 'CHANGES']) : null;
  const rv = json(read(FILES.review) ?? '');
  const review = rv && head && rv.head === head && fromAttempt(rv.attempt, proven.review) ? one(rv.verdict, ['accepted', 'corrections']) : null;
  const cv = json(read(FILES.check) ?? '');
  const workTaken = Boolean(head) && taken.work === head;
  const check = workTaken ? 'clean' : cv && head && cv.head === head && fromAttempt(cv.attempt, proven.check) ? one(cv.verdict, ['clean', 'issues']) : null;

  const res = step ? json(read(`${step}.json`) ?? '') : null; const card = botAsk(res);
  const result = res && one(res.result, ['done', 'blocked', 'failed'])
    ? { result: res.result, summary: typeof res.summary === 'string' ? res.summary : '', ...(typeof res.question === 'string' ? { question: res.question } : {}), ...(card ? { ask: card } : {}),
      ...(typeof res.repository === 'string' ? { repository: res.repository, why: typeof res.why === 'string' ? res.why.trim().slice(0, 1500) : '' } : {}), ...(res.built === true ? { built: true } : {}) } : null; // where the code is, and that the branch holds it already: a Senior says it of a plan

  const globs = uiGlobs.map(globToRegex);
  return {
    head, planSha, planVerdict,
    planChanged: Boolean(planSha) && planSha !== (planShaAtStart ?? null), // for a revision: the plan is not the one the turn started with
    changed: status != null && status.length > 0,
    commitMsg: (read(FILES.commitMsg) ?? '').trim().length > 0,
    headMoved: Boolean(head && headAtStart && head !== headAtStart),
    clean: status === '',
    review, check, workTaken,
    visible: changedSince(worktree, base).some((f) => globs.some((g) => g.test(f))),
    pictures: taken.noPictures === true || (Boolean(head) && taken.pictures === head) || workTaken || (evidence === undefined ? picturesNewerThanHead(worktree, path.join(dir, FILES.pictures)) : Boolean(evidence)),
    // Why the TA/QA took no pictures, when it said so with its verdict; and how many points each verdict lists.
    noPictures: check && typeof cv?.noPictures === 'string' ? cv.noPictures.trim().slice(0, 500) : '',
    planPoints: Array.isArray(pv?.points) ? pv.points.length : 0, checkPoints: Array.isArray(cv?.points) ? cv.points.length : 0,
    instructions: fresh(FILES.instructions), answers: fresh(FILES.answers),
    result,
  };
}

// The papers a ticket's bots made in another repository, for the bots that go on with it in this one: its plan and what
// they wrote down beside it. Only small text files, none through a link.
const PAPER = /\.(md|patch|diff|txt)$/i;
export const papersDir = (from) => `from-${from}`;
export function carryPapers(from, to, code, name) {
  const src = ticketDir(from, code); const dir = path.join(ticketDir(to, code), papersDir(name)); if (!insideWorktree(from, src) || !insideWorktree(to, dir)) return [];
  let files; try { files = fs.readdirSync(src, { withFileTypes: true }).filter((e) => e.isFile() && PAPER.test(e.name) && e.name !== FILES.commitMsg).map((e) => e.name).sort().slice(0, 20); } catch { return []; }
  const kept = [];
  for (const f of files) {
    const r = readCapped(from, path.join(src, f), 256 * 1024); if (!r || r.clipped) continue;
    fs.mkdirSync(dir, { recursive: true }); fs.rmSync(path.join(dir, f), { force: true, recursive: true }); fs.writeFileSync(path.join(dir, f), r.text, { flag: 'wx' }); kept.push(f);
  }
  return kept;
}
