#!/usr/bin/env node
// The company: one process that holds the state, starts every bot turn and serves the office.
//
//   node src/main.mjs [--config <file>]   the real company, on JB's tickets and repositories
//   node src/main.mjs --demo              made-up tickets and made-up bots; nothing real is started
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadConfig, CONFIG_FILE } from './config.mjs';
import { openState, acquireLock } from './state.mjs';
import { readPc } from './capacity.mjs';
import { createHubstaff } from './hubstaff.mjs';
import { createAdmission } from './admission.mjs';
import { createDispatcher } from './dispatcher.mjs';
import { createClickup } from './clickup.mjs';
import { createMemory, memoryDir, preamble } from './memory.mjs';
import { createLimits } from './limits.mjs';
import { createServer } from './server.mjs';
import { listenOnce } from './listener.mjs';
import { handSessions } from './hand.mjs';
import { notify as desktopNote, raiseIn } from './door.mjs';
import { settings } from './staff.mjs';
import { staffedRepos, officesOf } from './offices.mjs';
import { startTurn, stopAttempt as realStopAttempt, onPath } from './runner/turn.mjs';
import { ensureCodexHome } from './runner/profiles.mjs';
import { hiddenDirs } from './sandbox.mjs';
import { createMerge } from './merge.mjs';
import { createMergeDir } from './mergedir.mjs';
import { createWork } from './work.mjs';
import { createProof } from './proof.mjs';
import { createHandover } from './handover.mjs';
import { createLanding, doubted } from './landing.mjs';
import { createPulls } from './pulls.mjs';
import { createReview } from './review.mjs';
import { createPictures } from './pictures.mjs';
import { modulesAt } from './git.mjs';
import { worktreeGit } from './gitrun.mjs';

const TICK_MS = 3000;
const LIMITS_MS = 10 * 60_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const runs = (p) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } };

// The key of the office: made once and kept, so the browser JB let in stays in after a restart.
export function officeKey(stateDir) {
  const file = path.join(stateDir, 'office.key');
  try {
    const st = fs.lstatSync(file); const text = fs.readFileSync(file, 'utf8').trim();
    if (st.isFile() && (st.mode & 0o077) === 0 && /^[0-9a-f]{48}$/.test(text)) return text;
  } catch { /* none yet */ }
  const key = crypto.randomBytes(24).toString('hex'); const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${key}\n`, { mode: 0o600 }); fs.renameSync(tmp, file);
  return key;
}

// The programs a bot runs, and the folders they live in. What the config names comes first. socat is the
// system's own when it is installed, otherwise the copy the company keeps in its state folder.
export function toolsFor(cfg, home = os.homedir()) {
  const given = cfg.tools ?? {};
  const search = [...(given.path ?? []), ...(process.env.PATH ?? '').split(':').filter(Boolean)].join(':');
  const found = (name) => { const p = onPath(name, search); return p === name ? null : p; };
  const claude = given.claude ?? found('claude');
  const codex = given.codex ?? real(path.join(home, '.local', 'bin', 'codex')) ?? found('codex');
  const nodeDir = path.dirname(process.execPath);
  const priv = path.join(cfg.stateDir, 'tools', 'socat'); const privBin = path.join(priv, 'usr', 'bin');
  const socat = found('socat') ?? (runs(path.join(privBin, 'socat')) ? path.join(privBin, 'socat') : null);
  const own = socat?.startsWith(privBin);
  const uniq = (list) => [...new Set(list.filter(Boolean))];
  return {
    ...given, claude, codex, socat,
    path: uniq([...(given.path ?? []), nodeDir, codex ? path.dirname(codex) : null, own ? privBin : null]),
    ro: uniq([...(given.ro ?? []), path.resolve(nodeDir, '..'), codex ? path.resolve(path.dirname(codex), '..') : null, own ? priv : null]),
  };
}

// The program a repository's install runs must be where a bot can run it. A bot's PATH is the config's tools.path
// and the system's folders, and a bot does not see JB's home folder nor the other folders its view empties: a
// program there, and what it links to, must lie in a folder named under tools.ro. As in the view itself, a copy a
// bot cannot see is passed over and the next one on the path is run. `seen`: more folders the install's view holds.
// (A launcher script that starts a file somewhere else is only found out by the install, whose failure says so.)
export function installProblem(repo, tools = {}, { home = os.homedir(), seen = [] } = {}) {
  const prog = repo.setup?.install?.[0]; if (!prog) return null;
  const item = (what, fix) => ({ id: `install:${repo.name}`, repo: repo.name, what, fix, blocks: 'repo' });
  const inside = (p, dir) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
  const open = [...(tools.ro ?? []), ...seen]; const shut = hiddenDirs(home);
  const hiddenPart = (p) => [p, real(p)].find((x) => x && shut.some((d) => inside(x, d)) && !open.some((d) => inside(x, d))) ?? null;
  const runs = (p) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } };
  const what = `\`${prog}\`, which installs the dependencies of ${repo.name},`;
  const unseen = (p) => item(`${what} is in a folder a bot does not see: ${p}`, 'name its folder in the config file under tools.ro (docs/setup.md), then start the company again');
  if (prog.includes('/')) {
    if (!path.isAbsolute(prog)) return null; // beside the dependency files: only the install can tell
    if (!runs(prog)) return item(`${what} is not there, or cannot be run`, 'correct the install command of this repository in the config file, then start the company again');
    const h = hiddenPart(prog); return h ? unseen(h) : null;
  }
  let firstHidden = null;
  for (const dir of [...(tools.path ?? []), '/usr/local/bin', '/usr/bin', '/bin']) {
    const p = path.join(dir, prog); if (!runs(p)) continue;
    const h = hiddenPart(p); if (!h) return null;
    firstHidden ??= h;
  }
  if (firstHidden) return unseen(firstHidden);
  return item(`${what} is on no path of a bot`, 'name its folder in the config file under tools.path, and under tools.ro as well when it is in your home folder (docs/setup.md), then start the company again');
}

