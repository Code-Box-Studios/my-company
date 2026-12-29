import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePc, parseCpu, cpuBusy, readPc, room } from '../src/capacity.mjs';

const mem = (availKb) => `MemTotal: 32000000 kB\nMemAvailable: ${availKb} kB\nSwapTotal: 8388604 kB\nSwapFree: 276 kB\n`;
const floors = { availGb: 4, pressure: 10, estGb: 0.6 };
test('full swap with free memory still has room', () => {
  const pc = parsePc({ meminfo: mem(11236328), pressure: 'some avg10=0.00 avg60=0.03 avg300=0.00 total=1\n', loadavg: '13.1 9 8 1/2 3', cores: 16 });
  assert.equal(pc.availGb, 10.7); assert.deepEqual(room(pc, floors), { ok: true, why: [] });
});
test('under 4 GB free has no room', () => assert.deepEqual(room({ availGb: 3.2, pressure: 0, load1: 1, cores: 16 }, floors).why, ['only 3.2 GB of memory free']));
test('pressure above 10 has no room', () => assert.equal(room({ availGb: 9, pressure: 12.5, load1: 1, cores: 16 }, floors).ok, false));
test('load above the thread count has no room', () => assert.equal(room({ availGb: 9, pressure: 0, load1: 17, cores: 16 }, floors).ok, false));
test('a kernel without pressure info counts as 0', () => assert.equal(parsePc({ meminfo: mem(9000000), pressure: null, loadavg: '1 1 1', cores: 4 }).pressure, 0));
test('the reading carries used memory, pressure, load and threads', () => {
  const pc = parsePc({ meminfo: mem(8000000), pressure: 'some avg10=3.25 avg60=1.00 avg300=0.00 total=9\nfull avg10=9.99 avg60=0 avg300=0 total=1\n', loadavg: '2.5 1 1 1/2 3', cores: 16 });
  assert.deepEqual(pc, { availGb: 7.6, memPct: 75, pressure: 3.25, load1: 2.5, cores: 16 });
});
test('exactly at a floor still has room, and every reason is named', () => {
  assert.equal(room({ availGb: 4, pressure: 10, load1: 16, cores: 16 }, floors).ok, true);
  assert.equal(room({ availGb: 1, pressure: 50, load1: 40, cores: 16 }, floors).why.length, 3);
});
test('a reading that cannot be understood has no room', () => { const pc = parsePc({ meminfo: 'nonsense', pressure: null, loadavg: '', cores: 4 }); assert.equal(room(pc, floors).ok, false); });
test('this PC can be read', async () => { const pc = await readPc(); assert.ok(pc.availGb > 0); assert.ok(pc.cores >= 1); assert.ok(pc.load1 >= 0); });

const stat = (...n) => `cpu  ${n.join(' ')}\ncpu0 1 2 3 4 5 6 7 8 0 0\nintr 5\n`;
test('the processor line is read as all time and idle time, with waiting for a disk as idle', () => {
  assert.deepEqual(parseCpu(stat(100, 5, 50, 800, 40, 3, 2, 0, 9, 9)), { total: 1000, idle: 840 });
  for (const junk of [null, '', 'cpu0 1 2 3 4\n', 'cpu  1 2 x 4\n', 'cpu  1 2 3\n', 'cpu  1 2 -3 4\n']) assert.equal(parseCpu(junk), null);
});
test('the share in use is what was not idle between two readings', () => {
  const a = { total: 1000, idle: 840 };
  assert.equal(cpuBusy(a, { total: 2000, idle: 1590 }), 25); assert.equal(cpuBusy(a, { total: 2000, idle: 840 }), 100); assert.equal(cpuBusy(a, { total: 2000, idle: 1840 }), 0);
  for (const [was, is] of [[null, a], [a, null], [a, a], [a, { total: 900, idle: 800 }], [a, { total: 2000, idle: 100 }]]) assert.equal(cpuBusy(was, is), null);
});
test('this PC gives a processor share from its second reading on', async () => {
  await readPc(); await new Promise((r) => setTimeout(r, 1100)); const pc = await readPc();
  assert.ok(Number.isInteger(pc.cpuPct) && pc.cpuPct >= 0 && pc.cpuPct <= 100, String(pc.cpuPct));
});
