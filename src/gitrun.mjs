// How the Dispatcher runs git. Two rules:
//  - No hook of a repository runs for the Dispatcher: a bot could have edited it.
//  - In a worktree a bot has worked in, git is never left to find the repository by itself. A bot can replace
//    the worktree's `.git` with a folder of its own, and a config in there (fsmonitor, filters, gpg.program)
//    would then run the bot's commands with the Dispatcher's rights. So every command names the git folder
//    inside JB's main checkout, which no bot can write, and the worktree's own `.git` is never read.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const HOOKS_OFF = ['-c', 'core.hooksPath=/dev/null'];
const run = (args, { cwd, env, input } = {}) => {
  const r = spawnSync('git', [...HOOKS_OFF, ...args], { cwd, env: env ?? process.env, input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, code: r.status ?? 1, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
};

// git in one of JB's own checkouts.
export const repoGit = (repo, args, opts = {}) => run(args, { ...opts, cwd: repo });

const trusted = new Map(); // real path of a worktree → its git folder in the main checkout
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

// Finds the git folder of a worktree by looking in the main checkout, never in the worktree.
export function gitDirOf(repo, worktree) {
  const main = path.join(real(repo), '.git'); const wt = real(worktree);
  if (wt === real(repo)) return main;
  const dir = path.join(main, 'worktrees');
  let names = []; try { names = fs.readdirSync(dir); } catch { return null; }
  for (const name of names) {
    let points; try { points = fs.readFileSync(path.join(dir, name, 'gitdir'), 'utf8').trim(); } catch { continue; }
    if (real(path.dirname(points)) === wt) return path.join(dir, name);
  }
  return null;
}

// Says: this folder is a worktree of that checkout. Until it is said, worktreeGit refuses the folder.
export function trust(worktree, repo) {
  const gitDir = gitDirOf(repo, worktree);
  if (!gitDir) throw new Error(`${worktree} is not a worktree of ${repo}`);
  trusted.set(real(worktree), gitDir);
  return gitDir;
}

// When the worktree's HEAD came to be where it is, in ms, by git's own log of its moves. null when that is not known.
export function movedAt(worktree) {
  const gitDir = trusted.get(real(worktree)); if (!gitDir) return null;
  let last; try { last = fs.readFileSync(path.join(gitDir, 'logs', 'HEAD'), 'utf8').trimEnd().split('\n').at(-1); } catch { return null; }
  const m = /^[0-9a-f]+ ([0-9a-f]+) [^\t]*> (\d+) [+-]\d{4}(\t|$)/.exec(last ?? ''); const head = worktreeGit(worktree, ['rev-parse', 'HEAD']);
  return m && head.ok && head.out === m[1] ? Number(m[2]) * 1000 : null;
}

// What a new process knows: nothing. For the tests, whose "restart" stays in one process.
export const forget = () => trusted.clear();

export function worktreeGit(worktree, args, opts = {}) {
  const gitDir = trusted.get(real(worktree));
  if (!gitDir) throw new Error(`git was asked to run in ${worktree}, which is not a known worktree`);
  return run([`--git-dir=${gitDir}`, `--work-tree=${real(worktree)}`, ...args], { ...opts, cwd: real(worktree) });
}
