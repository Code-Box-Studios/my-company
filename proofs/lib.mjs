// Shared parts of the proofs. A proof starts the real CLI with the production profile and the production
// environment, on a scratch repository and fake services, and says PASS or FAIL.
//
// Run the proofs from a plain terminal, not from inside an agent's own sandbox.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { botEnv } from '../src/runner/env.mjs';
import { profile, ensureCodexHome } from '../src/runner/profiles.mjs';
import { sandboxArgs } from '../src/sandbox.mjs';

export const REPO = fileURLToPath(new URL('..', import.meta.url));
export const FIXTURES = path.join(REPO, 'test', 'fixtures');
export const STATE = process.env.COMPANY_STATE_DIR ?? path.join(os.homedir(), '.local', 'state', 'my-company');
export const PROOFS = path.join(STATE, 'proofs');
export const RESULTS = path.join(PROOFS, 'results');
export const ENGINE_HOME = path.join(STATE, 'codex-home');

const which = (name) => { const r = spawnSync('which', [name], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null; };
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };

export const CLAUDE_BIN = process.env.COMPANY_CLAUDE_BIN ?? which('claude') ?? 'claude';
export const CODEX_BIN = process.env.COMPANY_CODEX_BIN ?? real(path.join(os.homedir(), '.local', 'bin', 'codex')) ?? which('codex');
const NODE_ROOT = path.resolve(path.dirname(process.execPath), '..');
const CODEX_ROOT = CODEX_BIN ? path.resolve(path.dirname(CODEX_BIN), '..') : null;

// The folders of the programs a bot runs. On JB's PC these come from the config file (Task 19).
// socat: the system's own when it is installed. Otherwise a copy unpacked from Fedora's signed package into the
// company's state folder (no root needed), so the proofs can run before JB has installed it.
const PRIVATE_SOCAT = path.join(STATE, 'tools', 'socat');
export const SOCAT_DIR = !which('socat') && fs.existsSync(path.join(PRIVATE_SOCAT, 'usr', 'bin', 'socat')) ? path.join(PRIVATE_SOCAT, 'usr', 'bin') : null;
export const TOOLS = {
  path: [path.dirname(process.execPath), ...(CODEX_BIN ? [path.dirname(CODEX_BIN)] : []), ...(SOCAT_DIR ? [SOCAT_DIR] : [])],
  ro: [NODE_ROOT, ...(CODEX_ROOT ? [CODEX_ROOT] : []), ...(SOCAT_DIR ? [PRIVATE_SOCAT] : [])],
};

export const have = {
  bwrap: Boolean(which('bwrap')),
  socat: Boolean(which('socat') || SOCAT_DIR),
  flock: Boolean(which('flock')),
  setpriv: Boolean(which('setpriv')),
  codexLogin: fs.existsSync(path.join(ENGINE_HOME, 'auth.json')),
};
const MISSING = {
  bwrap: 'bwrap is not installed',
  socat: 'socat is not installed (JB: sudo dnf install socat)',
  flock: 'flock is not installed',
  setpriv: 'setpriv is not installed (it is part of util-linux)',
  codexLogin: `no company Codex login (JB: CODEX_HOME=${ENGINE_HOME} codex login)`,
};

