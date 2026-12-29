// The room a btrfs disk has for small files. `df` does not show it, and when it is gone nothing on the disk can be saved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { smallRoom, tooSmall } from '../src/disk.mjs';
import { copyModules } from '../src/git.mjs';

const MB = 1024 ** 2; const tmp = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'disk-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
// A made-up disk: numbers in MB, as the kernel writes them under /sys/fs/btrfs.
function made(t, { total = 1000, used = 400, may = 100, unallocated = 0, type = 'btrfs', at = null } = {}) {
  const dir = tmp(t); const sys = path.join(dir, 'sys'); const put = (f, v) => { const p = path.join(sys, 'aaaa-bbbb', f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, `${v}\n`); };
  for (const [k, v] of Object.entries({ total_bytes: total, bytes_used: used, bytes_may_use: may, bytes_pinned: 0, bytes_reserved: 0, bytes_readonly: 0, disk_total: total * 2 })) put(`allocation/metadata/${k}`, v * MB);
  put('allocation/data/disk_total', 5000 * MB); put('allocation/system/disk_total', 16 * MB); put('devices/made0/size', (5000 + 16 + total * 2 + unallocated) * MB / 512); fs.mkdirSync(path.join(sys, 'features'), { recursive: true });
  const home = path.join(dir, 'home', 'my place'); fs.mkdirSync(home, { recursive: true }); const mounts = path.join(dir, 'mountinfo'); const esc = (s) => s.replaceAll(' ', '\\040');
  fs.writeFileSync(mounts, `1 0 8:1 / / rw - ext4 /dev/other rw\n2 1 0:38 /home ${esc(at ?? path.join(dir, 'home'))} rw,relatime shared:1 - ${type} /dev/made0 rw,ssd\n`);
  return { dir: home, sys, mounts };
}

test('the room for small files is what the disk has for them, without what is promised already', (t) => {
  const of = (o) => { const d = made(t, o); return smallRoom(d.dir, d); };
  assert.equal(of({}), 500 * MB); assert.equal(of({ used: 890 }), 10 * MB); assert.equal(of({ used: 950 }), 0);
  assert.equal(of({ used: 890, unallocated: 2000 }), 1010 * MB, 'it can still grow into what no one has, twice for its copy');
  assert.equal(of({ type: 'ext4' }), null, 'another kind of disk has no such limit'); assert.equal(smallRoom('/', { sys: '/nowhere', mounts: '/nowhere' }), null);
  const d = made(t); fs.rmSync(path.join(d.sys, 'aaaa-bbbb', 'allocation', 'metadata', 'bytes_used')); assert.equal(smallRoom(d.dir, d), null, 'what cannot be read stops nothing');
  assert.ok([null, 'number'].includes(smallRoom(os.homedir()) === null ? null : typeof smallRoom(os.homedir())));
});
test('a copy that would fill it is not begun, and it is said what helps', async (t) => {
  assert.equal(tooSmall(60_000, null), null); assert.equal(tooSmall(60_000, 200 * MB), null); assert.match(tooSmall(60_000, 90 * MB), /room for small files.*90 MB.*needs 123 MB.*df.*sudo btrfs balance start -dusage=75,limit=10/s);
  const d = tmp(t); fs.mkdirSync(path.join(d, 'cache', 'node_modules', 'a'), { recursive: true }); fs.mkdirSync(path.join(d, 'work')); let copies = 0; const cp = async (a, b) => { copies += 1; fs.cpSync(a, b, { recursive: true }); return { code: 0, out: '' }; };
  const go = (left) => copyModules({ cache: path.join(d, 'cache'), rel: 'node_modules', entries: 1, worktree: path.join(d, 'work'), staging: path.join(d, 'staging'), cp, small: () => left });
  const no = await go(10 * MB); assert.equal(no.ok, false); assert.match(no.why, /room for small files/); assert.equal(copies, 0); assert.ok(!fs.existsSync(path.join(d, 'work', 'node_modules')));
  assert.equal(await go(null), null); assert.equal(copies, 1);
});
