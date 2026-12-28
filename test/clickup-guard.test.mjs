import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decide } from '../src/hooks/clickup-guard.mjs';

const GUARD = fileURLToPath(new URL('../src/hooks/clickup-guard.mjs', import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-guard-'));
test.after(() => { try { fs.chmodSync(path.join(root, 'ro'), 0o700); } catch {} fs.rmSync(root, { recursive: true, force: true }); });
const newDir = (name) => { const d = path.join(root, name); fs.mkdirSync(d); return d; };
const hook = (stdin, env) => spawnSync(process.execPath, [GUARD], { input: stdin, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
const denied = (r) => { assert.equal(r.status, 0, r.stderr); const o = JSON.parse(r.stdout); assert.equal(o.hookSpecificOutput.hookEventName, 'PreToolUse'); assert.equal(o.hookSpecificOutput.permissionDecision, 'deny'); assert.ok(o.hookSpecificOutput.permissionDecisionReason); return o; };

const expect = { task: 'abc123', status: 'dev review' }; const upd = (input) => ({ tool_name: 'mcp__claude_ai_ClickUp__clickup_update_task', tool_input: input });
const right = JSON.stringify(upd({ task_id: 'abc123', status: 'dev review' }));
const envFor = (dir) => ({ COMPANY_EXPECT_TASK: 'abc123', COMPANY_EXPECT_STATUS: 'dev review', COMPANY_GUARD_DIR: dir });

test('the expected update is allowed once', () => { assert.equal(decide(upd({ task_id: 'abc123', status: 'dev review' }), expect, 0).allow, true); assert.equal(decide(upd({ task_id: 'abc123', status: 'dev review' }), expect, 1).allow, false); });
test('another task, another status, an extra field or a missing one is denied', () => { for (const i of [{ task_id: 'zzz', status: 'dev review' }, { task_id: 'abc123', status: 'done' }, { task_id: 'abc123', status: 'dev review', name: 'x' }, { task_id: 'abc123' }]) assert.equal(decide(upd(i), expect, 0).allow, false); });
test('every other tool is denied, ToolSearch is not', () => { assert.equal(decide({ tool_name: 'Bash', tool_input: {} }, expect, 0).allow, false); assert.equal(decide({ tool_name: 'mcp__claude_ai_ClickUp__clickup_delete_task', tool_input: { task_id: 'abc123' } }, expect, 0).allow, false); assert.equal(decide({ tool_name: 'ToolSearch', tool_input: {} }, expect, 0).allow, true); });
test('a value of another type is denied', () => { for (const i of [{ task_id: ['abc123'], status: 'dev review' }, { task_id: 'abc123', status: { a: 1 } }]) assert.equal(decide(upd(i), expect, 0).allow, false); assert.equal(decide(upd(null), expect, 0).allow, false); assert.equal(decide(null, expect, 0).allow, false); });
test('as a hook it denies on stdout and counts across calls', () => {
  const dir = newDir('count'); const first = hook(right, envFor(dir)); assert.equal(first.status, 0); assert.equal(first.stdout, '');
  denied(hook(right, envFor(dir))); denied(hook('not json', envFor(newDir('junk'))));
});
test('no expected task means no update', () => assert.equal(decide(upd({ task_id: 'abc123', status: 'dev review' }), { task: '', status: 'dev review' }, 0).allow, false));
test('missing expectations or an unusable marker folder deny everything, with exit 0', () => {
  const d = newDir('exp'); const ro = newDir('ro'); fs.chmodSync(ro, 0o500);
  denied(hook(right, { COMPANY_EXPECT_STATUS: 'dev review', COMPANY_GUARD_DIR: d }));
  denied(hook(right, { COMPANY_EXPECT_TASK: 'abc123', COMPANY_EXPECT_STATUS: '', COMPANY_GUARD_DIR: d }));
  denied(hook(right, envFor(path.join(root, 'nowhere'))));
  denied(hook(right, envFor(ro)));
  denied(hook(right, { COMPANY_EXPECT_TASK: 'abc123', COMPANY_EXPECT_STATUS: 'dev review' }));
  denied(hook(JSON.stringify({ tool_name: 'ToolSearch', tool_input: {} }), { COMPANY_GUARD_DIR: d }));
});
test('every decision is written to decisions.jsonl', () => {
  const dir = newDir('log'); hook(right, envFor(dir)); hook(JSON.stringify(upd({ task_id: 'zzz', status: 'dev review' })), envFor(dir));
  const lines = fs.readFileSync(path.join(dir, 'decisions.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 2); assert.deepEqual(lines.map((l) => l.allow), [true, false]);
  for (const l of lines) { assert.equal(l.tool_name, 'mcp__claude_ai_ClickUp__clickup_update_task'); assert.ok(l.tool_input.task_id); }
  assert.equal(lines[1].tool_input.task_id, 'zzz'); assert.ok(lines[1].reason);
});
test('two calls at the same moment: one passes', async () => {
  const dir = newDir('race'); const { spawn } = await import('node:child_process');
  const one = () => new Promise((res) => { const c = spawn(process.execPath, [GUARD], { env: { PATH: process.env.PATH, ...envFor(dir) } }); let out = ''; c.stdout.on('data', (d) => { out += d; }); c.on('close', () => res(out)); c.stdin.end(right); });
  const outs = await Promise.all([one(), one(), one(), one()]); assert.equal(outs.filter((o) => o === '').length, 1);
});
