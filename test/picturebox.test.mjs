import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { boxArgs, canBox, runBox } from '../src/picturebox.mjs';
import { tempRepo, git } from './helpers/repo.mjs';
import { pictureTool, png, scenes } from './helpers/picture-tool.mjs';

const r = tempRepo({ 'src/a.txt': 'committed\n', '.gitignore': '.env.local\n.superpowers\nnode_modules\n' }); test.after(() => r.remove());
const root = r.root; const tool = pictureTool(root); const browsers = path.join(root, 'browsers'); const modules = path.join(root, 'cache', 'node_modules');
fs.mkdirSync(browsers); fs.mkdirSync(path.join(modules, 'pkg'), { recursive: true }); fs.writeFileSync(path.join(modules, 'pkg', 'index.js'), 'the package\n');
const head = git(r.repo, 'rev-parse', 'HEAD'); const skip = canBox() ? false : 'this PC cannot make the box';
let n = 0; const file = (text) => { const f = path.join(root, `scenes-${n += 1}.mjs`); fs.writeFileSync(f, text); return f; };
const box = (text, o = {}) => runBox({ repo: r.repo, head, tool, browsers, modules, scenes: file(text), attempt: 'att-test', limitMs: 30_000, ...o });
const names = (x) => x.pictures.map((p) => `${p.kind} ${p.name}`);

