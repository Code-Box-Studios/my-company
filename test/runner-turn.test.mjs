import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { spawn } from 'node:child_process';
import { startTurn, findAttempt, stopAttempt } from '../src/runner/turn.mjs';
import { fakeRunner } from '../src/runner/fake.mjs';
import { spawnSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-turn-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const dir = (name) => { const d = path.join(root, name); fs.mkdirSync(d, { recursive: true }); return d; };
const ctx = { worktree: dir('wt'), memoryDir: dir('memory'), skillsDir: dir('skills'), repoGit: dir('repo-git'), tools: { path: [path.dirname(process.execPath)], ro: [] }, home: os.homedir(), engineHome: dir('codex-home') };
const lines = (f) => fs.readFileSync(`test/fixtures/${f}`, 'utf8').trim().split('\n');
const stub = (fixture, code = 0, delay = 0, ...more) => [process.execPath, path.resolve('test/fixtures/stub-cli.mjs'), path.resolve('test/fixtures', fixture), String(code), String(delay), ...more];
let n = 0; let logFile;
const opts = (o = {}) => { n += 1; logFile = path.join(root, 'logs', `turn-${n}.jsonl`); return { bot: 'senior-1', kind: 'worker', ctx, cwd: ctx.worktree, prompt: 'the brief', attempt: `att-test-${process.pid}-${n}`, sessionId: '11111111-2222-3333-4444-555555555555', resume: false, minutes: 1, logFile, ...o }; };
const deps = (d = {}) => ({ stateDir: dir('state'), graceMs: 300, ...d });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const fakes = []; test.after(() => { for (const c of fakes) c.emit('close', 0); }); // a fake CLI ends too, or its turn's clock keeps this file running for a minute
function recorder() { // a spawn that starts nothing and remembers what it was asked
  const calls = []; const fn = (cmd, args, options) => { const c = new EventEmitter(); c.pid = 0; c.stdin = new PassThrough(); c.stdout = new PassThrough(); c.stderr = new PassThrough(); fakes.push(c); calls.push({ argv: [cmd, ...args], options, child: c }); return c; };
  fn.calls = calls; return fn;
}

test('a turn whose profile has a view is started inside it', async () => {
  const recording = recorder(); startTurn(opts({ kind: 'taqa' }), deps({ bin: stub('codex-turn.documented.jsonl', 0), spawn: recording })); const argv = recording.calls[0].argv;
  assert.equal(argv[0], 'bwrap'); assert.ok(argv.includes('--unshare-pid')); assert.ok(argv.indexOf('--') < argv.indexOf('exec')); assert.equal(argv.at(-1), '-'); assert.ok(!argv.includes('the brief'));
});
test('a lock goes in front of the view, and a worker has neither', () => {
  const a = recorder(); startTurn(opts({ kind: 'taqa', lock: '/tmp/x.lock' }), deps({ bin: 'codex', spawn: a, lockWait: 7 })); assert.deepEqual(a.calls[0].argv.slice(0, 7), ['flock', '-w', '7', '-E', '75', '/tmp/x.lock', 'bwrap']);
  const b = recorder(); startTurn(opts(), deps({ bin: { claude: '/opt/claude', codex: '/opt/codex' }, spawn: b })); assert.deepEqual(b.calls[0].argv.slice(0, 2), ['/opt/claude', '-p']); assert.ok(b.calls[0].argv.includes('--session-id')); assert.equal(b.calls[0].options.detached, true); assert.equal(b.calls[0].options.cwd, ctx.worktree);
});
test('a bot starts from a plain environment with its attempt id and no way to push', () => {
  const r = recorder(); const o = opts(); startTurn(o, deps({ spawn: r, bin: 'claude', env: { HOME: '/home/x', LANG: 'C', AWS_SECRET_ACCESS_KEY: 'k', DBUS_SESSION_BUS_ADDRESS: 'unix:x', SSH_AUTH_SOCK: '/s', GH_TOKEN: 't', DISPLAY: ':0', PATH: '/somewhere' } })); const env = r.calls[0].options.env;
  assert.equal(env.COMPANY_ATTEMPT, o.attempt); assert.equal(env.HOME, '/home/x'); assert.equal(env.GIT_TERMINAL_PROMPT, '0'); assert.ok(env.PATH.startsWith(path.dirname(process.execPath))); assert.ok(!env.PATH.includes('/somewhere'));
  for (const k of ['AWS_SECRET_ACCESS_KEY', 'DBUS_SESSION_BUS_ADDRESS', 'SSH_AUTH_SOCK', 'GH_TOKEN', 'DISPLAY']) assert.equal(env[k], undefined);
});
test('a turn streams events, logs every line and resolves', async () => {
  const seen = []; const t = startTurn(opts(), deps({ bin: stub('claude-turn.jsonl', 0) })); t.on((e) => seen.push(e.kind));
  const r = await t.done; assert.equal(r.ok, true); assert.match(r.sessionId, /^[0-9a-f-]{36}$/); assert.equal(seen[0], 'session');
  assert.equal(fs.readFileSync(logFile, 'utf8').trim().split('\n').length, lines('claude-turn.jsonl').length);
  assert.equal(seen.at(-1), 'end'); assert.equal(typeof r.costUsd, 'number'); assert.equal(r.error, null); assert.equal(fs.statSync(logFile).mode & 0o777, 0o600); assert.match(r.model, /^claude-/);
});
test('the brief goes in on stdin as one line, and a message sent into the turn follows it', async () => {
  const got = []; const t = startTurn(opts({ prompt: 'line one\nline two' }), deps({ bin: stub('claude-turn.jsonl', 0, 400, 'echo') })); t.on((e) => got.push(e));
  assert.equal(t.send('also this'), true); const r = await t.done; assert.equal(r.ok, true); assert.equal(t.send('too late'), false);
  const echoed = JSON.parse(fs.readFileSync(logFile, 'utf8').trim().split('\n').find((l) => l.includes('stub.stdin'))).text.trim().split('\n').map((l) => JSON.parse(l).message.content[0].text);
  assert.deepEqual(echoed, ['line one\nline two', 'also this']);
});
test('a Codex turn gets its brief on stdin and takes no message', async () => {
  const r = recorder(); const t = startTurn(opts({ kind: 'taqa', prompt: 'review this' }), deps({ bin: 'codex', spawn: r })); assert.equal(t.send('hello'), false);
  const stdin = r.calls[0].child.stdin; let got = ''; for await (const d of stdin) got += d; // the loop ends because the input was closed
  assert.equal(got, 'review this');
});
test('a turn whose only line has no line end leaves no clock running', async () => {
  const bin = path.join(root, 'one-line.sh'); fs.writeFileSync(bin, '#!/bin/sh\nprintf \'{"type":"result","subtype":"success","is_error":false}\'\n', { mode: 0o755 });
  const clocks = () => process.getActiveResourcesInfo().filter((x) => x === 'Timeout').length; const before = clocks();
  await startTurn({ ...opts(), minutes: 1 }, deps({ bin })).done; assert.equal(clocks(), before);
});
test('a turn that runs out of time is stopped', async () => { const r = await startTurn({ ...opts(), minutes: 0.005 }, deps({ bin: stub('claude-turn.jsonl', 0, 5000) })).done; assert.deepEqual([r.ok, r.error], [false, 'timeout']); });
test('a non-zero exit is a failure', async () => { const r = await startTurn(opts(), deps({ bin: stub('claude-turn.jsonl', 2) })).done; assert.equal(r.ok, false); assert.equal(r.error, 'exit 2'); });
test('a CLI that ends with no result is a failure', async () => { const f = path.join(root, 'no-result.jsonl'); fs.writeFileSync(f, `${lines('claude-turn.jsonl').slice(0, 2).join('\n')}\n`); const r = await startTurn(opts(), deps({ bin: stub(f, 0) })).done; assert.equal(r.ok, false); assert.match(r.error, /no result/); });
test('a CLI that cannot be started is a failure, not a crash', async () => { const r = await startTurn(opts(), deps({ bin: path.join(root, 'no-such-program') })).done; assert.equal(r.ok, false); assert.match(r.error, /could not start/); });
test('refusals are collected', async () => { const r = await startTurn(opts(), deps({ bin: stub('claude-refused.jsonl', 0) })).done; assert.ok(r.refused.length > 0); assert.equal(r.refused.length, 8); assert.ok(r.refused.some((s) => s.startsWith('git push'))); assert.equal(r.model, 'claude-sonnet-5'); assert.equal(r.notes.length, 1); });
test('a worker whose sandbox did not start is stopped', async () => {
  const f = path.join(root, 'no-sandbox.jsonl'); const [init, ...more] = lines('claude-turn.jsonl'); fs.writeFileSync(f, `${[JSON.stringify({ ...JSON.parse(init), sandbox_enabled: false }), ...more].join('\n')}\n`);
  const seen = []; const t = startTurn(opts(), deps({ bin: stub(f, 0, 3000) })); t.on((e) => seen.push(e.kind)); const r = await t.done; assert.deepEqual([r.ok, r.error], [false, 'no sandbox']); assert.ok(!seen.includes('end'));
});
test('the attempt is found by its environment', async () => { const o = opts(); const t = startTurn(o, deps({ bin: stub('claude-turn.jsonl', 0, 3000) })); await new Promise((r) => setTimeout(r, 150)); assert.ok(findAttempt(o.attempt).includes(t.pid)); await t.stop(); assert.deepEqual(findAttempt(o.attempt), []); assert.equal((await t.done).error, 'stopped'); });
test('an attempt id that is only the start of another is not found', async () => { const o = opts(); const t = startTurn(o, deps({ bin: stub('claude-turn.jsonl', 0, 3000) })); await new Promise((r) => setTimeout(r, 150)); assert.deepEqual(findAttempt(o.attempt.slice(0, -1)), []); assert.deepEqual(findAttempt(''), []); await t.stop(); });
test('a child that outlives the turn is stopped too', async () => {
  const o = opts(); const t = startTurn(o, deps({ bin: stub('claude-turn.jsonl', 0, 0, 'sleeper') })); assert.equal((await t.done).ok, true);
  const left = findAttempt(o.attempt); assert.equal(left.length, 1); assert.ok(!left.includes(t.pid)); assert.equal(await stopAttempt(o.attempt, '/proc', { graceMs: 300 }), 1); assert.equal(alive(left[0]), false); assert.deepEqual(findAttempt(o.attempt), []);
});
test('a child that emptied its environment is still found through its parent', async () => {
  const attempt = `att-test-${process.pid}-env`; const parent = spawn('sh', ['-c', 'env -i sleep 30 & wait'], { env: { PATH: '/usr/bin:/bin', COMPANY_ATTEMPT: attempt }, stdio: 'ignore' }); await new Promise((r) => setTimeout(r, 200));
  const found = findAttempt(attempt); assert.equal(found.length, 2); assert.equal(await stopAttempt(attempt, '/proc', { graceMs: 300 }), 2); assert.deepEqual(findAttempt(attempt), []); parent.kill();
});
test('a process without the attempt id is never signalled', async () => { const other = spawn('sleep', ['30']); assert.equal(await stopAttempt(`att-test-${process.pid}-nobody`), 0); assert.equal(alive(other.pid), true); other.kill(); });
test('a lock that stays busy ends the turn as busy', async () => {
  // The holder's own child keeps the lock too, so the whole group is ended.
  const lock = path.join(root, 'heavy.lock'); const holder = spawn('flock', ['-x', lock, 'sleep', '30'], { stdio: 'ignore', detached: true }); await new Promise((r) => setTimeout(r, 300));
  const r = await startTurn(opts({ lock }), deps({ bin: stub('claude-turn.jsonl', 0), lockWait: 1 })).done; assert.deepEqual([r.ok, r.error], [false, 'busy']); process.kill(-holder.pid, 'SIGKILL'); await new Promise((r2) => setTimeout(r2, 200));
  const again = await startTurn(opts({ lock }), deps({ bin: stub('claude-turn.jsonl', 0), lockWait: 5 })).done; assert.equal(again.ok, true); // once the lock is free the turn runs
});
test('the fake runner plays its script in order', async () => {
  let ran = 0; const f = fakeRunner([{ events: [{ kind: 'say', text: 'one' }], effect: async () => { ran += 1; } }, { ok: false, error: 'boom' }, { hang: true }]);
  const seen = []; const a = f.startTurn({ attempt: 'a', bot: 'senior-1' }); a.on((e) => seen.push(e.kind)); const ra = await a.done; assert.deepEqual([ra.ok, ran], [true, 1]); assert.deepEqual(seen, ['session', 'say', 'end']);
  const rb = await f.startTurn({ attempt: 'b' }).done; assert.deepEqual([rb.ok, rb.error], [false, 'boom']); assert.equal(f.calls.length, 2);
  const c = f.startTurn({ attempt: 'c' }); assert.equal(c.send('hi'), true); await c.stop(); assert.equal((await c.done).error, 'stopped'); assert.deepEqual(f.calls[2].sent, ['hi']); assert.equal((await f.startTurn({ attempt: 'd' }).done).ok, true);
});

test('a run can be handed variables of the company\'s own, and nothing else, and never over its attempt', () => {
  const r = recorder(); const o = opts(); startTurn({ ...o, env: { COMPANY_EXPECT_TASK: 'abc', COMPANY_ATTEMPT: 'forged', GH_TOKEN: 'k', LD_PRELOAD: '/x.so', COMPANY_GUARD_DIR: 7 } }, deps({ spawn: r, bin: 'claude', env: { HOME: '/home/x' } }));
  const env = r.calls[0].options.env; assert.equal(env.COMPANY_EXPECT_TASK, 'abc'); assert.equal(env.COMPANY_ATTEMPT, o.attempt); assert.equal(env.GH_TOKEN, undefined); assert.equal(env.LD_PRELOAD, undefined); assert.equal(env.COMPANY_GUARD_DIR, undefined);
});

// A run whose answer holds a signed link: its lines are kept in memory for the caller and never reach the disk.
test('a turn told to keep its output in memory writes no line of it to disk, however it ends', async () => {
  const f = path.join(root, 'secret.jsonl'); const said = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'https://x.invalid/f?authz_token=FAKE-TOKEN' }] } });
  fs.writeFileSync(f, `${lines('claude-turn.jsonl')[0]}\n${said}\n${lines('claude-turn.jsonl').slice(1).join('\n')}\n`);
  const state = dir('secret-state'); const anywhere = () => spawnSync('grep', ['-rl', 'FAKE-TOKEN', state, path.join(root, 'logs')], { encoding: 'utf8' }).stdout.trim();
  const secret = () => { const o = opts(); delete o.logFile; return { ...o, keepOut: 100000 }; };
  const ended = await startTurn(secret(), deps({ stateDir: state, bin: stub(f, 0) })).done; assert.equal(ended.ok, true); assert.match(ended.out, /authz_token=FAKE-TOKEN/);
  const failed = await startTurn(secret(), deps({ stateDir: state, bin: stub(f, 2) })).done; assert.equal(failed.ok, false); assert.match(failed.out, /FAKE-TOKEN/);
  const t = startTurn(secret(), deps({ stateDir: state, bin: stub(f, 0, 3000) })); await new Promise((r) => setTimeout(r, 300)); await t.stop('stopped'); const stopped = await t.done; assert.equal(stopped.ok, false);
  assert.equal(anywhere(), '');
  const small = await startTurn({ ...secret(), keepOut: 40 }, deps({ stateDir: state, bin: stub(f, 0) })).done; assert.ok(small.out.length <= 40);
  const plain = await startTurn(opts(), deps({ stateDir: state, bin: stub('claude-turn.jsonl', 0) })).done; assert.equal(plain.out, undefined);
});
