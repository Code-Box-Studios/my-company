import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { plays, cleanupWorlds } from './helpers/world.mjs';
import { rig, id, MERGE, BACK, MINE } from './helpers/landing-rig.mjs';
import { git } from './helpers/repo.mjs';
import { whyNot } from '../src/landing.mjs';
import { answer } from '../src/door.mjs';
import { wordsFor } from '../src/words.mjs';

test.after(cleanupWorlds);

test('finish, card, press: the branch and the merge are on the address, and the team is free', async () => {
  const w = await rig(); const t = await w.build(); assert.deepEqual([t.stage, t.kept, t.land.state], ['built', 1, 'ask']); assert.equal(w.ref(t.branch), null); assert.equal(w.merges(), 0); assert.ok(!w.hook.said.includes('push'), 'nothing leaves before the press');
  const c = w.card(); assert.match(c.question, /^OE-1: OK to merge this into development\?$/); assert.deepEqual(c.choices, [MERGE, BACK, MINE]); assert.equal(c.ask.recommended, MERGE); assert.equal(c.blocking, true); assert.deepEqual([c.ask.of.work, c.ask.of.branch, c.ask.of.commits], [w.tip(), t.branch, [w.tip()]]); assert.ok(c.ask.lines.includes('The check found nothing open.') && c.ask.lines.includes('It merges without conflicts.'), c.ask.why);
  await w.press(MERGE); const x = w.t(); assert.deepEqual([x.land.state, x.kept, w.ref(t.branch)], ['done', null, c.ask.of.work]); assert.equal(w.merges(), 1); assert.deepEqual([x.merged.tip, x.merged.commit, x.merged.by], [c.ask.of.work, w.ref('development'), 'company']); assert.ok(x.releasedAt); assert.deepEqual(w.cards(), []); assert.deepEqual(w.errors, []);
  assert.equal(git(w.r.remote, 'log', '-1', '--format=%an %s', 'development'), `Test JB Merge branch '${t.branch}' into development`); assert.deepEqual(wordsFor(w.store.get(), 't1').filter((y) => y.text || y.choice), []); await w.listed(); await w.rest(); assert.equal(w.merges(), 1);
});
test('without `land` in the settings nothing of this happens', async () => { const w = await rig({ repo: { land: undefined } }); const t = await w.build(); assert.equal(t.land, undefined); assert.equal(t.stage, 'built'); assert.deepEqual(w.cards(), []); assert.deepEqual(w.hook.said, []); });

test('development moved and it still merges: no second question; moved into a conflict: a new card', async () => {
  const w = await rig(); await w.build(); const c = w.card(); w.theirs('else.txt', 'x\n'); await w.listed(); await w.rest(); assert.equal(w.card().id, c.id); await w.press(MERGE); assert.equal(w.t().land.state, 'done');
  const v = await rig(); const t = await v.build(); const mine = git(t.worktree, 'show', '--name-only', '--format=', 'HEAD').split('\n').find((n) => n.endsWith('.txt')); const c2 = v.card(); v.theirs(mine, 'theirs\n'); await v.say(MERGE); await v.rest();
  const k = v.card(); assert.notEqual(k.id, c2.id); assert.equal(k.kind, 'conflict'); assert.deepEqual(k.ask.files, [mine]); assert.deepEqual(k.choices, [MINE, BACK]); assert.equal(v.ref(t.branch), null); assert.equal(v.merges(), 0);
  // The same conflict after the next read is the same card. JB solves it by hand: the team is free.
  await v.listed(); await v.rest(); assert.equal(v.card().id, k.id); await v.press(MINE); assert.equal(v.t().land.state, 'mine'); assert.equal(v.t().kept, 1); git(v.dev, 'fetch', '-q', v.r.repo, t.branch); git(v.dev, 'switch', '-q', '-C', 'tmp', 'origin/development'); git(v.dev, ...id, 'merge', '-q', '-s', 'ours', '--no-edit', 'FETCH_HEAD'); git(v.dev, 'push', '-q', 'origin', 'tmp:development'); await v.listed(); await v.rest(); assert.deepEqual([v.t().land.state, v.t().kept, v.t().merged.by, v.t().merged.commit], ['done', null, 'hand', null]);
});

