import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { summarize, programOf, codeOf, redact, commandLine, lineOf, COMMAND_MAX } from '../src/runner/events.mjs';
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
  assert.deepEqual(ev.map((e) => e.kind), ['session', 'think', 'act', 'result', 'act', 'refused', 'result', 'act', 'code', 'note', 'say', 'end']); assert.equal(ev[0].sessionId, '0199a213-81c0-7800-8aa1-bbab2a035a53');
  assert.deepEqual([ev[2].tool, ev[2].summary], ['command', 'ran git status']); assert.equal(ev[5].summary, 'ran curl'); assert.deepEqual([ev[7].tool, ev[7].summary], ['edit', 'review.json']);
  assert.deepEqual([ev[3].ok, ev[3].id === ev[2].id, ev[6].ok], [true, true, false]); assert.deepEqual(ev[8], { kind: 'code', id: ev[7].id, file: '/w/.superpowers/company/OE-1/review.json', change: 'add', applied: true });
  assert.equal(ev[4].line, 'curl -H "Authorization: ***" https://scratch.invalid'); assert.ok(!JSON.stringify(ev.filter((e) => e.kind === 'act' || e.kind === 'refused')).includes('made-up')); // the command shows, the header's value does not
  assert.equal(ev[2].line, 'git status --short'); assert.equal('line' in ev[5], false); assert.deepEqual(ev.at(-1), { kind: 'end', ok: true, costUsd: null, error: null });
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
  assert.equal(programOf('git push origin HEAD'), 'git push'); assert.equal(programOf("/bin/bash -lc 'npm test -- --watch'"), 'npm test'); assert.equal(programOf('echo hunter2'), 'echo'); assert.equal(programOf('TOKEN=abc curl x'), 'curl'); // the variable in front is passed over, and its value is never part of the words
  assert.equal(programOf('git Secret123'), 'git'); assert.equal(programOf('/usr/bin/curl -H "Authorization: x"'), 'curl'); assert.equal(programOf(''), ''); assert.equal(programOf(undefined), ''); assert.equal(programOf('cat /home/x/.ssh/id_rsa'), 'cat');
});

// What a bot is coding (Task 23): an edit is only asked for until its result says it was done.
const use = (name, input) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu1', name, input }] } });
const res = (blocks) => JSON.stringify({ type: 'user', message: { content: blocks } });
test('an Edit gives what it would take out and put in, not yet as applied', () => { const [act, code] = claudeParse(use('Edit', { file_path: '/w/src/a.ts', old_string: 'old', new_string: 'new' })); assert.equal(act.kind, 'act'); assert.deepEqual(code, { kind: 'code', id: 'tu1', file: '/w/src/a.ts', change: 'edit', removed: 'old', added: 'new' }); });
test('a Write gives the file, cut at 4000 characters', () => { const code = claudeParse(use('Write', { file_path: '/w/b.ts', content: 'x'.repeat(5000) }))[1]; assert.equal(code.added.length, 4000); assert.equal(code.cut, true); assert.equal(code.change, 'write'); assert.equal(code.removed, undefined); });
test('a Read, and an Edit with no file, give no code event', () => { assert.equal(claudeParse(use('Read', { file_path: '/w/a.ts' })).length, 1); assert.equal(claudeParse(use('Edit', { old_string: 'a', new_string: 'b' })).length, 1); assert.equal(codeOf('Edit', null, 'x'), null); assert.equal(codeOf('Bash', { file_path: '/w/a' }, 'x'), null); });
test('the text of a file that looks like it holds secrets is never carried', () => {
  for (const file of ['/w/.env', '/w/.env.local', '/w/certs/server.pem', '/w/id_rsa', '/w/config/credentials.json', '/w/secrets.yaml', '/w/.npmrc']) { const c = codeOf('Write', { file_path: file, content: 'TOKEN=abc' }, 'x'); assert.deepEqual(c, { kind: 'code', id: 'x', file, change: 'write', hidden: true }, file); }
  assert.equal(codeOf('Edit', { file_path: '/w/src/env.ts', old_string: 'a', new_string: 'b' }, 'x').added, 'b');
});
test('every tool result says how its call ended', () => assert.deepEqual(claudeParse(res([{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }, { type: 'tool_result', tool_use_id: 'tu2', is_error: true, content: 'String to replace not found' }, { type: 'text', text: 'x' }])), [{ kind: 'result', id: 'tu1', ok: true }, { kind: 'result', id: 'tu2', ok: false }]));
test('a user line that is plain text, or a result with no id, gives nothing', () => { assert.deepEqual(claudeParse(JSON.stringify({ type: 'user', message: { content: 'hello' } })), []); assert.deepEqual(claudeParse(res([{ type: 'tool_result', content: 'x' }])), []); });
test('the recorded stream has a result for every tool call it shows', () => {
  const events = all(claudeParse, 'claude-refused.jsonl'); const acts = events.filter((e) => e.kind === 'act'); const results = events.filter((e) => e.kind === 'result');
  assert.equal(acts.length, 23); assert.equal(results.length, 23); assert.equal(results.filter((r) => !r.ok).length, 10); for (const a of acts) assert.equal(results.filter((r) => r.id === a.id).length, 1, a.id);
  const codes = events.filter((e) => e.kind === 'code'); assert.ok(codes.length > 0); for (const c of codes) assert.ok(acts.some((a) => a.id === c.id && ['Edit', 'Write'].includes(a.tool)));
  assert.ok(events.findIndex((e) => e.kind === 'code') < events.findIndex((e) => e.kind === 'result' && e.id === codes[0].id), 'the request comes before its result');
});
test('a Codex file change that completed gives the file and the kind as applied, and one that failed gives nothing', () => {
  const item = (status) => JSON.stringify({ type: 'item.completed', item: { id: 'i1', type: 'file_change', changes: [{ path: 'src/a.ts', kind: 'update' }, { path: 'src/b.ts', kind: 'add' }], status } });
  assert.deepEqual(codexParse(item('completed')).filter((e) => e.kind === 'code'), [{ kind: 'code', id: 'i1', file: 'src/a.ts', change: 'update', applied: true }, { kind: 'code', id: 'i1', file: 'src/b.ts', change: 'add', applied: true }]); assert.deepEqual(codexParse(item('failed')).filter((e) => e.kind === 'code'), []);
  assert.match(codexParse(item('failed')).find((e) => e.kind === 'act').summary, /not applied/); assert.ok(!codexParse(item('completed')).find((e) => e.kind === 'act').summary.includes('not applied'));
});
test('a Codex command says whether it ended well', () => {
  const done = (o) => codexParse(JSON.stringify({ type: 'item.completed', item: { id: 'c1', type: 'command_execution', command: 'npm test', ...o } })); const result = (o) => done(o).find((e) => e.kind === 'result');
  assert.deepEqual(result({ status: 'completed', exit_code: 0 }), { kind: 'result', id: 'c1', ok: true }); assert.equal(result({ status: 'failed', exit_code: 1 }).ok, false); assert.equal(result({ status: 'completed', exit_code: 2 }).ok, false);
  assert.deepEqual(done({ status: 'declined' }).map((e) => [e.kind, e.ok ?? null]), [['refused', null], ['result', false]]);
});