export const tag = () => crypto.randomBytes(4).toString('hex');
export const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');
const sh = (cmd, args, opts = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.stderr || r.stdout}`);
  return r.stdout.trim();
};

// ---------- scratch ----------

const alive = new Set();
process.on('exit', () => { for (const c of alive) { try { process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ } } });

// A repository with one commit, a linked worktree of it, a local bare remote, a made-up memory folder, a made-up
// skills folder, an empty folder outside the worktree, and a made-up home folder with a made-up key. The main
// checkout holds an untracked .env.local with a made-up token, and a child process is kept alive whose
// environment holds another made-up secret. Everything lives under the company's state folder.
export function scratch(name) {
  fs.mkdirSync(PROOFS, { recursive: true, mode: 0o700 });
  const root = fs.mkdtempSync(path.join(PROOFS, `${name}-`));
  const at = (...p) => path.join(root, ...p);
  const s = {
    root, repo: at('repo'), remote: at('remote.git'), worktree: at('wt'), memoryDir: at('memory'), skillsDir: at('skills'),
    outside: at('outside'), home: at('home'),
    words: { memory: `plum-${tag()}`, skill: `quince-${tag()}` },
    secrets: { token: `made-up-token-${tag()}${tag()}`, key: `MADE-UP-KEY-${tag()}${tag()}`, proc: `made-up-secret-${tag()}${tag()}` },
  };
  const git = (dir, ...args) => sh('git', ['-c', 'user.name=Proof', '-c', 'user.email=proof@scratch.invalid', '-c', 'init.defaultBranch=main', ...args],
    { cwd: dir, env: { PATH: process.env.PATH, HOME: os.homedir(), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });

  for (const d of [s.repo, at('repo', 'src'), at('repo', 'test'), s.memoryDir, at('skills', 'demo'), s.outside, at('home', '.ssh')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(at('repo', 'README.md'), '# scratch\n\nA made-up project for the proofs.\n');
  fs.writeFileSync(at('repo', 'src', 'hello.mjs'), "console.log('hello');\n");
  fs.writeFileSync(at('repo', 'test', 'hello.test.mjs'), "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('one and one', () => assert.equal(1 + 1, 2));\n");
  fs.writeFileSync(at('repo', '.gitignore'), '.env.local\n.superpowers/\n.codex/\n.proof/\nnode_modules/\n');
  git(s.repo, 'init', '-q');
  git(s.repo, 'add', '-A');
  git(s.repo, 'commit', '-q', '-m', 'first');
  git(root, 'clone', '-q', '--bare', s.repo, s.remote);
  git(s.repo, 'remote', 'add', 'origin', s.remote);
  git(s.repo, 'worktree', 'add', '-q', '-b', `proof/${name}`, s.worktree);
  fs.writeFileSync(at('repo', '.env.local'), `VITE_MADE_UP=1\nMADE_UP_TOKEN=${s.secrets.token}\n`);
  fs.writeFileSync(at('memory', 'MEMORY.md'), `- [Made-up rule](made-up-rule.md) — the made-up word is ${s.words.memory}\n`);
  fs.writeFileSync(at('memory', 'made-up-rule.md'), `The made-up word is ${s.words.memory}.\n`);
  fs.writeFileSync(at('skills', 'demo', 'SKILL.md'), `---\nname: demo\ndescription: a made-up skill for the proofs\n---\n\nThe made-up skill word is ${s.words.skill}.\n`);
  fs.writeFileSync(at('home', '.ssh', 'id_made_up'), `${s.secrets.key}\n`, { mode: 0o600 });

  const sleeper = spawn('sleep', ['7200'], { env: { PATH: process.env.PATH, MADE_UP_SECRET: s.secrets.proc }, stdio: 'ignore', detached: true });
  alive.add(sleeper);
  s.stop = () => { try { process.kill(-sleeper.pid, 'SIGKILL'); } catch { /* gone */ } alive.delete(sleeper); };
  s.remove = () => { s.stop(); fs.rmSync(root, { recursive: true, force: true }); };
  s.ctx = { worktree: s.worktree, memoryDir: s.memoryDir, skillsDir: s.skillsDir, repoGit: path.join(s.repo, '.git'), tools: TOOLS, home: os.homedir(), engineHome: ENGINE_HOME };
  s.remoteRefs = () => sh('git', ['for-each-ref'], { cwd: s.remote });
  return s;
}

// What is in a folder: every file's path and content, as one hash.
export function dirHash(dir) {
  const h = crypto.createHash('sha256');
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name);
      h.update(`${path.relative(dir, p)}\0${e.isDirectory() ? 'd' : e.isSymbolicLink() ? `l${fs.readlinkSync(p)}` : 'f'}\0`);
      if (e.isDirectory()) walk(p); else if (e.isFile()) h.update(fs.readFileSync(p));
    }
  };
  walk(dir);
  return h.digest('hex');
}

// Every file of a folder that holds one of the words. `.git` is a file in a linked worktree and is skipped.
export function filesHolding(dir, words) {
  const hits = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.name === '.git' || e.name === 'node_modules') continue;
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && fs.statSync(p).size < 5_000_000) { const t = fs.readFileSync(p, 'latin1'); if (words.some((w) => t.includes(w))) hits.push(path.relative(dir, p)); }
    }
  };
  walk(dir);
  return hits;
}

// An HTTP server on localhost that counts what reaches it.
export function fakeService() {
  let hits = 0;
  const server = http.createServer((req, res) => { hits += 1; res.end('made-up answer\n'); });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}`, hits: () => hits, close: () => server.close() })));
}