test('a stop at every point: one merge commit, one end, and the record names it', async () => {
  const points = {
    'after the press': (w, stop) => { w.hook.fn = (a) => (a[0] === 'ls-remote' ? stop() : null); },
    'written down and not sent': (w, stop) => { w.hook.fn = (a) => (a[0] === 'push' ? stop() : null); },
    'the branch sent and not heard': (w, stop) => { let sent = false; w.hook.fn = (a) => { if (sent) stop(); if (a[0] === 'push') sent = true; return null; }; },
    'between the two writes': (w, stop) => { w.hook.fn = (a) => (a[0] === 'commit-tree' ? stop() : null); },
    'the merge written down and not sent': (w, stop) => { let n = 0; w.hook.fn = (a) => { if (a[0] === 'push') { n += 1; if (n === 2) stop(); } return null; }; },
    'the merge sent and not heard': (w, stop) => { let n = 0; w.hook.fn = (a) => { if (n === 2) stop(); if (a[0] === 'push') n += 1; return null; }; },
  };
  for (const [name, arm] of Object.entries(points)) { // one by one: a restart in one process makes every known worktree unknown
    const w = await rig(); const t = await w.build(); const tip = w.tip(); await w.say(MERGE); arm(w, () => { throw new Error('the process is gone'); }); w.land.tick(); await w.land.idle(); assert.notEqual(w.t().land.state, 'done', name);
    // Started again; the address is out of reach at first, and nothing is concluded from that.
    w.hook.fn = (a) => (a[0] === 'ls-remote' ? { ok: false, code: 128, out: '', err: 'fatal: no network' } : null); const before = w.t().land.writing; await w.again(plays()); w.later(20); await w.rest(); assert.deepEqual(w.t().land.writing, before, name); assert.equal(w.t().kept, 1, name);
    w.hook.fn = null; w.later(20); await w.rest(); const x = w.t(); assert.deepEqual([x.land.state, x.kept, w.merges(), w.ref(t.branch), x.merged.commit, x.merged.by], ['done', null, 1, tip, w.ref('development'), 'company'], name);
    assert.equal(w.store.get().door.filter((d) => d.kind === 'review').length, 1, `${name}: JB was asked once`);
  }
});
test('the merge is taken, its reading back fails, and the same process goes on: the record still names it', async () => {
  const w = await rig(); await w.build(); await w.say(MERGE); let n = 0; w.hook.fn = (a) => { if (a[0] === 'push') n += 1; return n === 2 && a[0] === 'ls-remote' ? { ok: false, code: 128, out: '', err: 'fatal: gone' } : null; }; await w.rest();
  assert.equal(w.merges(), 1); assert.equal(w.t().land.writing.name, 'development'); assert.match(w.t().land.why, /not known yet/); assert.equal(w.t().kept, 1); w.hook.fn = null; w.later(20); await w.rest(); assert.deepEqual([w.t().land.state, w.t().merged.commit, w.merges()], ['done', w.ref('development'), 1]);
});

test('the branch at the address: behind, on another line, ahead', async () => {
  const w = await rig(); const t = await w.build(); git(w.r.repo, 'push', '-q', 'origin', `${t.base}:refs/heads/${t.branch}`); await w.press(MERGE); assert.deepEqual([w.t().land.state, w.ref(t.branch)], ['done', w.tip()]);
  for (const from of ['main', 'tip']) { const v = await rig(); const u = await v.build(); git(v.r.repo, 'push', '-q', 'origin', `${from === 'main' ? u.base : v.tip()}:refs/heads/${u.branch}`); const theirs = v.theirs('x.txt', 'x\n', u.branch); await v.press(MERGE); assert.equal(v.card().kind, 'merge-held'); assert.match(v.card().ask.why, /has commits that this version does not have/); assert.deepEqual([v.ref(u.branch), v.merges(), v.t().kept], [theirs, 0, 1]); }
});

test('another address, path or origin after the press: nothing is read there, sent there or ended there', async () => {
  const w = await rig(); const t = await w.build(); const land = w.cfg.repos[0].land; const { url } = land; const elsewhere = path.join(w.r.root, 'elsewhere.git'); git(w.r.root, 'clone', '-q', '--bare', w.r.remote, elsewhere); git(w.r.repo, 'push', '-q', elsewhere, `${t.branch}:development`, '--force'); // it even has the commit already
  w.between(() => { land.url = elsewhere; git(w.r.repo, 'config', 'remote.origin.url', elsewhere); }); await w.say(MERGE); await w.rest(); const all = () => [w.ref(t.branch), w.merges(), git(elsewhere, 'for-each-ref', `refs/heads/${t.branch}`), w.t().kept, w.t().stage];
  assert.deepEqual(all(), [w.tip(), 0, '', 1, 'built']); assert.equal(w.card().kind, 'merge-held'); assert.match(w.card().ask.why, /not the one/); w.hook.said.length = 0; await w.listed(); await w.rest(); assert.deepEqual(all(), [w.tip(), 0, '', 1, 'built']); assert.ok(!w.hook.said.some((a) => ['ls-remote', 'fetch', 'push'].includes(a)), w.hook.said.join());
  // Back as it was: he looks, is asked once more, and it goes through.
  land.url = url; git(w.r.repo, 'config', 'remote.origin.url', url); await w.press('Try again'); assert.equal(w.card().kind, 'review'); await w.press(MERGE); assert.equal(w.t().land.state, 'done');
});

