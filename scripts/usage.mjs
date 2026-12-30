// `npm run usage`: what each turn of the bots used, from the company's own log. It reads and changes nothing, and
// nothing in the company decides by it.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig } from '../src/config.mjs';

const count = (v) => (Number.isFinite(v) ? v : null);
const plus = (...v) => (v.some((x) => count(x) == null) ? null : v.reduce((a, b) => a + b, 0));

// One turn's log. Claude counts what is sent new, read from the cache and written to it apart, for this turn alone.
// Codex gives one number for all of it, for its whole conversation up to here.
// → { engine, thread, commands, input, cached, output }, null for what the log does not say
export function readTurn(text) {
  const out = { engine: null, thread: null, commands: 0, input: null, cached: null, output: null }; const sent = new Map(); let result = null;
  for (const line of String(text ?? '').split('\n')) {
    let o; try { o = JSON.parse(line); } catch { continue; } if (!o || typeof o !== 'object') continue;
    if (o.type === 'thread.started') { out.engine = 'codex'; out.thread = o.thread_id ?? null; }
    else if (o.type === 'item.completed' && o.item?.type === 'command_execution') out.commands += 1;
    else if (o.type === 'turn.completed') { out.input = count(o.usage?.input_tokens); out.cached = count(o.usage?.cached_input_tokens); out.output = count(o.usage?.output_tokens); }
    else if (o.type === 'system' && o.subtype === 'init') { out.engine = 'claude'; out.thread = o.session_id ?? null; }
    else if (o.type === 'assistant') { out.commands += (Array.isArray(o.message?.content) ? o.message.content : []).filter((c) => c?.type === 'tool_use').length; if (o.message?.usage) sent.set(o.message.id, o.message.usage); }
    else if (o.type === 'result' && o.usage) result = o.usage;
  }
  if (out.engine !== 'claude') return out;
  // A turn that was cut off has no result. What was sent is on every message; what came out in all is nowhere.
  const parts = result ? [result] : [...sent.values()]; if (!parts.length) return out;
  const all = (key) => parts.reduce((a, u) => plus(a, u[key]), 0);
  out.cached = all('cache_read_input_tokens'); out.input = plus(all('input_tokens'), out.cached, all('cache_creation_input_tokens')); out.output = result ? count(result.output_tokens) : null;
  return out;
}

// events: the company's log, oldest first. logOf(turn event) → the text of its log | null. codeOf(ticket id) → its code.
export function rowsOf(events, { logOf, codeOf }) {
  const ends = new Map(events.filter((e) => e.type === 'turn-ended' || e.type === 'job-ended').map((e) => [e.attempt, e])); const before = new Map(); // Codex conversation → its last reading, and the turns without one since
  return events.filter((e) => e.type === 'turn' || (e.type === 'job' && e.ticket)).map((e) => {
    const t = readTurn(logOf(e)); const end = ends.get(e.attempt); const ms = end ? Date.parse(end.at) - Date.parse(e.at) : NaN;
    const row = { ticket: codeOf(e.ticket) ?? '?', step: e.step, bot: e.bot, how: e.resume ? 'resumed' : 'new', commands: t.commands, minutes: Number.isFinite(ms) ? Math.round(ms / 6000) / 10 : null, input: t.input, cached: t.cached, output: t.output, note: '' };
    const last = t.engine === 'codex' && t.thread ? before.get(t.thread) : null;
    if (t.input == null) {
      row.note = 'unknown'; if (last) last.missed += 1;
      // With no log nobody knows which conversation it was: any of this bot's on this ticket.
      else if (!t.thread) for (const x of before.values()) if (x.of === `${e.ticket} ${e.bot}`) x.lost += 1;
      return row;
    }
    if (t.engine !== 'codex') return row;
    before.set(t.thread, { input: t.input, cached: t.cached, output: t.output, missed: 0, lost: 0, of: `${e.ticket} ${e.bot}` });
    if (!e.resume) return row;
    if (!last || t.input < last.input) { row.note = 'total of the conversation'; return row; }
    const less = (key) => (t[key] == null || last[key] == null ? null : Math.max(0, t[key] - last[key]));
    return Object.assign(row, { input: less('input'), cached: less('cached'), output: less('output'), note: last.lost ? `≈ over up to ${last.missed + last.lost + 1} turns` : last.missed ? `≈ over ${last.missed + 1} turns` : '≈' });
  });
}

export function table(rows) {
  if (!rows.length) return 'No turn has run yet.';
  const num = (v) => (v == null ? '?' : v.toLocaleString('en-US')); const cols = ['ticket', 'step', 'bot', 'conversation', 'commands', 'minutes', 'input', 'cached', 'output', ''];
  const body = rows.map((r) => [r.ticket, r.step, r.bot, r.how, num(r.commands), r.minutes == null ? '?' : r.minutes.toFixed(1), num(r.input), num(r.cached), num(r.output), r.note]);
  const wide = cols.map((c, i) => Math.max(c.length, ...body.map((b) => b[i].length)));
  return [cols, ...body].map((b) => b.map((v, i) => (i >= 4 && i <= 8 ? v.padStart(wide[i]) : v.padEnd(wide[i]))).join('  ').trimEnd()).join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { stateDir } = loadConfig(); const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
  const events = (read(path.join(stateDir, 'events.jsonl')) ?? '').split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
  let tickets = {}; try { tickets = JSON.parse(read(path.join(stateDir, 'state.json')) ?? '{}').tickets ?? {}; } catch { /* the codes are not known then */ }
  const codeOf = (id) => tickets[id]?.code ?? null;
  console.log(table(rowsOf(events, { codeOf, logOf: (e) => (codeOf(e.ticket) ? read(path.join(stateDir, 'logs', codeOf(e.ticket), `${path.basename(String(e.attempt))}.jsonl`)) : null) })));
  console.log('\nTokens. input holds the cached part. "≈": a Codex conversation reports only its total, so this is the difference to its turn before.');
}
