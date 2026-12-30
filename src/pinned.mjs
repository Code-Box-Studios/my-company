// A folder inside a worktree a bot is working in, opened once and then used through that open folder. A path is looked up
// again at every use, and a bot can put a link in its place in between. An open folder stays the folder it is, wherever
// it is moved. Every part of the way is opened by itself, and none of them may be a link.
import fs from 'node:fs';
import crypto from 'node:crypto';

const { O_RDONLY, O_WRONLY, O_CREAT, O_EXCL, O_DIRECTORY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
const plain = (name) => { if (typeof name !== 'string' || !name || name === '.' || name === '..' || name.includes('/') || name.includes('\0')) throw new Error(`${JSON.stringify(name)} is no name of a file`); return name; };

// → { read(name, max), write(name, data), list(), remove(name), close() } | null: a part of the way is missing or is no folder
export function pinned(root, rel, { make = false } = {}) {
  let fd; try { fd = fs.openSync(root, O_RDONLY | O_DIRECTORY | O_NOFOLLOW); } catch { return null; }
  const close = () => { if (fd != null) { fs.closeSync(fd); fd = null; } }; const at = (name) => `/proc/self/fd/${fd}/${plain(name)}`;
  try {
    for (const part of rel.split('/').filter(Boolean)) {
      if (make) try { fs.mkdirSync(at(part)); } catch (e) { if (e.code !== 'EEXIST') throw e; }
      const next = fs.openSync(at(part), O_RDONLY | O_DIRECTORY | O_NOFOLLOW); fs.closeSync(fd); fd = next;
    }
  } catch { close(); return null; }

  // A folder that is in the way is put aside and not emptied: what is in it could be moved while that is going on.
  const clear = (name) => { try { fs.unlinkSync(at(name)); } catch (e) { if (e.code === 'ENOENT') return; if (e.code !== 'EISDIR' && e.code !== 'EPERM') throw e; fs.renameSync(at(name), at(`.aside-${crypto.randomUUID()}`)); } };
  return {
    // → { data, clipped } | null: not there, or no regular file. Never more than `max` bytes of it.
    read(name, max) {
      let f; try { f = fs.openSync(at(name), O_RDONLY | O_NOFOLLOW | O_NONBLOCK); } catch { return null; }
      try {
        const st = fs.fstatSync(f); if (!st.isFile()) return null; const b = Buffer.alloc(Math.min(st.size, max)); let n = 0;
        while (n < b.length) { const r = fs.readSync(f, b, n, b.length - n, n); if (!r) break; n += r; } return { data: b.subarray(0, n), clipped: st.size > max };
      } catch { return null; } finally { fs.closeSync(f); }
    },
    write(name, data) {
      const fresh = `.new-${crypto.randomUUID()}`; plain(name); const f = fs.openSync(at(fresh), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o644);
      try { fs.writeFileSync(f, data); } finally { fs.closeSync(f); }
      try { fs.renameSync(at(fresh), at(name)); } catch (e) { if (e.code !== 'EISDIR' && e.code !== 'ENOTEMPTY') throw e; clear(name); fs.renameSync(at(fresh), at(name)); }
    },
    list() { return fs.readdirSync(`/proc/self/fd/${fd}`).filter((n) => !n.startsWith('.new-') && !n.startsWith('.aside-')); },
    remove(name) { clear(name); },
    close,
  };
}
