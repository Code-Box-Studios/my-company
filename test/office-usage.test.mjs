import test from 'node:test';
import assert from 'node:assert/strict';
import { usageRows } from '../office/js/usage.js';

const T = 1_800_000_000_000;
const pc = { availGb: 11.8, memPct: 62, pressure: 0, load1: 5.1, cores: 16 };
const limits = {
  claude: { ok: true, at: T - 60_000, windows: [{ name: '5-hour', used: 42.4, resetsAt: T + 2 * 3_600_000 }, { name: 'Weekly', used: 17, resetsAt: T + 6 * 86_400_000 }] },
  codex: { ok: true, at: T - 60_000, plan: 'pro', windows: [{ name: 'Weekly', used: 6, resetsAt: T + 6 * 86_400_000 + 13 * 3_600_000 }] },
};
const by = (rows) => Object.fromEntries(rows.map((r) => [r.key, r]));

test('the card lists the PC first, then each window of the two subscriptions', () => {
  const rows = usageRows(pc, limits, T);
  assert.deepEqual(rows.map((r) => [r.group, r.label]), [['pc', 'CPU'], ['pc', 'Memory'], ['plan', 'Claude 5h'], ['plan', 'Claude week'], ['plan', 'Codex week']]);
  const r = by(rows);
  assert.deepEqual([r.mem.pct, r.mem.note], [62, '11.8 GB free']);
  assert.deepEqual([r['claude-5-hour'].pct, r['claude-5-hour'].note], [42, 'resets in 2 h']);
  assert.deepEqual([r['codex-Weekly'].pct, r['codex-Weekly'].note, r['codex-Weekly'].title], [6, 'resets in 6 d 13 h', 'pro · read 1 min ago']);
});
test('the processor row uses the measured share when the server sends one, and the load of the last minute when not', () => {
  const load = by(usageRows(pc, limits, T)).cpu; assert.deepEqual([load.pct, load.note], [32, 'load 5.1 of 16']);
  const measured = by(usageRows({ ...pc, cpuPct: 71.6 }, limits, T)).cpu; assert.deepEqual([measured.pct, measured.note], [72, 'load 5.1 of 16']);
  const over = by(usageRows({ ...pc, load1: 40 }, limits, T)).cpu; assert.deepEqual([over.pct, over.fill, over.tone], [100, 1, 'full']);
});
test('a row turns hot at four fifths and full at the whole, and a window over the whole keeps its number', () => {
  assert.equal(by(usageRows({ ...pc, memPct: 79 }, limits, T)).mem.tone, ''); assert.equal(by(usageRows({ ...pc, memPct: 80 }, limits, T)).mem.tone, 'hot');
  const over = by(usageRows(pc, { ...limits, codex: { ok: true, at: T, windows: [{ name: 'Weekly', used: 130, resetsAt: null }] } }, T))['codex-Weekly'];
  assert.deepEqual([over.pct, over.fill, over.tone, over.note], [130, 1, 'full', '']);
});
test('a subscription with no reading says so in a few words and opens the panel that says what to do', () => {
  const why = "no reading yet: add the company's status line command to your Claude Code settings";
  const r = by(usageRows(pc, { claude: { ok: false, why }, codex: limits.codex }, T)).claude;
  assert.deepEqual([r.label, r.pct, r.note, r.title, r.open], ['Claude', null, 'no reading yet', why, true]);
  assert.equal(by(usageRows(pc, null, T)).codex.note, 'not read yet');
});
test('a window that has reset shows no number, and a reading older than an hour is not shown', () => {
  const reset = by(usageRows(pc, { ...limits, claude: { ok: true, at: T - 60_000, windows: [{ name: '5-hour', used: 90, resetsAt: T - 1000 }] } }, T))['claude-5-hour'];
  assert.deepEqual([reset.pct, reset.fill, reset.note], [null, 0, 'has reset']);
  const old = usageRows(pc, { ...limits, claude: { ...limits.claude, at: T - 2 * 3_600_000 } }, T).filter((r) => r.key.startsWith('claude'));
  assert.equal(old.length, 1); assert.equal(old[0].pct, null); assert.equal(old[0].open, true);
});
test('a PC that could not be read, or a reading with no numbers, shows no figure', () => {
  const none = usageRows(null, limits, T)[0]; assert.deepEqual([none.label, none.pct, none.note], ['PC', null, 'could not be read']);
  const odd = by(usageRows({ availGb: NaN, memPct: NaN, load1: NaN, cores: 16 }, limits, T)); assert.deepEqual([odd.cpu.pct, odd.cpu.note, odd.mem.pct, odd.mem.note], [null, '', null, '']);
});
