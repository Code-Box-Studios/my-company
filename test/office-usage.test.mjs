import test from 'node:test';
import assert from 'node:assert/strict';
import { usageRows } from '../office/js/usage.js';
import { brandHtml } from '../office/js/brand.js';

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

test('a gauge has the note in the few words that fit under it', () => {
  const T0 = Date.UTC(2026, 0, 5, 12); const lim = { claude: { at: T0, ok: true, plan: 'Max', windows: [{ name: '5-hour', used: 43, resetsAt: T0 + 174 * 60_000 }, { name: 'Weekly', used: 87, resetsAt: null }] }, codex: { at: T0, ok: false, why: 'not signed in: run the login' } };
  const rows = Object.fromEntries(usageRows({ availGb: 11.1, memPct: 64, load1: 11.49, cores: 16, cpuPct: 66 }, lim, T0).map((r) => [r.key, r]));
  assert.deepEqual([rows.cpu.note, rows.cpu.short], ['load 11.49 of 16', 'load 11.49']); assert.equal(rows.mem.short, '11.1 GB free');
  assert.deepEqual([rows['claude-5-hour'].note, rows['claude-5-hour'].short], ['resets in 2 h 54 min', '↻ 2h 54m']); assert.equal(rows['claude-Weekly'].short, ''); assert.equal(rows.codex.short, 'not signed in');
});

test('the head card is short: a word for live, one line for Hubstaff, a gauge for each figure', () => {
  const T0 = Date.UTC(2026, 0, 5, 12);
  const st = { ready: true, paused: false, staff: [{ id: 'senior-1', status: 'working' }, { id: 'taqa-1', status: 'idle' }], door: [{ blocking: true }, { blocking: false }], tickets: { a: { stage: 'steps' }, b: { stage: 'built' } }, pc: { availGb: 11.1, memPct: 64, load1: 11.49, cores: 16, cpuPct: 66 }, room: { ok: true, why: [] }, hubstaff: { ok: true, tracking: true, task: { name: '[DM-7] A made-up <task>' }, project: { name: 'Made-up project' }, todayMin: 279 } };
  const lim = { claude: { at: T0, ok: true, plan: 'Max', windows: [{ name: '5-hour', used: 43, resetsAt: T0 + 174 * 60_000 }, { name: 'Weekly', used: 87, resetsAt: T0 + 334 * 60_000 }] }, codex: { at: T0, ok: false, why: 'not signed in: run the login' } };
  const html = brandHtml(st, { limits: lim, rows: [{ id: 'tk7', name: '[DM-7] A made-up <task>' }], now: T0 });
  assert.match(html, /<span class="live on" title="Your company, live\.">live<\/span>/); assert.doesNotMatch(html, /class="s"/); // no sentence when all is as usual
  assert.match(html, /1 working<\/span>.*1 ticket<\/span>.*1 needs you<\/span>.*PC free<\/span>/s); assert.doesNotMatch(html, /class="pc"/);
  assert.match(html, /<div class="trk on" title="Hubstaff · Tracking · DM-7 A made-up &lt;task&gt; · Made-up project · 4 h 39 min today">/); assert.match(html, /<button type="button" class="tw" data-ticket="tk7" data-k="tracked"/); assert.match(html, /<span class="td">4 h 39 min today<\/span>/); assert.doesNotMatch(html, /<task>/);
  assert.equal((html.match(/class="g /g) ?? []).length, 5); assert.equal((html.match(/class="sep"/g) ?? []).length, 1); // CPU, memory | Claude 5h, Claude week, Codex
  assert.match(html, /<div class="g " role="img" aria-label="CPU: 66 percent used, load 11\.49 of 16" title="CPU: 66% · load 11\.49 of 16 · [^"]+">.*66<small>%<\/small>.*<span class="k">CPU<\/span><span class="n">load 11\.49<\/span>/s);
  assert.match(html, /<div class="g hot" role="img" aria-label="Claude week: 87 percent used, resets in 5 h 34 min"/); assert.match(html, /stroke-dasharray="82\.0 94\.2"/); // 87 % of the ring
  assert.match(html, /<button type="button" class="g none" data-limits data-k="limits-codex" title="Codex: not signed in: run the login\. Press to see what to do\.">.*<b>\?<\/b>.*<span class="n">not signed in<\/span>/s);
  // what is not as usual gets its sentence
  const full = brandHtml({ ...st, paused: true, room: { ok: false, why: ['load 18.52 is above 16 threads'] }, hubstaff: null, pc: null }, { limits: null, now: T0 });
  assert.match(full, /<span class="live held" title="Paused: running turns finish, no new one starts\.">paused<\/span>/); assert.match(full, /<div class="s">Paused: running turns finish/); assert.match(full, /PC full<\/span>/);
  assert.match(full, /<div class="pc">The PC is full: load 18\.52 is above 16 threads\. New work waits\. Your chat with a bot does not\.<\/div>/); assert.doesNotMatch(full, /class="trk/); assert.match(full, /<b>–<\/b>.*<span class="k">PC<\/span><span class="n">could not be read<\/span>/s);
  // a chat still needs memory: the card does not promise that it goes through
  assert.match(brandHtml({ ...st, room: { ok: false, why: ['only 2 GB of memory free'] } }, { now: T0 }), /only 2 GB of memory free\. New work waits\. So does a chat with a bot\.<\/div>/);
  assert.match(brandHtml(st, { connected: false, now: T0 }), /<span class="live off"[^>]*>offline<\/span>/); assert.match(brandHtml({ ...st, hubstaff: { ok: true, tracking: false, task: { name: '[DM-7] A task' }, project: { name: 'P' } } }, { now: T0 }), /<div class="trk off"[^>]*><i><\/i><span class="hb">Hubstaff<\/span><span class="h">stopped<\/span><span class="tw">/);
});
