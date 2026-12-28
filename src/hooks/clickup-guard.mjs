// Stands in front of every tool of the run that writes a ClickUp status. It lets through one call: the update the
// Dispatcher expects. Claude Code runs it as a PreToolUse hook with onFailure "block", so if this file is missing,
// crashes or hangs, the call is blocked too.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const deny = (reason) => ({ allow: false, reason });
const text = (v) => typeof v === 'string' && v.length > 0;

// call = { tool_name, tool_input }, expect = { task, status }, seen = updates this run was already allowed.
export function decide(call, expect, seen) {
  if (!call || !text(call.tool_name)) return deny('the call could not be read');
  if (!expect || !text(expect.task) || !text(expect.status)) return deny('the Dispatcher expects no update in this run');
  if (call.tool_name === 'ToolSearch') return { allow: true };
  if (!call.tool_name.endsWith('__clickup_update_task')) return deny(`${call.tool_name} is not allowed in this run`);
  const input = call.tool_input;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return deny('the update has no input');
  const keys = Object.keys(input).sort();
  if (keys.length !== 2 || keys[0] !== 'status' || keys[1] !== 'task_id') return deny('an update may carry task_id and status and nothing else');
  if (input.task_id !== expect.task) return deny('this is not the task the Dispatcher expects');
  if (input.status !== expect.status) return deny('this is not the status the Dispatcher expects');
  if (seen > 0) return deny('the update was already made in this run');
  return { allow: true };
}

async function readStdin() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

async function main() {
  let decision;
  try {
    let call = null;
    try { call = JSON.parse(await readStdin()); } catch { /* an unreadable call is denied below */ }
    const dir = process.env.COMPANY_GUARD_DIR;
    const expect = { task: process.env.COMPANY_EXPECT_TASK, status: process.env.COMPANY_EXPECT_STATUS };
    if (!text(dir) || !fs.statSync(dir).isDirectory()) throw new Error('no guard folder');
    decision = decide(call, expect, 0);
    if (decision.allow && call.tool_name !== 'ToolSearch') {
      // The marker is made with the exclusive flag: of two calls at one moment only one makes it.
      try { fs.writeFileSync(path.join(dir, 'update-allowed'), new Date().toISOString(), { flag: 'wx' }); }
      catch (e) { if (e.code !== 'EEXIST') throw e; decision = decide(call, expect, 1); }
    }
    fs.appendFileSync(path.join(dir, 'decisions.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), tool_name: call?.tool_name ?? null, tool_input: call?.tool_input ?? null, allow: decision.allow, reason: decision.reason ?? null })}\n`);
  } catch (e) {
    decision = deny(`the guard could not do its work: ${e.message}`);
  }
  if (!decision.allow) {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: decision.reason } }));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(() => process.exit(0), () => {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'the guard failed' } }));
    process.exit(0);
  });
}
