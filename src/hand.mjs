// The sessions JB runs by hand: Claude and Codex processes of his that the company did not start. Read from /proc
// and from each session's transcript. Reads only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { projectFolder } from './memory.mjs';

const read = (file) => fs.readFileSync(file, 'utf8');
const under = (dir, root) => dir === root || dir.startsWith(root + path.sep);

function kindOf(comm, argv) {
  const names = [comm, path.basename(argv[0] ?? '')];
  if (names.includes('claude')) return 'claude';
  if (names.includes('codex')) return 'codex';
  return null;
}

export function officeOf(cwd, repos = [], home = os.homedir()) {
  for (const r of repos) if ([r.path, r.worktreeDir].filter(Boolean).some((root) => under(cwd, root))) return r.office ?? 'browns';
  if (under(cwd, path.join(home, 'Documents', 'Github'))) return 'browns';
  if (under(cwd, path.join(home, 'Documents', 'cbs'))) return 'cbs';
  return null;
}

// When a session's transcript last changed, in ms, or null. Codex keeps its transcript open; Claude's is in the
// project folder named after the working folder.
export function transcriptOf({ pid, kind, cwd, argv, procRoot = '/proc', home = os.homedir() }) {
  const mtime = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return null; } };
  const newest = (times) => { const t = times.filter((x) => x != null); return t.length ? Math.max(...t) : null; };
  if (kind === 'codex') {
    const fds = path.join(procRoot, String(pid), 'fd'); let names = []; try { names = fs.readdirSync(fds); } catch { return null; }
    return newest(names.map((n) => { try { const to = fs.readlinkSync(path.join(fds, n)); return to.endsWith('.jsonl') ? mtime(to) : null; } catch { return null; } }));
  }
  const dir = path.join(home, '.claude', 'projects', projectFolder(cwd));
  const at = argv.findIndex((a) => a === '--resume' || a === '-r' || a === '--session-id'); const id = at === -1 ? null : argv[at + 1];
  if (id && /^[0-9a-f-]{36}$/.test(id)) { const t = mtime(path.join(dir, `${id}.jsonl`)); if (t != null) return t; }
  let names = []; try { names = fs.readdirSync(dir); } catch { return null; }
  return newest(names.filter((n) => n.endsWith('.jsonl')).map((n) => mtime(path.join(dir, n))));
}

export function handSessions({ procRoot = '/proc', repos = [], now = Date.now(), transcriptOf: lastChange = transcriptOf, home = os.homedir() } = {}) {
  const found = [];
  let pids = []; try { pids = fs.readdirSync(procRoot).filter((n) => /^\d+$/.test(n)); } catch { return []; }
  for (const pid of pids) {
    const at = (name) => path.join(procRoot, pid, name);
    try { // a process can end between two reads: it is skipped
      const argv = read(at('cmdline')).split('\0').filter(Boolean);
      const kind = kindOf(read(at('comm')).trim(), argv);
      if (!kind) continue;
      if (read(at('environ')).split('\0').some((v) => v.startsWith('COMPANY_ATTEMPT='))) continue; // the company's own
      const cwd = fs.readlinkSync(at('cwd'));
      let parent = null; try { parent = Number(read(at('stat')).replace(/^.*\) /, '').split(' ')[1]); } catch { /* no stat: no parent known */ }
      found.push({ pid: Number(pid), kind, cwd, argv, parent });
    } catch { continue; }
  }
  // A helper process a session started for itself is not a second session.
  const sessions = found.filter((p) => !found.some((q) => q.pid === p.parent && q.kind === p.kind));
  return sessions.sort((a, b) => a.pid - b.pid).map(({ pid, kind, cwd, argv }) => {
    let changed = null; try { changed = lastChange({ pid, kind, cwd, argv, procRoot, home }); } catch { /* unreadable: not working */ }
    return { pid, kind, cwd, office: officeOf(cwd, repos, home), working: changed != null && now - changed <= 30_000 };
  });
}
