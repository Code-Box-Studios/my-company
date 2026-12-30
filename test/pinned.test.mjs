import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pinned } from '../src/pinned.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-pinned-')); test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0; const place = () => { const wt = path.join(root, `wt-${n += 1}`); const out = path.join(root, `out-${n}`); fs.mkdirSync(path.join(wt, 'a', 'b'), { recursive: true }); fs.mkdirSync(out); fs.writeFileSync(path.join(out, 'x.txt'), 'outside'); return { wt, out, dir: path.join(wt, 'a', 'b') }; };

test('a folder is opened, read, written and listed', () => {
  const { wt, dir } = place(); fs.writeFileSync(path.join(dir, 'x.txt'), 'inside'); const p = pinned(wt, 'a/b'); assert.equal(p.read('x.txt', 100).data.toString(), 'inside'); assert.deepEqual([p.read('x.txt', 3).clipped, p.read('gone', 9)], [true, null]);
  p.write('y.txt', 'new'); p.write('y.txt', 'newer'); assert.equal(fs.readFileSync(path.join(dir, 'y.txt'), 'utf8'), 'newer'); assert.deepEqual(p.list().sort(), ['x.txt', 'y.txt']); p.remove('x.txt'); p.remove('gone'); assert.deepEqual(p.list(), ['y.txt']); p.close(); p.close();
  assert.equal(pinned(wt, 'a/c'), null); const q = pinned(wt, 'a/c/d', { make: true }); q.write('z', '1'); q.close(); assert.ok(fs.existsSync(path.join(wt, 'a', 'c', 'd', 'z')));
});
test('a link on the way, or in the place of a file, is never followed', () => {
  const { wt, out } = place(); fs.symlinkSync(out, path.join(wt, 'a', 'link')); fs.symlinkSync(out, path.join(wt, 'top')); for (const rel of ['a/link', 'top', 'top/deeper', '../x', 'a/../../x']) assert.equal(pinned(wt, rel, { make: true }), null, rel); assert.deepEqual(fs.readdirSync(out), ['x.txt']);
  const p = pinned(wt, 'a/b'); fs.symlinkSync(path.join(out, 'x.txt'), path.join(wt, 'a', 'b', 'x.txt')); assert.equal(p.read('x.txt', 99), null); p.write('x.txt', 'mine'); assert.equal(fs.readFileSync(path.join(out, 'x.txt'), 'utf8'), 'outside'); assert.equal(p.read('x.txt', 99).data.toString(), 'mine');
  fs.rmSync(path.join(wt, 'a', 'b', 'x.txt')); fs.symlinkSync(path.join(out, 'x.txt'), path.join(wt, 'a', 'b', 'x.txt')); p.remove('x.txt'); assert.ok(fs.existsSync(path.join(out, 'x.txt'))); p.close();
});
test('a folder that is moved away and replaced by a link is still the one that was opened', () => {
  const { wt, out, dir } = place(); fs.writeFileSync(path.join(dir, 'x.txt'), 'inside'); const p = pinned(wt, 'a/b'); fs.renameSync(dir, path.join(wt, 'a', 'moved')); fs.symlinkSync(out, dir);
  assert.equal(p.read('x.txt', 99).data.toString(), 'inside'); p.write('y.txt', 'new'); p.remove('x.txt'); p.close(); assert.deepEqual(fs.readdirSync(out), ['x.txt']); assert.deepEqual(fs.readdirSync(path.join(wt, 'a', 'moved')), ['y.txt']);
});
test('what is no file does not hold it up', () => {
  const { wt, dir } = place(); assert.equal(spawnSync('mkfifo', [path.join(dir, 'pipe')]).status, 0); fs.mkdirSync(path.join(dir, 'folder', 'in'), { recursive: true }); const p = pinned(wt, 'a/b'); assert.equal(p.read('pipe', 9), null); assert.equal(p.read('folder', 9), null);
  p.write('folder', 'a file now'); assert.equal(p.read('folder', 99).data.toString(), 'a file now'); p.remove('pipe'); assert.ok(!p.list().includes('pipe')); for (const bad of ['a/b', '..', '.', '']) assert.throws(() => p.write(bad, 'x')); p.close();
});
