import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { isPng } from '../src/png.mjs';

const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([len, b, crc]); };
const file = (...chunks) => Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ...chunks, chunk('IEND', Buffer.alloc(0))]);
const head = (w, h, depth, colour, more = [0, 0, 0]) => { const b = Buffer.alloc(13); b.writeUInt32BE(w, 0); b.writeUInt32BE(h, 4); b.set([depth, colour, ...more], 8); return chunk('IHDR', b); };
const lines = (w, h, bytes, filter = () => 0) => Buffer.concat(Array.from({ length: h }, (_, y) => Buffer.concat([Buffer.from([filter(y)]), Buffer.alloc(w * bytes, y)])));
const idat = (raw) => chunk('IDAT', zlib.deflateSync(raw));

test('a whole picture is one, with every filter a line can have, also in several pieces', async () => {
  assert.equal(await isPng(file(head(7, 10, 8, 6), idat(lines(7, 10, 4, (y) => y % 5)))), true); assert.equal(await isPng(file(head(300, 400, 8, 2), chunk('tEXt', Buffer.from('Comment\0x')), idat(lines(300, 400, 3, (y) => y % 5)))), true);
  const z = zlib.deflateSync(lines(7, 10, 4)); assert.equal(await isPng(file(head(7, 10, 8, 6), chunk('IDAT', z.subarray(0, 9)), chunk('IDAT', z.subarray(9)))), true);
});
test('a line with a filter that does not exist cannot be drawn, wherever it is', async () => {
  assert.equal(await isPng(file(head(1, 1, 8, 6), idat(lines(1, 1, 4, () => 5)))), false); for (const bad of [0, 1, 199, 399]) assert.equal(await isPng(file(head(300, 400, 8, 2), idat(lines(300, 400, 3, (y) => (y === bad ? 9 : 1))))), false, String(bad));
});
test('what a decoder refuses, or no browser makes, is none', async () => {
  const raw = lines(2, 2, 4); const z = zlib.deflateSync(raw); const no = async (what, ...chunks) => assert.equal(await isPng(file(...chunks)), false, what);
  await no('a depth RGBA cannot have', head(2, 2, 4, 6), idat(lines(2, 2, 2))); await no('a palette', head(4, 2, 8, 3), idat(lines(4, 2, 1))); await no('another way to pack', head(2, 2, 8, 6, [1, 0, 0]), idat(raw)); await no('other filters', head(2, 2, 8, 6, [0, 1, 0]), idat(raw)); await no('interlaced', head(2, 2, 8, 6, [0, 0, 1]), idat(raw));
  await no('something between the pieces', head(2, 2, 8, 6), chunk('IDAT', z.subarray(0, 5)), chunk('tEXt', Buffer.from('a\0b')), chunk('IDAT', z.subarray(5))); await no('a needed part nobody knows', head(2, 2, 8, 6), chunk('ABCD', Buffer.alloc(1)), idat(raw)); await no('one line short', head(2, 3, 8, 6), idat(raw)); await no('one line more', head(2, 1, 8, 6), idat(raw)); await no('no size', head(0, 2, 8, 6), idat(raw));
});
