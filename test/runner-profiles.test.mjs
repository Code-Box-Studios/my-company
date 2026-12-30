import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { profile, DENY, ensureCodexHome } from '../src/runner/profiles.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-prof-'));
const dir = path.join(root, 'codex-home'); const emptyDir = path.join(root, 'empty');
fs.mkdirSync(dir, { mode: 0o755 });
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const ctx = { worktree: '/w', memoryDir: '/m', skillsDir: '/s', repoGit: '/repo/.git', tools: { path: ['/tools/bin'], ro: ['/tools'] }, home: '/home/jb', engineHome: '/st/codex-home' };
test('no profile can bypass', () => { for (const k of ['worker', 'reader', 'taqa', 'clickup-read', 'clickup-status']) { const p = profile(k, ctx); assert.ok(![...p.fresh, ...p.resumed].join(' ').match(/bypass|dangerously/)); } });
test('a worker is restricted, sandboxed and has no connector', () => {
  const p = profile('worker', ctx);
  for (const a of ['--restricted', '--strict-mcp-config', 'dontAsk']) assert.ok(p.fresh.includes(a));
  for (const d of DENY) assert.ok(p.settings.permissions.deny.includes(d));
  assert.deepEqual(p.settings.sandbox.network.allowedDomains, []);
  assert.equal(p.settings.sandbox.allowUnsandboxedCommands, false);
  assert.equal(p.settings.sandbox.enabled, true); assert.equal(p.settings.sandbox.failIfUnavailable, true);
  assert.deepEqual(p.settings.sandbox.filesystem.denyWrite, ['/m', '/s']);
  assert.ok(!p.settings.permissions.allow.some((r) => r.startsWith('mcp__')));
  assert.deepEqual(p.fresh, p.resumed);
});
test('a worker\'s settings travel in its arguments, and its memory and skills cannot be edited', () => {
  const p = profile('worker', ctx); const at = p.fresh.indexOf('--settings');
  assert.deepEqual(JSON.parse(p.fresh[at + 1]), p.settings);
  for (const r of ['Edit(//m/**)', 'Write(//m/**)', 'Edit(//s/**)', 'Write(//s/**)']) assert.ok(p.settings.permissions.deny.includes(r), r);
  const dirs = p.fresh.slice(p.fresh.indexOf('--add-dir') + 1, p.fresh.indexOf('--add-dir') + 3); assert.deepEqual(dirs, ['/m', '/s']);
});
test('a bot that answers on a card reads its own folder and has no command, no edit and no connector', () => {
  const p = profile('reader', ctx); const a = p.fresh; for (const x of ['--restricted', '--strict-mcp-config', 'dontAsk']) assert.ok(a.includes(x)); assert.equal(a[a.indexOf('--tools') + 1], 'Read,Glob,Grep'); assert.ok(!a.includes('--add-dir'));
  assert.deepEqual(p.settings.permissions.allow, ['Read(//w/**)']); for (const d of [...DENY, 'Bash', 'Edit', 'Write']) assert.ok(p.settings.permissions.deny.includes(d), d); for (const d of ['Bash', 'Edit', 'Write']) assert.ok(a.slice(a.indexOf('--disallowedTools')).includes(d), d);
  assert.deepEqual(JSON.parse(a[a.indexOf('--settings') + 1]), p.settings); assert.deepEqual(p.fresh, p.resumed);
});
test('a TA/QA takes its limits from the company config, the same fresh and resumed', () => {
  const p = profile('taqa', ctx);
  for (const a of [p.fresh, p.resumed]) { assert.ok(!a.includes('-s')); assert.ok(!a.includes('--ignore-user-config')); assert.ok(!a.some((x) => x.includes('sandbox_mode'))); assert.ok(a.includes('--ignore-rules')); }
});
test('the company Codex home denies itself to commands and names no connector', () => {
  fs.writeFileSync(path.join(dir, 'auth.json'), '{}'); ensureCodexHome(dir); const c = fs.readFileSync(path.join(dir, 'config.toml'), 'utf8');
  assert.ok(c.includes('default_permissions = "company-taqa"')); assert.ok(c.includes('extends = ":workspace"')); assert.ok(c.includes(`"${dir}" = "deny"`));
  assert.ok(!c.includes('sandbox_mode')); assert.ok(!c.includes('mcp_servers')); assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(path.join(dir, 'config.toml')).mode & 0o777, 0o600);
});
test('a config someone changed is written new on the next start', () => { fs.writeFileSync(path.join(dir, 'config.toml'), 'sandbox_mode = "danger-full-access"\n'); ensureCodexHome(dir); assert.ok(!fs.readFileSync(path.join(dir, 'config.toml'), 'utf8').includes('sandbox_mode')); });
test('no company login stops with the reason', () => assert.throws(() => ensureCodexHome(emptyDir), /no company Codex login/));
test('the status call has one write tool, no shell, and the guard in front of every tool', () => {
  const p = profile('clickup-status', ctx); const a = p.fresh; const at = a.indexOf('--allowedTools');
  assert.deepEqual(a.slice(at + 1, at + 3), ['ToolSearch', 'mcp__claude_ai_ClickUp__clickup_update_task']);
  assert.ok(a.includes('--restricted')); assert.ok(!a.includes('--tools'));
  const hook = p.settings.hooks.PreToolUse[0]; assert.equal(hook.matcher, '.*'); const h = hook.hooks[0];
  assert.equal(h.onFailure, 'block'); assert.ok(h.timeout <= 10); assert.ok(path.isAbsolute(h.command)); assert.ok(path.isAbsolute(h.args[0])); assert.ok(h.args[0].endsWith('clickup-guard.mjs'));
  assert.ok(fs.existsSync(h.args[0]));
});
test('a read call names only the read tools it was given', () => {
  const a = profile('clickup-read', { ...ctx, readTools: ['mcp__claude_ai_ClickUp__clickup_get_task'] }).fresh; const at = a.indexOf('--allowedTools');
  assert.deepEqual(a.slice(at + 1), ['ToolSearch', 'mcp__claude_ai_ClickUp__clickup_get_task']); assert.ok(a.includes('--no-session-persistence')); assert.ok(!a.includes('--tools'));
});
test('a read call has a guard in front of every tool that names only its own tools', () => {
  const p = profile('clickup-read', { ...ctx, readTools: ['mcp__claude_ai_ClickUp__clickup_get_task'] }); const hook = p.settings.hooks.PreToolUse[0]; const h = hook.hooks[0];
  assert.equal(hook.matcher, '.*'); assert.equal(h.onFailure, 'block'); assert.ok(h.timeout <= 10); assert.ok(path.isAbsolute(h.command));
  assert.ok(h.args[0].endsWith('tool-allow.mjs')); assert.ok(fs.existsSync(h.args[0])); assert.deepEqual(h.args.slice(1), ['ToolSearch', 'mcp__claude_ai_ClickUp__clickup_get_task']);
  assert.deepEqual(JSON.parse(p.fresh[p.fresh.indexOf('--settings') + 1]), p.settings);
});
test('a proof can point the status call at a stand-in server and guard', () => {
  const p = profile('clickup-status', { ...ctx, clickup: { mcpConfig: '/x/mcp.json', tool: 'mcp__fake__clickup_update_task' }, guard: '/x/guard.mjs' });
  assert.ok(p.fresh.includes('mcp__fake__clickup_update_task')); assert.equal(p.fresh[p.fresh.indexOf('--mcp-config') + 1], '/x/mcp.json'); assert.equal(p.settings.hooks.PreToolUse[0].hooks[0].args[0], '/x/guard.mjs');
});
test('reserved roles have no profile yet', () => { assert.throws(() => profile('branch', ctx), /not in phase 1/); assert.throws(() => profile('pr-checker', ctx), /not in phase 1/); assert.throws(() => profile('nope', ctx), /unknown/); });
test('a worker shell cannot read the home folder, only the paths it is given', () => {
  const f = profile('worker', ctx).settings.sandbox.filesystem;
  assert.ok(f.denyRead.includes('/home/jb')); assert.ok(f.denyRead.includes('/run/user'));
  assert.deepEqual(f.allowRead, ['/w', '/m', '/s', '/repo/.git', '/tools']);
});
test('the TA/QA runs inside a view that names its paths, and JB\'s own Codex folder is not one of them', () => {
  const v = profile('taqa', ctx).view;
  assert.deepEqual(v.rw, ['/w', '/st/codex-home']); assert.deepEqual(v.ro, ['/m', '/s', '/repo/.git', '/tools']); assert.equal(v.network, true);
  assert.ok(![...v.rw, ...v.ro].some((p) => p.startsWith('/home/jb')));
});

