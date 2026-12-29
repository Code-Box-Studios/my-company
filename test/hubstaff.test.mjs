import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStatus, createHubstaff } from '../src/hubstaff.mjs';

const STATUS = '{"active_project":{"id":7,"name":"Acme / Development","tracked_today":"2:59:51"},"active_task":{"id":9,"name":"[DM-107] Round prices to two decimals"},"tracking":true}';

test('a status is read as what is tracked, on which project, and for how long today', () => {
  assert.deepEqual(parseStatus(STATUS), { ok: true, tracking: true, task: { id: 9, name: '[DM-107] Round prices to two decimals' }, project: { id: 7, name: 'Acme / Development' }, todayMin: 179 });
  assert.deepEqual(parseStatus('{"active_project":{"id":7,"name":"Acme"},"tracking":false}'), { ok: true, tracking: false, task: null, project: { id: 7, name: 'Acme' }, todayMin: null });
  assert.deepEqual(parseStatus('{"tracking":false}'), { ok: true, tracking: false, task: null, project: null, todayMin: null });
});
test('names are held to one line of a sane length, and a time that is not a time is left out', () => {
  const r = parseStatus(JSON.stringify({ tracking: true, active_task: { id: {}, name: ` a\n\n  task ${'x'.repeat(500)}` }, active_project: { name: 'P', tracked_today: '1:99:00' } }));
  assert.equal(r.task.name.length, 300); assert.ok(r.task.name.startsWith('a task x')); assert.equal(r.task.id, null); assert.equal(r.todayMin, null);
});
test('anything that is not a status says so', () => {
  for (const out of ['', 'not json', '[]', 'null', '{"error":"not logged in"}', '{"tracking":"yes"}', undefined]) assert.deepEqual(parseStatus(out), { ok: false, why: 'the Hubstaff app gave no status' });
});

// A made-up tool: it notes how it was called and answers what the test tells it.
function tool() {
  const t = { calls: [], answer: [null, STATUS], hold: null };
  t.execFile = (bin, args, opts, cb) => { t.calls.push({ bin, args, opts }); const done = () => cb(...t.answer); if (t.hold) t.hold.then(done); else setImmediate(done); };
  return t;
}
// Waits until the made-up tool has answered. On a busy PC a timer alone can fire before the answer, which was
// set for the end of the same turn of the loop, so the wait goes through that end twice more.
const settle = async () => { await new Promise((r) => setTimeout(r, 15)); for (let i = 0; i < 2; i++) await new Promise((r) => setImmediate(r)); };

test('the app is only ever asked for its status, and never told to start', async () => {
  const t = tool(); let at = 1000; const h = createHubstaff({ bin: '/h/cli', execFile: t.execFile, exists: () => true, now: () => at });
  assert.equal(h.get(), null); await settle();
  assert.deepEqual(t.calls.map((c) => [c.bin, c.args]), [['/h/cli', ['status']]]); assert.equal(t.calls[0].opts.timeout, 5000);
  assert.deepEqual(h.get(), { at: 1000, ok: true, tracking: true, task: { id: 9, name: '[DM-107] Round prices to two decimals' }, project: { id: 7, name: 'Acme / Development' }, todayMin: 179 });
});
test('a reading is made again only when it is old, one at a time, and only while someone looks', async () => {
  const t = tool(); let at = 0; const h = createHubstaff({ bin: '/h/cli', execFile: t.execFile, exists: () => true, now: () => at, everyMs: 15_000 });
  h.get(); await settle(); at = 14_999; h.get(); h.get(); await settle(); assert.equal(t.calls.length, 1);
  let open; t.hold = new Promise((r) => { open = r; });
  at = 15_000; h.get(); at = 40_000; h.get(); h.get(); assert.equal(t.calls.length, 2); // the second one still runs: no third is started
  open(); await settle(); assert.equal(h.get().at, 40_000);
  at = 10_000_000; await settle(); assert.equal(t.calls.length, 2); // nobody looked: nobody asked
});
test('a change is announced once, and the same answer again is not', async () => {
  const t = tool(); let at = 0; const seen = []; const h = createHubstaff({ bin: '/h/cli', execFile: t.execFile, exists: () => true, now: () => at, onChange: (r) => seen.push(r?.tracking ?? null) });
  await h.refresh(); at = 20_000; await h.refresh(); assert.deepEqual(seen, [true]);
  t.answer = [null, STATUS.replace('"tracking":true', '"tracking":false')]; await h.refresh(); assert.deepEqual(seen, [true, false]);
});
test('an app that does not answer says so, and a PC without Hubstaff shows nothing and starts nothing', async () => {
  const t = tool(); t.answer = [new Error('timed out'), '']; const h = createHubstaff({ bin: '/h/cli', execFile: t.execFile, exists: () => true, now: () => 5 });
  await h.refresh(); assert.deepEqual(h.get(), { at: 5, ok: false, why: 'the Hubstaff app did not answer. Is it running?' });
  const none = tool(); const g = createHubstaff({ bin: '/h/cli', execFile: none.execFile, exists: () => false }); await g.refresh(); assert.equal(g.get(), null); assert.equal(none.calls.length, 0);
  const broken = createHubstaff({ bin: '/h/cli', execFile: () => { throw new Error('EACCES'); }, exists: () => true, now: () => 5 }); await broken.refresh(); assert.equal(broken.get().ok, false);
});
