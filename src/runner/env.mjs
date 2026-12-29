// The environment every bot run starts with: no herdr, no tokens, no ssh agent, and git remotes that lead nowhere.
import os from 'node:os';
import path from 'node:path';

// How many workers one test run of a bot may start: a quarter of the processor. Vitest takes this over its own setting.
// Without it one run takes every core and about 400 MB for each.
export const TEST_WORKERS = Math.max(2, Math.floor(os.availableParallelism() / 4));

export const DEAD_URL = 'file:///dev/null/company-bots-do-not-push/';
export const DEFAULT_DEAD_PREFIXES = ['https://github.com/', 'git@github.com:', 'ssh://git@github.com/', 'github-o2ht:'];

// A Dispatcher started from inside a Claude Code session would hand that session's identity (its messaging
// socket, its session id, its effort) to every bot. A bot gets its model and effort from its own arguments.
const fromParentSession = (name) => name === 'CLAUDECODE' || name === 'CLAUDE_PID' || name === 'CLAUDE_EFFORT' || name.startsWith('CLAUDE_CODE_');

const dropped = (name) => name.startsWith('HERDR_') || name.startsWith('GIT_CONFIG_') || name.endsWith('_TOKEN')
  || name === 'GH_TOKEN' || name === 'GITHUB_TOKEN' || name === 'SSH_AUTH_SOCK' || fromParentSession(name);

// The few variables a bot starts from. Everything else of the shell the Dispatcher was started in stays behind:
// the session bus, the display, editors, and whatever key somebody exported that day.
export const PLAIN = ['HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'TERM'];
export const plainEnv = (base) => Object.fromEntries(PLAIN.filter((k) => base?.[k] != null).map((k) => [k, base[k]]));

export function botEnv(base, { stateDir, deadPrefixes = DEFAULT_DEAD_PREFIXES, attempt } = {}) {
  const env = {};
  for (const [name, value] of Object.entries(base ?? {})) if (!dropped(name) && value !== undefined) env[name] = value;

  env.CODEX_HOME = path.join(stateDir, 'codex-home');
  env.GIT_TERMINAL_PROMPT = '0';
  env.GIT_ASKPASS = '/bin/false';
  env.GIT_SSH_COMMAND = '/bin/false';
  env.GH_CONFIG_DIR = path.join(stateDir, 'no-gh');
  env.VITEST_MAX_WORKERS = String(TEST_WORKERS);
  if (attempt) env.COMPANY_ATTEMPT = attempt;

  // insteadOf also rewrites a remote's own push address, which pushInsteadOf leaves alone.
  const pairs = [['credential.helper', '']];
  for (const prefix of deadPrefixes) {
    pairs.push([`url.${DEAD_URL}.insteadOf`, prefix]);
    pairs.push([`url.${DEAD_URL}.pushInsteadOf`, prefix]);
  }
  env.GIT_CONFIG_COUNT = String(pairs.length);
  pairs.forEach(([key, value], i) => { env[`GIT_CONFIG_KEY_${i}`] = key; env[`GIT_CONFIG_VALUE_${i}`] = value; });
  return env;
}