test('a read run held to a list of calls gets the guard that knows the list, another gets the guard of names', () => {
  const names = (p) => p.settings.hooks.PreToolUse[0].hooks[0].args.join(' ');
  const listed = profile('clickup-read', { ...ctx, readTools: ['mcp__claude_ai_ClickUp__clickup_get_task'], calls: true });
  assert.match(names(listed), /read-guard\.mjs$/); assert.equal(listed.settings.hooks.PreToolUse[0].hooks[0].onFailure, 'block'); assert.ok(listed.fresh.includes('--allowedTools'));
  assert.match(names(profile('clickup-read', { ...ctx, readTools: ['mcp__claude_ai_ClickUp__clickup_get_task'] })), /tool-allow\.mjs /);
});

test('the comment run may use one tool, and has the guard that knows the list in front of every tool', () => {
  const p = profile('clickup-comment', { ...ctx, readTools: ['mcp__claude_ai_ClickUp__clickup_create_comment'], calls: true }); const at = p.fresh.indexOf('--allowedTools'); assert.deepEqual(p.fresh.slice(at + 1), ['ToolSearch', 'mcp__claude_ai_ClickUp__clickup_create_comment']); assert.match(JSON.stringify(p.settings), /read-guard\.mjs/);
  assert.throws(() => profile('clickup-comment', { ...ctx, readTools: ['mcp__claude_ai_ClickUp__clickup_create_comment'] }), /list of calls/); assert.throws(() => profile('clickup-comment', { ...ctx, readTools: ['mcp__claude_ai_ClickUp__clickup_update_task'], calls: true }), /one tool/);
});

