import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { allowed } from '../src/hooks/tool-allow.mjs';

const HOOK = fileURLToPath(new URL('../src/hooks/tool-allow.mjs', import.meta.url));
const names = ['ToolSearch', 'mcp__claude_ai_ClickUp__clickup_get_task'];
const hook = (stdin, args = names) => spawnSync(process.execPath, [HOOK, ...args], { input: stdin, encoding: 'utf8', env: { PATH: process.env.PATH } });
const denied = (r) => { assert.equal(r.status, 0, r.stderr); assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny'); };

test('a named tool is allowed, every other tool is not', () => {
  assert.equal(allowed({ tool_name: 'ToolSearch' }, names).allow, true); assert.equal(allowed({ tool_name: names[1] }, names).allow, true);
  for (const t of ['WebSearch', 'Write', 'Task', 'Bash', 'mcp__claude_ai_ClickUp__clickup_update_task', 'mcp__claude_ai_ClickUp__clickup_get_task_comments']) assert.equal(allowed({ tool_name: t }, names).allow, false, t);
});
test('a call that cannot be read, or an empty list, allows nothing', () => { assert.equal(allowed(null, names).allow, false); assert.equal(allowed({}, names).allow, false); assert.equal(allowed({ tool_name: 'ToolSearch' }, []).allow, false); assert.equal(allowed({ tool_name: 'ToolSearch' }, undefined).allow, false); });
test('as a hook: silent for a named tool, deny on stdout for the rest, always exit 0', () => {
  const ok = hook(JSON.stringify({ tool_name: 'ToolSearch', tool_input: {} })); assert.equal(ok.status, 0); assert.equal(ok.stdout, '');
  denied(hook(JSON.stringify({ tool_name: 'WebSearch', tool_input: { query: 'x' } }))); denied(hook('not json')); denied(hook(JSON.stringify({ tool_name: 'ToolSearch' }), []));
});
