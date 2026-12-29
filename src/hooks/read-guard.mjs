// Stands in front of every tool of a ClickUp read run that the Dispatcher holds to a list. It lets through only
// the calls of that list: each by the connector's full tool name, with exactly the listed arguments, as often as
// it is listed. Ticket text is written by other people and passes through such a run; whatever it says, the run
// cannot read another task, another comment or another attachment. Claude Code runs this as a PreToolUse hook
// with onFailure "block": when this file is missing, crashes or hangs, the call is blocked too.
//
// The list is `calls.json` in the folder COMPANY_READ_GUARD names: [{ tool, input }]. A call that was let through
// leaves `used-<index>` there, made with the exclusive flag, so of two equal calls at one moment only one takes it.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const deny = (reason) => ({ allow: false, reason });
const plain = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

// The same value: the same keys in any order, arrays in the same order, everything else identical.
function same(a, b) {
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (plain(a) || plain(b)) {
    if (!plain(a) || !plain(b)) return false;
    const ka = Object.keys(a).sort(); const kb = Object.keys(b).sort();
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same(a[k], b[k]));
  }
  return a === b;
}

// call = { tool_name, tool_input }, calls = the list, used = the indexes already let through.
export function decide(call, calls, used = []) {
  if (!call || typeof call.tool_name !== 'string' || !call.tool_name) return deny('the call could not be read');
  if (call.tool_name === 'ToolSearch') return { allow: true };
  if (!Array.isArray(calls)) return deny('the Dispatcher listed no call for this run');
  const open = calls.map((c, index) => ({ c, index })).filter(({ c, index }) => plain(c) && typeof c.tool === 'string' && !used.includes(index));
  const hit = plain(call.tool_input) ? open.find(({ c }) => c.tool === call.tool_name && same(c.input ?? {}, call.tool_input)) : null;
  if (hit) return { allow: true, index: hit.index };
  if (!open.length) return deny('every call of this run has been made');
  return deny(`this is not a call of this run. Still open, each with exactly these arguments and no other: ${open.map(({ c }) => `${c.tool} ${JSON.stringify(c.input ?? {})}`).join('; ')}`);
}

async function main() {
  let decision; let call = null;
  try {
    try { let data = ''; for await (const chunk of process.stdin) data += chunk; call = JSON.parse(data); } catch { /* an unreadable call is denied below */ }
    const dir = process.env.COMPANY_READ_GUARD;
    if (typeof dir !== 'string' || !dir || !fs.statSync(dir).isDirectory()) throw new Error('no guard folder');
    const calls = JSON.parse(fs.readFileSync(path.join(dir, 'calls.json'), 'utf8'));
    if (!Array.isArray(calls)) throw new Error('no list of calls');
    const used = fs.readdirSync(dir).map((n) => /^used-(\d+)$/.exec(n)).filter(Boolean).map((m) => Number(m[1]));
    for (;;) {
      decision = decide(call, calls, used);
      if (!decision.allow || decision.index == null) break;
      try { fs.writeFileSync(path.join(dir, `used-${decision.index}`), new Date().toISOString(), { flag: 'wx' }); break; }
      catch (e) { if (e.code !== 'EEXIST') throw e; used.push(decision.index); } // another call took it at the same moment
    }
    fs.appendFileSync(path.join(dir, 'decisions.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), tool_name: call?.tool_name ?? null, allow: decision.allow, reason: decision.reason ?? null })}\n`);
  } catch (e) {
    decision = call?.tool_name === 'ToolSearch' ? { allow: true } : deny(`the guard could not do its work: ${e.message}`);
  }
  if (!decision.allow) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: decision.reason } }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(() => process.exit(0), () => {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'the guard failed' } }));
    process.exit(0);
  });
}
