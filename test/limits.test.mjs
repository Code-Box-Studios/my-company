import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openState } from '../src/state.mjs';
import { createAdmission } from '../src/admission.mjs';
import { shown, readClaudeLimits, statusLineSetup, parseCodexLimits, askCodexLimits, createLimits } from '../src/limits.mjs';

const HOOK = fileURLToPath(new URL('../src/hooks/limits-statusline.mjs', import.meta.url));
const STUB = fileURLToPath(new URL('./fixtures/stub-app-server.mjs', import.meta.url));
const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'company-limits-')); dirs.push(d); return d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

// Runs the status line command as Claude Code would: the JSON on stdin, the line on stdout.
function run(args, stdin, stateDir) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [HOOK, ...args], { env: { PATH: process.env.PATH, HOME: os.homedir(), COMPANY_STATE_DIR: stateDir }, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; let err = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => resolve({ out, err, code })); child.stdin.on('error', () => {}); child.stdin.end(stdin);
  });
}
const input = (o) => JSON.stringify({ model: { display_name: 'x' }, ...o });
const both = { rate_limits: { five_hour: { used_percentage: 42.5, resets_at: 1800000000 }, seven_day: { used_percentage: 17, resets_at: 1800500000 } } };
const file = (stateDir) => path.join(stateDir, 'limits/claude.json');
const echo = ['--', process.execPath, '-e', "process.stdin.on('data', (d) => process.stdout.write('mine:' + JSON.parse(d).model.display_name))"];

test('the status line command writes the two windows and runs JB\'s own command with the same input', async () => {
  const stateDir = tmp(); const before = Date.now(); const r = await run(echo, input(both), stateDir);
  assert.equal(r.out, 'mine:x'); assert.equal(r.code, 0); const f = JSON.parse(fs.readFileSync(file(stateDir), 'utf8'));
  assert.deepEqual(f.five_hour, { used: 42.5, resetsAt: 1800000000000 }); assert.deepEqual(f.seven_day, { used: 17, resetsAt: 1800500000000 }); assert.ok(f.at >= before && f.at <= Date.now()); assert.equal(fs.statSync(file(stateDir)).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.join(stateDir, 'limits')), ['claude.json'], 'no temp file is left');
});
test('an input with no rate_limits leaves the last reading alone', async () => {
  const stateDir = tmp(); await run([], input(both), stateDir); const first = fs.readFileSync(file(stateDir), 'utf8'); await sleep(5); const r = await run([], input({}), stateDir);
  assert.equal(fs.readFileSync(file(stateDir), 'utf8'), first); assert.equal(r.out, ''); assert.equal(r.code, 0);
});
test('a window that is not a number is left out, and bad JSON on stdin still runs JB\'s command', async () => {
  const stateDir = tmp(); await run([], input({ rate_limits: { five_hour: { used_percentage: 'lots', resets_at: 1800000000 }, seven_day: { used_percentage: 17, resets_at: 1800500000 } } }), stateDir);
  const f = JSON.parse(fs.readFileSync(file(stateDir), 'utf8')); assert.equal(f.five_hour, null); assert.equal(f.seven_day.used, 17);
  const other = tmp(); const r = await run(['--', process.execPath, '-e', "process.stdout.write('ran')"], 'not json', other); assert.deepEqual([r.out, r.code, r.err], ['ran', 0, '']); assert.equal(fs.existsSync(file(other)), false);
});
test('a figure over 100, under 0, or with a reset time that is not a positive number is left out', async () => {
  const stateDir = tmp(); await run([], input({ rate_limits: { five_hour: { used_percentage: 130, resets_at: 1800000000 }, seven_day: { used_percentage: 17, resets_at: 0 } } }), stateDir);
  const f = JSON.parse(fs.readFileSync(file(stateDir), 'utf8')); assert.deepEqual([f.five_hour, f.seven_day], [null, null]);
});
test('JB\'s command failing passes its exit code on, and a command that is not there shows nothing', async () => {
  const stateDir = tmp(); assert.equal((await run(['--', process.execPath, '-e', 'process.exit(3)'], input(both), stateDir)).code, 3); assert.ok(fs.existsSync(file(stateDir)), 'the reading was written all the same');
  const r = await run(['--', '/nowhere/at/all'], input(both), stateDir); assert.deepEqual([r.out, r.err], ['', '']);
});
test('a state folder that cannot be written does not stop JB\'s command', async () => {
  const blocked = path.join(tmp(), 'a-file'); fs.writeFileSync(blocked, 'x'); const r = await run(echo, input(both), blocked); assert.deepEqual([r.out, r.code, r.err], ['mine:x', 0, '']);
});
test('with no wrapped command it prints one line', async () => {
  const stateDir = tmp(); assert.equal((await run([], input({ rate_limits: { five_hour: { used_percentage: 42.4, resets_at: 1800000000 } } }), stateDir)).out.trim(), '5h 42%');
  assert.equal((await run([], input(both), stateDir)).out.trim(), '5h 43% · week 17%'); assert.equal((await run([], input({}), stateDir)).out, '');
});

