// The fixed permissions of each kind of run. A bot's limits live here and in its sandbox, never in a brief.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DENY = ['Bash(git push:*)', 'Bash(gh pr merge:*)', 'Bash(gh api:*)', 'Bash(herdr:*)'];
export const UPDATE_TOOL = 'mcp__claude_ai_ClickUp__clickup_update_task';
const COMMENT_TOOL = 'mcp__claude_ai_ClickUp__clickup_create_comment';
const GUARD = fileURLToPath(new URL('../hooks/clickup-guard.mjs', import.meta.url));
const ALLOW = fileURLToPath(new URL('../hooks/tool-allow.mjs', import.meta.url));
const READ_GUARD = fileURLToPath(new URL('../hooks/read-guard.mjs', import.meta.url));
const NOT_YET = new Set(['branch', 'pr-checker']);

// The company's own Codex home. Its config.toml is the whole of the company's Codex config and is written new on
// every start: a permissions profile that hides this folder (login, sessions) from the commands a TA/QA runs.
export function ensureCodexHome(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  if (!fs.existsSync(path.join(dir, 'auth.json'))) {
    throw new Error(`no company Codex login in ${dir}: JB runs \`CODEX_HOME=${dir} codex login\` once`);
  }
  const config = [
    '# Written by the company Dispatcher on every start. Changes made here are lost.',
    'approval_policy = "never"',
    'default_permissions = "company-taqa"',
    '',
    '[permissions.company-taqa]',
    'extends = ":workspace"',
    '',
    '[permissions.company-taqa.filesystem]',
    `${JSON.stringify(dir)} = "deny"`,
    '',
  ].join('\n');
  const file = path.join(dir, 'config.toml');
  fs.writeFileSync(file, config, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

const rule = (tool, dir) => `${tool}(/${dir}/**)`; // an absolute path in a permission rule starts with //

function worker({ worktree, memoryDir, skillsDir, repoGit, tools, home }) {
  const settings = {
    sandbox: {
      enabled: true,
      // Without this key Claude Code only warns when the sandbox cannot start (socat or bwrap missing) and then
      // runs every command with no sandbox at all. Seen on 2026-12-28: a worker read a made-up .env.local.
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      network: { allowedDomains: [] },
      filesystem: {
        denyRead: [home, '/run/user', '/run/media', '/mnt', '/media'],
        allowRead: [worktree, memoryDir, skillsDir, repoGit, ...tools.ro],
        denyWrite: [memoryDir, skillsDir],
      },
    },
    permissions: {
      allow: ['Read', 'Glob', 'Grep', 'Bash', 'Edit', 'Write'],
      deny: [...DENY, rule('Edit', memoryDir), rule('Write', memoryDir), rule('Edit', skillsDir), rule('Write', skillsDir)],
    },
  };
  const args = ['--restricted', '--tools', 'Bash,Read,Edit,Write,Glob,Grep', '--permission-mode', 'dontAsk', '--permission-prompts', 'none',
    '--strict-mcp-config', '--add-dir', memoryDir, skillsDir, '--disallowedTools', ...DENY, '--settings', JSON.stringify(settings)];
  return { engine: 'claude', fresh: args, resumed: [...args], settings };
}

// A bot JB asks about a card: it reads the papers in its folder and answers. No command, no edit, nothing outside.
function reader({ worktree }) {
  const settings = { permissions: { allow: [rule('Read', worktree)], deny: [...DENY, 'Bash', 'Edit', 'Write'] } };
  const args = ['--restricted', '--tools', 'Read,Glob,Grep', '--permission-mode', 'dontAsk', '--permission-prompts', 'none', '--strict-mcp-config', '--disallowedTools', 'Bash', 'Edit', 'Write', '--settings', JSON.stringify(settings)];
  return { engine: 'claude', fresh: args, resumed: [...args], settings };
}

// What of a worktree belongs on this PC only. A file that is not there costs nothing to name.
const PRIVATE = ['.env*', '.npmrc*', 'id_rsa*', 'id_ed25519*', 'id_ecdsa*', 'id_dsa*', '*.pem', '*.key'];
// The one who writes about a finished ticket: it reads the work and the papers, and writes in its one folder. No command
// and no edit, so no file of the project can change. A rule for Edit is what the program goes by for Write too.
function writer({ worktree = null, papers, out }) {
  const settings = { permissions: { allow: [...(worktree ? [rule('Read', worktree)] : []), rule('Read', papers), rule('Edit', out)], deny: [...DENY, 'Bash', 'NotebookEdit', ...(worktree ? PRIVATE.map((n) => `Read(/${worktree}/**/${n})`) : [])] } };
  const args = ['--restricted', '--tools', 'Read,Glob,Grep,Write', '--permission-mode', 'dontAsk', '--permission-prompts', 'none', '--strict-mcp-config', '--add-dir', papers, '--disallowedTools', 'Bash', 'NotebookEdit', '--settings', JSON.stringify(settings)];
  return { engine: 'claude', fresh: args, resumed: [...args], settings };
}

function taqa({ worktree, memoryDir, skillsDir, repoGit, tools, engineHome }) {
  return {
    engine: 'codex',
    fresh: ['--ignore-rules', '--no-read-memories', '--no-subagents', '--web-search', 'disabled', '-C', worktree],
    resumed: ['--ignore-rules'],
    view: { cwd: worktree, rw: [worktree, engineHome], ro: [memoryDir, skillsDir, repoGit, ...tools.ro], network: true },
  };
}

// A ClickUp run cannot be given `--tools ToolSearch` to take its other built-in tools away: tried on 2026-12-28,
// the account's connectors then never load. So a guard stands in front of every tool instead.
const clickupBase = () => ['--restricted', '--permission-mode', 'dontAsk', '--permission-prompts', 'none', '--no-session-persistence'];
const guardHook = (file, args = []) => ({ PreToolUse: [{ matcher: '.*', hooks: [{ type: 'command', command: process.execPath, args: [file, ...args], timeout: 10, onFailure: 'block' }] }] });

// `calls`: the run is held to a list of exact calls, which the Dispatcher wrote in the folder it names in the run's
// environment (COMPANY_READ_GUARD). Without it the run is held to its tools' names, as the first reads are.
function clickupRead({ readTools = [], allowHook = ALLOW, calls = false, readGuard = READ_GUARD }) {
  const names = ['ToolSearch', ...readTools];
  const settings = { hooks: calls ? guardHook(readGuard) : guardHook(allowHook, names) };
  const args = [...clickupBase(), '--settings', JSON.stringify(settings), '--allowedTools', ...names];
  return { engine: 'claude', fresh: args, resumed: [...args], settings };
}

function clickupStatus({ clickup = {}, guard = GUARD }) {
  const settings = { hooks: guardHook(guard) };
  const args = [...clickupBase(), '--settings', JSON.stringify(settings)];
  if (clickup.mcpConfig) args.push('--strict-mcp-config', '--mcp-config', clickup.mcpConfig);
  args.push('--allowedTools', 'ToolSearch', clickup.tool ?? UPDATE_TOOL);
  return { engine: 'claude', fresh: args, resumed: [...args], settings };
}

export function profile(kind, ctx) {
  if (NOT_YET.has(kind)) throw new Error(`${kind}: not in phase 1`);
  if (kind === 'worker') return worker(ctx);
  if (kind === 'reader') return reader(ctx);
  if (kind === 'writer') return writer(ctx);
  if (kind === 'taqa') return taqa(ctx);
  if (kind === 'clickup-read') return clickupRead(ctx);
  if (kind === 'clickup-comment') { // one tool, and only the call the Dispatcher wrote down
    if (ctx.calls !== true) throw new Error('clickup-comment: only with a list of calls'); if (String(ctx.readTools) !== COMMENT_TOOL) throw new Error(`clickup-comment: one tool, ${COMMENT_TOOL}`);
    return clickupRead(ctx);
  }
  if (kind === 'clickup-status') return clickupStatus(ctx);
  throw new Error(`unknown profile kind: ${kind}`);
}