test('a command is shown as it was run, without the shell around it, and only its first line', () => {
  assert.equal(commandLine("/usr/bin/zsh -lc 'TMPDIR=/tmp/qa-x1 pnpm vitest run src/invite.test.tsx'"), 'TMPDIR=/tmp/qa-x1 pnpm vitest run src/invite.test.tsx');
  assert.equal(commandLine('bash -c "npm test -- --watch"'), 'npm test -- --watch'); assert.equal(commandLine('zsh -lc pwd'), 'pwd'); assert.equal(commandLine('  ls   -la  '), 'ls -la');
  assert.equal(commandLine('cat > .env <<EOF\nAPI_KEY=abc\nOTHER=1\nEOF'), 'cat > .env <<EOF … (+3 lines)'); // what a command writes into a file is not shown
  assert.equal(commandLine('echo a\necho b'), 'echo a … (+1 line)');
  // a made-up secret that goes on over the next line, or whose quote is never closed, is masked whole
  assert.equal(commandLine('TOKEN="made\nup" curl x'), 'TOKEN=*** curl x … (+1 line)'); assert.equal(commandLine("export API_KEY='made\nup' && ls"), 'export API_KEY=*** && ls … (+1 line)');
  assert.equal(commandLine('deploy --password "made\nup" now'), 'deploy --password *** now … (+1 line)'); assert.equal(commandLine('TOKEN="made up'), 'TOKEN=***'); assert.equal(commandLine('PASSWORD="a\\"b c" run'), 'PASSWORD=*** run');
  assert.equal(commandLine(''), ''); assert.equal(commandLine(undefined), ''); assert.equal(commandLine('\n \n'), '');
  const long = commandLine(`grep ${'word '.repeat(200)}`); assert.equal(long.length, COMMAND_MAX); assert.ok(long.endsWith('…'));
  assert.equal(programOf("/usr/bin/zsh -lc 'TMPDIR=/tmp/qa-x1 pnpm vitest run'"), 'pnpm vitest'); assert.equal(programOf('A=1 B=2 git status'), 'git status'); assert.equal(programOf('TOKEN=hunter2'), ''); // a variable is not the program
});