// What is missing before a bot can work, in words for JB. `blocks`: true stops every ticket, 'codex' only those of
// a repository whose plan and code a TA/QA reviews, 'repo' only those of the repository it names.
export function setupOf(cfg, { home = os.homedir(), system = (name) => onPath(name) !== name } = {}) {
  const t = cfg.tools ?? {}; const codexHome = path.join(cfg.stateDir, 'codex-home'); const missing = [];
  for (const [name, fix] of [['bwrap', 'sudo dnf install bubblewrap'], ['flock', 'sudo dnf install util-linux'], ['setpriv', 'sudo dnf install util-linux']]) {
    if (!system(name)) missing.push({ id: name, what: `${name} is not installed, so no bot can be kept inside its limits`, fix, blocks: true });
  }
  if (!t.socat) missing.push({ id: 'socat', what: 'socat is not installed, so the sandbox of the Claude bots cannot start', fix: 'sudo dnf install socat', blocks: true });
  if (!t.claude) missing.push({ id: 'claude', what: 'the claude program was not found', fix: 'install Claude Code, or name it in the config file under tools.claude', blocks: true });
  if (!t.codex) missing.push({ id: 'codex', what: 'the codex program was not found, so no TA/QA can work', fix: 'install Codex, or name it in the config file under tools.codex', blocks: 'codex' });
  else if (!fs.existsSync(path.join(codexHome, 'auth.json'))) missing.push({ id: 'codex-login', what: 'the company has no Codex login of its own, so no TA/QA can work', fix: `mkdir -p -m 700 ${codexHome} && CODEX_HOME=${codexHome} codex login`, blocks: 'codex' });
  if (!staffedRepos(cfg, officesOf({}, cfg, home)).length) missing.push({ id: 'repos', what: 'no repository is configured, so there is nowhere for a bot to work', fix: 'see docs/setup.md', blocks: false });
  for (const r of cfg.repos ?? []) { const x = installProblem(r, t, { home, seen: [path.join(cfg.stateDir, 'toolhome', r.name)] }); if (x) missing.push(x); }
  return missing;
}

