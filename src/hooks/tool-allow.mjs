// Stands in front of every tool of a ClickUp read run and lets through only the tools named in its arguments.
// A read run needs no built-in tool except ToolSearch, but Claude Code gives it others (web search, sub-agents,
// file tools), and ticket text is written by other people. Claude Code runs this as a PreToolUse hook with
// onFailure "block": when this file is missing, crashes or hangs, the call is blocked too.
import { pathToFileURL } from 'node:url';

export function allowed(call, names) {
  if (!call || typeof call.tool_name !== 'string' || !call.tool_name) return { allow: false, reason: 'the call could not be read' };
  if (!Array.isArray(names) || !names.includes(call.tool_name)) return { allow: false, reason: `${call.tool_name} is not a tool of this run` };
  return { allow: true };
}

async function main() {
  let call = null;
  try { let data = ''; for await (const chunk of process.stdin) data += chunk; call = JSON.parse(data); } catch { /* denied below */ }
  const decision = allowed(call, process.argv.slice(2));
  if (!decision.allow) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: decision.reason } }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(() => process.exit(0), () => {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'the guard failed' } }));
    process.exit(0);
  });
}
