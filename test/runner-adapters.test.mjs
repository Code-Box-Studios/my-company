import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { summarize, programOf } from '../src/runner/events.mjs';
import { claudeArgs, claudeParse, claudeInput } from '../src/runner/claude.mjs';
import { codexArgs, codexParse } from '../src/runner/codex.mjs';

const all = (parse, f) => fs.readFileSync(`test/fixtures/${f}`, 'utf8').trim().split('\n').flatMap(parse);
// codex-turn.jsonl is recorded by proof P2, which needs the company's Codex login. Until it exists, the Codex
// adapter is tested on codex-turn.documented.jsonl: written by hand from Codex's own event schema, not a recording.
const RECORDED = fs.existsSync('test/fixtures/codex-turn.jsonl');

test('a Claude turn starts with its session and ends ok', () => {
  const ev = all(claudeParse, 'claude-turn.jsonl');
  assert.equal(ev[0].kind, 'session'); assert.match(ev[0].sessionId, /^[0-9a-f-]{36}$/);
  assert.equal(ev.at(-1).kind, 'end'); assert.equal(ev.at(-1).ok, true); assert.ok(ev.some((e) => e.kind === 'say'));
  assert.equal(ev[0].sandbox, true); assert.match(ev[0].model, /^claude-/); assert.equal(typeof ev.at(-1).costUsd, 'number'); assert.equal(ev.at(-1).error, null);
});
test('a refused action is reported', () => assert.ok(all(claudeParse, 'claude-refused.jsonl').some((e) => e.kind === 'refused')));
test('every denial of the recorded turn is reported, with the id of its call and no raw command', () => {
  const lines = fs.readFileSync('test/fixtures/claude-refused.jsonl', 'utf8').trim().split('\n'); const ev = lines.flatMap(claudeParse);
  const denials = JSON.parse(lines.findLast((l) => l.includes('"type":"result"'))).permission_denials; const refused = ev.filter((e) => e.kind === 'refused');
  assert.ok(denials.length >= 6); assert.deepEqual([...new Set(refused.map((e) => e.id))].sort(), [...new Set(denials.map((d) => d.tool_use_id))].sort());
  const acted = new Set(ev.filter((e) => e.kind === 'act').map((e) => e.id)); assert.ok(refused.every((e) => acted.has(e.id)));
  const push = refused.find((e) => e.summary.startsWith('git push')); assert.ok(push); assert.ok(refused.every((e) => !e.summary.includes('origin HEAD') && !e.summary.includes('echo x')));
  assert.ok(refused.some((e) => e.summary.includes('outside the working directory'))); assert.equal(ev.at(-1).kind, 'end'); assert.equal(ev.at(-1).ok, true);
});
test('the recorded turn shows what the bot did in plain words', () => {
  const ev = all(claudeParse, 'claude-refused.jsonl'); const acts = ev.filter((e) => e.kind === 'act');
  assert.ok(acts.length >= 20); assert.ok(acts.some((e) => e.tool === 'Edit' && e.summary === 'README.md')); assert.ok(acts.filter((e) => e.tool === 'Bash').every((e) => e.summary && !e.summary.includes('MADE_UP_SECRET') && !e.summary.includes('/proc/')));
  assert.ok(ev.some((e) => e.kind === 'think'));
});
test('a safeguard stop that changes the model is reported', () => { const n = all(claudeParse, 'claude-refused.jsonl').find((e) => e.kind === 'note'); assert.match(n.text, /model changed from claude-sonnet-5-6 to claude-sonnet-5 for the rest of this conversation/); assert.equal(n.model, 'claude-sonnet-5'); });
test('a Claude turn that failed ends not ok, with why', () => {
  const [end] = claudeParse(JSON.stringify({ type: 'result', subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: 3.01 })); assert.deepEqual(end, { kind: 'end', ok: false, costUsd: 3.01, error: 'error_max_budget_usd' });
  assert.equal(claudeParse(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 529' }))[0].ok, false);
});
test('a Codex turn gives a session, speech and an end', { skip: RECORDED ? false : 'no recorded Codex turn yet (proof P2 needs the company Codex login)' }, () => { const ev = all(codexParse, 'codex-turn.jsonl'); assert.ok(ev.some((e) => e.kind === 'session')); assert.ok(ev.some((e) => e.kind === 'say')); assert.equal(ev.at(-1).kind, 'end'); });
test('a Codex turn in the documented event schema gives a session, thought, acts, a refusal, speech and an end', () => {
  const ev = all(codexParse, 'codex-turn.documented.jsonl');
  assert.deepEqual(ev.map((e) => e.kind), ['session', 'think', 'act', 'act', 'refused', 'act', 'note', 'say', 'end']); assert.equal(ev[0].sessionId, '0199a213-81c0-7800-8aa1-bbab2a035a53');
  assert.deepEqual([ev[2].tool, ev[2].summary], ['command', 'ran git status']); assert.equal(ev[4].summary, 'ran curl'); assert.deepEqual([ev[5].tool, ev[5].summary], ['edit', 'review.json']);
  assert.ok(!JSON.stringify(ev).includes('Authorization')); assert.deepEqual(ev.at(-1), { kind: 'end', ok: true, costUsd: null, error: null });
});
test('a Codex turn that failed ends not ok, and an error alone is not the end', () => {
  assert.deepEqual(codexParse('{"type":"turn.failed","error":{"message":"usage limit"}}'), [{ kind: 'end', ok: false, costUsd: null, error: 'usage limit' }]);
  assert.deepEqual(codexParse('{"type":"error","message":"reconnecting"}').map((e) => e.kind), ['note']);
});
test('junk lines give no events', () => { assert.deepEqual(claudeParse('not json'), []); assert.deepEqual(codexParse(''), []); assert.deepEqual(claudeParse('{broken'), []); assert.deepEqual(claudeParse(undefined), []); assert.deepEqual(codexParse('{"type":"item.completed"}'), []); assert.deepEqual(claudeParse('{"type":"rate_limit_event"}'), []); });
const o = { kind: 'worker', ctx: { worktree: '/w', memoryDir: '/m', skillsDir: '/s', repoGit: '/r/.git', tools: { path: [], ro: [] }, home: '/home/x', engineHome: '/e' }, sessionId: 'u', resume: false };
test('a fresh Claude turn names its session and no model', () => { const a = claudeArgs(o); assert.ok(a.includes('--session-id')); assert.ok(!a.includes('--resume')); assert.ok(!a.includes('--model')); assert.ok(a.includes('--restricted')); assert.ok(!a.includes('--max-budget-usd')); });
test('resume, model, effort and the spend cap are passed when set', () => {
  const a = claudeArgs({ ...o, resume: true, model: 'sonnet', effort: 'low', usd: 10 });
  assert.deepEqual(a.slice(a.indexOf('--resume'), a.indexOf('--resume') + 2), ['--resume', 'u']);
  assert.ok(a.includes('sonnet')); assert.ok(a.includes('low')); assert.equal(a[a.indexOf('--max-budget-usd') + 1], '10');
});
test('a Claude turn takes its messages as lines on stdin, and its own options come before the profile\'s lists', () => {
  const a = claudeArgs({ ...o, model: 'sonnet', usd: 3 }); assert.deepEqual(a.slice(0, 6), ['-p', '--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json']);
  assert.ok(a.indexOf('--model') < a.indexOf('--restricted') && a.indexOf('--max-budget-usd') < a.indexOf('--restricted')); assert.equal(a.at(-2), '--settings');
  const line = claudeInput('first line\nsecond "line"'); assert.equal(line.split('\n').length, 2); assert.ok(line.endsWith('\n')); assert.equal(JSON.parse(line).message.content[0].text, 'first line\nsecond "line"'); assert.equal(JSON.parse(line).type, 'user');
});
test('a ClickUp run has no session and ends with the tools it may use', () => { const a = claudeArgs({ kind: 'clickup-read', ctx: { readTools: ['mcp__claude_ai_ClickUp__clickup_get_task'] }, model: 'haiku', effort: 'low' }); assert.ok(!a.includes('--session-id') && !a.includes('--resume')); assert.ok(a.includes('--no-session-persistence')); assert.deepEqual(a.slice(-3), ['--allowedTools', 'ToolSearch', 'mcp__claude_ai_ClickUp__clickup_get_task']); });
test('a fresh Codex turn passes no sandbox flag: its limits are in the company config', () => { const a = codexArgs({ ...o, kind: 'taqa', prompt: 'p' }); assert.deepEqual(a.slice(0, 2), ['exec', '--json']); assert.ok(!a.includes('-s')); assert.ok(!a.includes('--ignore-user-config')); assert.ok(a.includes('--no-subagents')); });
test('a resumed Codex turn passes none either', () => { const a = codexArgs({ ...o, kind: 'taqa', prompt: 'p', resume: true }); assert.deepEqual(a.slice(0, 3), ['exec', 'resume', 'u']); assert.ok(!a.some((x) => x.includes('sandbox_mode'))); assert.ok(!a.includes('--ignore-user-config')); });
test('a Codex prompt is never an argument', () => { for (const resume of [false, true]) { const a = codexArgs({ ...o, kind: 'taqa', prompt: 'SECRET-BRIEF', resume, model: 'gpt-5.5', effort: 'high' }); assert.equal(a.at(-1), '-'); assert.ok(!a.includes('SECRET-BRIEF')); assert.deepEqual(a.slice(a.indexOf('-m'), a.indexOf('-m') + 4), ['-m', 'gpt-5.5', '--effort', 'high']); } });
test('summaries never carry the raw command', () => assert.ok(!summarize('Bash', { command: 'curl -H "Authorization: x" y' }).includes('Authorization')));
test('a summary is the model\'s own short description, a file name, or the program', () => {
  assert.equal(summarize('Bash', { command: 'x', description: 'Run the tests' }), 'Run the tests'); assert.equal(summarize('Bash', { command: 'x' }), 'ran a command'); assert.equal(summarize('Bash', { description: 'a'.repeat(200) }).length, 80);
  assert.equal(summarize('Read', { file_path: '/home/x/secret-folder/a.ts' }), 'a.ts'); assert.equal(summarize('Grep', { pattern: 'foo' }), 'search foo'); assert.equal(summarize('Unknown', { anything: 'SECRET' }), ''); assert.equal(summarize('Bash', null), 'ran a command');
  assert.equal(summarize('edit', { changes: ['a', 'b', 'c', 'd', 'e'].map((n) => ({ path: `/w/${n}.ts` })) }), 'a.ts, b.ts, c.ts and 2 more');
});
test('the program of a command is its first word, with a subcommand only for a few known programs', () => {
  assert.equal(programOf('git push origin HEAD'), 'git push'); assert.equal(programOf("/bin/bash -lc 'npm test -- --watch'"), 'npm test'); assert.equal(programOf('echo hunter2'), 'echo'); assert.equal(programOf('TOKEN=abc curl x'), '');
  assert.equal(programOf('git Secret123'), 'git'); assert.equal(programOf('/usr/bin/curl -H "Authorization: x"'), 'curl'); assert.equal(programOf(''), ''); assert.equal(programOf(undefined), ''); assert.equal(programOf('cat /home/x/.ssh/id_rsa'), 'cat');
});
