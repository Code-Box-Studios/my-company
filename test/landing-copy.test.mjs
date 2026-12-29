// A merge JB approved, and a PC that went off: what the company still believes of his press when it starts again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { plays, cleanupWorlds } from './helpers/world.mjs';
import { rig, MERGE, BACK } from './helpers/landing-rig.mjs';
import { git } from './helpers/repo.mjs';
import { answer, open } from '../src/door.mjs';
import { openState } from '../src/state.mjs';
import { createLanding } from '../src/landing.mjs';
import { mended } from '../src/main.mjs';

test.after(cleanupWorlds);

test('the state came from its copy: a press that may have been used already counts no more, whatever the copy knew of it', async () => {
  const at = { 'answered and not read': null, 'read': (w) => { w.hook.fn = (a) => (a[0] === 'ls-remote' ? { ok: false, code: 128, out: '', err: 'fatal: gone' } : null); }, 'on its way': (w) => { let n = 0; w.hook.fn = (a) => { if (a[0] === 'push') n += 1; if (n === 2) throw new Error('the process is gone'); return null; }; } };
  for (const [name, arm] of Object.entries(at)) for (const put of [true, false]) {
    const w = await rig(); await w.build(); const was = w.ref('development'); await w.say(MERGE); if (arm) { arm(w); w.land.tick(); await w.land.idle(); w.hook.fn = null; } const copy = JSON.stringify(w.store.get()); assert.deepEqual([w.t().land.state, Boolean(w.t().land.writing)], arm ? ['go', name === 'on its way'] : ['ask', false], name);
    w.later(20); await w.rest(); assert.deepEqual([w.t().land.state, w.merges()], ['done', 1], name); await w.land.stop(); if (put) git(w.r.remote, 'update-ref', 'refs/heads/development', was);
    const file = path.join(w.stateDir, 'state.json'); fs.writeFileSync(`${file}.bak`, copy); fs.writeFileSync(file, '{'); w.store = await openState(w.stateDir, { mend: mended }); assert.ok(w.store.restored); const land = createLanding({ ...w.parts, cfg: w.cfg, dispatcher: w.d, clickup: w.clickup, store: w.store });
    const t = () => w.store.get().tickets.t1; assert.equal(t().land.approved, null); for (let i = 0; i < 6; i += 1) { land.tick(); await land.idle(); } const cards = open(w.store.get()).filter((d) => d.kind === 'review');
    assert.deepEqual([w.merges(), t().land.state, cards.length], put ? [0, 'ask', 1] : [1, 'done', 0], `${name}, ${put ? 'put back' : 'still there'}`);
    if (put) { assert.match(cards[0].ask.lines[0], /^You approved this before/); await answer(w.store, cards[0].id, { choice: MERGE }); for (let i = 0; i < 6; i += 1) { land.tick(); await land.idle(); } assert.deepEqual([w.merges(), t().land.state], [1, 'done']); }
    assert.equal(w.store.get().door.filter((d) => d.kind === 'restored').length, 1); await land.stop();
  }
});
test('what is about to be sent is on the disk before it goes, and one that is not found again after hours is asked anew', async (t) => {
  const w = await rig(); await w.build(); const real = w.store.update; const sure = []; w.store.update = (fn, o) => { if (o?.sure) sure.push(w.hook.said.filter((x) => x === 'push').length); return real(fn, o); }; let n = 0; await w.say(MERGE); w.hook.fn = (a) => { if (a[0] === 'push') n += 1; if (n === 2) throw new Error('the PC went off'); return null; };
  w.land.tick(); await w.land.idle(); assert.deepEqual(sure, [0, 1], 'before each of the two'); assert.equal(w.t().land.writing.name, 'development'); w.hook.fn = null; w.later(180); await w.again(plays()); await w.rest(); assert.equal(w.merges(), 0); assert.match(w.card().ask.lines[0], /^You approved this before/); await w.press(MERGE); assert.deepEqual([w.merges(), w.t().land.state], [1, 'done']);
  // The words go with the version they were about.
  const v = await rig(); const made = await v.build(); await v.store.update((st) => { st.tickets.t1.land.doubt = true; }); v.theirs(git(made.worktree, 'show', '--name-only', '--format=', 'HEAD').split('\n').find((x) => x.endsWith('.txt')), 'theirs\n'); await v.listed(); await v.rest(); assert.equal(v.card().kind, 'conflict'); assert.match(v.card().ask.lines[0], /^You approved this before/); await v.press(BACK, 'Make it blue.'); assert.ok(!/You approved this before/.test(v.card().ask.lines.join(' ')));
});
