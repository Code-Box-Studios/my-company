#!/usr/bin/env node
// A status line command for JB's own Claude Code. Claude Code gives a status line command the plan's two usage
// windows, and gives them to nothing else, so this is how the company's limits board learns them. JB adds it to his
// own settings himself (docs/setup.md); the company never edits them.
//
//   node limits-statusline.mjs                    prints "5h 42% · week 17%"
//   node limits-statusline.mjs -- <his command>   keeps the reading, then runs his command with the same input
//
// Nothing this file does wrong may show in his status line or stop his command.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const MAX_INPUT = 1024 * 1024;
const stateDir = process.env.COMPANY_STATE_DIR || path.join(os.homedir(), '.local', 'state', 'my-company');

// A window is kept only as the docs give it: a number from 0 to 100 and a reset time in Unix seconds.
function windowOf(w) {
  if (!w || typeof w !== 'object') return null;
  const used = w.used_percentage; const resets = w.resets_at;
  if (typeof used !== 'number' || !(used >= 0 && used <= 100)) return null;
  if (typeof resets !== 'number' || !(resets > 0) || !Number.isFinite(resets)) return null;
  return { used, resetsAt: Math.round(resets * 1000) };
}

function keep(text) {
  if (text.length > MAX_INPUT) return null;
  let input; try { input = JSON.parse(text); } catch { return null; }
  const limits = input?.rate_limits;
  if (!limits || typeof limits !== 'object') return null; // no figures in this input: the last reading stays
  const reading = { at: Date.now(), five_hour: windowOf(limits.five_hour), seven_day: windowOf(limits.seven_day) };
  try {
    const dir = path.join(stateDir, 'limits'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = path.join(dir, `.claude-${process.pid}.tmp`);
    fs.writeFileSync(tmp, `${JSON.stringify(reading)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, path.join(dir, 'claude.json'));
  } catch { /* the board shows no reading; his status line is not touched */ }
  return reading;
}

const chunks = []; let size = 0;
process.stdin.on('data', (d) => { chunks.push(d); size += d.length; });
process.stdin.on('error', () => {});
process.stdin.on('end', () => {
  const raw = Buffer.concat(chunks, size);
  let reading = null; try { reading = keep(raw.toString('utf8')); } catch { /* never his problem */ }
  const at = process.argv.indexOf('--'); const own = at === -1 ? [] : process.argv.slice(at + 1);
  if (!own.length) {
    const parts = [reading?.five_hour ? `5h ${Math.round(reading.five_hour.used)}%` : null, reading?.seven_day ? `week ${Math.round(reading.seven_day.used)}%` : null].filter(Boolean);
    if (parts.length) process.stdout.write(`${parts.join(' · ')}\n`);
    return;
  }
  const child = spawn(own[0], own.slice(1), { stdio: ['pipe', 'inherit', 'inherit'] });
  child.on('error', () => process.exit(0)); // his command is not there: an empty status line
  child.on('close', (code) => process.exit(code ?? 0));
  child.stdin.on('error', () => {});
  child.stdin.end(raw);
});