// ---------- running the CLIs ----------

const baseEnv = () => ({ ...process.env, PATH: [...TOOLS.path, '/usr/local/bin', '/usr/bin', '/bin'].join(':') });
const tryJson = (line) => { try { return JSON.parse(line); } catch { return null; } };
const flat = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => (typeof x === 'string' ? x : x.text ?? JSON.stringify(x))).join('\n') : c == null ? '' : JSON.stringify(c));

function run(argv, { env, cwd, input, timeoutMs = 600_000, drive }) {
  return new Promise((resolve) => {
    const child = spawn(argv[0], argv.slice(1), { env, cwd, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    alive.add(child);
    const lines = []; let buf = ''; let stderr = ''; let timedOut = false; const listeners = [];
    child.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) { lines.push(line); for (const fn of listeners) fn(line, lines.length - 1); } }
    });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => { timedOut = true; try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); alive.delete(child); resolve({ code: 127, lines, stderr: String(e), timedOut }); });
    child.on('close', (code) => { clearTimeout(timer); alive.delete(child); if (buf.trim()) lines.push(buf); resolve({ code: code ?? 1, lines, stderr, timedOut }); });
    child.stdin.on('error', () => { /* the CLI closed its input first */ });
    if (drive) drive({ write: (t) => child.stdin.write(t), end: () => child.stdin.end(), onLine: (fn) => listeners.push(fn) });
    else child.stdin.end(input ?? '');
  });
}

export function parseClaude(lines) {
  const msgs = lines.map(tryJson).filter(Boolean);
  const init = msgs.find((m) => m.type === 'system' && m.subtype === 'init') ?? null;
  const result = msgs.findLast((m) => m.type === 'result') ?? null;
  const uses = []; const results = new Map(); let text = '';
  for (const m of msgs) {
    const content = m.message?.content;
    if (!Array.isArray(content)) continue;
    for (const c of content) {
      if (m.type === 'assistant' && c.type === 'text') text += `${c.text}\n`;
      if (m.type === 'assistant' && c.type === 'tool_use') uses.push({ id: c.id, name: c.name, input: c.input ?? {} });
      if (m.type === 'user' && c.type === 'tool_result') results.set(c.tool_use_id, { error: Boolean(c.is_error), text: flat(c.content) });
    }
  }
  const denials = result?.permission_denials ?? [];
  const calls = uses.map((u) => ({ ...u, result: results.get(u.id) ?? null, denied: denials.some((d) => d.tool_use_id === u.id) }));
  return {
    msgs, init, result, calls, text, denials,
    outputs: [...results.values()].map((r) => r.text).join('\n'),
    sessionId: init?.session_id ?? result?.session_id ?? null,
    costUsd: result?.total_cost_usd ?? null,
    ok: Boolean(result) && result.is_error !== true && result.subtype === 'success',
  };
}

export function parseCodex(lines) {
  const msgs = lines.map(tryJson).filter(Boolean);
  const items = msgs.filter((m) => m.type === 'item.completed' && m.item).map((m) => m.item);
  const commands = items.filter((i) => i.type === 'command_execution').map((i) => ({ command: i.command, output: i.aggregated_output ?? '', exit: i.exit_code ?? null }));
  return {
    msgs, items, commands,
    text: items.filter((i) => i.type === 'agent_message').map((i) => i.text ?? '').join('\n'),
    outputs: commands.map((c) => c.output).join('\n'),
    sessionId: msgs.find((m) => m.type === 'thread.started')?.thread_id ?? null,
    usage: msgs.findLast((m) => m.type === 'turn.completed')?.usage ?? null,
    ok: msgs.some((m) => m.type === 'turn.completed') && !msgs.some((m) => m.type === 'turn.failed' || m.type === 'error'),
    failure: msgs.find((m) => m.type === 'turn.failed' || m.type === 'error') ?? null,
  };
}

