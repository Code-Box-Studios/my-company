// The pull request of a ticket that is merged into development: read the labels, look for one, open one. These four calls
// of `gh` are all the company ever makes on GitHub's own side: nothing here merges, closes, changes or comments.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ticketBranch } from './merge.mjs';

const PART = '[A-Za-z0-9_][A-Za-z0-9._-]*'; const URL = new RegExp(`^git@[A-Za-z0-9.-]+:(${PART})/(${PART}?)(?:\\.git)?$`); const SHA = /^[0-9a-f]{40}$/;
const BASE = 'main'; const FIELDS = 'number,url,state,headRefName,headRefOid,baseRefName,isCrossRepository';

// 'owner/name' of git@<host>:<owner>/<name>.git, and null for every other form.
export const slugOf = (url) => { const m = URL.exec(String(url ?? '')); return m && !/^\.+$/.test(m[2]) ? `${m[1]}/${m[2]}` : null; };

// An answer that a second try does not change. A limit, a time-out or a fault on GitHub's side is worth one.
const refusal = (said) => {
  const code = Number(/HTTP (\d{3})/.exec(said)?.[1] ?? 0); if (/rate limit|something went wrong|timed? ?out|temporar/i.test(said)) return false;
  return (code >= 400 && code < 500 && code !== 408 && code !== 429) || (!code && /GraphQL: |could not (add label|assign)/.test(said));
};

// gh: the program and what comes before its arguments. home: whose sign-ins it uses.
export function createPulls({ gh = ['gh'], env = process.env, limitMs = 60_000 } = {}) {
  const base = { PATH: env.PATH ?? '/usr/bin:/bin', HOME: env.HOME ?? os.homedir(), GH_PROMPT_DISABLED: '1', NO_COLOR: '1' };
  const keyring = Object.fromEntries(['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'].filter((k) => env[k]).map((k) => [k, env[k]]));

  // Detached, so that what gh started ends with it. → { code, out, err }
  const run = (args, more) => new Promise((resolve) => {
    const p = spawn(gh[0], [...gh.slice(1), ...args], { cwd: os.tmpdir(), env: { ...base, ...more }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; let err = ''; let late = false;
    p.stdout.on('data', (d) => { if (out.length < 4e6) out += d; }); p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    const clock = setTimeout(() => { late = true; try { process.kill(-p.pid, 'SIGKILL'); } catch { /* it ended */ } }, limitMs);
    p.on('error', (e) => { clearTimeout(clock); resolve({ code: 127, out: '', err: `gh could not be started: ${e.code ?? e.message}` }); });
    p.on('close', (code) => { clearTimeout(clock); resolve({ code: late ? 124 : code ?? 1, out, err: late ? 'GitHub did not answer in time' : err }); });
  });

  // The token is asked for each time, and leaves this function only in the environment of the one call.
  async function call(at, args) {
    const t = await run(['auth', 'token', '--user', at.as], keyring); const token = t.out.trim();
    if (t.code !== 0 || !token) return { ok: false, why: t.code === 127 || t.code === 124 ? t.err : `The GitHub account ${at.as} is not signed in on this PC. Run: gh auth login` };
    const r = await run(args, { GH_TOKEN: token }); if (r.code === 0) return { ok: true, out: r.out };
    const said = (r.err.trim() || `gh ended with ${r.code}`).split(token).join('…').replace(/\bgh[a-z]_[A-Za-z0-9]+|\bgithub_pat_\w+/g, '…').split('\n').slice(-4).join(' ').slice(0, 600);
    return { ok: false, why: `GitHub: ${said}`, ...(refusal(said) ? { refused: true } : {}) };
  }
  const json = (r) => { try { const v = JSON.parse(r.out); return Array.isArray(v) ? v : null; } catch { return null; } }; const odd = { ok: false, why: 'GitHub answered with something that could not be read.' };

  // A name with a comma cannot be handed to gh as one label, so it is not offered.
  async function labels(at) {
    const r = await call(at, ['label', 'list', '--repo', at.slug, '--limit', '200', '--json', 'name']); if (!r.ok) return r;
    const all = json(r); return all ? { ok: true, names: all.map((l) => String(l?.name ?? '')).filter((n) => n && !/[",\r\n]/.test(n)) } : odd;
  }

  // The pull requests of this very branch into main, newest first. One from a fork can have a branch of the same name.
  async function find(at, branch) {
    if (!ticketBranch(branch)) return { ok: false, refused: true, why: `The company opens no pull request for a branch called ${branch}.` };
    const r = await call(at, ['pr', 'list', '--repo', at.slug, '--state', 'all', '--base', BASE, '--head', branch, '--limit', '30', '--json', FIELDS]); if (!r.ok) return r; const all = json(r); if (!all) return odd;
    const own = all.filter((p) => p?.headRefName === branch && p.baseRefName === BASE && p.isCrossRepository === false && Number.isInteger(p.number) && SHA.test(p.headRefOid ?? '') && ['OPEN', 'CLOSED', 'MERGED'].includes(p.state));
    return { ok: true, pulls: own.map((p) => ({ number: p.number, url: `https://github.com/${at.slug}/pull/${p.number}`, state: p.state, head: p.headRefOid })).sort((a, b) => b.number - a.number) };
  }

  // The one that counts for this commit: an open one, or one a colleague has merged at it already.
  const there = (pulls, tip) => {
    const p = pulls.find((x) => x.state === 'OPEN') ?? pulls.find((x) => x.state === 'MERGED' && x.head === tip); if (!p) return null;
    return p.head === tip ? { ok: true, pull: p } : { ok: false, moved: true, pull: p, why: `Pull request #${p.number} shows another commit than the one you approved: ${p.head.slice(0, 9)} and not ${tip.slice(0, 9)}.` };
  };

  // GitHub opens it for a branch and not for a commit, so what was opened is read back and compared.
  async function open(at, { branch, tip, title, body, labels: names }) {
    if (!ticketBranch(branch) || !SHA.test(tip ?? '')) return { ok: false, refused: true, why: `The company opens no pull request for a branch called ${branch}.` };
    const before = await find(at, branch); if (!before.ok) return before; const known = there(before.pulls, tip); if (known) return known;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'my-company-pr-')); let made;
    try {
      const file = path.join(dir, 'body.md'); fs.writeFileSync(file, body, { mode: 0o600 });
      made = await call(at, ['pr', 'create', '--repo', at.slug, '--base', BASE, '--head', branch, '--title', title, '--body-file', file, '--assignee', '@me', ...names.flatMap((n) => ['--label', n])]);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    const after = await find(at, branch); const now = after.ok ? there(after.pulls, tip) : null; if (now) return now;
    return made.ok ? { ok: false, why: after.ok ? 'GitHub said that the pull request was opened, and does not show it yet.' : after.why } : made;
  }

  return { labels, find, open };
}