// The parts of the real company.
export async function realParts(given) {
  const home = os.homedir();
  const cfg = { ...given, tools: toolsFor(given, home) };
  const store = await openState(cfg.stateDir, { mend: mended });
  const admission = createAdmission({ store, readPc, floors: cfg.floors });
  const bin = { claude: cfg.tools.claude ?? 'claude', codex: cfg.tools.codex ?? 'codex' };
  const runner = { startTurn: (opts) => startTurn(opts, { stateDir: cfg.stateDir, bin }) };

  // The company's Codex home is made ready the first time its login is there, also when JB logs in later.
  let codexReady = false;
  const setup = () => {
    const list = setupOf(cfg, { home });
    if (!codexReady && cfg.tools.codex && !list.some((x) => x.id === 'codex-login')) { try { ensureCodexHome(path.join(cfg.stateDir, 'codex-home')); codexReady = true; } catch (e) { list.push({ id: 'codex-home', what: String(e.message ?? e), fix: 'see docs/setup.md', blocks: 'codex' }); } }
    return list;
  };
  const blockers = (repoName) => {
    const repo = (cfg.repos ?? []).find((r) => r.name === repoName);
    return setup().filter((x) => x.blocks === true || (x.blocks === 'codex' && repo?.codexReview !== false) || (x.blocks === 'repo' && x.repo === repoName)).map((x) => `${x.what} (${x.fix})`);
  };

  // A ClickUp run is a turn of its own kind: one short headless run, whose whole stream is what the caller reads.
  const emptyDir = path.join(cfg.stateDir, 'clickup-run');
  // `guarded`: the run is held to the list of calls in the folder its environment names. `secret`: its answer holds
  // a signed link, so the run has no log file at all; its lines are kept in memory for the caller, and when it
  // fails the caller learns only that it failed.
  const startRun = ({ kind, tools, prompt, env, attempt, model, effort, guarded = false, secret = false }) => {
    fs.mkdirSync(emptyDir, { recursive: true, mode: 0o700 });
    const logFile = path.join(cfg.stateDir, 'logs', 'clickup', `${attempt}.jsonl`);
    const ctx = { ...(kind === 'clickup-read' || kind === 'clickup-comment' ? { readTools: tools, calls: guarded } : { clickup: {} }), tools: cfg.tools };
    const turn = startTurn({ kind, ctx, cwd: emptyDir, prompt, attempt, model, effort, usd: 1, minutes: 5, ...(secret ? { keepOut: 2_000_000 } : { logFile }), env }, { stateDir: cfg.stateDir, bin });
    const done = turn.done.then((res) => {
      if (secret) { if (!res.ok) throw new Error('the run failed'); return { out: res.out ?? '', code: 0 }; }
      let out = ''; try { out = fs.readFileSync(logFile, 'utf8'); } catch { /* nothing was said */ }
      // The stream holds the text of tickets. It is kept only when the run failed, to see why.
      if (res.ok) fs.rmSync(logFile, { force: true });
      if (!res.ok && !out.trim()) throw new Error(res.error ?? 'the run said nothing');
      return { out, code: res.ok ? 0 : 1 };
    });
    return { done, stop: turn.stop };
  };
  const lists = () => [...new Set(staffedRepos(cfg, officesOf(store.get(), cfg, home)).flatMap((r) => r.clickupLists ?? []).map(String))];
  const clickup = createClickup({ admission, settingsOf: () => settings(store.get(), cfg, 'listener'), startRun, store, lists });

  // The memory of a repository is the one JB's own Claude Code keeps for it: the bots read it and add to it.
  const memories = new Map();
  const memOf = (repo) => { if (!memories.has(repo.name)) memories.set(repo.name, createMemory({ dir: memoryDir(repo.path), store })); return memories.get(repo.name); };
  const memory = {
    dir: (repo) => memoryDir(repo.path), preamble: (repo) => preamble(repo.path),
    file: (repo, note, meta) => (note.kind === 'rule' ? memOf(repo).propose(note, meta) : memOf(repo).fileFinding(note, meta)),
    forRepo: (name) => { const repo = (cfg.repos ?? []).find((r) => r.name === name); return repo ? memOf(repo) : null; },
  };

  // The screenshots of a double check, for the repositories whose settings name the tool for it.
  const pictures = (cfg.repos ?? []).some((r) => r.pictures) ? createPictures({ cfg, headOf: (wt) => { const r = worktreeGit(wt, ['rev-parse', 'HEAD']); return r.ok ? r.out : null; }, modulesOf: (repo, head) => modulesAt(repo, head, cfg.stateDir), readPc, log: (e) => console.error(e?.stack ?? e) }) : null;

  return {
    cfg, store, admission, runner, clickup, memory, home, readPc, setup, blockers, lists, pictures,
    hand: ({ offices }) => handSessions({ offices, home }),
    // What JB tracks in Hubstaff: asked of the app on this PC, read only.
    makeTracking: (onChange) => createHubstaff({ onChange }).get,
    makeLimits: (onChange) => createLimits({ cfg, store, admission, onChange }),
    notify: desktopNote,
  };
}

