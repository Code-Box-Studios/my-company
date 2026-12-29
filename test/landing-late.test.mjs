// The second half of the landing tests: what comes after the press, and what is left when a merge got through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { plays, cleanupWorlds, target } from './helpers/world.mjs';
import { rig, id, MERGE, BACK, MINE, FINISH } from './helpers/landing-rig.mjs';
import { git } from './helpers/repo.mjs';
import { answer, open } from '../src/door.mjs';
import { TAKE_PICTURES } from '../src/asks.mjs';

test.after(cleanupWorlds);

test('a commit of another branch holds the ticket, also when the address has it, and a branch that goes away hides nothing', async () => {
  const foreign = (w) => { w.theirs('foreign.txt', 'x\n'); git(w.dev, 'switch', '-q', '-C', 'other', 'origin/main'); fs.writeFileSync(path.join(w.dev, 'theirs.txt'), 'x\n'); git(w.dev, 'add', '-A'); git(w.dev, ...id, 'commit', '-q', '-m', 'of somebody else'); git(w.dev, 'push', '-q', 'origin', 'other:temp'); const t = w.t(); git(w.r.repo, 'fetch', '-q', 'origin', 'temp'); git(t.worktree, 'merge', '-q', '--no-edit', git(w.r.repo, 'rev-parse', 'FETCH_HEAD')); };
  const w = await rig(); await w.build(); foreign(w); await w.listed(); await w.rest(); const c = w.card(); assert.ok(!c.choices.includes(MERGE)); assert.match(c.ask.lines.join(' '), /came in from elsewhere: "of somebody else"/); assert.equal(w.merges(), 0);
});
test('a card that did not name a commit sends nothing: JB is asked again', async () => {
  const w = await rig(); const t = await w.build(); const c = w.card(); await w.store.update((st) => { st.door.find((d) => d.id === c.id).ask.of.commits = []; }); await w.press(MERGE); assert.deepEqual([w.merges(), w.ref(t.branch), w.t().land.state], [0, null, 'ask']); assert.notEqual(w.card().id, c.id); assert.deepEqual(w.card().ask.of.commits, [w.tip()]);
});
test('a newer commit between the two writes: the old one does not close the ticket', async () => {
  const w = await rig(); const t = await w.build(); const old = w.tip(); w.between(() => { fs.writeFileSync(path.join(t.worktree, 'late.txt'), 'x\n'); git(t.worktree, 'add', 'late.txt'); git(t.worktree, 'commit', '-q', '-m', 'late'); }); await w.press(MERGE);
  assert.deepEqual([w.ref(t.branch), w.merges(), w.t().kept], [old, 0, 1]); assert.equal(w.card().ask.of.work, w.tip()); await w.press(MERGE); assert.deepEqual([w.t().land.state, w.merges(), w.ref(t.branch)], ['done', 1, w.tip()]);
  // The branch at the address went on: development does not get the older commit either.
  const v = await rig(); const u = await v.build(); v.between(() => { v.theirs('late.txt', 'x\n', u.branch); }); await v.press(MERGE); assert.deepEqual([v.merges(), v.t().kept, v.card().kind], [0, 1, 'merge-held']); assert.match(v.card().ask.why, /has commits that this version does not have/);
});
test('a newer commit in the moment the merge is sent: the merge is on record, and the rest is asked about', async () => {
  const late = (w, t) => { fs.writeFileSync(path.join(t.worktree, 'late.txt'), 'x\n'); git(t.worktree, 'add', 'late.txt'); git(t.worktree, 'commit', '-q', '-m', 'late'); }; const second = (w, fn) => { let n = 0; w.hook.fn = (a) => { if (a[0] === 'push') { n += 1; if (n === 2) { w.hook.fn = null; fn(); } } return null; }; };
  const w = await rig(); const t = await w.build(); const old = w.tip(); second(w, () => late(w, t)); await w.press(MERGE); assert.equal(w.merges(), 1); assert.deepEqual([w.t().merged.tip, w.t().merged.by, w.t().kept, w.card().ask.of.work], [old, 'company', 1, w.tip()]); assert.equal(w.t().releasedAt ?? null, null);
  await w.press(MERGE); assert.deepEqual([w.t().land.state, w.merges(), w.t().merged.tip, w.t().kept], ['done', 2, w.tip(), null]);
});
test('the company merged the first commit, JB the later one by hand: the later one is his', async () => {
  const w = await rig(); const t = await w.build(); let n = 0; w.hook.fn = (a) => { if (a[0] === 'push') { n += 1; if (n === 2) { w.hook.fn = null; fs.writeFileSync(path.join(t.worktree, 'late.txt'), 'x\n'); git(t.worktree, 'add', 'late.txt'); git(t.worktree, 'commit', '-q', '-m', 'late'); } } return null; }; await w.press(MERGE); assert.equal(w.t().merged.by, 'company');
  git(w.dev, 'fetch', '-q', 'origin'); w.byHand(); git(w.r.remote, 'update-ref', '-d', `refs/heads/${t.branch}`); await w.listed(); await w.rest(); assert.deepEqual([w.cards().length, w.t().land.state, w.t().merged.tip, w.t().merged.by], [0, 'done', w.tip(), 'hand']);
});
test('merged by hand while the branch at the address has more: it says so once, and JB ends it', async () => {
  const w = await rig(); const t = await w.build(); w.byHand(); git(w.r.repo, 'push', '-q', 'origin', `${w.tip()}:refs/heads/${t.branch}`); w.theirs('more.txt', 'x\n', t.branch); await w.listed(); await w.rest(); const c = w.card(); assert.equal(c.kind, 'merge-held'); assert.match(c.ask.why, /development does not have/); assert.match(c.question, /It is in development/); assert.deepEqual(c.choices, ['Try again', FINISH]); assert.equal(w.t().kept, 1); assert.equal(w.t().merged.by, 'hand');
  await w.listed(); await w.rest(); assert.equal(w.card().id, c.id, 'no new card for the same thing'); await w.press(FINISH); assert.deepEqual([w.t().land.state, w.t().kept, w.t().merged.by], ['done', null, 'hand']);
});
// The company merged, and the ticket's branch went away at the address in the same moment.
const gone = async () => { const w = await rig(); const t = await w.build(); const hook = path.join(w.r.remote, 'hooks', 'post-receive'); fs.mkdirSync(path.dirname(hook), { recursive: true }); fs.writeFileSync(hook, `#!/bin/sh\nwhile read old new ref; do [ "$ref" = refs/heads/development ] && git update-ref -d refs/heads/${t.branch}; done\nexit 0\n`, { mode: 0o755 }); await w.press(MERGE); fs.rmSync(hook); return { w, t }; };
test('the branch is gone from the address after the merge: JB hears it before the ticket ends', async () => {
  const { w, t } = await gone(); assert.deepEqual([w.merges(), w.ref(t.branch), w.t().merged.by, w.t().kept], [1, null, 'company', 1]); const c = w.card(); assert.equal(c.kind, 'merge-held'); assert.match(c.ask.why, /is not on GitHub any more/); await w.listed(); await w.rest(); assert.equal(w.card().id, c.id);
  await w.press('Try again'); assert.notEqual(w.card().id, c.id); git(w.r.repo, 'push', '-q', 'origin', `${w.tip()}:refs/heads/${t.branch}`); await w.listed(); await w.rest(); assert.deepEqual([w.cards().length, w.t().land.state, w.t().kept, w.merges()], [0, 'done', null, 1]);
  const v = (await gone()).w; await v.press(FINISH); assert.deepEqual([v.t().land.state, v.t().kept, v.merges()], ['done', null, 1]);
  // A newer commit in the folder: "Finish" was about the old one.
  const u = await gone(); fs.writeFileSync(path.join(u.t.worktree, 'late.txt'), 'x\n'); git(u.t.worktree, 'add', 'late.txt'); git(u.t.worktree, 'commit', '-q', '-m', 'late'); await u.w.press(FINISH); assert.deepEqual([u.w.t().kept, u.w.card().ask.of.work], [1, u.w.tip()]);
});
test('JB merged it himself and took the branch away, or never sent it: that is no question', async () => { const w = await rig(); await w.build(); w.byHand(); await w.listed(); await w.rest(); assert.deepEqual([w.cards().length, w.t().land.state, w.t().merged.by], [0, 'done', 'hand']); });
test('`land` is taken out after the merge was confirmed and before the ticket ended: nothing of it is lost', async () => {
  const stopped = async () => { const w = await rig(); const t = await w.build(); let n = 0; w.hook.fn = (a) => { if (a[0] === 'push') n += 1; return n >= 2 && a[0] === 'ls-remote' && w.t().land.written.length >= 2 ? { ok: false, code: 128, out: '', err: 'fatal: gone' } : null; }; await w.press(MERGE); assert.deepEqual([w.t().land.writing, w.t().land.written.length, w.t().kept], [null, 2, 1]); w.cfg.repos[0].land = null; w.hook.fn = null; return { w, t }; };
  const { w } = await stopped(); const tip = w.tip(); await w.again(plays()); w.later(20); await w.rest(); assert.deepEqual([w.t().land.state, w.t().kept, w.t().merged.tip, w.t().merged.by, w.t().merged.commit], ['done', null, tip, 'company', w.ref('development')]);
  const { w: v, t } = await stopped(); const old = v.tip(); fs.writeFileSync(path.join(t.worktree, 'late.txt'), 'x\n'); git(t.worktree, 'add', 'late.txt'); git(t.worktree, 'commit', '-q', '-m', 'late'); await v.again(plays()); v.later(20); await v.rest(); assert.deepEqual([v.t().land ?? null, v.t().merged.tip, v.t().kept, v.t().stage], [null, old, 1, 'built']);
});
test('a check that is clean, and a later turn that stopped: the proof has the words of the check', async () => {
  const dir = (o) => path.join(o.cwd, '.superpowers/company/OE-1'); const w = await rig({ script: plays({ implement: [{ before: (o) => { fs.mkdirSync(path.join(o.cwd, 'src/pages'), { recursive: true }); fs.writeFileSync(path.join(o.cwd, 'src/pages/A.tsx'), 'export const A = 1;\n'); } }], 'double-check': [
    { after: (o) => { const f = path.join(dir(o), 'check-verdict.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), noPictures: 'no browser' })); fs.writeFileSync(path.join(dir(o), 'double-check.json'), JSON.stringify({ result: 'done', summary: 'Found nothing.' })); } },
    { result: 'blocked', question: 'Where from?', noProof: true, after: (o) => { fs.writeFileSync(path.join(dir(o), 'double-check.json'), JSON.stringify({ result: 'blocked', question: 'Where from?', summary: 'It stopped.' })); } }] }) });
  await w.d.queue(target('t1')); await w.rest(); const at = (kind) => open(w.store.get()).find((d) => d.kind === kind); assert.equal(w.t().checked.summary, 'Found nothing.'); await answer(w.store, at('pictures').id, { choice: TAKE_PICTURES }); await w.rest(); const q = at('question'); assert.ok(q);
  await w.d.takeOver('t1'); const shots = path.join(w.t().worktree, '.superpowers/company/OE-1/preview/out/contact'); fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, 'a.png'), 'x'); const s = Date.now() / 1000 + 5; fs.utimesSync(path.join(shots, 'a.png'), s, s); await w.d.giveBack('t1'); await answer(w.store, q.id, { text: 'they are there' }); await w.rest();
  assert.equal(w.t().stage, 'built'); const p = w.parts.proof.proofOf('t1', w.tip()); assert.deepEqual([p.check, p.summary], ['clean', 'Found nothing.']);
});
test('`land` is taken out of the settings: what is on its way is still settled, a card that nobody would read is taken away', async () => {
  const unheard = (w) => { let n = 0; w.hook.fn = (a) => { if (a[0] === 'push') n += 1; return n >= 2 && a[0] === 'ls-remote' ? { ok: false, code: 128, out: '', err: 'fatal: gone' } : null; }; };
  const w = await rig(); await w.build(); unheard(w); await w.press(MERGE); assert.ok(w.t().land.writing); w.cfg.repos[0].land = null; await w.again(plays()); w.hook.fn = null; w.later(20); await w.rest(); assert.deepEqual([w.t().land.state, w.t().kept, w.t().merged.commit, w.merges()], ['done', null, w.ref('development'), 1]);
  const v = await rig(); await v.build(); unheard(v); await v.press(MERGE); await v.d.rework('t1', 'QA says no'); v.cfg.repos[0].land = null; await v.again(plays()); v.hook.fn = null; v.later(20); await v.rest(); assert.deepEqual([v.t().stage, v.t().land ?? null], ['built', null]); assert.deepEqual(v.cards(), []);
  const u = await rig(); await u.build(); const c = u.card(); u.cfg.repos[0].land = null; await u.again(plays()); await u.rest(); assert.deepEqual([u.cards().length, u.t().land ?? null, u.t().stage, u.t().kept], [0, null, 'built', 1]); await assert.rejects(() => answer(u.store, c.id, { choice: MERGE })); assert.equal(u.merges(), 0);
});
test('development was put back while the card is open: the ticket is not finished, it is up for review again', async () => {
  const back = (w) => git(w.r.remote, 'update-ref', 'refs/heads/development', git(w.r.remote, 'rev-parse', 'development^1'));
  for (const how of ['read first', 'pressed first', 'tried again']) {
    const { w } = await gone(); const c = w.card(); back(w); if (how === 'read first') { await w.listed(); await w.rest(); } else await w.press(how === 'pressed first' ? FINISH : 'Try again');
    assert.notEqual(w.card().id, c.id, how); assert.deepEqual([w.card().kind, w.t().merged ?? null, w.t().kept, w.t().stage, w.merges()], ['review', null, 1, 'built', 0], how); await w.press(MERGE); assert.deepEqual([w.t().land.state, w.t().merged.commit, w.merges(), w.ref(w.t().branch)], ['done', w.ref('development'), 1, w.tip()], how);
  }
});
test('"Finish" while the address does not answer: it is remembered, and done when development was read', async () => {
  const { w } = await gone(); w.hook.fn = (a) => (a[0] === 'ls-remote' ? { ok: false, code: 128, out: '', err: 'fatal: gone' } : null); await w.press(FINISH); assert.deepEqual([w.cards().length, w.t().land.state, w.t().kept], [0, 'end', 1]); assert.match(w.t().land.why, /could not be read/);
  w.hook.fn = null; await w.again(plays()); w.later(20); await w.rest(); assert.deepEqual([w.t().land.state, w.t().kept, w.merges()], ['done', null, 1]);
});
test('development was put back right after the merge: one press is one merge, and JB is asked again', async () => {
  const w = await rig(); await w.build(); let pushes = 0; let once = true; w.hook.fn = (a) => { if (a[0] === 'push') pushes += 1; if (once && a[0] === 'ls-remote' && w.t().land.written.length === 2) { once = false; git(w.r.remote, 'update-ref', 'refs/heads/development', git(w.r.remote, 'rev-parse', 'development^1')); } return null; };
  await w.press(MERGE); assert.deepEqual([once, pushes, w.merges(), w.t().kept, w.card().kind], [false, 2, 0, 1, 'review']); await w.press(MERGE); assert.deepEqual([w.t().land.state, w.merges()], ['done', 1]);
});
// JB moves the repository to another address, which has everything the first one has.
const move = (w) => { const next = path.join(w.r.root, 'next.git'); git(w.r.root, 'clone', '-q', '--mirror', w.r.remote, next); git(w.r.repo, 'config', 'remote.origin.url', next); w.cfg.repos[0].land = { ...w.cfg.repos[0].land, url: next }; return next; };
test('another address since the card: nothing there ends the ticket before JB says so', async () => {
  for (const how of ['finish', 'read', 'again', 'review', 'mine']) {
    const merged = !['review', 'mine'].includes(how); const { w } = merged ? await gone() : { w: await rig() }; if (!merged) await w.build(); if (how === 'mine') await w.press(MINE); if (!merged) w.byHand(); const first = how === 'mine' ? null : w.card().id; const next = move(w); w.hook.said.length = 0;
    if (how === 'finish') await w.press(FINISH); else if (how === 'again') await w.press('Try again'); else { await w.listed(); await w.rest(); }
    const c = w.card(); assert.notEqual(c.id, first, how); assert.deepEqual([c.kind, w.t().kept, w.t().land.state], ['merge-held', 1, 'ask'], how); assert.match(c.ask.why, /another address/, how); assert.ok(!w.hook.said.includes('fetch') && !w.hook.said.includes('push'), how);
    await w.listed(); await w.rest(); assert.equal(w.card().id, c.id, `${how}: asked once`); await w.press('Try again'); assert.deepEqual([w.t().land.state, w.t().kept, w.t().merged.by], ['done', null, 'hand'], how); assert.equal(git(next, 'rev-parse', 'development'), w.ref('development'));
  }
});
test('"I merge it myself" at the new address is the end of that question', async () => { const w = await rig(); await w.build(); move(w); await w.listed(); await w.rest(); assert.match(w.card().ask.why, /another address/); await w.press(MINE); await w.listed(); await w.rest(); assert.deepEqual([w.cards().length, w.t().land.state], [0, 'mine']); });
test('sent back, and another address by the time the bots are done: JB is asked about the address first', async () => {
  const w = await rig(); await w.build(); await w.d.pause(true); await w.press(BACK, 'one more thing'); assert.equal(w.t().stage, 'queued'); move(w); await w.again(plays()); await w.d.pause(false); await w.rest(); assert.deepEqual([w.t().stage, w.card().kind], ['built', 'merge-held']); assert.match(w.card().ask.why, /another address/); await w.press('Try again'); assert.equal(w.card().kind, 'review');
});
test('the first address is back while the question is open: the question goes, and what was merged there still counts', async () => {
  const { w } = await gone(); const url = w.r.remote; move(w); await w.listed(); await w.rest(); assert.match(w.card().ask.why, /another address/); git(w.r.repo, 'config', 'remote.origin.url', url); w.cfg.repos[0].land = { ...w.cfg.repos[0].land, url }; await w.listed(); await w.rest(); assert.match(w.card().ask.why, /is not on GitHub any more/); assert.equal(w.t().merged.by, 'company'); await w.press(FINISH); assert.deepEqual([w.t().land.state, w.t().merged.by], ['done', 'company']);
});
test('a commit made while development is being read is not left behind', async () => {
  const late = (w) => { const dir = w.t().worktree; fs.writeFileSync(path.join(dir, 'late.txt'), 'x\n'); git(dir, 'add', 'late.txt'); git(dir, 'commit', '-q', '-m', 'late'); };
  for (const how of ['finish', 'read', 'mine', 'merge']) {
    const { w } = how === 'finish' ? await gone() : { w: await rig() }; if (how !== 'finish') await w.build(); if (how === 'mine') await w.press(MINE); if (['read', 'mine'].includes(how)) w.byHand(); const old = w.tip(); let reads = 0;
    w.hook.fn = (a) => { if (a[0] === 'merge-base' && a[1] === '--is-ancestor' && a[2] === old && a.length === 4 && (how !== 'merge' || w.t().land.written.length === 2)) { reads += 1; if (reads === 1) late(w); } return null; };
    if (how === 'finish') await w.press(FINISH); else if (how === 'merge') await w.press(MERGE); else { await w.listed(); await w.rest(); }
    assert.ok(reads > 0, how); assert.deepEqual([w.t().kept, w.t().stage, w.card().kind, w.card().ask.of.work, w.t().merged.tip], [1, 'built', 'review', w.tip(), old], how); assert.notEqual(w.tip(), old);
  }
});
test('a ticket that waits for his review, or for his own merge, is not put on again', async () => {
  for (const how of ['review', 'mine']) {
    const w = await rig(); await w.build(); if (how === 'mine') await w.press(MINE); const before = structuredClone(w.t()); const cards = w.cards().map((c) => c.id);
    const r = await w.d.queue(target('t1')); assert.equal(r.ok, false, how); assert.match(r.why, /finished/, how); assert.deepEqual([w.t().stage, w.t().land.gen, w.t().land.at, w.cards().map((c) => c.id)], ['built', before.land.gen, before.land.at, cards], how);
  }
});
test('once it is in development, the ticket can be put on again', async () => { const w = await rig(); await w.build(); await w.press(MERGE); await w.rest(); assert.equal(w.t().land.state, 'done'); await w.d.pause(true); assert.deepEqual(await w.d.queue(target('t1')), { ok: true }); assert.equal(w.t().stage, 'queued'); });