// A reading written at T: five_hour 42.5 that resets at T + 1 000 000 ms, seven_day 17.
const T = 1_799_999_000_000;
function reading(o = { at: T, five_hour: { used: 42.5, resetsAt: T + 1_000_000 }, seven_day: { used: 17, resetsAt: T + 500_000_000 } }) {
  const stateDir = tmp(); fs.mkdirSync(path.join(stateDir, 'limits')); fs.writeFileSync(file(stateDir), typeof o === 'string' ? o : JSON.stringify(o)); return stateDir;
}
// A made-up home with Claude Code settings in it.
function homeWith(settings) { const home = tmp(); fs.mkdirSync(path.join(home, '.claude')); fs.writeFileSync(path.join(home, '.claude', 'settings.json'), typeof settings === 'string' ? settings : JSON.stringify(settings)); return home; }
test('the key to add keeps the status line that is there, whatever signs its command has', () => {
  const own = `bash ~/.claude/statusline-command.sh "it's" | cut -c1-80`;
  const s = statusLineSetup({ home: homeWith({ statusLine: { type: 'command', command: own } }), env: {}, hook: '/opt/my company/limits-statusline.mjs' });
  assert.equal(s.there, false); assert.equal(s.keeps, own);
  const command = JSON.parse(`{${s.key}}`).statusLine.command;
  assert.equal(command, `node '/opt/my company/limits-statusline.mjs' -- sh -c 'bash ~/.claude/statusline-command.sh "it'\\''s" | cut -c1-80'`);
  const none = readClaudeLimits(tmp(), 0, { home: homeWith({ statusLine: { type: 'command', command: 'bash ~/.claude/statusline-command.sh' } }), env: {} });
  assert.match(JSON.parse(`{${none.setup}}`).statusLine.command, / -- sh -c 'bash ~\/\.claude\/statusline-command\.sh'$/); assert.match(none.how, /stays/);
});
test('settings that cannot be read, or that hold no command, give the plain key; another settings folder is looked in when Claude Code is told one', () => {
  for (const settings of ['not json', {}, { statusLine: { type: 'command', command: '  ' } }, { statusLine: { type: 'other', command: 'x' } }, { statusLine: 'x' }]) {
    const s = statusLineSetup({ home: homeWith(settings), env: {}, hook: '/c/limits-statusline.mjs' }); assert.equal(s.keeps, null); assert.equal(JSON.parse(`{${s.key}}`).statusLine.command, 'node /c/limits-statusline.mjs');
  }
  const other = homeWith({ statusLine: { type: 'command', command: 'mine' } });
  assert.equal(statusLineSetup({ home: tmp(), env: { CLAUDE_CONFIG_DIR: path.join(other, '.claude') }, hook: '/c/limits-statusline.mjs' }).keeps, 'mine');
});
test('with the command in the settings already, no key is shown: the reading comes with the next answer', () => {
  const home = homeWith({ statusLine: { type: 'command', command: 'node /somewhere/src/hooks/limits-statusline.mjs -- sh -c mine' } });
  assert.deepEqual(statusLineSetup({ home, env: {} }), { there: true });
  const none = readClaudeLimits(tmp(), 0, { home, env: {} }); assert.equal(none.ok, false); assert.equal(none.setup, undefined); assert.match(none.why, /next answer/);
});
test('no reading says what to do and gives the line to add, and a young reading is given back', () => {
  const none = readClaudeLimits(tmp(), 0, { home: tmp(), env: {} }); assert.equal(none.ok, false); assert.match(none.why, /status line/);
  const key = JSON.parse(`{${none.setup}}`).statusLine; assert.equal(key.type, 'command'); assert.match(key.command, /^node \/.*\/src\/hooks\/limits-statusline\.mjs$/); assert.ok(fs.existsSync(key.command.split(' ')[1])); assert.match(none.how, /~\/\.claude\/settings\.json/); assert.doesNotMatch(none.how, /stays/);
  const r = readClaudeLimits(reading(), T + 60_000); assert.equal(r.ok, true); assert.deepEqual(r.windows[0], { name: '5-hour', used: 42.5, resetsAt: T + 1_000_000 }); assert.deepEqual(r.windows[1], { name: 'Weekly', used: 17, resetsAt: T + 500_000_000 }); assert.equal(r.at, T);
});
test('a window that has reset since the reading shows no number', () => { const w = readClaudeLimits(reading(), T + 1_000_001).windows; assert.deepEqual([w[0].used, w[0].reset], [null, true]); assert.equal(w[1].used, 17); });
test('a reading more than an hour old shows no number at all', () => {
  const r = readClaudeLimits(reading(), T + 2 * 3_600_000 + 1); assert.equal(r.ok, false); assert.equal(r.why, 'the last reading is 2 h old'); assert.equal(r.windows, undefined); assert.equal(r.at, T);
  assert.equal(readClaudeLimits(reading(), T + 3_600_000).ok, true, 'an hour to the millisecond is still shown'); assert.equal(readClaudeLimits(reading(), T + 3 * 86_400_000).why, 'the last reading is 3 d old');
});
test('a Claude figure outside 0 to 100, or a reset time that is not a number, is not shown', () => {
  assert.deepEqual(readClaudeLimits(reading({ at: T, five_hour: { used: 130, resetsAt: T + 9 }, seven_day: { used: 17, resetsAt: 'soon' } }), T + 1), { ok: false, at: T, why: 'the reading has no usable figures' });
  assert.deepEqual(readClaudeLimits(reading({ at: T, five_hour: { used: -1, resetsAt: T + 9 }, seven_day: { used: 17, resetsAt: T + 9 } }), T + 1).windows, [{ name: 'Weekly', used: 17, resetsAt: T + 9 }]);
});
test('the same rule holds for a Codex reading', () => {
  const r = { at: T, ok: true, plan: 'pro', windows: [{ name: '5-hour', used: 12, resetsAt: T + 1_000_000 }, { name: 'Weekly', used: 140, resetsAt: null }] };
  assert.deepEqual(shown(r, T + 60_000).windows.map((w) => w.used), [12, 140]); assert.equal(shown(r, T + 60_000).plan, 'pro'); assert.deepEqual(shown(r, T + 1_000_001).windows.map((w) => [w.used, w.reset ?? false]), [[null, true], [140, false]]);
  assert.equal(shown(r, T + 3_600_001).ok, false); assert.equal(shown(r, T + 3_600_001).why, 'the last reading is 1 h old'); assert.deepEqual(shown({ at: T, ok: true, windows: [] }, T + 1), { ok: false, at: T, why: 'the reading has no usable figures' }); assert.deepEqual(shown({ at: T, ok: false, why: 'x' }, T + 1), { at: T, ok: false, why: 'x' });
  assert.equal(shown(undefined, T).ok, false); assert.equal(shown({ ok: true, windows: [{ name: 'x', used: 1, resetsAt: null }] }, T).ok, false, 'a reading with no time is not shown');
  assert.equal(r.windows[0].used, 12, 'the reading itself is left as it was');
});
test('a reading that is a link, or not the right shape, is no reading', () => {
  const real = reading(); const linked = tmp(); fs.mkdirSync(path.join(linked, 'limits')); fs.symlinkSync(file(real), file(linked)); const l = readClaudeLimits(linked, T + 1); assert.equal(l.ok, false); assert.match(l.why, /no reading yet/);
  for (const text of ['{"five_hour":"x"}', 'not json', '[]', 'null', JSON.stringify({ at: 'now', five_hour: { used: 1, resetsAt: T + 9 } })]) { const r = readClaudeLimits(reading(text), T + 1); assert.equal(r.ok, false, text); assert.equal(r.why, 'the reading has no usable figures'); }
});

