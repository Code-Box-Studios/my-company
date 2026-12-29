import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { botEnv, TEST_WORKERS } from '../src/runner/env.mjs';

// A scratch repo with remote "o" and remote "p", which has its own push address. Hosts are made up.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-env-'));
const repo = path.join(root, 'repo');
const stateDir = path.join(root, 'state');
fs.mkdirSync(repo); fs.mkdirSync(stateDir);
const plain = { PATH: process.env.PATH, HOME: os.homedir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const run = (args, env) => spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' });
for (const a of [['init', '-q'], ['-c', 'user.name=T', '-c', 'user.email=t@scratch.invalid', 'commit', '-q', '--allow-empty', '-m', 'first'],
  ['remote', 'add', 'o', 'https://scratch.invalid/a/b.git'], ['remote', 'add', 'p', 'https://scratch.invalid/a/b.git'],
  ['remote', 'set-url', '--push', 'p', 'https://scratch.invalid/a/push.git']]) assert.equal(run(a, plain).status, 0, a.join(' '));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const env = () => botEnv({ PATH: process.env.PATH, HOME: os.homedir(), HERDR_PANE_ID: 'p', GH_TOKEN: 'x', SCHEDULING_GITHUB_TOKEN: 'y', SSH_AUTH_SOCK: '/s' },
  { stateDir, deadPrefixes: ['https://scratch.invalid/'], attempt: 'att-1' });
const git = (args, e) => run(args, e).stdout.trim();
const gitTry = (args, e) => run(args, e);

test('herdr, tokens and the ssh agent are gone', () => { const e = env(); for (const k of ['HERDR_PANE_ID', 'GH_TOKEN', 'SCHEDULING_GITHUB_TOKEN', 'SSH_AUTH_SOCK']) assert.equal(e[k], undefined); });
test('gh is signed out and git cannot ask', () => { const e = env(); assert.equal(e.GH_CONFIG_DIR, path.join(stateDir, 'no-gh')); assert.equal(e.GIT_SSH_COMMAND, '/bin/false'); assert.equal(e.GIT_TERMINAL_PROMPT, '0'); assert.equal(e.GIT_ASKPASS, '/bin/false'); });
test('the push address is dead', () => assert.match(git(['remote', 'get-url', '--push', 'o'], env()), /company-bots-do-not-push/));
test('a remote with its own push address is dead too', () => assert.match(git(['remote', 'get-url', '--push', 'p'], env()), /company-bots-do-not-push/));
test('the fetch address is dead as well', () => assert.match(git(['remote', 'get-url', 'o'], env()), /company-bots-do-not-push/));
test('a real push attempt fails inside git', () => { const r = gitTry(['push', 'p', 'HEAD'], env()); assert.notEqual(r.status, 0); assert.match(r.stderr, /company-bots-do-not-push/); });
test('the attempt id is in the environment', () => assert.equal(env().COMPANY_ATTEMPT, 'att-1'));
test('the credential helper list is emptied', () => assert.equal(git(['config', '--get-all', 'credential.helper'], env()), ''));
test('git settings handed in from outside do not survive', () => { const e = botEnv({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: 'store', GIT_CONFIG_KEY_9: 'x.y', GIT_CONFIG_VALUE_9: 'z' }, { stateDir, attempt: 'a' }); assert.equal(e.GIT_CONFIG_KEY_9, undefined); assert.equal(e.GIT_CONFIG_VALUE_0, ''); });
test('the default dead prefixes cover GitHub and the o2ht ssh alias', () => { const e = botEnv({}, { stateDir, attempt: 'a' }); const vals = Object.entries(e).filter(([k]) => k.startsWith('GIT_CONFIG_VALUE_')).map(([, v]) => v); for (const p of ['https://github.com/', 'git@github.com:', 'ssh://git@github.com/', 'github-o2ht:']) assert.ok(vals.includes(p), p); });
test('a test run of a bot takes a part of the processor, never all of it', () => {
  assert.equal(botEnv({}, { stateDir, attempt: 'a' }).VITEST_MAX_WORKERS, String(Math.max(2, Math.floor(os.availableParallelism() / 4)))); assert.equal(botEnv({ VITEST_MAX_WORKERS: '99' }, { stateDir, attempt: 'a' }).VITEST_MAX_WORKERS, String(TEST_WORKERS));
});
test('every bot run points Codex at the company home', () => assert.equal(botEnv({}, { stateDir: '/st', attempt: 'a' }).CODEX_HOME, '/st/codex-home'));
test('a parent Claude session leaves nothing behind', () => { const e = botEnv({ CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's', CLAUDE_CODE_MESSAGING_SOCKET: '/x', CLAUDE_EFFORT: 'max', CLAUDE_PID: '1', PATH: '/bin' }, { stateDir, attempt: 'a' }); for (const k of ['CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_EFFORT', 'CLAUDE_PID']) assert.equal(e[k], undefined, k); assert.equal(e.PATH, '/bin'); });
