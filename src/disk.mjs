// The room a disk has for small files.
// btrfs keeps names, sizes and small files apart from the content of big ones. That part can be full while `df` still
// shows many GB free, and then nothing on the disk can be saved any more, by any program. A folder with packages is
// tens of thousands of small files, so the company looks before it makes one.
import fs from 'node:fs';
import path from 'node:path';

const MB = 1024 ** 2;
const EACH = 1024;      // what one entry takes, both rounded up: about 750 bytes were measured
const LEAVE = 64 * MB;  // stays free for everything else on the disk
export const ROOM = 'sudo btrfs balance start -dusage=75,limit=10 /home'; // it turns room that files left behind into room for small files. On a disk that is really full it finds nothing to turn
export const FIRST = 'First delete at least 10 GB you do not need, and empty the trash.';
export const HOW = ` "df" does not show this. ${FIRST} Then run this in a terminal: ${ROOM}`;
export const SMALL = / "df" does not show this\.[\s\S]*$/; // the advice at the end of a reason that is about small files, also as it was worded before
export const PACKAGES = 70_000; // entries in the packages of a big frontend, for a repository nothing was installed for yet

// dir: a folder that is there. → bytes | null when the disk has no such limit, or does not say
export function smallRoom(dir, { sys = '/sys/fs/btrfs', mounts = '/proc/self/mountinfo' } = {}) {
  try {
    const real = fs.realpathSync(dir); let on = null;
    for (const line of fs.readFileSync(mounts, 'utf8').split('\n')) {
      const [left, right] = line.split(' - '); if (!right) continue; const at = left.split(' ')[4].replace(/\\([0-7]{3})/g, (m, o) => String.fromCharCode(parseInt(o, 8))); const [type, source] = right.split(' ');
      if ((at === '/' || real === at || real.startsWith(`${at}/`)) && (!on || at.length >= on.at.length)) on = { at, type, source };
    }
    if (on?.type !== 'btrfs') return null; let device = path.basename(on.source); try { device = path.basename(fs.realpathSync(on.source)); } catch { /* the name as it is */ }
    const id = fs.readdirSync(sys).find((x) => fs.existsSync(path.join(sys, x, 'devices', device))); if (!id) return null;
    const read = (f) => { const n = Number(fs.readFileSync(path.join(sys, id, f), 'utf8')); if (!Number.isFinite(n)) throw new Error(f); return n; }; const small = (k) => read(`allocation/metadata/${k}`);
    const total = small('total_bytes'); const inside = total - ['bytes_used', 'bytes_may_use', 'bytes_pinned', 'bytes_reserved', 'bytes_readonly'].reduce((n, k) => n + small(k), 0);
    // It can grow into what no part of the disk has yet, and takes twice as much there when it keeps two copies.
    const size = fs.readdirSync(path.join(sys, id, 'devices')).reduce((n, d) => n + read(`devices/${d}/size`) * 512, 0); const given = ['data', 'metadata', 'system'].reduce((n, k) => n + read(`allocation/${k}/disk_total`), 0);
    return Math.max(0, inside) + Math.max(0, size - given) / Math.max(1, small('disk_total') / total);
  } catch { return null; }
}

// Whether so many entries fit. → null | why not, for JB
export function tooSmall(entries, left, what = 'a copy') {
  const needs = entries * EACH + LEAVE; if (left === null || left >= needs) return null; const mb = (n) => `${Math.ceil(n / MB)} MB`;
  return `The disk has too little room for small files: ${mb(left)} left. For ${what} of the packages it needs ${mb(needs)}.${HOW}`;
}