test('what looks like a secret in a command is masked', () => {
  const hidden = (command, ...secrets) => { const line = commandLine(command); for (const s of secrets) assert.ok(!line.includes(s), `${s} shows in: ${line}`); return line; };
  assert.equal(hidden('curl -H "Authorization: Bearer abcdef123456" https://api.example.com/x?api_key=ZZZ9&page=2', 'abcdef123456', 'ZZZ9'), 'curl -H "Authorization: ***" https://api.example.com/x?api_key=***&page=2');
  assert.equal(hidden('git clone https://jess:hunter2@github.com/acme/app.git', 'hunter2', 'jess'), 'git clone https://***@github.com/acme/app.git');
  assert.equal(hidden('GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwx1234 gh pr list', 'ghp_'), 'GITHUB_TOKEN=*** gh pr list');
  assert.equal(hidden('mysql --password hunter2 -u root db', 'hunter2'), 'mysql --password *** -u root db'); assert.equal(hidden('tool --api-key=k123 run', 'k123'), 'tool --api-key=*** run');
  assert.equal(hidden('curl -u admin:hunter2 http://localhost:3000/health', 'hunter2'), 'curl -u admin:*** http://localhost:3000/health');
  assert.equal(hidden('curl -H "Cookie: sid=abc; theme=dark" -H "X-Api-Key: k123" localhost:8080', 'sid=abc', 'theme', 'k123'), 'curl -H "Cookie: ***" -H "X-Api-Key: ***" localhost:8080');
  assert.equal(hidden('export AWS_SECRET_ACCESS_KEY="wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" && aws s3 ls', 'wJalr', 'EXAMPLEKEY'), 'export AWS_SECRET_ACCESS_KEY=*** && aws s3 ls');
  hidden('echo dGhpcyBpcyBhIHNlY3JldCB2YWx1ZSBvZiBzb21lIGxlbmd0aDEy | base64 -d', 'dGhpcyBpcy'); hidden('use ghp_abcdefghijklmnopqrstuvwx1234 here', 'ghp_abcdefghijkl'); hidden('x sk-abcdefghijklmnop1234 y', 'sk-abcdefghij'); hidden('x pk_12345678_ABCDEFGHIJKLMNOP y', 'pk_1234'); hidden('x xoxb-1234567890-abcdefghij y', 'xoxb-1234');
  hidden('curl -H "X: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc_def-ghi"', 'eyJhbGci', 'eyJzdWIi'); hidden('echo "-----BEGIN OPENSSH PRIVATE KEY----- b3BlbnNzaC1rZXk= -----END OPENSSH PRIVATE KEY-----" > k', 'b3Blbn');
  hidden(`node -e "fetch(u, { headers: { password: 'x1y2' } })"`, 'x1y2');
  assert.equal(redact('git show 5ad99152d53903b6e8488ec87f1aa17a354ee635 --stat'), 'git show 5ad9915… --stat'); // of a commit id the start stays
  // what is not a secret stays readable
  for (const plain of ['pnpm vitest run src/features/booking/invite.test.tsx', 'python .superpowers/company/BR-345/preview/capture.py --out preview/out/contact', 'cd /home/x/worktrees/BR-345-booking-invite-box-cut-off-and-video-call-end && pnpm tsc -b', 'git log --oneline -5', 'rg -n "useBooking" src --glob "*.tsx"', 'kill 4f1c2a9e-1b2c-4d3e-8f90-123456789abc']) assert.equal(commandLine(plain), plain);
});

test('a call that runs a command carries its line, and no other call does', () => {
  assert.deepEqual(lineOf('Bash', { command: 'ls -la' }), { line: 'ls -la' }); assert.deepEqual(lineOf('command', { command: "/bin/bash -lc 'git status'" }), { line: 'git status' });
  assert.deepEqual(lineOf('Read', { command: 'x', file_path: '/a' }), {}); assert.deepEqual(lineOf('Bash', {}), {}); assert.deepEqual(lineOf('command', null), {});
  const [act] = claudeParse(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'TOKEN=hunter2 npm test', description: 'Run the tests' } }] } }));
  assert.deepEqual(act, { kind: 'act', tool: 'Bash', summary: 'Run the tests', line: 'TOKEN=*** npm test', id: 't1' });
  const [read] = claudeParse(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/w/a.ts' } }] } })); assert.equal('line' in read, false);
  const [ran] = codexParse(JSON.stringify({ type: 'item.started', item: { id: 'c1', type: 'command_execution', command: "/usr/bin/zsh -lc 'pnpm tsc -b'", status: 'in_progress' } }));
  assert.deepEqual(ran, { kind: 'act', tool: 'command', summary: 'ran pnpm tsc', line: 'pnpm tsc -b', id: 'c1' });
});
test('why a Claude turn failed is said also when the program lists it as errors', () => {
  const [end] = claudeParse(JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, num_turns: 0, total_cost_usd: 0, errors: ['No conversation found with session ID: 11111111-2222-4333-8444-555555555555'] })).slice(-1); assert.equal(end.ok, false); assert.match(end.error, /error_during_execution: No conversation found with session ID/);
  assert.match(claudeParse(JSON.stringify({ type: 'result', subtype: 'x', is_error: true, errors: [{ a: 1 }, 'two'] })).at(-1).error, /^x: two$/);
});
