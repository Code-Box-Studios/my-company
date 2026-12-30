// Is this a whole picture, one that can be drawn? Every part of the file is there with its right checksum, nothing comes
// after the end, and the picture data unpacks to exactly the lines the size says. It is unpacked piece by piece and
// thrown away. Interlaced pictures are not taken: no browser makes one.
import zlib from 'node:zlib';

const MARK = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]); const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }; const MOST = 2_000_000_000;

export async function isPng(data) {
  if (data.length < 8 || !data.subarray(0, 8).equals(MARK)) return false; let head = null; const parts = []; let at = 8;
  for (let type = ''; type !== 'IEND';) {
    if (at + 12 > data.length) return false; const next = at + 12 + data.readUInt32BE(at); if (next > data.length) return false;
    type = data.toString('latin1', at + 4, at + 8); if ((head === null) !== (type === 'IHDR') || zlib.crc32(data.subarray(at + 4, next - 4)) !== data.readUInt32BE(next - 4)) return false;
    const body = data.subarray(at + 8, next - 4); if (type === 'IHDR') head = body; else if (type === 'IDAT') parts.push(body); at = next;
  }
  if (at !== data.length || head.length !== 13 || head[12] !== 0 || !parts.length) return false;
  const lines = head.readUInt32BE(4) * (1 + Math.ceil((head.readUInt32BE(0) * (CHANNELS[head[9]] ?? NaN) * head[8]) / 8)); if (!(lines > 0 && head.readUInt32BE(0) > 0 && lines <= MOST)) return false;
  return new Promise((resolve) => {
    let n = 0; const z = zlib.createInflate(); z.on('error', () => resolve(false)); z.on('end', () => resolve(n === lines));
    z.on('data', (d) => { n += d.length; if (n > lines) { resolve(false); z.destroy(); } }); for (const p of parts) z.write(p); z.end();
  });
}