// The state was damaged, as when the PC went off in the middle of a save, and the company goes on from its copy.
const restoredNote = (at) => ({ ticket: null, bot: null, kind: 'restored', key: String(at), blocking: false, choices: ['OK'], question: `The file with what the company knows was damaged, most likely because the PC went off suddenly. The company went on from its copy of ${new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}. Look through your cards and messages: what you pressed or wrote after that time is not known any more, and has to be given again. A merge you approved before is asked again, unless it is in development already.` });
// What such a copy is not believed about, and the note that says it. Inside the update that puts it in its place.
export function mended(st, at) { doubted(st); raiseIn(st, restoredNote(at), Date.now()); }

// Puts the parts together and opens the office. → { server, dispatcher, port, link, stop() }
export async function startCompany(parts, { log = () => {} } = {}) {
  const { cfg, store, admission, runner, clickup, git, memory = null, home = os.homedir(), hand = () => [], setup = () => [], blockers = () => [], lists = () => [], notify = () => {}, stopAttempt = realStopAttempt } = parts;
  const key = parts.key ?? officeKey(cfg.stateDir);
  let stopped = false; let ticking = false; let wanted = false; let soon = null; let listening = false;
  // The ticket list is read every `listenerMinutes`, counted from the last read, whoever asked for it: a read JB
  // asks for with Refresh puts the next one a whole round later. A read that could not be made because the PC or
  // the company was busy is tried again after a minute.
  const EVERY_MS = Math.max(0.05, Number(cfg.listenerMinutes) || 15) * 60_000; const SOON_MS = Math.min(60_000, EVERY_MS);
  let listenTimer = null; let nextListenAt = null;
  const planListen = (ms) => { clearTimeout(listenTimer); if (stopped) { nextListenAt = null; return; } nextListenAt = Date.now() + ms; listenTimer = setTimeout(() => { listen(); }, ms); };
  const timers = [];

  // One tick at a time. A poke while one runs asks for one more after it.
  const tick = async () => {
    if (stopped) return;
    if (ticking) { wanted = true; return; }
    ticking = true;
    try { await dispatcher.tick(); landing.tick(); handover.tick(); } catch (e) { log(e); } finally { ticking = false; } // these two work on beside the ticks: GitHub can be slow
    if (wanted) { wanted = false; poke(); }
  };
  const poke = () => { if (stopped || soon) return; soon = setTimeout(() => { soon = null; tick(); }, 50); };

  const dispatcher = createDispatcher({ cfg, store, admission, runner, clickup, ...(git ? { git } : {}), memory, poke, log, blockers, pictures: parts.pictures ?? null, ...(parts.sandboxed ? { sandboxed: parts.sandboxed } : {}), stopAttempt, ...(parts.context ? { context: parts.context } : {}), ...(parts.fetch ? { fetch: parts.fetch } : {}) });
  // A finished ticket: what it changes, JB's word, and the way to GitHub. Only for a repository with "land" in the settings.
  const merge = createMerge({ stateDir: cfg.stateDir }); const work = createWork(merge); const proof = createProof({ stateDir: cfg.stateDir });
  const dir = createMergeDir({ cfg, merge, ...(parts.sandboxed ? { sandboxed: parts.sandboxed } : {}) }); // where the Development Claude solves conflicts
  const landing = createLanding({ cfg, store, dispatcher, clickup, merge, work, proof, dir, log, poke, emit: (e) => server.announce(e) });
  // And from development to QA: the pull request, the QA briefs, the status. Only with "pr" in there too.
  const handover = createHandover({ cfg, store, dispatcher, clickup, pulls: parts.pulls ?? createPulls(), merge, proof, log, poke, emit: (e) => server.announce(e) });
  const limits = parts.limits ?? parts.makeLimits?.(() => server.announce({ type: 'limits' })) ?? null;

  // One read of the ticket list at a time, and none when no list is configured: the company then has no ticket to
  // look for, and a read would bring every ticket of the workspace.
  const listen = async () => {
    if (!lists().length) { planListen(EVERY_MS); return { ok: false, busy: true, why: 'no ClickUp list is configured yet (docs/setup.md)' }; } // looked at again next round: an office may get a list
    if (listening) return { ok: false, busy: true, why: 'the list is being read right now' };
    listening = true; let waits = false;
    try {
      const before = store.get().listener?.at ?? null; const from = Date.now();
      const r = await listenOnce({ store, clickup, dispatcher, cfg, notify });
      const l = store.get().listener ?? {};
      if (l.error && l.error.at >= from) return { ok: false, why: l.error.why };
      if ((l.at ?? null) === before) { waits = true; return { ok: false, busy: true, why: 'the company is busy: the list is read again in a minute' }; }
      return { ok: true, events: r.events };
    } catch (e) { log(e); return { ok: false, why: String(e?.message ?? e) }; }
    finally { listening = false; planListen(waits ? SOON_MS : EVERY_MS); server.announce({ type: 'tickets' }); } // the page learns the list and when it is read next
  };

  const server = createServer({ cfg, store, dispatcher, clickup, memory, limits, key, keyFile: parts.key ? null : path.join(cfg.stateDir, 'office.key'), deps: { home, review: createReview({ store, merge, work, proof }), readPc: parts.readPc ?? readPc, hand, listen, nextListen: () => ({ at: nextListenAt, everyMs: EVERY_MS }), poke, setup, blockers, tracking: parts.tracking ?? parts.makeTracking?.(() => server.announce({ type: 'tracking' })) ?? (() => null), ...(parts.now ? { now: parts.now } : {}) } });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(parts.port ?? cfg.port, '127.0.0.1', resolve); });
  const port = server.address().port;

  await dispatcher.recover();
  if (!stopped) {
    timers.push(setInterval(tick, parts.tickMs ?? TICK_MS));
    planListen(parts.firstListenMs ?? 2000);
    if (limits) { const read = () => { limits.refresh().catch(log); }; read(); timers.push(setInterval(read, LIMITS_MS)); }
    poke();
  }

  async function stop() {
    if (stopped) return;
    stopped = true;
    dispatcher.seal(); // before anything is waited for: what is on its way to a start gives up
    for (const t of timers) { clearInterval(t); clearTimeout(t); }
    clearTimeout(listenTimer); nextListenAt = null;
    clearTimeout(soon);
    await Promise.all([landing.stop(), handover.stop(), dispatcher.drain()]); // a write that is on its way is heard first
    // What this Dispatcher started ends with it: a bot nobody writes down the end of must not go on working.
    await Promise.all(Object.keys(store.get().attempts ?? {}).map((id) => Promise.resolve(stopAttempt(id)).catch(() => {})));
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  }

  return { server, dispatcher, limits, store, port, key, link: `http://localhost:${port}/enter?key=${key}`, listen, tick, stop };
}

