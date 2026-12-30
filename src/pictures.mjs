// Pictures for a TA/QA: the bot leaves a request in the ticket's folder, the company takes them in a box of its own
// (src/picturebox.mjs) and lays copies back. Which pictures count is said by the company's own record of a turn, in its
// state folder. An image in the worktree says nothing: a bot can write one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { canBox, NODE, runBox as realBox } from './picturebox.mjs';
import { room } from './capacity.mjs';
import { pinned } from './pinned.mjs';
import { rmNoFollow } from './git.mjs';

const TAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pictures-ask.mjs'); const RUNS = 8; const SCENES_MAX = 300_000; const SAID = 6000;
const ATTEMPT = /^[A-Za-z0-9-]{1,80}$/; const ASK = /^ask-([A-Za-z0-9-]{8,64})\.json$/; const folderOf = (code) => `.superpowers/company/${code}/preview`;
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');

// cfg: { stateDir, floors }. headOf(worktree) → the commit it is at. modulesOf(repo, head) → the folder with the packages of
// that commit, or null: nothing is installed for a picture.
export function createPictures({ cfg, runBox = realBox, can = canBox, headOf, modulesOf, readPc, browsers = path.join(os.homedir(), '.cache', 'ms-playwright'), log = () => {}, every = 1000, pin = pinned }) {
  const root = path.join(cfg.stateDir, 'pictures'); const sessions = new Map(); let sealed = false;
  const dirOf = (attempt) => (typeof attempt === 'string' && ATTEMPT.test(attempt) ? path.join(root, attempt) : null);
  const isFile = (f) => { try { return fs.lstatSync(f).isFile(); } catch { return false; } }; const isDir = (f) => { try { return fs.statSync(f).isDirectory(); } catch { return false; } };

  // ---------- the record of a turn: { attempt, head, scenes: sha256 | null, all: [id] | null, sheets: [id] } ----------
  // all: every scene of that file, once a run has read it. One scene of several is a try, so nothing counts until each has a picture.
  const load = (attempt) => { const dir = dirOf(attempt); if (!dir) return null; try { const r = JSON.parse(fs.readFileSync(path.join(dir, 'record.json'), 'utf8')); return r?.attempt === attempt && Array.isArray(r.sheets) ? r : null; } catch { return null; } };
  const save = (r) => { const dir = dirOf(r.attempt); fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); const f = path.join(dir, `record.${crypto.randomUUID()}`); fs.writeFileSync(f, JSON.stringify(r), { mode: 0o600 }); fs.renameSync(f, path.join(dir, 'record.json')); };
  const sheetOf = (attempt, id) => path.join(dirOf(attempt), `${id}.png`);
  const lacks = (r) => (r.all ?? []).filter((id) => !r.sheets.includes(id)); const whole = (r) => Boolean(r.all?.length) && !lacks(r).length;
  const given = (r) => { if (!whole(r)) return null; const sheets = r.sheets.map((id) => ({ id, file: sheetOf(r.attempt, id) })).filter((s) => isFile(s.file)); return sheets.length === r.sheets.length ? { attempt: r.attempt, head: r.head, sheets } : null; };

  // Which pictures count: the one place that says it. attempt: the turn that is being ended, or null. A turn that asked for
  // pictures has its own and no others, and only while the scenes file is still the one they were taken with. One that did
  // not ask may stand on what an accepted turn took of the same commit (shots: { attempt, head }).
  function evidence({ worktree, code, attempt, head, shots }) {
    const own = attempt ? load(attempt) : null;
    if (own) {
      if (!head || own.head !== head || !own.scenes) return null; const p = pin(worktree, folderOf(code)); if (!p) return null;
      try { const f = p.read('scenes.mjs', SCENES_MAX); return f && !f.clipped && sha(f.data) === own.scenes ? given(own) : null; } finally { p.close(); }
    }
    const r = head && shots?.head === head ? load(shots.attempt) : null; return r && r.head === head ? given(r) : null;
  }

  function ready(repo) {
    const no = (why) => ({ ok: false, why }); const tool = repo?.pictures?.tool; if (!tool) return no('the settings name no tool for it');
    for (const f of ['scripts/shoot.mjs', 'scripts/fake-session.mjs', 'scenes.md']) if (!isFile(path.join(tool, f))) return no(`${path.join(tool, f)} is not there`);
    if (!isDir(browsers)) return no(`there is no browser for it in ${browsers}`); if (!fs.existsSync(NODE)) return no(`${NODE} is not there`);
    if (repo.setup?.modules?.length) return no('a repository with several packages has no page the company could open'); if (!can()) return no('this PC cannot give the box its own limit of memory (systemd-run --user --scope, bubblewrap)');
    return { ok: true, why: null };
  }

  // Before the CLI of the turn starts. Nothing is taken in until open(). → { open(), close() } | null
  function begin({ worktree, code, repo, head, attempt }) {
    if (sealed || !dirOf(attempt)) return null; const rel = folderOf(code); const laid = pin(worktree, rel, { make: true }); if (!laid) return null;
    try { for (const n of laid.list()) if (/^(ask|answer)-.*\.json$/.test(n)) laid.remove(n); laid.write('take.mjs', fs.readFileSync(TAKE)); } catch (e) { log(e); return null; } finally { laid.close(); }
    let closed = false; let timer = null; let kill = null; let busy = null; let runs = 0; const done = new Set();
    const use = (sub, fn, make = false) => { const p = pin(worktree, sub ? `${rel}/${sub}` : rel, { make }); if (!p) return null; try { return fn(p); } finally { p.close(); } };
    // What the bot sees of it. Where it put a link in the way, it sees nothing; what counts does not lie there.
    const show = (sub, files) => use(sub, (p) => { for (const n of p.list()) p.remove(n); for (const f of files) p.write(f.name, f.data); return files.map((f) => `${sub}/${f.name}`); }, true) ?? [];

    async function serve(ask) {
      const only = Array.isArray(ask.only) && ask.only.length ? [...new Set(ask.only.map(String))].slice(0, 40) : null; let r = load(attempt) ?? { attempt, head, scenes: null, all: null, sheets: [] };
      save(r); // from here on it is written down that this turn asked
      const counts = () => ({ counts: whole(r) ? r.sheets : [], missing: lacks(r) }); const no = (why, more = {}) => ({ ok: false, why, said: '', pictures: [], failed: [], ...counts(), ...more });
      if (runs >= RUNS) return no(`${RUNS} runs were taken in this turn. There are no more. ${whole(r) ? 'Go on with what there is.' : `What there is does not count${lacks(r).length ? `, because there is no picture of ${lacks(r).join(', ')}` : ''}.`}`);
      const f = use('', (p) => p.read('scenes.mjs', SCENES_MAX)); if (!f) return no(`There is no scenes file at ${rel}/scenes.mjs.`); if (f.clipped) return no(`The scenes file is larger than ${SCENES_MAX / 1000} KB.`);
      const drop = (ids) => { for (const id of ids) fs.rmSync(sheetOf(attempt, id), { force: true }); r = { ...r, sheets: r.sheets.filter((id) => !ids.includes(id)) }; save(r); };
      const version = sha(f.data); if (r.scenes !== version) { const old = r.sheets; r = { ...r, scenes: version, all: null }; drop(old); show('out/contact', []); }
      if (headOf(worktree) !== head) return no('The branch is at another commit now. Pictures are only taken of the one this turn is about.');
      const modules = modulesOf(repo, head); if (!modules) return no('The packages of this commit are not in the company\'s cache, so the app cannot be started. Nothing is installed for a picture.');
      const pc = await readPc(); if (closed) return null; const fits = room(pc, cfg.floors, { load: false }); if (!fits.ok) return no(`The PC has no room for it now: ${fits.why.join(', ')}. Ask again in some minutes.`);
      const scenes = path.join(dirOf(attempt), 'scenes.mjs'); fs.writeFileSync(scenes, f.data, { mode: 0o600 }); runs += 1;
      const x = await runBox({ repo: repo.path, head, tool: repo.pictures.tool, browsers, modules, scenes, only, attempt, env: repo.pictures.env ?? {}, onStart: (fn) => { kill = fn; } }); kill = null; if (closed) return null;
      if (headOf(worktree) !== head) { drop(r.sheets); show('out/contact', []); return no('A commit was made while the pictures were taken, so they are not of this one.', { said: x.said.slice(-SAID) }); }
      const sheets = x.pictures.filter((p) => p.kind === 'sheet').map((p) => ({ id: p.name.slice(0, -4), ...p })); let failed = []; if (x.scenes.length) r = { ...r, all: [...x.scenes] };
      if (x.ok) { for (const p of sheets) fs.writeFileSync(sheetOf(attempt, p.id), p.data, { mode: 0o600 }); r = { ...r, sheets: [...new Set([...r.sheets, ...sheets.map((p) => p.id)])].sort() }; save(r); show('out/failed', []); }
      else { drop(only ?? r.sheets); failed = show('out/failed', x.pictures); }
      const pictures = show('out/contact', r.sheets.map((id) => ({ name: `${id}.png`, data: fs.readFileSync(sheetOf(attempt, id)) })));
      return { ok: x.ok, why: x.why, said: x.said.slice(-SAID), pictures, failed, ...counts() };
    }

    // One request at a time, in the order they lie there.
    const look = () => {
      if (closed || busy) return; const ask = use('', (p) => { for (const n of p.list().sort()) { const id = ASK.exec(n)?.[1]; if (!id) continue; const f = p.read(n, 4000); p.remove(n); if (done.has(id)) continue; done.add(id); let o = null; try { o = JSON.parse(f?.data.toString('utf8')); } catch { /* no request */ } if (o && typeof o === 'object') return { id, only: o.only }; } return null; }); if (!ask) return;
      busy = serve(ask).catch((e) => { log(e); return { ok: false, why: `The company could not do it: ${e.message}`, said: '', pictures: [], failed: [], counts: [], missing: [] }; })
        .then((a) => { if (a && !closed) use('', (p) => p.write(`answer-${ask.id}.json`, JSON.stringify(a))); }).catch(log).finally(() => { busy = null; });
    };
    const s = {
      attempt, open() { if (closed || sealed || timer) return; timer = setInterval(() => { try { look(); } catch (e) { log(e); } }, every); timer.unref?.(); },
      // No request is taken from now on, a running box is killed and waited for, and nothing comes of it. May be called twice.
      async close() { closed = true; clearInterval(timer); for (let i = 0; busy; i++) { kill?.(); await Promise.race([busy, new Promise((r) => { setTimeout(r, 20); })]); } sessions.delete(attempt); },
    };
    sessions.set(attempt, s); return s;
  }

  return {
    ready, begin, evidence, asked: (attempt) => load(attempt) !== null,
    // At once and for good: the company stops. drain() then ends what is there.
    seal() { sealed = true; }, async drain() { await Promise.all([...sessions.values()].map((s) => s.close())); },
    sweep(keep) { let names = []; try { names = fs.readdirSync(root); } catch { return; } for (const n of names) if (!keep.has(n) && !sessions.has(n)) rmNoFollow(path.join(root, n)); },
  };
}
