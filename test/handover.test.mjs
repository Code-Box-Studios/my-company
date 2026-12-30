import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { cleanupWorlds, target } from './helpers/world.mjs';
import { body, brief, byHand, handed, MERGE, merged } from './helpers/handover-rig.mjs';
import { git } from './helpers/repo.mjs';
import { find } from '../src/door.mjs';

test.after(cleanupWorlds);
// Everything is out, once, and the team is free.
const complete = (w, more = {}) => {
  assert.deepEqual([w.q()?.state, w.prs().length, w.creates(), w.posts().length, w.status(), w.t().kept, w.held().length], ['done', 1, more.creates ?? 1, more.posts ?? 1, 'ready for qa', null, 0], JSON.stringify([w.q(), w.held().map((c) => [c.question, c.ask?.lines])]));
  assert.deepEqual(w.errors, []);
};

test('a merged ticket gets its pull request, its brief and ready for qa; its team is free and the next ticket starts', async () => {
  const w = await handed(); for (const t of ['t1', 't2', 't3']) await w.build(t); assert.deepEqual(await w.d.queue(target('t4')), { ok: true }); await w.rest(); assert.equal(w.t('t4').stage, 'queued'); const tip = w.tip(); const card = w.cards().find((c) => c.ticket === 't1');
  assert.equal(w.q(), undefined); await w.say(MERGE, null, card); await w.rest(); complete(w); const [p] = w.prs(); assert.deepEqual([p.headRefOid, p.baseRefName, p.headRefName, p.state], [tip, 'main', w.t().branch, 'OPEN']);
  const made = w.fake.calls().find((c) => c.args[1] === 'create'); assert.ok(made.args.includes('@me') && made.args.includes('enhancement') && made.args.includes('OE-1: feat(thing): add the thing')); assert.equal(made.body, body('thing 1'));
  const [c] = w.posts(); assert.equal(c.text, `PR: [office-app#1](${p.url})\n\n${brief('thing of t1 1')}\n\nCC: [@Tess Ter](#user_mention#11)`); const q = w.q(); assert.deepEqual([q.tip, q.follow, q.pr, q.posted.t1.comment, q.moved.map((m) => [m.id, m.from, m.to]), q.left], [tip, false, { number: 1, url: p.url }, c.id, [['t1', 'dev review', 'ready for qa']], []]); assert.ok(q.doneAt && w.t().releasedAt);
  assert.deepEqual(w.t().briefed, [{ tip, task: 't1', comment: c.id }]); assert.equal(w.t('t4').stage, 'built'); const [turn] = w.asked(); assert.deepEqual([w.asked().length, turn.bot.id, turn.resume], [1, 'senior-1', true]); assert.equal(fs.existsSync(path.join(w.stateDir, 'handover', q.id)), false); assert.equal(w.store.get().listener.rows.find((r) => r.id === 't1').status, 'ready for qa');
  await w.list(); await w.list(); complete(w); assert.equal(w.asked().length, 1); assert.deepEqual([w.t('t2').land.state, Object.keys(w.store.get().attempts).length], ['ask', 0]);
});
test('a move is told to the page, which then reads the list again', async () => { const w = await merged(); assert.equal(w.said.filter((x) => x === 'tickets').length, 1); });
test('without `pr` in the settings nothing of this happens, and the status alone frees the team', async () => {
  const w = await merged({ off: true }); assert.deepEqual([w.t().land.state, w.t().kept, w.q(), w.fake.calls().length, w.cu.posted.length], ['done', 1, undefined, 0, 0]); w.cu.tasks.t1.status = 'ready for qa'; await w.list(); assert.equal(w.t().kept, null); await w.list(); assert.equal(w.q(), undefined);
  w.on(); await w.list(); assert.deepEqual([w.q(), w.fake.calls().length], [undefined, 0], 'a ticket that was through before this existed is left alone');
});
test('a ticket that was merged before this existed gets the same', async () => { const w = await merged({ off: true }); assert.equal(w.t().kept, 1); w.on(); await w.rest(); complete(w); });
test('its bots work on the texts while the Development Claude works on a conflict of another ticket', async () => {
  const w = await handed({ solve: true, over: { solve: ['hang'] } }); await w.build('t1'); const t = await w.build('t2'); const file = git(t.worktree, 'show', '--name-only', '--format=', 'HEAD').split('\n').find((n) => n.endsWith('.txt')); const card = w.cards().find((c) => c.ticket === 't1'); w.theirs(file, 'theirs\n'); await w.listed(); await w.say(MERGE, null, card);
  await w.until(() => w.q()?.state === 'done'); assert.equal(w.t('t2').land.state, 'solve'); assert.equal(w.runner.calls.filter((c) => c.step === 'solve' && !c.ended).length, 1, 'its turn was not stopped'); complete(w); await w.land.stop();
});

test('a pull request, a brief or the status that is there already is kept, and only the rest is added', async () => {
  const before = async (fn, tasks) => { const w = await merged({ off: true, ...tasks }); await fn(w); w.on(); await w.rest(); return w; }; const open = (w) => { w.opened(4); };
  const a = await before(open); complete(a, { creates: 0 }); assert.equal(a.q().pr.number, 4); assert.ok(!a.asked()[0].prompt.includes('pr.md`: the description')); assert.match(a.posts()[0].text, /^PR: \[office-app#4\]\(https:\/\/github\.com\/made-up\/office-app\/pull\/4\)/);
  const b = await before((w) => { open(w); w.later(1); w.jb('t1', byHand(4)); }); complete(b, { creates: 0, posts: 0 }); assert.equal(b.asked().length, 0); assert.equal(b.q().posted.t1.comment, b.cu.posted[0].id);
  const c = await before((w) => { w.cu.tasks.t1.status = 'ready for qa'; }); complete(c, { posts: 0 }); assert.deepEqual([c.asked().length, c.q().moved], [1, []]); assert.ok(!c.asked()[0].prompt.includes('brief-t1.md'));
  const d = await before((w) => { open(w); w.later(1); w.jb('t1', byHand(4)); w.cu.tasks.t1.status = 'deployed on qa'; }); assert.deepEqual([d.q().state, d.asked().length, d.status(), d.t().kept], ['done', 0, 'deployed on qa', null]);
});
