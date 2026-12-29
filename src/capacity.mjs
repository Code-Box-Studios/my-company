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

// The first line of /proc/stat: the processor time of all threads since the PC started, in ticks.
// → { total, idle } | null. Waiting for a disk counts as idle; time for guests is inside user time already.
export function parseCpu(stat) {
  const m = String(stat ?? '').match(/^cpu\s+(.+)$/m);
  if (!m) return null;
  const n = m[1].trim().split(/\s+/).slice(0, 8).map(Number);
  if (n.length < 4 || n.some((x) => !Number.isFinite(x) || x < 0)) return null;
  return { total: n.reduce((a, b) => a + b, 0), idle: n[3] + (n[4] ?? 0) };
}

// The share of processor time that was in use between two such readings, 0 to 100. → null when it cannot be said.
export function cpuBusy(was, is) {
  if (!was || !is) return null;
  const total = is.total - was.total; const idle = is.idle - was.idle;
  if (!(total > 0) || !(idle >= 0)) return null;
  return Math.round(Math.min(100, Math.max(0, (1 - idle / total) * 100)));
}

// The processor share is measured between two calls at least a second apart: the first call has none to give.
let cpuWas = null; let cpuPct = null;
export async function readPc() {
  const read = (file) => fs.readFile(file, 'utf8').catch(() => null);
  const [meminfo, pressure, loadavg, stat] = await Promise.all([read('/proc/meminfo'), read('/proc/pressure/memory'), read('/proc/loadavg'), read('/proc/stat')]);
  const cpu = parseCpu(stat); const at = Date.now();
  if (!cpu) { cpuWas = null; cpuPct = null; }
  else if (!cpuWas) cpuWas = { at, ...cpu };
  else if (at - cpuWas.at >= 1000) { cpuPct = cpuBusy(cpuWas, cpu); cpuWas = { at, ...cpu }; }
  return { ...parsePc({ meminfo, pressure, loadavg, cores: os.availableParallelism() }), ...(cpuPct == null ? {} : { cpuPct }) };
}

// A reading that cannot be understood (NaN) has no room: every comparison below is written so that NaN fails.
// load: false leaves the load out, for a process that mostly waits for its answer.
export function room(pc, floors, { load = true } = {}) {
  const why = [];
  if (!(pc.availGb >= floors.availGb)) why.push(`only ${pc.availGb} GB of memory free`);
  if (!(pc.pressure <= floors.pressure)) why.push(`memory pressure is ${pc.pressure}`);
  if (load && !(pc.load1 <= pc.cores)) why.push(`load ${pc.load1} is above ${pc.cores} threads`);
  return { ok: why.length === 0, why };
}