test('the box names every folder it shows, and none of them can be written', () => {
  const a = boxArgs({ tool: '/t', browsers: '/b', modules: '/m', scenes: '/s.mjs' }); const s = a.join(' ');
  assert.ok(!a.includes('--bind') && !s.includes('--ro-bind / /') && !s.includes(`${os.homedir()} `)); for (const x of ['--unshare-all', '--die-with-parent', '--clearenv', '--remount-ro /']) assert.ok(s.includes(x), x);
});
test('a run gives the sheets, the words of the tool and the scenes there are', { skip }, async () => {
  const x = await box(scenes({ one: '', two: '' })); assert.equal(x.ok, true, JSON.stringify({ ...x, pictures: names(x) })); assert.equal(x.why, null);
  assert.deepEqual(names(x), ['sheet one.png', 'sheet two.png']); assert.deepEqual(x.scenes, ['one', 'two']); assert.match(x.said, /no problems/); assert.ok(x.pictures[0].data.equals(png()));
  const y = await box(scenes({ one: '', two: '' }), { only: ['two'] }); assert.deepEqual([names(y), y.scenes], [['sheet two.png'], ['one', 'two']]);
});
test('a scenes file may be a function that is given the made-up session', { skip }, async () => {
  const x = await box("export default ({ ORG, profile, organization }) => ({ scenes: [{ id: ORG + '-' + profile.name + '-' + (organization.id === ORG), run: () => ({}) }] });"); assert.deepEqual(names(x), ['sheet org-made-up-Sam-true.png'], x.why + x.said);
});
test('nothing of the PC is in there: no key, no settings, no ticket, no socket, no port', { skip }, async () => {
  const wt = r.repo; const secret = 'made-up-secret'; const run = path.join('/run/user', String(process.getuid()), `my-company-test-${process.pid}.sock`);
  fs.writeFileSync(path.join(wt, '.env.local'), `KEY=${secret}\n`); fs.mkdirSync(path.join(wt, '.superpowers', 'company', 'OE-1', 'clickup'), { recursive: true }); fs.writeFileSync(path.join(wt, '.superpowers', 'company', 'OE-1', 'clickup', 'ticket.md'), secret);
  const other = path.join(root, 'tools-ro'); fs.mkdirSync(other); fs.writeFileSync(path.join(other, 'key'), secret); const home = path.join(os.homedir(), '.local', 'state', 'my-company', 'test-scratch', `picture-${process.pid}`); fs.mkdirSync(path.dirname(home), { recursive: true }); fs.writeFileSync(home, secret);
  const servers = []; const listen = (at) => new Promise((res) => { const s = net.createServer((c) => c.end(secret)); s.listen(at, () => res(s.address())); servers.push(s); }); await listen(run); const { port } = await listen({ port: 0, host: '127.0.0.1' });
  const files = [path.join(wt, '.env.local'), path.join(wt, 'src', 'a.txt'), path.join(other, 'key'), home, '/etc/passwd', '/etc/machine-id', '/proc/1/environ'];
  try {
    const x = await box(scenes({ look: `async ({ fs, app }) => {
      const net = await import('node:net'); const said = []; for (const f of ${JSON.stringify(files)}) { try { said.push(f + ' ' + fs.readFileSync(f, 'utf8').length); } catch { /* not there */ } }
      const ask = (o) => new Promise((res) => { const c = net.connect(o); c.on('data', (d) => res('REACHED ' + d)); c.on('error', (e) => res(null)); }); for (const o of [{ path: ${JSON.stringify(run)} }, { port: ${port}, host: '127.0.0.1' }]) { const a = await ask(o); if (a) said.push(a); }
      console.log('ROOT ' + fs.readdirSync('/').sort().join(' ')); console.log('ENV ' + Object.keys(process.env).sort().join(' ')); console.log('APP ' + fs.readdirSync(app).sort().join(' ')); console.log('FOUND ' + JSON.stringify(said)); return {}; }` }), { env: { ...process.env, MADE_UP_TOKEN: secret } });
    assert.equal(x.ok, true, x.why + x.said); assert.ok(!x.said.includes(secret)); const found = JSON.parse(/FOUND (.*)/.exec(x.said)[1]); assert.deepEqual(found.filter((f) => !f.startsWith('/proc/1/')), []);
    assert.match(x.said, /ROOT bin box deps dev etc lib lib64 pictures-box.mjs proc sbin scenes.mjs tmp tool usr( var)?\n/); assert.match(x.said, /APP \.gitignore node_modules src\n/); assert.ok(!/ENV .*(TOKEN|COMPANY|DBUS|XDG)/.test(x.said), x.said);
  } finally { for (const s of servers) s.close(); fs.rmSync(home, { force: true }); fs.rmSync(path.join(wt, '.env.local')); fs.rmSync(path.join(wt, '.superpowers'), { recursive: true }); }
});
test('the app gets the made-up settings it is given, and no others', { skip }, async () => {
  const x = await box(scenes({ one: "() => ({ bad: JSON.stringify([process.env.VITE_BOT_API_URL, Object.keys(process.env).filter((k) => k.startsWith('VITE_') || /TOKEN|KEY|DBUS|XDG/.test(k))]) })" }), { env: { VITE_BOT_API_URL: 'http://made-up.invalid/a b' } });
  assert.ok(x.said.includes('["http://made-up.invalid/a b",["VITE_BOT_API_URL"]]'), x.said);
});
test('it can write to its own memory folder, and to nothing else', { skip }, async () => {
  const x = await box(scenes({ write: `({ fs, app }) => { const could = []; for (const d of ['/', '/dev', '/usr', '/etc', '/tool', '/tool/scripts', '/deps', '/deps/node_modules/pkg', '/var', '/box', app, app + '/node_modules', app + '/node_modules/pkg']) { try { fs.writeFileSync(d + '/made', 'x'); could.push(d); } catch { /* refused */ } }
    console.log('COULD ' + could.join(' ')); console.log('PKG ' + fs.readFileSync(app + '/node_modules/pkg/index.js', 'utf8')); return {}; }` }));
  assert.equal(x.ok, true, x.why + x.said); assert.match(x.said, /COULD \/box \. \.\/node_modules \.\/node_modules\/pkg\n/); assert.match(x.said, /PKG the package/); assert.deepEqual(fs.readdirSync(path.join(modules, 'pkg')), ['index.js']); assert.deepEqual(fs.readdirSync(modules), ['pkg']);
});
test('it shows the commit, whatever happens to the files of the worktree meanwhile', { skip }, async () => {
  const at = path.join(r.repo, 'src', 'a.txt'); const done = box(scenes({ slow: `async ({ fs, app }) => { for (let i = 0; i < 15; i++) { console.log('IS ' + fs.readFileSync(app + '/src/a.txt', 'utf8').trim()); await new Promise((r) => setTimeout(r, 100)); } return {}; }` }));
  fs.writeFileSync(at, 'changed\n'); await new Promise((res) => setTimeout(res, 900)); fs.writeFileSync(at, 'committed\n'); const x = await done; assert.equal(x.ok, true, x.why); assert.deepEqual([...new Set(x.said.match(/IS \w+/g))], ['IS committed']);
});
test('a problem the tool found is no success, and its pictures are there to be looked at', { skip }, async () => {
  const x = await box(scenes({ one: '', two: "() => ({ bad: 'text is cut off', stuck: true })" })); assert.equal(x.ok, false); assert.match(x.why, /found a problem/); assert.match(x.said, /text is cut off/); assert.deepEqual(names(x), ['sheet one.png', 'sheet two.png', 'stuck stuck-two-390.png']);
});
test('what is asked for has to be there', { skip }, async () => {
  const [a, b, c, d] = await Promise.all([box(scenes({ one: '' }), { only: ['one', 'gone'] }), box(scenes(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`s${i}`, ''])))), box("throw new Error('made-up mistake');"), box(scenes({ '../up': '' }))]);
  assert.match(a.why, /no scene "gone".*There are: one/); assert.match(b.why, /9 scenes.*at most 8/); assert.match(c.why, /scenes file could not be read/); assert.match(c.said, /made-up mistake/); assert.match(d.why, /"\.\.\/up" is no name/); for (const x of [a, b, c, d]) { assert.equal(x.ok, false); assert.deepEqual(x.pictures, []); }
});
test('only what is a picture comes out, and only so much of it', { skip }, async () => {
  const [a, b] = await Promise.all([box(scenes({ one: "() => ({ picture: 'no picture at all' })", two: '' })), box(scenes({ big: `({ picture }) => ({ picture: Buffer.concat([picture, Buffer.alloc(300000)]) })` }), { maxBytes: 20_000 })]);
  assert.equal(a.ok, false); assert.deepEqual(names(a), ['sheet two.png']); assert.match(a.why, /one\.png is no picture/); assert.equal(b.ok, false); assert.match(b.why, /^More came out of the box than/); assert.deepEqual(b.pictures, []);
});
test('a picture that breaks off, was changed or shows nothing is none', { skip }, async () => {
  const cut = (how) => `({ picture }) => ({ picture: ${how} })`; const x = await box(scenes({ whole: '', head: cut('picture.subarray(0, 33)'), tail: cut('picture.subarray(0, picture.length - 4)'), bit: cut('Buffer.from(picture.map((b, i) => (i === picture.length - 20 ? b ^ 1 : b)))'), more: cut("Buffer.concat([picture, Buffer.from('more')])"), empty: cut('Buffer.concat([picture.subarray(0, 33), picture.subarray(picture.length - 12)])') }));
  assert.equal(x.ok, false); assert.deepEqual(names(x), ['sheet whole.png']); for (const n of ['head', 'tail', 'bit', 'more', 'empty']) assert.ok(x.why.includes(`${n}.png`), `${n}: ${x.why}`); assert.match(x.why, /is no picture|are no pictures/);
});
test('a box that does not end, fills its folder or needs too much memory is ended, with a reason', { skip }, async () => {
  const t = Date.now(); const [a, b, c, d, e] = await Promise.all([
    box(scenes({ hang: '() => new Promise((r) => setTimeout(r, 60000))' }), { limitMs: 2500 }), box('await new Promise((r) => setTimeout(r, 60000)); export default {};', { limitMs: 2500 }),
    box(scenes({ fill: `({ fs, out }) => { fs.writeFileSync(out + '/big', Buffer.alloc(40e6)); return {}; }` }), { files: 20_000_000 }),
    box(scenes({ eat: `() => { const all = []; for (let i = 0; i < 700; i++) all.push(Buffer.alloc(1e6, 1)); return {}; }` }), { memory: '300M' }), box(scenes({ eat: `({ fs, out }) => { for (let i = 0; i < 700; i++) fs.appendFileSync(out + '/big', Buffer.alloc(1e6, 1)); return {}; }` }), { memory: '300M' })]);
  assert.match(a.why, /did not end in/); assert.match(b.why, /did not end in/); assert.ok(Date.now() - t < 25_000); assert.match(c.why + c.said, /ENOSPC|no space/); assert.match(d.why, /more memory/); assert.match(e.why, /more memory/); for (const x of [a, b, c, d, e]) assert.equal(x.ok, false);
});
test('a box that prints without end keeps only its last words', { skip }, async () => {
  const x = await box(scenes({ loud: `async () => { for (let i = 0; i < 200000; i++) console.log('line ' + i); await new Promise((r) => process.stdout.write('', r)); return {}; }` })); assert.equal(x.ok, true, x.why); assert.ok(x.said.length <= 20_000); assert.match(x.said, /line 199999/);
});
test('ending it from outside leaves nothing behind', { skip }, async () => {
  let stop; const done = box(scenes({ hang: `() => { console.log('made-up-hang'); return new Promise((r) => setTimeout(r, 60000)); }` }), { onStart: (s) => { stop = s; } }); await new Promise((res) => setTimeout(res, 1200)); const t = Date.now(); stop(); const x = await done;
  assert.ok(Date.now() - t < 2000); assert.equal(x.ok, false); assert.match(x.why, /was stopped/); await new Promise((res) => setTimeout(res, 200));
  const left = fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p)).filter((p) => { try { return fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes('/pictures-box.mjs') && fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes(root); } catch { return false; } }); assert.deepEqual(left, []);
});
test('a commit that is not there says so', { skip }, async () => { const x = await box(scenes({ one: '' }), { head: 'f'.repeat(40) }); assert.equal(x.ok, false); assert.match(x.why, /files of the commit could not be read/); });
// The outer bwrap forks the inner one, which only then asks to die with it. Killed in between, the inner one lived on, and held the pipe its end is read from.
test('ended in the moment the box forks, it still ends, and nothing of it is left', { skip }, async () => {
  const children = (pid) => { try { return fs.readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim().split(' ').filter(Boolean); } catch { return []; } }; const nameOf = (pid) => { try { return fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim(); } catch { return ''; } };
  for (let i = 0; i < 12; i++) {
    const before = new Set(children(process.pid)); let stop; const done = box(scenes({ hang: '() => new Promise((r) => setTimeout(r, 20000))' }), { onStart: (s) => { stop = s; } }); let forked = null; const until = Date.now() + 8000;
    while (!forked && Date.now() < until) { const pid = children(process.pid).find((p) => !before.has(p) && nameOf(p) === 'bwrap'); if (pid && children(pid).length) forked = pid; else await new Promise((res) => setImmediate(res)); }
    assert.ok(forked, 'the box was seen to fork'); stop(); const x = await Promise.race([done, new Promise((res) => setTimeout(res, 5000, null))]); assert.ok(x, `it ended, at try ${i + 1}`); assert.match(x.why, /was stopped/);
  }
  // Nor in systemd's own list: a scope that was ended before it held anything would stay there for good.
  const scopes = () => spawnSync('systemctl', ['--user', 'show', 'my-company-pictures-*.scope', '-p', 'Description'], { encoding: 'utf8' }).stdout.split('\n').filter((l) => l.includes(root)); for (const end = Date.now() + 4000; Date.now() < end && scopes().length;) await new Promise((res) => setTimeout(res, 100)); assert.deepEqual(scopes(), []);
  const left = fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p)).filter((p) => { try { const c = fs.readFileSync(`/proc/${p}/cmdline`, 'utf8'); return c.includes('/pictures-box.mjs') && c.includes(root); } catch { return false; } }); assert.deepEqual(left, []);
});