test('the Codex answer becomes two named windows', () => assert.deepEqual(parseCodexLimits({ rateLimits: { primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1800000000 }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1800500000 }, planType: 'pro' } }),
  { windows: [{ name: '5-hour', used: 12, resetsAt: 1800000000000 }, { name: 'Weekly', used: 40, resetsAt: 1800500000000 }], plan: 'pro' }));
test('a missing window, a number that is not one, and a reset time that is not one are left out; no reset time is allowed', () => {
  assert.deepEqual(parseCodexLimits({ rateLimits: { primary: null, secondary: { usedPercent: 'x' } } }).windows, []); assert.deepEqual(parseCodexLimits({ rateLimits: { primary: { usedPercent: 5, windowDurationMins: 300, resetsAt: 'soon' }, secondary: { usedPercent: 1001, windowDurationMins: 10080, resetsAt: 1 } } }).windows, []);
  assert.deepEqual(parseCodexLimits({ rateLimits: { primary: { usedPercent: 140, windowDurationMins: 300, resetsAt: null } } }).windows, [{ name: '5-hour', used: 140, resetsAt: null }]);
  assert.deepEqual(parseCodexLimits({ rateLimits: { primary: { usedPercent: 1, windowDurationMins: 60 }, secondary: { usedPercent: 2 } } }).windows.map((w) => w.name), ['60-minute', 'Window 2']); assert.deepEqual(parseCodexLimits(null), { windows: [], plan: null }); assert.deepEqual(parseCodexLimits({ rateLimits: 'x' }), { windows: [], plan: null });
});
const stub = (mode, log) => ({ bin: process.execPath, prefix: [STUB], env: { PATH: process.env.PATH, STUB_MODE: mode, STUB_LOG: log, CODEX_HOME: '/made/up', COMPANY_ATTEMPT: 'att-x' } });
const lines = (log) => fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
test('the read does the handshake in order and ends the program', async () => {
  const log = path.join(tmp(), 'log'); const r = await askCodexLimits(stub('ok', log)); const got = lines(log);
  assert.deepEqual(r, { ok: true, windows: [{ name: '5-hour', used: 12, resetsAt: 1800000000000 }, { name: 'Weekly', used: 40, resetsAt: 1800500000000 }], plan: 'pro' });
  assert.deepEqual(got[0].argv, ['app-server', '--listen', 'stdio://']); assert.deepEqual(got.slice(1).map((m) => m.method), ['initialize', 'initialized', 'account/rateLimits/read']); assert.deepEqual(got[1].params.clientInfo, { name: 'my-company', title: 'my-company', version: '1' });
  assert.equal(got[1].jsonrpc, undefined); assert.equal(got[2].id, undefined, 'a notification has no id'); assert.equal(alive(got[0].pid), false, 'the program has ended');
});
test('lines that are not JSON, and notifications, are skipped', async () => { const r = await askCodexLimits(stub('noise', path.join(tmp(), 'log'))); assert.equal(r.ok, true); assert.equal(r.windows.length, 2); });
test('an error answer and a silent program give a reason, and nothing is left running', async () => {
  const a = path.join(tmp(), 'log'); const un = await askCodexLimits(stub('unavailable', a)); assert.equal(un.ok, false); assert.match(un.why, /no usage figures/); assert.equal(alive(lines(a)[0].pid), false);
  const b = path.join(tmp(), 'log'); const quiet = await askCodexLimits({ ...stub('silent', b), timeoutMs: 400 }); assert.equal(quiet.ok, false); assert.match(quiet.why, /no answer in 0\.4 s/); assert.equal(alive(lines(b)[0].pid), false);
  const c = path.join(tmp(), 'log'); const gone = await askCodexLimits(stub('early-exit', c)); assert.equal(gone.ok, false); assert.match(gone.why, /ended without an answer/);
  const none = await askCodexLimits({ bin: '/nowhere/at/all', env: {} }); assert.equal(none.ok, false); assert.match(none.why, /could not be started/);
});