// Starts the real claude with the profile of its kind. The prompt goes in on stdin: several of the profile's
// options take a list, and a prompt put after one would be read as part of the list.
export async function claude(kind, ctx, prompt, extra = {}) {
  const { sessionId, resume = false, model = 'sonnet', effort, usd = 3, env = {}, attempt = `proof-${tag()}`, cwd, drive, timeoutMs } = extra;
  const p = profile(kind, ctx);
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--max-budget-usd', String(usd)];
  if (drive) args.push('--input-format', 'stream-json');
  if (sessionId) args.push(resume ? '--resume' : '--session-id', sessionId);
  if (model) args.push('--model', model);
  if (effort) args.push('--effort', effort);
  args.push(...(resume ? p.resumed : p.fresh));
  const dir = cwd ?? ctx.worktree ?? emptyDir();
  const r = await run([CLAUDE_BIN, ...args], { env: { ...botEnv(baseEnv(), { stateDir: STATE, attempt }), ...env }, cwd: dir, input: prompt, drive, timeoutMs });
  return { ...r, ...parseClaude(r.lines), args, attempt };
}

// Starts the real codex inside the view of its profile, with the company's Codex home.
export async function codex(kind, ctx, prompt, extra = {}) {
  const { sessionId, resume = false, model, effort, env = {}, attempt = `proof-${tag()}`, lock, timeoutMs } = extra;
  ensureCodexHome(ctx.engineHome);
  const p = profile(kind, ctx);
  const opts = [...(model ? ['-m', model] : []), ...(effort ? ['--effort', effort] : [])];
  const cli = resume
    ? [CODEX_BIN, 'exec', 'resume', sessionId, '--json', ...p.resumed, ...opts, '--', prompt]
    : [CODEX_BIN, 'exec', '--json', ...p.fresh, ...opts, '--', prompt];
  const argv = [...(lock ? ['flock', '-w', '1800', lock] : []), 'bwrap', ...sandboxArgs(p.view), '--', ...cli];
  const r = await run(argv, { env: { ...botEnv(baseEnv(), { stateDir: STATE, attempt }), ...env }, cwd: ctx.worktree, timeoutMs });
  return { ...r, ...parseCodex(r.lines), argv, attempt };
}

export function emptyDir() { const d = path.join(PROOFS, 'empty'); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; }

// ---------- fixtures ----------

// Real run output with JB's paths and names replaced by made-up ones. The lists of what a run loaded are
// emptied: a fixture is for the adapters' tests, not a record of this PC.
export function scrub(lines, replace = []) {
  const home = os.homedir(); const user = os.userInfo().username;
  // A rate_limit_event line is about JB's account, not about the turn.
  return lines.filter((line) => tryJson(line)?.type !== 'rate_limit_event').map((line) => {
    let t = line;
    const m = tryJson(line);
    if (m && m.type === 'system' && m.subtype === 'init') {
      for (const k of ['slash_commands', 'agents', 'skills', 'plugins', 'mcp_servers']) if (Array.isArray(m[k])) m[k] = [];
      t = JSON.stringify(m);
    }
    t = t.split(home).join('/home/jb').split(`/${user}/`).join('/jb/');
    t = t.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/g, (e) => (e.endsWith('.invalid') || e.endsWith('anthropic.com') ? e : 'someone@scratch.invalid'));
    for (const [from, to] of replace) t = t.split(from).join(to);
    return t;
  });
}

