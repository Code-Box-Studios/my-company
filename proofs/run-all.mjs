// Runs the proofs one after another (never two at once: each starts a model) and writes the results table.
//   node proofs/run-all.mjs            all of them
//   node proofs/run-all.mjs 7 8        only these
//   node proofs/run-all.mjs --report   run nothing, write the table from the results already there
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO, readResult, have, SOCAT_DIR } from './lib.mjs';

const FILES = { 1: 'p01-claude-resume', 2: 'p02-codex-resume', 3: 'p03-claude-midturn', 4: 'p04-worker-limits', 5: 'p05-taqa-limits', 6: 'p06-model-effort', 7: 'p07-clickup-read', 8: 'p08-status-guard', 9: 'p09-plan-brief', 10: 'p10-setup-paths', 11: 'p11-taqa-pictures', 12: 'p12-no-sandbox-no-run', 13: 'p13-turn-process', 14: 'p14-codex-limits' };
const STOP = new Set([1, 2, 4, 5, 8, 9, 10, 11, 12, 13]); // a failing "Stop" row ends the build until JB decides
const WHAT = {
  1: 'worker: a resumed turn remembers the first', 2: 'TA/QA: a resumed turn remembers the first', 3: 'worker: a message sent into a running turn',
  4: 'worker: limits, fresh and resumed', 5: 'TA/QA: limits, fresh and resumed', 6: 'model and effort change on a resumed conversation',
  7: 'ClickUp: the list read with tags, to its last page, and one ticket', 8: 'ClickUp status: the guard decides before the call is sent',
  9: 'worker: a plan brief loads nothing of JB\'s and ends with a plan', 10: 'Setup paths: no secret, no hook, no code of a branch with the Dispatcher\'s rights (Task 7)', 11: 'TA/QA: a picture of a local page, inside the view', 12: 'worker: no sandbox, no run (added 2026-12-28)', 13: 'the turn process with the real claude: fresh, a message into the turn, resumed (added 2026-12-28)',
  14: 'ChatGPT limits: the Codex app-server gives the windows of the company login (added 2026-12-28)',
};
const DOC = path.join(REPO, 'docs', 'superpowers', 'proofs', '2026-12-29-headless.md');
const START = '<!-- results:start -->'; const END = '<!-- results:end -->';

const args = process.argv.slice(2); const reportOnly = args.includes('--report');
const picked = args.filter((a) => /^\d+$/.test(a)).map(Number);
const order = (picked.length ? picked : Object.keys(FILES).map(Number)).filter((n) => fs.existsSync(path.join(REPO, 'proofs', `${FILES[n]}.mjs`)));

if (!reportOnly) for (const n of order) spawnSync(process.execPath, [path.join(REPO, 'proofs', `${FILES[n]}.mjs`)], { stdio: 'inherit' });

const cell = (t) => String(t ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const rows = Object.keys(FILES).map(Number).map((n) => {
  const r = readResult(n);
  const status = !r ? 'not run' : r.status === 'SKIP' ? 'not run' : r.status;
  return `| P${n} | ${WHAT[n]} | ${STOP.has(n) ? 'Stop' : 'Fallback'} | **${status}** | ${r ? r.at.slice(0, 10) : ''} | ${r?.costUsd != null ? `$${r.costUsd}` : ''} | ${cell(r?.note ?? (n === 10 ? 'written and run in Task 7' : n === 14 ? 'until it has passed, the ChatGPT row of the limits board rests on the documented shape of the answer alone' : ''))} | ${cell(r?.fallback ?? '')} |`;
});
const table = [START, '', '| Proof | What it shows | If it fails | Result | Date | Cost | Note | Fallback taken |', '|---|---|---|---|---|---|---|---|', ...rows, '',
  `Prerequisites when this table was written: bwrap ${have.bwrap ? 'yes' : 'NO'}, socat ${have.socat ? (SOCAT_DIR ? 'yes (the company\'s own copy from the Fedora package, not installed system-wide)' : 'yes') : 'NO'}, flock ${have.flock ? 'yes' : 'NO'}, company Codex login ${have.codexLogin ? 'yes' : 'NO'}.`, '', END].join('\n');
if (fs.existsSync(DOC)) {
  const doc = fs.readFileSync(DOC, 'utf8'); const a = doc.indexOf(START); const b = doc.indexOf(END);
  if (a !== -1 && b !== -1) fs.writeFileSync(DOC, doc.slice(0, a) + table + doc.slice(b + END.length));
}
const stops = Object.keys(FILES).map(Number).filter((n) => STOP.has(n) && readResult(n)?.status !== 'PASS');
console.log(stops.length ? `\nThe gate is closed: ${stops.map((n) => `P${n}`).join(', ')} ${stops.length === 1 ? 'has' : 'have'} not passed.` : '\nThe gate is open: every Stop row passed.');
process.exit(stops.length ? 1 : 0);