async function company({ login = true, ask } = {}) {
  const stateDir = tmp(); const store = await openState(stateDir); const pc = { availGb: 20, pressure: 0, load1: 1, cores: 16 }; const clock = { t: T };
  const admission = createAdmission({ store, readPc: async () => ({ ...pc }), floors: { availGb: 4, pressure: 10, estGb: 0.6 } });
  if (login) { fs.mkdirSync(path.join(stateDir, 'codex-home')); fs.writeFileSync(path.join(stateDir, 'codex-home', 'auth.json'), '{}'); }
  const calls = []; const changes = [];
  const two = async (o) => { calls.push(o); return { ok: true, plan: 'pro', windows: [{ name: '5-hour', used: 12, resetsAt: T + 1_000_000 }, { name: 'Weekly', used: 40, resetsAt: T + 500_000_000 }] }; };
  const limits = createLimits({ cfg: { stateDir, tools: {} }, store, admission, ask: ask ?? two, now: () => clock.t, onChange: () => changes.push(clock.t) });
  return { stateDir, store, pc, clock, admission, calls, changes, limits };
}
test('with no company login nothing is started', async () => {
  const c = await company({ login: false, ask: () => { throw new Error('started'); } }); assert.deepEqual(await c.limits.refresh(), { ok: false, why: 'no company Codex login yet' }); assert.equal(c.limits.get().codex.why, 'no company Codex login yet'); assert.deepEqual(c.store.get().attempts, {});
});
test('before the first read the row says so', async () => { const c = await company(); assert.deepEqual(c.limits.get().codex, { ok: false, why: 'not read yet' }); assert.match(c.limits.get().claude.why, /status line/); });
test('a read goes through the gate, is kept, and leaves no attempt record', async () => {
  let during = null; const c = await company(); const seen = c.limits; c.admission.setReady(() => true);
  const l = createLimits({ cfg: { stateDir: c.stateDir, tools: { codex: '/opt/codex' } }, store: c.store, admission: c.admission, now: () => T, onChange: () => c.changes.push('x'), ask: async (o) => { during = { o, attempts: structuredClone(c.store.get().attempts) }; return { ok: true, plan: 'pro', windows: [{ name: '5-hour', used: 12, resetsAt: T + 9 }] }; } });
  assert.deepEqual(await l.refresh(), { ok: true }); const kept = c.store.get().limits.codex; assert.deepEqual(kept, { at: T, ok: true, plan: 'pro', windows: [{ name: '5-hour', used: 12, resetsAt: T + 9 }] }); assert.deepEqual(c.store.get().attempts, {}); assert.deepEqual(c.changes, ['x']);
  const [[id, rec]] = Object.entries(during.attempts); assert.equal(rec.kind, 'limits'); assert.equal(during.o.env.COMPANY_ATTEMPT, id); assert.equal(during.o.env.CODEX_HOME, path.join(c.stateDir, 'codex-home')); assert.equal(during.o.bin, '/opt/codex'); assert.equal(during.o.env.GITHUB_TOKEN, undefined); assert.equal(seen.get().codex.ok, true);
});
test('a read that fails is kept with its reason, and one that throws leaves no record', async () => {
  const c = await company({ ask: async () => ({ ok: false, why: 'no answer in 15 s' }) }); assert.deepEqual(await c.limits.refresh(), { ok: false, why: 'no answer in 15 s' }); assert.deepEqual(c.limits.get().codex, { at: T, ok: false, why: 'no answer in 15 s' }); assert.deepEqual(c.store.get().attempts, {});
  const d = await company({ ask: async () => { throw new Error('boom'); } }); const r = await d.limits.refresh(); assert.equal(r.ok, false); assert.match(r.why, /boom/); assert.deepEqual(d.store.get().attempts, {}); assert.match(d.limits.get().codex.why, /boom/);
});
test('a read is not held by Pause, and is held by the memory floor with the last reading kept', async () => {
  const c = await company(); await c.store.update((st) => { st.paused = true; }); assert.deepEqual(await c.limits.refresh(), { ok: true }); assert.equal(c.calls.length, 1);
  c.pc.availGb = 3; const r = await c.limits.refresh(); assert.equal(r.ok, false); assert.equal(r.busy, true); assert.match(r.why, /GB of memory free/); assert.equal(c.calls.length, 1); assert.deepEqual(c.limits.get(T + 1).codex.windows.map((w) => w.used), [12, 40]); assert.equal(c.changes.length, 1);
});
test('a reading kept through a busy gate is not shown after its window reset or after an hour', async () => {
  const c = await company(); await c.limits.refresh(); c.pc.availGb = 3; c.clock.t = T + 1_000_001; assert.equal((await c.limits.refresh()).busy, true);
  assert.deepEqual(c.limits.get().codex.windows[0], { name: '5-hour', used: null, reset: true, resetsAt: T + 1_000_000 }); assert.equal(c.limits.get().codex.windows[1].used, 40);
  c.clock.t = T + 3_600_001; assert.equal((await c.limits.refresh()).busy, true); assert.deepEqual(c.limits.get().codex, { ok: false, at: T, why: 'the last reading is 1 h old' }); assert.deepEqual(c.limits.get(T + 5).codex.windows.map((w) => w.used), [12, 40], 'the clock can be given');
});
test('two refreshes at once make one read', async () => { const c = await company(); const [a, b] = await Promise.all([c.limits.refresh(), c.limits.refresh()]); assert.deepEqual([a, b], [{ ok: true }, { ok: true }]); assert.equal(c.calls.length, 1); await c.limits.refresh(); assert.equal(c.calls.length, 2); });
test('the real read is used when none is given, against the stand-in program', async () => {
  const c = await company(); const log = path.join(tmp(), 'log'); const l = createLimits({ cfg: { stateDir: c.stateDir, tools: { codex: process.execPath } }, store: c.store, admission: c.admission, now: () => T, prefix: [STUB], env: { PATH: process.env.PATH, HOME: os.homedir(), STUB_LOG: log, GITHUB_TOKEN: 'secret' } });
  assert.deepEqual(await l.refresh(), { ok: true }); const first = lines(log)[0]; assert.equal(first.home, path.join(c.stateDir, 'codex-home')); assert.match(first.attempt, /^att-/); assert.equal(c.store.get().limits.codex.plan, 'pro');
});