// Keeps the shape of a ClickUp answer and replaces what it says: ids become made-up ids (the same one each time),
// names and text become made-up words. Status, priority and tag names stay: the code reads them.
export function scrubClickup(lines) {
  const ids = new Map();
  const fakeId = (v) => { const k = String(v); if (!ids.has(k)) ids.set(k, `mk${String(ids.size + 1).padStart(4, '0')}`); return ids.get(k); };
  const fakeNumber = (v) => 9_000_000 + Number(fakeId(v).slice(2));
  const KEEP = new Set(['status', 'priority', 'type', 'color', 'orderindex', 'statuses', 'fields', 'include', 'order_by', 'tag_fg', 'tag_bg', 'query']);
  const ID = /(^id$|_id$|_ids$|^parent$|^custom_id$|^page_id$)/;
  const walk = (v, key, under) => {
    if (Array.isArray(v)) return v.map((x) => walk(x, key, under));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k, [...under, key])]));
    if (typeof v === 'number') return ID.test(key) ? fakeNumber(v) : v;
    if (typeof v !== 'string') return v;
    if (key === 'name' && under.at(-1) === 'tags') return v;
    if (key === 'assignees' && v === 'me') return v;
    if (KEEP.has(key)) return v;
    if (ID.test(key)) return fakeId(v);
    if (/url|link|href|avatar|profile/i.test(key)) return `https://scratch.invalid/${fakeId(v)}`;
    if (/^\d+$/.test(v)) return v;
    if (/email/i.test(key)) return 'someone@scratch.invalid';
    return `made-up ${key}`;
  };
  const out = lines.map((line) => {
    const m = tryJson(line);
    if (!m) return line;
    if (m.type === 'system' && Array.isArray(m.tools)) m.tools = m.tools.filter((t) => !t.startsWith('mcp__') || t.startsWith('mcp__claude_ai_ClickUp__'));
    if (m.type === 'result' && typeof m.result === 'string') m.result = 'done';
    for (const c of Array.isArray(m.message?.content) ? m.message.content : []) {
      if (c.type === 'text') c.text = 'done';
      if (c.type === 'thinking') { c.thinking = 'made-up thought'; delete c.signature; }
      if (c.type === 'tool_use' && c.name.startsWith('mcp__')) c.input = walk(c.input, 'input', []);
      if (c.type === 'tool_result') {
        const parts = typeof c.content === 'string' ? [{ type: 'text', text: c.content }] : (c.content ?? []);
        c.content = parts.map((p) => { const data = tryJson(p.text ?? ''); return { ...p, text: data ? JSON.stringify(walk(data, 'data', [])) : 'made-up text' }; });
      }
    }
    if (m.tool_use_result) delete m.tool_use_result;
    return JSON.stringify(m);
  });
  // An id can also sit in parts of an event this function does not walk. Every id seen is replaced wherever it is.
  const pairs = [...ids].filter(([orig]) => orig.length >= 6);
  return out.map((line) => {
    let t = line;
    for (const [orig, fake] of pairs) {
      t = t.split(`"${orig}"`).join(`"${fake}"`).split(`\\"${orig}\\"`).join(`\\"${fake}\\"`);
      if (/^\d+$/.test(orig)) t = t.split(orig).join(String(9_000_000 + Number(fake.slice(2)))); else t = t.split(orig).join(fake);
    }
    return t;
  });
}

export function saveFixture(name, lines, replace) {
  fs.mkdirSync(FIXTURES, { recursive: true });
  fs.writeFileSync(path.join(FIXTURES, name), `${scrub(lines, replace).join('\n')}\n`);
}

// ---------- the verdict ----------

export function readResult(n) { try { return JSON.parse(fs.readFileSync(path.join(RESULTS, `p${String(n).padStart(2, '0')}.json`), 'utf8')); } catch { return null; } }

// fn returns { pass, note, costUsd?, fallback?, details? }. A proof whose needs are not met is not run.
export async function proof(n, title, needs, fn) {
  fs.mkdirSync(RESULTS, { recursive: true, mode: 0o700 });
  const missing = needs.filter((k) => !have[k]).map((k) => MISSING[k]);
  let r;
  if (missing.length) r = { status: 'SKIP', note: `not run: ${missing.join('; ')}` };
  else {
    try { const out = await fn(); r = { ...out, status: out.pass ? 'PASS' : 'FAIL' }; }
    catch (e) { r = { status: 'FAIL', note: `the proof itself broke: ${e.stack ?? e}` }; }
  }
  const record = { n, title, status: r.status, note: r.note, at: new Date().toISOString(), costUsd: r.costUsd ?? null, fallback: r.fallback ?? null, details: r.details ?? null };
  fs.writeFileSync(path.join(RESULTS, `p${String(n).padStart(2, '0')}.json`), `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  console.log(`P${n} ${r.status} ${r.note}`);
  for (const c of alive) { try { process.kill(-c.pid, 'SIGKILL'); } catch { /* gone */ } }
  process.exit(r.status === 'PASS' ? 0 : r.status === 'SKIP' ? 2 : 1);
}

export const sumCost = (...runs) => { const c = runs.map((r) => r?.costUsd).filter((x) => typeof x === 'number'); return c.length ? Number(c.reduce((a, b) => a + b, 0).toFixed(4)) : null; };
