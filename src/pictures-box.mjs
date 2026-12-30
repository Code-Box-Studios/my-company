// The part of the picture step that runs inside the box (src/picturebox.mjs). It has three lives:
//   lay         unpacks the commit from its standard input, puts a writable layer over the packages, and starts `take` in it
//   take        asks the scenes file what scenes it has, runs JB's tool for them, and writes the pictures to its standard output
//   ids         reads the scenes file. That runs the code of a bot, so it is a process of its own
// Its output is one JSON line for each picture, { name, kind, data }, and one at the end, { end, code, why, said, scenes }.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const SELF = '/pictures-box.mjs'; const SCENES = '/scenes.mjs'; const APP = '/box/app'; const OUT = '/box/out';
export const MOST_SCENES = 8; const MOST = 24; const BYTES = 20_000_000; const ALL = 60_000_000; const SAID = 20_000; const MARK = 'scenes of the file: ';
export const SCENE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const [, , life, given] = process.argv;

// Runs a program and keeps the end of what it says. → { code, said }
const run = (argv, opts = {}) => new Promise((resolve) => {
  let said = ''; const child = spawn(argv[0], argv.slice(1), { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
  for (const s of [child.stdout, child.stderr]) { s.setEncoding('utf8'); s.on('data', (d) => { said = (said + d).slice(-SAID); }); }
  child.on('error', (e) => resolve({ code: 127, said: e.message })); child.on('close', (code, signal) => resolve({ code: code ?? 1, signal, said }));
});

async function lay() {
  for (const d of ['app', 'home', 'tmp', 'up', 'wk', 'out']) fs.mkdirSync(`/box/${d}`, { recursive: true });
  const tar = spawnSync('tar', ['-x', '--no-same-owner', '-C', APP], { stdio: ['inherit', 'ignore', 'inherit'] }); if (tar.status !== 0) return process.exit(3);
  fs.mkdirSync(path.join(APP, 'node_modules'), { recursive: true });
  // A second view inside the first one: only here can the writable layer lie in the memory folder with its fixed size.
  const child = spawn('bwrap', ['--bind', '/', '/', '--dev-bind', '/dev', '/dev', '--overlay-src', '/deps/node_modules', '--overlay', '/box/up', '/box/wk', `${APP}/node_modules`, '--die-with-parent', '--chdir', APP, '--', process.execPath, SELF, 'take', given ?? ''], { stdio: ['ignore', 'inherit', 'inherit'] });
  child.on('error', () => process.exit(3)); child.on('close', (code) => process.exit(code ?? 1));
}

function send(text) { const b = Buffer.from(`${JSON.stringify(text)}\n`); for (let at = 0; at < b.length;) { try { at += fs.writeSync(1, b, at); } catch (e) { if (e.code !== 'EAGAIN') throw e; } } }

async function take() {
  const end = (o) => { send({ end: true, code: 1, why: null, said: '', scenes: [], ...o }); process.exit(0); };
  const r = await run([process.execPath, SELF, 'ids']); const found = r.said.lastIndexOf(MARK); let scenes = null;
  if (r.code === 0 && found >= 0) try { scenes = JSON.parse(r.said.slice(found + MARK.length).split('\n')[0]); } catch { /* said below */ }
  if (r.signal) return end({ killed: true, said: r.said });
  if (!Array.isArray(scenes)) return end({ why: 'The scenes file could not be read.', said: r.said });
  const bad = scenes.find((s) => !SCENE.test(s)); if (bad !== undefined) return end({ why: `"${String(bad).slice(0, 80)}" is no name for a scene: letters, digits, dots, dashes.` });
  if (!scenes.length) return end({ why: 'The scenes file has no scene.' }); if (scenes.length > MOST_SCENES) return end({ why: `The scenes file has ${scenes.length} scenes. It may have at most ${MOST_SCENES}.`, scenes: scenes.slice(0, 40) });
  const only = given ? given.split(',') : scenes; const gone = only.find((id) => !scenes.includes(id)); if (gone !== undefined) return end({ why: `There is no scene "${gone}" in the scenes file. There are: ${scenes.join(', ')}.`, scenes });
  const shot = await run([process.execPath, '/tool/scripts/shoot.mjs', SCENES, '--app', '.', '--out', OUT, '--only', only.join(','), '--jobs', '2'], { cwd: APP });
  if (shot.signal) return end({ killed: true, said: shot.said, scenes });
  const list = (dir, kind, fits) => { try { return fs.readdirSync(dir).filter(fits).sort().map((name) => ({ dir, kind, name })); } catch { return []; } };
  const files = [...list(path.join(OUT, 'contact'), 'sheet', (n) => only.includes(n.replace(/\.png$/, '')) && n.endsWith('.png')), ...list(OUT, 'stuck', (n) => /^stuck-[A-Za-z0-9._-]{1,120}\.png$/.test(n))];
  let all = 0; let left = 0;
  for (const [i, f] of files.entries()) {
    const file = path.join(f.dir, f.name); const st = fs.lstatSync(file); if (i >= MOST || !st.isFile() || st.size > BYTES || all + st.size > ALL) { left += 1; continue; }
    all += st.size; send({ name: f.name, kind: f.kind, data: fs.readFileSync(file).toString('base64') });
  }
  end({ code: shot.code, said: shot.said, scenes, asked: only, ...(left ? { left } : {}) });
}

async function ids() {
  const session = await import('/tool/scripts/fake-session.mjs'); const x = (await import(pathToFileURL(SCENES))).default;
  const plan = typeof x === 'function' ? x({ ORG: session.ORG, profile: session.profile, organization: session.organization }) : x;
  if (!Array.isArray(plan?.scenes)) throw new Error('its default export has no list of scenes'); console.log(`\n${MARK}${JSON.stringify(plan.scenes.map((s) => String(s?.id)))}`); process.exit(0);
}

if (process.argv[1] === SELF) await { lay, take, ids }[life]?.(); // imported by the company, it only gives its names
