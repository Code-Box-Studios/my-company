// What a finished branch would publish, and what `development` would get. Read from git's objects only, in the
// company's own repository (src/merge.mjs). Two bases, each for one question: `base`, where the ticket left main, says
// whose commits these are; `against`, the tip of development when JB was asked, says what development gets.
import path from 'node:path';
import { holdsKey } from './runner/events.mjs';
import { SOLVABLE } from './merge.mjs';

export const DEPS = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'package-lock.json', 'yarn.lock']; export const MANIFESTS = ['package.json', 'pnpm-workspace.yaml'];
export const called = (list, name) => list.includes(path.posix.basename(name)) && !/(^|\/)node_modules\//.test(name);
const PLAIN = ['--no-ext-diff', '--no-textconv', '--no-color'];
const DIFF_MAX = 60 * 1024; const LOOK_MAX = 300;
const count = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
// A file that has no business outside this PC. A key keeps being one under any ending (id_ed25519.backup, x.pem.old), so
// only the endings of source files and pictures say that `id_card.tsx` or `query.key.ts` is not a key.
const SOURCE = /\.([cm]?[jt]sx?|css|scss|less|html|vue|snap|svg|png|jpe?g|webp|gif)$/i;
export const isPrivate = (name) => { const b = path.posix.basename(name); return (/^\.env/i.test(b) && b !== '.env.example') || /^\.npmrc/i.test(b) || (/^id_|\.(pem|key)([.~_-]|$)/i.test(b) && !SOURCE.test(b)) || /(^|\/)\.claude\/settings\.local\.json/.test(name) || /(^|\/)\.superpowers\//.test(name); };

// What a ticket changes between two commits, without the files that belong on this PC only. git(args) → { ok, out }
export function changesOf(git, base, tip, most = 400_000) {
  const r = git(['diff', '--name-only', '--no-renames', '-z', `${base}..${tip}`]); const names = r.ok ? r.out.split('\0').filter((n) => n && !isPrivate(n) && !n.split('/').includes('node_modules')) : []; if (!names.length) return '';
  const d = git(['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', `${base}..${tip}`, '--', ...names]); const text = d.ok ? String(d.out) : ''; return text.length > most ? `${text.slice(0, most - 1)}…` : text;
}

export function createWork(merge) {
  const lines = async (at, args) => { const r = await merge.git(at, args); if (!r.ok) throw new Error(`git ${args[0]}: ${r.err.trim().split('\n').at(-1)}`); return r.out; };
  const shas = async (at, args) => (await lines(at, ['rev-list', ...args])).split('\n').filter(Boolean);
  const subjects = async (at, list) => (list.length ? (await lines(at, ['log', '--no-walk=unsorted', '-z', '--format=%s', ...list])).split('\0').filter(Boolean) : []);
  const names = async (at, cmd, rest) => (await lines(at, [...cmd, ...PLAIN, '--no-renames', '--name-only', '-z', ...rest])).split('\0').filter(Boolean);
  // One commit by itself. Of a merge that is only what is in neither of its parents: the rest are commits of their own.
  const ONE = ['diff-tree', '-r', '-c', '--root', '--no-commit-id'];

  // The added lines of a commit, with their file. Outside a hunk a line is a heading, inside it never is.
  async function added(at, sha) {
    const parents = (await lines(at, ['rev-list', '--parents', '-1', sha])).trim().split(' ').length - 1; const plus = '+'.repeat(Math.max(1, parents)); const out = []; let file = ''; let inside = false;
    for (const l of (await lines(at, [...ONE, '-p', ...PLAIN, '--no-renames', '--unified=0', sha])).split('\n')) {
      if (l.startsWith('diff ')) inside = false; else if (l.startsWith('@@')) inside = true;
      else if (!inside) { if (l.startsWith('+++ ')) file = l.slice(4).replace(/\t$/, '').replace(/^("?)b\//, '$1'); } else if (l.startsWith(plus)) out.push([file, l.slice(plus.length)]);
    }
    return out;
  }

  // Every commit of the ticket, newest first, whether the address has it already or not. What JB's word covers.
  const ownLine = (at, { base, tip }) => shas(at, ['--first-parent', `${base}..${tip}`]);
  // Every commit in the tip's history that is not in the ones given. A commit that is not here is left out, which can
  // only make the list longer. What the address has on other branches is never taken as known: such a branch can be
  // gone in the moment of the write, and then its commits would go out without a word to JB.
  async function beyond(at, tip, ...given) {
    const known = []; for (const sha of given) if (sha && (await merge.git(at, ['cat-file', '-e', `${sha}^{commit}`])).ok) known.push(sha);
    return shas(at, [tip, ...(known.length ? ['--not', ...known] : [])]);
  }
  // What a write carries that JB was not shown. Known are the main and the development his card was about, and for a
  // merge the development it is made on. The merge commit itself, checked by its parents and its tree (merge.impure),
  // is the one exception, and only for development.
  const extraOf = async (at, { name, branch, sha, expected, approved }) => (await beyond(at, sha, approved.against, approved.trunk, name === branch ? null : expected)).filter((x) => !approved.commits.includes(x) && !(x === sha && name !== branch));

  const commitsOf = async (at, list) => (list.length ? (await lines(at, ['log', '--no-walk=unsorted', '-z', '--format=%H%x1f%s%x1f%cI', ...list])).split('\0').filter(Boolean).map((l) => { const [sha, subject, when] = l.split('\x1f'); return { sha, subject, at: Date.parse(when) }; }) : []);

  async function merged(at, { against, tip }) { const p = await merge.preview(at, { development: against, tip }); if (!p.ok) throw new Error(p.why); return p; }

  // What development gets: the difference between it and the merged files.
  // tree: the merged files, when the conflicts in them were solved. Without it they are the automatic merge.
  async function gainOf(at, { base, against, tip, tree: solved = null }) {
    const tree = solved ?? (await merged(at, { against, tip })).tree; const own = new Set(); const line = await ownLine(at, { base, tip });
    for (const sha of await shas(at, ['--first-parent', '--no-merges', `${base}..${tip}`])) for (const n of await names(at, ONE, [sha])) own.add(n);
    const parts = (await lines(at, ['diff', ...PLAIN, '-M', '--numstat', '-z', against, tree])).split('\0'); const files = [];
    for (let i = 0; i < parts.length - 1; i += 1) {
      const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(parts[i]); if (!m) throw new Error('git diff: an answer that cannot be read');
      const from = m[3] ? null : parts[i + 1]; const name = m[3] || parts[i + 2]; if (!m[3]) i += 2;
      files.push({ name, ...(from ? { from } : {}), added: Number(m[1]) || 0, removed: Number(m[2]) || 0, binary: m[1] === '-', own: own.has(name) });
    }
    files.sort((a, b) => Number(b.own) - Number(a.own)); const sum = (k) => files.reduce((n, f) => n + f[k], 0); const all = await shas(at, [`${against}..${tip}`]);
    return { files, added: sum('added'), removed: sum('removed'), more: all.filter((x) => !line.includes(x)).length };
  }

  // from: the name the file had, when it was renamed.
  async function diffOf(at, { against, tip, file, from = null, tree: solved = null }) {
    const tree = solved ?? (await merged(at, { against, tip })).tree; const r = await lines(at, ['--literal-pathspecs', 'diff', ...PLAIN, '-M', against, tree, '--', ...(from ? [from] : []), file]);
    return Buffer.byteLength(r) > DIFF_MAX ? { text: Buffer.from(r).subarray(0, DIFF_MAX).toString('utf8').replace(/\uFFFD$/, ''), clipped: true } : { text: r, clipped: false };
  }

  // What stands in the way of sending this branch, in JB's words. Contents are never shown.
  // against, trunk: development and main as they are now. published: packages that have to come from the registry.
  async function problems(at, { base, against, trunk = null, tip, published = [] }) {
    if (!base || !(await merge.git(at, ['merge-base', '--is-ancestor', base, tip])).ok) return ['The branch no longer starts where the ticket began, so it is not known which commits are the ticket\'s.'];
    const out = []; const line = await ownLine(at, { base, tip }); const foreign = (await beyond(at, tip, against, trunk)).filter((x) => !line.includes(x));
    if (foreign.length) { const s = await subjects(at, foreign.slice(0, 5)); out.push(`It also carries ${count(foreign.length, 'commit')} that came in from elsewhere: ${s.map((x) => `"${x.slice(0, 80)}"`).join(', ')}${foreign.length > 5 ? ' and more' : ''}.`); }
    const hidden = new Map(); const keys = new Map(); const note = (map, name, sha) => { if (!map.has(name)) map.set(name, sha.slice(0, 7)); };
    const look = [...line, ...foreign].reverse(); if (look.length > LOOK_MAX) return [...out, `It has ${look.length} commits, more than the company looks through.`];
    for (const sha of look) {
      for (const n of await names(at, ONE, [sha])) if (isPrivate(n) && (await merge.git(at, ['cat-file', '-e', `${sha}:${n}`])).ok) note(hidden, n, sha); // taken away is no harm
      for (const [file, text] of await added(at, sha)) if (holdsKey(text)) note(keys, file, sha);
    }
    for (const [name, sha] of hidden) out.push(`Commit ${sha} holds ${name}, a file that belongs on this PC only.`);
    for (const [name, sha] of keys) if (!hidden.has(name)) out.push(`Commit ${sha} puts something that looks like a secret key into ${name}.`);
    const { tree, clean } = await merged(at, { against, tip }); return clean ? [...out, ...await packages(at, { against, tree, published })] : out;
  }

  // What the merged files do to the dependencies, in JB's words.
  async function packages(at, { against, tree, published }) {
    const out = []; const deps = (await names(at, ['diff'], [against, tree])).filter((n) => called(DEPS, n));
    if (deps.length) out.push(`It changes dependencies (${deps.join(', ')}). Whether ${published.length ? published.join(', ') : 'a new version'} is published cannot be checked here.`);
    // Every manifest of the merged files, also one of a package in the repository's own workspace.
    for (const file of published.length ? (await lines(at, ['ls-tree', '-r', '-z', '--name-only', tree])).split('\0').filter((n) => called(MANIFESTS, n)) : []) {
      const text = await lines(at, ['cat-file', 'blob', `${tree}:${file}`]);
      for (const name of published) { const m = new RegExp(`${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}["']?\\s*:\\s*["']?(link|file|workspace|portal):`).exec(text); if (m) out.push(`${file} takes ${name} from a folder on this PC (${m[1]}:), so it would not build anywhere else.`); }
    }
    return out;
  }

  // Why the bot does not get this conflict, as a sentence for JB. null: it does. Only files that both sides changed or
  // both added, with text in them, that are no matter of keys or of what is installed.
  // preview: what merge.preview() said of it. depFiles: what the install of this repository reads.
  async function unsolvable(at, { preview, development, depFiles = [] }) {
    for (const [name, [, ...sides]] of Object.entries(preview.stages)) {
      if (sides.some((e) => e?.mode === '120000')) return `${name} is a link.`; if (sides.some((e) => e?.mode === '160000')) return `${name} is a repository of its own.`;
      if (sides.every(Boolean) && sides[0].mode !== sides[1].mode) return `${name} may be run as a program on one side only.`;
      if (isPrivate(name)) return `${name} is a file that belongs on this PC only.`; if (called([...DEPS, ...MANIFESTS], name)) return `${name} says which dependencies there are, and both sides changed it.`;
    }
    const odd = preview.types.find((x) => !SOLVABLE.includes(x.type)); if (odd) return odd.type === 'CONFLICT (binary)' ? `${odd.paths[0]} is not a text file.` : `${odd.paths[0] ?? 'A file'} was renamed, moved or deleted, or is another kind of file on one side.`;
    const gone = Object.entries(preview.stages).find(([, [, a, b]]) => !a || !b); if (gone) return `${gone[0]} was renamed, moved or deleted on one side.`; if (!preview.conflicts.length) return 'Git does not say which file it is about.';
    const deps = depFiles.length ? await names(at, ['--literal-pathspecs', 'diff'], [development, preview.tree, '--', ...depFiles]) : []; return deps.length ? `The ticket changes ${deps.join(', ')}, which decides what packages are installed.` : null;
  }

  // What is wrong with the files that would be sent, solution included. The commits were looked at by problems(); this
  // looks at what nobody committed yet.
  async function candidate(at, { development, tree, solution, published = [] }) {
    const text = async (e) => (e ? lines(at, ['cat-file', 'blob', e.blob]) : ''); const out = [];
    for (const [name, f] of [...Object.entries(solution.files), ...Object.entries(solution.extra ?? {})]) {
      if (!f.to) continue; if (isPrivate(name)) { out.push(`The solution holds ${name}, a file that belongs on this PC only.`); continue; }
      const before = new Set(); for (const e of Array.isArray(f.from) ? f.from.slice(1) : [f.from]) for (const l of (await text(e)).split('\n')) before.add(l);
      if ((await text(f.to)).split('\n').some((l) => holdsKey(l) && !before.has(l))) out.push(`The solution puts something that looks like a secret key into ${name}.`);
    }
    return [...out, ...await packages(at, { against: development, tree, published })];
  }

  return { unsolvable, candidate, ownLine, extraOf, commitsOf, gainOf, diffOf, problems };
}