async function cli(argv) {
  const flag = (name) => { const i = argv.indexOf(name); return i === -1 ? null : argv[i + 1] ?? null; };
  const demo = argv.includes('--demo');
  let parts; let lock;
  if (demo) {
    const { demoParts } = await import('./demo.mjs');
    // A made-up turn lasts 12 seconds here, so that a bot can be watched walking to its desk and working there.
    parts = await demoParts({ turnMs: 12000 });
    lock = await acquireLock(parts.cfg.stateDir);
  } else {
    const cfg = loadConfig(flag('--config') ?? CONFIG_FILE);
    fs.mkdirSync(cfg.stateDir, { recursive: true, mode: 0o700 });
    try { lock = await acquireLock(cfg.stateDir); } catch (e) {
      if (e?.name !== 'AlreadyRunning') throw e;
      console.error(`The company is already running on ${cfg.stateDir}: one Dispatcher holds it. Nothing was started.`);
      process.exit(1);
    }
    parts = await realParts(cfg);
  }
  const company = await startCompany(parts, { log: (e) => console.error(e?.stack ?? e) });
  if (demo) console.log(`This is the demo: the tickets, the bots and the limits are made up, and nothing real is started.\nIts home folder (for an office of your own, try ${path.join(parts.home, 'Clients', 'acme')}): ${parts.home}`);
  else for (const x of parts.setup()) console.log(`Not ready: ${x.what}. ${x.fix}`);
  console.log(`The office is open: ${company.link}`);
  let ending = false;
  const end = async () => { if (ending) return; ending = true; await Promise.race([company.stop(), sleep(15000)]); lock?.release(); await parts.cleanup?.(); process.exit(0); };
  process.on('SIGINT', end); process.on('SIGTERM', end);
}

if (process.argv[1] && real(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli(process.argv.slice(2)).catch((e) => { console.error(e?.message ?? e); process.exit(1); });
}