test('the one who writes the texts can write in one folder, and has no command and no edit', () => {
  const p = profile('writer', { worktree: '/w', papers: '/st/handover/q1', out: '/st/handover/q1/out/att-1', tools: ctx.tools }); const s = p.settings.permissions; const at = p.fresh.indexOf('--tools'); assert.equal(p.fresh[at + 1], 'Read,Glob,Grep,Write'); assert.equal(p.engine, 'claude'); assert.deepEqual(p.fresh, p.resumed);
  assert.deepEqual(s.allow, ['Read(//w/**)', 'Read(//st/handover/q1/**)', 'Edit(//st/handover/q1/out/att-1/**)']); for (const d of ['Bash', 'NotebookEdit', 'Read(//w/**/.env*)', 'Read(//w/**/*.pem)']) assert.ok(s.deny.includes(d), d); assert.ok(!s.deny.includes('Write')); assert.ok(p.fresh.includes('--strict-mcp-config') && p.fresh.includes('dontAsk')); assert.ok(p.fresh[p.fresh.indexOf('--add-dir') + 1] === '/st/handover/q1');
  assert.deepEqual(profile('writer', { worktree: null, papers: '/p', out: '/p/out/a' }).settings.permissions.allow, ['Read(//p/**)', 'Edit(//p/out/a/**)']);
});
