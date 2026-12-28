// What this PC can still take. Free memory, memory pressure and load decide; swap does not: a full swap with
// free memory is normal here.
import fs from 'node:fs/promises';
import os from 'node:os';

const kb = (meminfo, key) => { const m = String(meminfo ?? '').match(new RegExp(`^${key}:\\s+(\\d+) kB`, 'm')); return m ? Number(m[1]) : NaN; };
const round1 = (n) => Math.round(n * 10) / 10;

export function parsePc({ meminfo, pressure, loadavg, cores }) {
  const total = kb(meminfo, 'MemTotal'); const avail = kb(meminfo, 'MemAvailable');
  const some = String(pressure ?? '').match(/^some\s+avg10=([\d.]+)/m);
  return {
    availGb: round1(avail / 1024 / 1024),
    memPct: Math.round((1 - avail / total) * 100),
    pressure: some ? Number(some[1]) : 0, // a kernel without pressure info counts as 0
    load1: Number(String(loadavg ?? '').trim().split(/\s+/)[0] || NaN),
    cores,
  };
}

export async function readPc() {
  const read = (file) => fs.readFile(file, 'utf8').catch(() => null);
  const [meminfo, pressure, loadavg] = await Promise.all([read('/proc/meminfo'), read('/proc/pressure/memory'), read('/proc/loadavg')]);
  return parsePc({ meminfo, pressure, loadavg, cores: os.availableParallelism() });
}

// A reading that cannot be understood (NaN) has no room: every comparison below is written so that NaN fails.
export function room(pc, floors) {
  const why = [];
  if (!(pc.availGb >= floors.availGb)) why.push(`only ${pc.availGb} GB of memory free`);
  if (!(pc.pressure <= floors.pressure)) why.push(`memory pressure is ${pc.pressure}`);
  if (!(pc.load1 <= pc.cores)) why.push(`load ${pc.load1} is above ${pc.cores} threads`);
  return { ok: why.length === 0, why };
}
