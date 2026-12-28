// One setupWorktree with the real sandbox, in a process of its own, so that P10 can kill it at a chosen moment.
//   node proofs/p10-child.mjs '<json: { cfg, ticket, stateDir, tools, attempt, records }>'
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { setupWorktree } from '../src/git.mjs';
import { sandboxed } from '../src/sandbox.mjs';

// What the Dispatcher keeps in state.worktrees, kept in a file here.
export function fileRecords(file) {
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  return { recorded: (w) => read()[w] ?? null, record: (w, depsKey) => { const all = read(); all[w] = { depsKey }; fs.writeFileSync(file, JSON.stringify(all)); } };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = JSON.parse(process.argv[2]);
  const r = await setupWorktree(a.cfg, a.ticket, { stateDir: a.stateDir, sandboxed, tools: a.tools, attempt: a.attempt, ...fileRecords(a.records) });
  process.stdout.write(JSON.stringify(r));
}