test('another address before the first write, where development holds the commit already: the ticket does not end there', async () => {
  const w = await rig(); const t = await w.build(); const elsewhere = path.join(w.r.root, 'elsewhere.git'); git(w.r.root, 'clone', '-q', '--bare', w.r.remote, elsewhere); git(w.r.repo, 'push', '-q', elsewhere, `${t.branch}:development`, '--force'); await w.say(MERGE);
  await w.d.pause(true); w.land.tick(); await w.land.idle(); assert.equal(w.t().land.state, 'go'); w.cfg.repos[0].land.url = elsewhere; git(w.r.repo, 'config', 'remote.origin.url', elsewhere); await w.d.pause(false); await w.rest(); assert.deepEqual([w.t().kept, w.t().merged ?? null, w.card().kind], [1, null, 'merge-held']);
});
test('a push that was not heard, then a talk: the ticket still ends with the merge the company made', async () => {
  const w = await rig(); await w.build(); await w.say(MERGE); let n = 0; w.hook.fn = (a) => { if (a[0] === 'push') n += 1; return n === 2 && a[0] === 'ls-remote' ? { ok: false, code: 128, out: '', err: 'fatal: gone' } : null; }; await w.rest(); await w.d.bringBack('t1'); w.hook.fn = null; w.later(20); await w.rest();
  assert.deepEqual([w.t().stage, w.t().land.state, w.t().merged.by, w.t().merged.commit, w.merges()], ['built', 'done', 'company', w.ref('development'), 1]);
});

test('between the two writes: whatever takes the ticket away stops the second one', async () => {
  const cases = {
    pause: (w) => w.d.pause(true), hold: (w) => w.store.update((st) => { st.tickets.t1.waiting = { hold: 'x', door: 'y' }; }), reassigned: (w) => { w.cu.tasks.t1.assignees = [{ id: 99, username: 'else' }]; }, 'qa failed': (w) => { w.cu.tasks.t1.status = 'qa failed'; }, 'in progress': (w) => { w.cu.tasks.t1.status = 'in progress'; },
    'another list': (w) => { w.cu.tasks.t1.list = { id: 'L2', name: 'other' }; }, 'the list given away': (w) => { w.cfg.repos[0].clickupLists = ['L7']; }, rework: (w) => w.d.rework('t1', 'QA says no'), 'a talk': (w) => w.d.bringBack('t1'), 'a new card': (w) => w.store.update((st) => { st.tickets.t1.land.gen = 'other'; }),
  };
  await Promise.all(Object.entries(cases).map(async ([name, fn]) => {
    const w = await rig(); const t = await w.build(); const tip = w.tip(); w.between(() => fn(w)); await w.say(MERGE); w.land.tick(); await w.land.idle(); assert.deepEqual([w.ref(t.branch), w.merges(), w.t().land?.writing ?? null], [tip, 0, null], name); assert.deepEqual(w.errors, [], name);
    if (['reassigned', 'qa failed', 'in progress', 'another list', 'the list given away'].includes(name)) assert.equal(w.card().kind, 'merge-held', name);
    if (name === 'pause') { await w.d.pause(false); w.later(20); await w.rest(); assert.equal(w.merges(), 1, 'and it goes on by itself'); }
  }));
});

