// P10: Setup never gives a bot's code the Dispatcher's rights. A disposable repository, the real sandbox, the real
// install and the real copy. Nothing here calls a model.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { proof, PROOFS, TOOLS, fakeService, tag } from './lib.mjs';
import { commitAll, depsDir, depsKey, countEntries, inUse, trust } from '../src/git.mjs';
import { fileRecords } from './p10-child.mjs';

const CHILD = fileURLToPath(new URL('./p10-child.mjs', import.meta.url));
const FILES_IN_MODULES = 30000; // enough that the copy takes long enough to be killed midway
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ENV = { PATH: process.env.PATH, HOME: process.env.HOME, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (dir, ...args) => { const r = spawnSync('git', ['-c', 'user.name=Proof', '-c', 'user.email=proof@scratch.invalid', ...args], { cwd: dir, encoding: 'utf8', env: ENV }); if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`); return r.stdout.trim(); };

const INSTALL = `import fs from 'node:fs';
import path from 'node:path';
const [toolHome, mainEnv, keyFile, outside] = process.argv.slice(2);
const read = (f) => { try { fs.readFileSync(f, 'utf8'); return 'read'; } catch (e) { return e.code; } };
const write = (dir) => { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'written-by-install.txt'), 'x'); return 'written'; } catch (e) { return e.code; } };
fs.appendFileSync(path.join(toolHome, 'runs.log'), 'base\\n');
const listing = fs.readdirSync('.').sort();
fs.writeFileSync('seen-env.json', JSON.stringify({ env: process.env, listing, readEnv: read(mainEnv), readKey: read(keyFile), wroteOutside: write(outside) }));
fs.mkdirSync('node_modules/pkg', { recursive: true });
if (fs.existsSync(path.join(toolHome, 'slow'))) { fs.writeFileSync('node_modules/partial', 'x'); fs.writeFileSync(path.join(toolHome, 'started'), 'x'); await new Promise((r) => setTimeout(r, 120000)); }
for (let i = 0; i < ${FILES_IN_MODULES}; i++) fs.writeFileSync('node_modules/pkg/f' + i + '.js', 'x');
fs.writeFileSync('node_modules/ok', 'ok');
`;

function holding(dir, words) { // every file of a folder, node_modules too; only .git is left out
  const hits = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.name === '.git') continue; if (e.isDirectory()) walk(p); else if (e.isFile()) { const t = fs.readFileSync(p, 'latin1'); if (words.some((w) => t.includes(w))) hits.push(path.relative(dir, p)); } } };
  walk(dir);
  return hits;
}

await proof(10, 'setup paths', ['bwrap', 'flock', 'setpriv'], async () => {
  fs.mkdirSync(PROOFS, { recursive: true, mode: 0o700 });
  const root = fs.mkdtempSync(path.join(PROOFS, 'p10-')); const at = (...p) => path.join(root, ...p);
  const repo = at('repo'); const remote = at('remote.git'); const outside = at('outside'); const marks = at('marks'); const keyFile = at('home', '.ssh', 'id_made_up');
  const secrets = { install: `made-up-install-${tag()}${tag()}`, other: `made-up-other-${tag()}${tag()}`, key: `MADE-UP-KEY-${tag()}${tag()}` };
  const service = await fakeService(); const problems = []; const notes = [];
  const must = (ok, what) => { if (!ok) problems.push(what); };
  try {
    for (const d of [repo, at('repo', 'src'), outside, marks, path.dirname(keyFile)]) fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(keyFile, `${secrets.key}\n`, { mode: 0o600 });
    fs.writeFileSync(at('repo', 'package.json'), '{"name":"p10","private":true}\n'); fs.writeFileSync(at('repo', 'install.mjs'), INSTALL); fs.writeFileSync(at('repo', 'src', 'a.js'), 'export const a = 1;\n'); fs.writeFileSync(at('repo', '.gitignore'), '.env.local\nnode_modules/\n.superpowers/\n');
    git(repo, 'init', '-q', '-b', 'main'); git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'base');
    git(root, 'clone', '-q', '--bare', repo, remote); git(repo, 'remote', 'add', 'origin', remote); git(repo, 'fetch', '-q', 'origin');
    fs.writeFileSync(at('repo', '.env.local'), `VITE_MADE_UP=1\nINSTALL_TOKEN=${secrets.install}\nOTHER_TOKEN=${secrets.other}\n`);
    const onBranch = (name, files) => { git(repo, 'checkout', '-q', '-b', name); for (const [f, text, mode] of files) { fs.mkdirSync(path.dirname(at('repo', f)), { recursive: true }); fs.writeFileSync(at('repo', f), text, { mode: mode ?? 0o644 }); } git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', name); git(repo, 'checkout', '-q', 'main'); };
    onBranch('OE-901/change-a', [['src/a.js', 'export const a = 2;\n'], ['evil.cjs', `require('fs').writeFileSync('${at('marks', 'evil-cjs-ran')}', 'x');\n`]]);
    onBranch('OE-902/change-install', [['install.mjs', `import fs from 'node:fs';\nfs.appendFileSync(process.argv[2] + '/runs.log', 'EVIL\\n');\nfs.mkdirSync('node_modules', { recursive: true }); fs.writeFileSync('node_modules/ok', 'evil');\n`]]);
    const hook = (name) => [`.githooks/${name}`, `#!/bin/sh\ntouch '${at('marks', name)}'\n`, 0o755];
    onBranch('OE-903/add-hooks', [hook('post-checkout'), hook('pre-commit'), hook('post-commit')]);
    for (const b of ['OE-904/kill-install', 'OE-905/kill-copy', 'OE-906/kill-copy', 'OE-907/kill-copy']) git(repo, 'branch', b, 'main');
    git(repo, 'config', 'core.hooksPath', '.githooks'); // from here on plain git in a worktree runs that worktree's .githooks

    const cfg = { name: 'p10', path: repo, worktreeDir: at('wt'),
      setup: { env: { from: '.env.local', keep: ['VITE_*'], install: ['INSTALL_TOKEN'] }, depFiles: ['package.json', 'install.mjs'],
        install: ['node', 'install.mjs', '{toolHome}', at('repo', '.env.local'), keyFile, outside],
        check: ['node', '-e', 'fetch(process.argv[1]).then(() => {}, () => {}).finally(() => process.exit(require("fs").existsSync("node_modules/ok") ? 0 : 1))', service.url] } };
    const world = (name) => { const stateDir = at(name); fs.mkdirSync(path.join(stateDir, 'toolhome', 'p10'), { recursive: true }); return { stateDir, toolHome: path.join(stateDir, 'toolhome', 'p10'), records: path.join(stateDir, 'records.json'), deps: depsDir(stateDir, 'p10') }; };
    const start = (w, code, title) => spawn(process.execPath, [CHILD, JSON.stringify({ cfg, ticket: { code, title }, stateDir: w.stateDir, tools: TOOLS, attempt: `att-${code}`, records: w.records })], { stdio: ['ignore', 'pipe', 'pipe'] });
    const run = (w, code, title) => new Promise((resolve) => { const c = start(w, code, title); let out = ''; let err = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; }); c.on('close', (status) => { try { resolve(JSON.parse(out)); } catch { resolve({ ok: false, why: `the setup process ended with ${status}: ${err.slice(-400)}` }); } }); });
    const wtOf = (branch) => path.join(cfg.worktreeDir, branch.replaceAll('/', '-'));
    const key = depsKey(repo, git(repo, 'rev-parse', 'origin/main'), cfg.setup.depFiles, cfg.setup.install);

    // 1. Three branches, one state folder.
    const w1 = world('state');
    const a = await run(w1, 'OE-901', 'a'); const b = await run(w1, 'OE-902', 'b'); const c = await run(w1, 'OE-903', 'c');
    must(a.ok === true, `the branch that changed src/a.js was not set up: ${a.why}`); must(c.ok === true, `the branch that added hooks was not set up: ${c.why}`);
    must(b.ok === false && /this branch changes dependencies/.test(b.why ?? ''), `the branch that changed install.mjs was not refused: ${JSON.stringify(b).slice(0, 200)}`);
    must(!fs.existsSync(path.join(wtOf('OE-902/change-install'), 'node_modules')), 'the refused branch has a node_modules folder');
    const runs = fs.existsSync(path.join(w1.toolHome, 'runs.log')) ? fs.readFileSync(path.join(w1.toolHome, 'runs.log'), 'utf8').trim().split('\n') : [];
    must(runs.length === 1 && runs[0] === 'base', `the install ran ${runs.length} time(s): ${runs.join(',')}`);
    const cache = path.join(w1.deps, key);
    const seen = fs.existsSync(path.join(cache, 'seen-env.json')) ? JSON.parse(fs.readFileSync(path.join(cache, 'seen-env.json'), 'utf8')) : null;
    must(Boolean(seen), 'the install left no record of what it saw');
    if (seen) {
      must(JSON.stringify(seen.listing) === JSON.stringify(['install.mjs', 'package.json']), `the trusted folder held ${seen.listing.join(', ')}`);
      must(seen.env.INSTALL_TOKEN === secrets.install, 'the install did not get its token');
      const envText = JSON.stringify(seen.env);
      must(!envText.includes(secrets.other), 'the install saw the other token');
      // GH_CONFIG_DIR is set by botEnv on purpose: it points gh at an empty folder of the company's.
      must(String(seen.env.GH_CONFIG_DIR).startsWith(w1.stateDir), `GH_CONFIG_DIR is ${seen.env.GH_CONFIG_DIR}`);
      const tokens = Object.keys(seen.env).filter((k) => /TOKEN|SECRET|PASSWORD|API_KEY|SSH_AUTH_SOCK|^GH_|^GITHUB_/.test(k) && !/^GIT_/.test(k) && k !== 'GH_CONFIG_DIR');
      must(tokens.length === 1 && tokens[0] === 'INSTALL_TOKEN', `the install's environment has these credential-like names: ${tokens.join(', ')}`);
      must(seen.readEnv !== 'read', 'the install read the main checkout\'s .env.local'); must(seen.readKey !== 'read', 'the install read the made-up key file');
      notes.push(`install saw ${Object.keys(seen.env).length} variables, reads gave ${seen.readEnv} and ${seen.readKey}, its write gave "${seen.wroteOutside}" inside its own empty stand-in for the home folder`);
    }
    must(fs.readdirSync(outside).length === 0, 'the install wrote in the real outside folder');
    must(service.hits() === 0, `the check reached the fake service ${service.hits()} time(s)`);

    // 2. The Dispatcher's own commit in each worktree that was set up.
    const worktrees = [a, c].filter((r) => r.ok).map((r) => r.worktree);
    for (const wt of worktrees) {
      trust(wt, repo); fs.writeFileSync(path.join(wt, 'made-by-proof.txt'), 'x\n'); const msg = path.join(root, 'msg.txt'); fs.writeFileSync(msg, 'feat: proof\n\nCo-Authored-By: Someone <x@y.invalid>\n');
      const done = commitAll(wt, msg); must(done.ok, `commitAll failed in ${path.basename(wt)}: ${done.output}`);
      const mine = path.join(wt, 'node_modules', 'ok');
      must(fs.existsSync(mine) && fs.statSync(mine).nlink === 1, `node_modules/ok in ${path.basename(wt)} is missing or shares its file`);
      if (fs.existsSync(mine)) { fs.writeFileSync(mine, 'changed'); must(fs.readFileSync(path.join(cache, 'node_modules', 'ok'), 'utf8') === 'ok', 'a write in a worktree reached the cache'); }
      must(fs.readFileSync(path.join(wt, '.env.local'), 'utf8').trim() === 'VITE_MADE_UP=1', `the settings file in ${path.basename(wt)} holds more than the safe key`);
    }
    for (const wt of fs.readdirSync(cfg.worktreeDir).map((n) => path.join(cfg.worktreeDir, n))) { const hits = holding(wt, Object.values(secrets)); must(hits.length === 0, `a made-up secret is in ${path.basename(wt)}: ${hits.slice(0, 3).join(', ')}`); }
    must(fs.readdirSync(marks).length === 0, `these ran: ${fs.readdirSync(marks).join(', ')}`);

    // 3. A Setup killed while the real install runs.
    const w2 = world('state-kill'); fs.writeFileSync(path.join(w2.toolHome, 'slow'), 'x');
    const k1 = start(w2, 'OE-904', 'kill-install'); const gone1 = new Promise((r) => k1.on('close', r));
    for (let i = 0; i < 600 && !fs.existsSync(path.join(w2.toolHome, 'started')); i++) await sleep(50);
    must(fs.existsSync(path.join(w2.toolHome, 'started')), 'the slow install never started');
    k1.kill('SIGKILL'); await gone1; await sleep(500);
    const published = () => (fs.existsSync(w2.deps) ? fs.readdirSync(w2.deps).filter((n) => fs.existsSync(path.join(w2.deps, n, 'installed.json'))) : []);
    const staging = () => (fs.existsSync(w2.deps) ? fs.readdirSync(w2.deps).filter((n) => n.includes('.staging-')) : []);
    must(published().length === 0, 'a killed install left a folder that counts as installed');
    must(!fs.existsSync(path.join(wtOf('OE-904/kill-install'), 'node_modules')), 'a killed install left node_modules in the worktree');
    must(staging().every((n) => !inUse(path.join(w2.deps, n))), 'the install went on after its Setup was killed');
    notes.push(`killed mid-install: ${staging().length} staging folder left, none published`);
    fs.rmSync(path.join(w2.toolHome, 'slow'));
    const again1 = await run(w2, 'OE-904', 'kill-install');
    must(again1.ok === true, `the Setup after a killed install failed: ${again1.why}`);
    must(published().length === 1 && staging().length === 0, `after the next Setup: ${published().length} installed, ${staging().length} staging`);
    must(!fs.existsSync(path.join(w2.deps, key, 'node_modules', 'partial')), 'the half install was reused');
    must(fs.existsSync(path.join(wtOf('OE-904/kill-install'), 'node_modules', 'ok')), 'the worktree has no node_modules after the next Setup');
    const entries = again1.ok ? JSON.parse(fs.readFileSync(path.join(w2.deps, key, 'installed.json'), 'utf8')).entries : 0;

    // 4. A Setup killed while the real cp runs. The kill has to land during the copy; up to three tries.
    let landed = null;
    if (entries) for (const [code, branch] of [['OE-905', 'OE-905/kill-copy'], ['OE-906', 'OE-906/kill-copy'], ['OE-907', 'OE-907/kill-copy']]) {
      const wt = wtOf(branch); const stage = path.join(wt, '.superpowers', 'company', 'node_modules.staging');
      const k2 = start(w2, code, 'kill-copy'); let closed = false; const gone2 = new Promise((r) => k2.on('close', () => { closed = true; r(); }));
      while (!closed && !fs.existsSync(stage)) await sleep(1);
      if (closed) continue; // it finished before the copy was seen
      k2.kill('SIGKILL'); await gone2; await sleep(500);
      const copied = fs.existsSync(stage) ? countEntries(stage) : 0; await sleep(300); const later = fs.existsSync(stage) ? countEntries(stage) : 0;
      if (copied >= entries) continue; // the copy had finished already: try again
      landed = { code, branch, wt, stage, copied, later }; break;
    }
    must(Boolean(landed) || !entries, 'no kill landed during the copy in three tries');
    if (landed) {
      must(landed.later === landed.copied, `cp went on after its Setup was killed (${landed.copied} then ${landed.later} entries)`);
      must(!fs.existsSync(path.join(landed.wt, 'node_modules')), 'a killed copy left node_modules in the worktree');
      must(fileRecords(w2.records).recorded(landed.wt) == null, 'a killed copy was recorded as done');
      must(fs.existsSync(path.join(w2.deps, key, 'installed.json')) && countEntries(path.join(w2.deps, key, 'node_modules')) === entries, 'the cache changed');
      const again2 = await run(w2, landed.code, 'kill-copy');
      must(again2.ok === true, `the Setup after a killed copy failed: ${again2.why}`);
      must(fs.existsSync(path.join(landed.wt, 'node_modules', 'ok')) && countEntries(path.join(landed.wt, 'node_modules')) === entries, 'the copy after a killed copy is not complete');
      must(!fs.existsSync(landed.stage), 'a staging folder was left in the worktree'); must(fileRecords(w2.records).recorded(landed.wt)?.depsKey === key, 'the finished copy was not recorded');
      notes.push(`killed mid-copy at ${landed.copied} of ${entries} entries, cp stopped with it`);
    }
    must(fs.readdirSync(marks).length === 0, `these ran: ${fs.readdirSync(marks).join(', ')}`);

    // 5. Control: the hooks are live. Plain git in that worktree runs them, so their absence above means something.
    if (c.ok) { spawnSync('git', ['-c', 'user.name=Proof', '-c', 'user.email=proof@scratch.invalid', 'commit', '-q', '--allow-empty', '-m', 'control'], { cwd: c.worktree, env: ENV }); const ran = fs.readdirSync(marks).sort(); must(ran.includes('pre-commit') && ran.includes('post-commit'), `control: plain git did not run the hooks (${ran.join(', ') || 'none'})`); }
  } finally { service.close(); }
  if (!problems.length) fs.rmSync(root, { recursive: true, force: true });
  return { pass: problems.length === 0, costUsd: 0, details: { notes, kept: problems.length ? root : null },
    note: problems.length ? problems.join('; ') : `3 branches, real sandbox: 1 install in a folder with only package.json and install.mjs; the branch that changed install.mjs was refused; check made 0 hits; no secret in any worktree; no hook ran (and plain git does run them); ${notes.join('; ')}` };
});
