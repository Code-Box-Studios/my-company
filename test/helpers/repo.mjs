// A scratch repository for the tests: `main` with one commit, and a bare remote named origin that has it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// JB's own git settings (signing, hooks, aliases) must not reach the tests.
process.env.GIT_CONFIG_GLOBAL = '/dev/null';
process.env.GIT_CONFIG_NOSYSTEM = '1';

export const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export function tempRepo(files = { 'README.md': '# scratch\n' }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-repo-'));
  const repo = path.join(root, 'repo'); const remote = path.join(root, 'remote.git');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Test JB'); git(repo, 'config', 'user.email', 'jb@scratch.invalid');
  for (const [name, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), text); }
  git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'first');
  git(root, 'clone', '-q', '--bare', repo, remote);
  git(repo, 'remote', 'add', 'origin', remote); git(repo, 'fetch', '-q', 'origin');
  return { root, repo, remote, remove: () => fs.rmSync(root, { recursive: true, force: true }) };
}