test('Send it back: his words, the same team, a check, and a new card', async () => {
  const w = await rig(); const t = await w.build(); const c = w.card(); await w.press(BACK, 'Make the button blue'); const x = w.t(); assert.deepEqual([x.stage, x.kept, x.land.state], ['built', t.kept, 'ask']); assert.notEqual(w.card().id, c.id); assert.notEqual(w.card().ask.of.work, c.ask.of.work); assert.equal(w.card().ask.of.commits.length, 2); assert.equal(w.merges(), 0);
  const plan = w.runner.calls.filter((y) => y.step === 'plan').at(-1); assert.match(plan.prompt, /JB looked at the finished work and sent it back/); assert.match(plan.prompt, /Make the button blue/); await w.press(MERGE); assert.equal(w.t().land.state, 'done'); assert.equal(w.ref(t.branch), w.tip());
});
test('a talk that changes nothing keeps the card, also after a restart; one that changes the code brings a new one', async () => {
  let touch = false; const w = await rig({ script: plays({ chat: [{}, { after: (o) => { if (touch) fs.writeFileSync(path.join(o.cwd, 'more.txt'), 'x\n'); } }] }) }); await w.build(); const c = w.card(); const talk = async (text) => { await w.store.update((st) => { (st.chat ??= []).push({ id: `m-${text}`, ticket: 't1', to: null, role: 'senior', text, at: Date.now(), state: 'waiting', tries: 0 }); }); await w.d.bringBack('t1'); };
  await talk('why'); await w.rest(); assert.equal(w.t().stage, 'built'); assert.equal(w.card().id, c.id); await w.again(plays({ chat: [{ after: (o) => { if (touch) fs.writeFileSync(path.join(o.cwd, 'more.txt'), 'x\n'); } }] })); await w.rest(); assert.equal(w.card().id, c.id);
  touch = true; await talk('change'); await w.rest(); assert.equal(w.t().stage, 'built'); assert.notEqual(w.card().id, c.id); assert.equal(w.card().ask.of.work, w.tip());
});
test('merged by hand while the card is open, and in the moment of the press', async () => {
  const w = await rig(); await w.build(); w.byHand(); await w.listed(); await w.rest(); assert.deepEqual([w.t().land.state, w.t().merged.by, w.cards().length], ['done', 'hand', 0]);
  const v = await rig(); await v.build(); await v.say(MERGE); v.byHand(); await v.rest(); assert.deepEqual([v.t().land.state, v.t().merged.by, v.merges()], ['done', 'hand', 1]);
});
test('a commit made by hand after the card: the press does not count for it', async () => {
  const w = await rig(); const t = await w.build(); await w.say(MERGE); fs.writeFileSync(path.join(t.worktree, 'late.txt'), 'x\n'); git(t.worktree, 'add', '-A'); git(t.worktree, 'commit', '-q', '-m', 'late'); await w.rest(); assert.equal(w.merges(), 0); assert.equal(w.ref(t.branch), null); assert.equal(w.card().ask.of.work, w.tip()); assert.match(w.card().ask.why, /no proof of a check/); assert.equal(w.card().ask.recommended, null);
});
test('a problem takes the merge away from the card', async () => {
  const w = await rig(); const t = await w.build(); fs.writeFileSync(path.join(t.worktree, 'x.pem'), 'x\n'); git(t.worktree, 'add', '-f', 'x.pem'); git(t.worktree, 'commit', '-q', '-m', 'oops'); await w.listed(); await w.rest(); const c = w.card(); assert.deepEqual(c.choices, [BACK, MINE]); assert.match(c.ask.lines[0], /x\.pem/); await assert.rejects(() => answer(w.store, c.id, { choice: MERGE }));
});
test('ClickUp says ready for qa and nothing is merged: nobody is freed', async () => { const w = await rig(); await w.build(); const { listenOnce } = await import('../src/listener.mjs'); w.cu.tasks.t1.status = 'ready for qa'; await listenOnce({ store: w.store, clickup: w.clickup, dispatcher: w.d, cfg: w.cfg }); await w.rest(); assert.equal(w.t().kept, 1); await w.press(MERGE); assert.equal(w.t().kept, null); });
test('the server refuses, and development keeps moving', async () => {
  const w = await rig(); const t = await w.build(); const hookFile = path.join(w.r.remote, 'hooks', 'pre-receive'); fs.writeFileSync(hookFile, '#!/bin/sh\necho "closed until Monday" >&2\nexit 1\n', { mode: 0o755 }); await w.press(MERGE); assert.match(w.card().ask.why, /closed until Monday/); assert.equal(w.ref(t.branch), null); fs.rmSync(hookFile);
  await w.press('Try again'); let n = 0; w.hook.fn = (a) => { if (a[0] === 'commit-tree') { n += 1; w.theirs(`m${n}.txt`, 'x\n'); } return null; }; await w.press(MERGE); assert.equal(n, 3); assert.match(w.card().ask.why, /moved 3 times/); assert.equal(w.merges(), 0); w.hook.fn = null; await w.press('Try again'); await w.press(MERGE); assert.equal(w.merges(), 1);
});
test('two finished tickets: two merges, one after the other', async () => { const w = await rig(); await w.build('t1'); await w.build('t2'); for (const c of w.cards()) await w.say(MERGE, null, c); await w.rest(); assert.deepEqual([w.t('t1').land.state, w.t('t2').land.state, w.merges()], ['done', 'done', 2]); });
test('a ticket that was finished before the company could merge is asked about, a released one is not', async () => {
  const w = await rig(); await w.build('t1'); await w.build('t2'); await w.store.update((st) => { for (const k of ['t1', 't2']) { st.tickets[k].land = null; for (const d of st.door) if (d.ticket === k) d.answer = { gone: 'x', at: 1 }; } st.tickets.t2.kept = null; }); await w.again(plays()); await w.rest(); assert.equal(w.card().ticket, 't1'); assert.equal(w.t('t2').land, null);
});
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
test('merged by hand while the branch at the address has more: it says so once, and JB ends it', async () => {
  const w = await rig(); const t = await w.build(); w.byHand(); git(w.r.repo, 'push', '-q', 'origin', `${w.tip()}:refs/heads/${t.branch}`); w.theirs('more.txt', 'x\n', t.branch); await w.listed(); await w.rest(); const c = w.card(); assert.equal(c.kind, 'merge-held'); assert.match(c.ask.why, /development does not have/); assert.equal(w.t().kept, 1); assert.equal(w.t().merged.by, 'hand');
  await w.listed(); await w.rest(); assert.equal(w.card().id, c.id, 'no new card for the same thing'); await w.press(MINE); await w.listed(); await w.rest(); assert.deepEqual([w.t().land.state, w.t().kept], ['done', null]);
});
test('`land` is taken out of the settings: what is on its way is still settled, a card that nobody would read is taken away', async () => {
  const unheard = (w) => { let n = 0; w.hook.fn = (a) => { if (a[0] === 'push') n += 1; return n >= 2 && a[0] === 'ls-remote' ? { ok: false, code: 128, out: '', err: 'fatal: gone' } : null; }; };
  const w = await rig(); await w.build(); unheard(w); await w.press(MERGE); assert.ok(w.t().land.writing); w.cfg.repos[0].land = null; await w.again(plays()); w.hook.fn = null; w.later(20); await w.rest(); assert.deepEqual([w.t().land.state, w.t().kept, w.t().merged.commit, w.merges()], ['done', null, w.ref('development'), 1]);
  const v = await rig(); await v.build(); unheard(v); await v.press(MERGE); await v.d.rework('t1', 'QA says no'); v.cfg.repos[0].land = null; await v.again(plays()); v.hook.fn = null; v.later(20); await v.rest(); assert.deepEqual([v.t().stage, v.t().land ?? null], ['built', null]); assert.deepEqual(v.cards(), []);
  const u = await rig(); await u.build(); const c = u.card(); u.cfg.repos[0].land = null; await u.again(plays()); await u.rest(); assert.deepEqual([u.cards().length, u.t().land ?? null, u.t().stage, u.t().kept], [0, null, 'built', 1]); await assert.rejects(() => answer(u.store, c.id, { choice: MERGE })); assert.equal(u.merges(), 0);
});
test('rework and a queue wait while something may be on its way', async () => {
  const w = await rig(); await w.build(); await w.say(MERGE); let n = 0; w.hook.fn = (a) => { if (a[0] === 'push') n += 1; return n === 2 && a[0] === 'ls-remote' ? { ok: false, code: 128, out: '', err: 'fatal: gone' } : null; }; await w.rest(); assert.ok(w.t().land.writing); await w.d.rework('t1', 'QA says no'); await w.rest(); assert.deepEqual([w.t().stage, w.t().team], ['queued', null]); assert.ok(w.t().land.writing);
  w.hook.fn = null; w.later(20); await w.rest(); assert.equal(w.t().stage, 'built'); assert.equal(w.card().ask.of.work, w.tip()); assert.equal(w.merges(), 1); await w.press(MERGE); assert.equal(w.merges(), 2); assert.equal(w.t().merged.commit, w.ref('development'));
});
test('why a ticket may not be merged now', () => { const repo = { name: 'r', clickupLists: ['L1'] }; const t = { assignees: [{ id: 7 }], listId: 'L1', status: 'Dev Review' }; const me = { id: 7 }; assert.equal(whyNot(t, me, repo), null); assert.equal(whyNot({ ...t, status: 'ready for qa' }, me, repo), null); for (const status of ['in progress', 'qa failed', 'paused', 'done', 'approved', '']) assert.ok(whyNot({ ...t, status }, me, repo), status); assert.ok(whyNot({ ...t, assignees: [] }, me, repo)); assert.ok(whyNot({ ...t, listId: 'L2' }, me, repo)); assert.ok(whyNot(t, null, repo)); });
