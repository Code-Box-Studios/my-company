// The guard of a ClickUp read run that the Dispatcher holds to a list: only the listed calls get through, each by
// the connector's full tool name and with exactly the listed arguments, each once.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decide } from '../src/hooks/read-guard.mjs';

const GUARD = fileURLToPath(new URL('../src/hooks/read-guard.mjs', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-read-guard-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const T = 'mcp__claude_ai_ClickUp__clickup_get_task'; const C = 'mcp__claude_ai_ClickUp__clickup_get_task_comments';
const task = { tool: T, input: { task_id: 'a1', include: ['description', 'subtasks'] } }; const comments = { tool: C, input: { task_id: 'a1' } };
const call = (tool_name, tool_input) => ({ tool_name, tool_input });
const folder = (name, calls) => { const d = path.join(root, name); fs.mkdirSync(d); if (calls !== undefined) fs.writeFileSync(path.join(d, 'calls.json'), typeof calls === 'string' ? calls : JSON.stringify(calls)); return d; };
const hook = (c, env) => spawnSync(process.execPath, [GUARD], { input: typeof c === 'string' ? c : JSON.stringify(c), encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
const allowed = (r) => { assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, ''); };
const denied = (r) => { assert.equal(r.status, 0, r.stderr); const o = JSON.parse(r.stdout).hookSpecificOutput; assert.equal(o.permissionDecision, 'deny'); return o.permissionDecisionReason; };

test('a listed call is allowed, by its full name and with exactly its arguments', () => {
  assert.deepEqual(decide(call(T, { task_id: 'a1', include: ['description', 'subtasks'] }), [task, comments], []), { allow: true, index: 0 });
  assert.deepEqual(decide(call(T, { include: ['description', 'subtasks'], task_id: 'a1' }), [task, comments], []), { allow: true, index: 0 }); // the order of keys is no difference
  assert.deepEqual(decide(call(C, { task_id: 'a1' }), [task, comments], [0]), { allow: true, index: 1 });
});
test('a call is allowed once for each time it is listed', () => {
  assert.equal(decide(call(C, { task_id: 'a1' }), [comments], [0]).allow, false);
  assert.deepEqual(decide(call(C, { task_id: 'a1' }), [comments, comments], [0]), { allow: true, index: 1 });
});
test('anything else is refused, and the refusal names what is still open', () => {
  for (const c of [call(T, { task_id: 'zz', include: ['description', 'subtasks'] }), call(T, { task_id: 'a1', include: ['description', 'subtasks'], workspace_id: '1' }), call(T, { task_id: 'a1', include: ['subtasks', 'description'] }),
    call(T, { task_id: 'a1' }), call('Bash', { command: 'ls' }), call('mcp__other__clickup_get_task', task.input), call('clickup_get_task', task.input), call(T, null)]) {
    const d = decide(c, [task, comments], []); assert.equal(d.allow, false, JSON.stringify(c)); assert.match(d.reason, /clickup_get_task_comments/);
  }
  assert.match(decide(call(C, { task_id: 'a1' }), [comments], [0]).reason, /every call of this run has been made/);
});
test('ToolSearch is always allowed; a call that cannot be read and a missing list are not', () => {
  assert.equal(decide(call('ToolSearch', { query: 'x' }), null, []).allow, true);
  assert.equal(decide(null, [task], []).allow, false); assert.equal(decide(call(T, task.input), null, []).allow, false); assert.equal(decide(call(T, task.input), 'x', []).allow, false);
});
test('as a hook it lets a listed call through once and counts across processes', () => {
  const dir = folder('count', [task, comments]); const env = { COMPANY_READ_GUARD: dir };
  allowed(hook(call(T, task.input), env)); assert.match(denied(hook(call(T, task.input), env)), /clickup_get_task_comments/);
  allowed(hook(call(C, comments.input), env)); assert.match(denied(hook(call(C, comments.input), env)), /every call/);
  const said = fs.readFileSync(path.join(dir, 'decisions.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); assert.deepEqual(said.map((d) => d.allow), [true, false, true, false]);
});
test('two equal entries let the call through twice', () => {
  const dir = folder('twice', [comments, comments]); const env = { COMPANY_READ_GUARD: dir };
  allowed(hook(call(C, comments.input), env)); allowed(hook(call(C, comments.input), env)); denied(hook(call(C, comments.input), env));
});
test('no folder, an empty folder or a list that is not JSON refuses every call but ToolSearch', () => {
  for (const env of [{}, { COMPANY_READ_GUARD: path.join(root, 'not-there') }, { COMPANY_READ_GUARD: folder('empty') }, { COMPANY_READ_GUARD: folder('junk', 'not json') }, { COMPANY_READ_GUARD: folder('object', '{"a":1}') }]) {
    denied(hook(call(T, task.input), env)); denied(hook('not json', env));
  }
  allowed(hook(call('ToolSearch', { query: 'x' }), { COMPANY_READ_GUARD: folder('search', [task]) }));
});
