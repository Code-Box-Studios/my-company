import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { git } from './helpers/repo.mjs';
import { open, answer } from '../src/door.mjs';
import { say, interrupt, takeOver, giveBack, conversation } from '../src/chat.mjs';
import { world, plays, target, cleanupWorlds } from './helpers/world.mjs';

test.after(cleanupWorlds);

const msg = (w, i = -1) => w.store.get().chat.at(i);
const chats = (w) => w.runner.calls.filter((c) => c.step === 'chat');
const said = { kind: 'say', text: 'on it' };
// A ticket whose team is held and has no turn running: its work is done and the move to dev review waits for the ClickUp slot.
async function parked(over = {}) {
  const w = await world({ script: plays({ 'double-check': [{ after: async () => { w.slot = await w.admission.admit({ kind: 'clickup' }); } }], ...over }) });
  await w.go(); assert.equal(w.t().stage, 'finish'); assert.equal(w.t().turn, null);
  return w;
}

test('an idle bot starts a turn with the message', async () => {
  const w = await world({ script: () => ({ hang: true }) }); const r = await say(w.d, w.store, { bot: 'senior-1', text: 'Use the old table.' });
  assert.equal(r.how, 'started'); assert.match(w.runner.calls.at(-1).prompt, /Use the old table\./); assert.equal(msg(w).state, 'sent'); assert.equal(msg(w).to, 'senior-1'); w.runner.finish(); await w.drain(); assert.equal(msg(w).state, 'acked'); assert.equal(w.runner.calls.length, 1);
});
test('a bot with no ticket answers from its seat, on its own conversation', async () => {
  const w = await world(); await say(w.d, w.store, { bot: 'junior-3', text: 'hi' }); const first = w.runner.calls.at(-1);
  assert.equal(first.cwd, path.join(w.stateDir, 'seats', 'junior-3')); assert.equal(first.kind, 'worker'); assert.equal(first.resume, false); assert.ok(fs.existsSync(path.join(first.cwd, '.git'))); assert.equal(first.ctx.worktree, first.cwd);
  await w.drain(); await say(w.d, w.store, { bot: 'junior-3', text: 'again' }); const second = w.runner.calls.at(-1); assert.equal(second.resume, true); assert.equal(second.sessionId, first.sessionId); assert.ok(!second.prompt.includes('hi\n'));
});
test('a seat chat is recorded as an attempt with its messages, and the record goes when it ends', async () => {
  const w = await world({ script: () => ({ hang: true }) }); await say(w.d, w.store, { bot: 'junior-3', text: 'hi' }); const a = Object.values(w.store.get().attempts)[0];
  assert.deepEqual([a.kind, a.bot, a.ticket, a.messages.length], ['chat', 'junior-3', null, 1]); w.runner.finish(); await w.drain(); assert.deepEqual(w.store.get().attempts, {}); assert.equal(msg(w).state, 'acked');
});
test('a TA/QA at its seat runs as a TA/QA', async () => { const w = await world(); await say(w.d, w.store, { bot: 'taqa-2', text: 'hi' }); assert.equal(w.runner.calls.at(-1).kind, 'taqa'); assert.equal(w.runner.calls.at(-1).sessionId, null); });
// The Development and the QA Claude are bots like the others: JB writes to them and sets their model. They are on
// no team, so they are never given a ticket; the work of their branch starts in a later phase.
test('the Development and the QA Claude can be written to at their seats, whatever their phase', async () => {
  for (const [bot, kind] of [['dev-branch', 'worker'], ['qa-branch', 'worker']]) {
    const w = await world(); const r = await say(w.d, w.store, { bot, text: 'Are you there?' }); assert.equal(r.how, 'started', bot);
    const call = w.runner.calls.at(-1); assert.equal(call.bot.id, bot); assert.equal(call.kind, kind); assert.equal(call.step, 'chat'); assert.equal(call.ticket, null); assert.ok(call.prompt.includes('Are you there?'));
    assert.ok(call.cwd.endsWith(`/seats/${bot}`), 'it runs in its own empty seat folder, not in a project');
  }
});
test('a reserved bot still takes no ticket', async () => {
  const w = await world(); await w.d.queue(target('t1')); await w.drain();
  for (const bot of ['dev-branch', 'qa-branch']) await assert.rejects(say(w.d, w.store, { bot, ticket: 't1', text: 'x' }), /does not work on tickets/);
  await assert.rejects(say(w.d, w.store, { bot: 'pr-checker', ticket: 't1', text: 'x' }), /phase 4/);
});
test('chat to nobody, or to the PR checker before its phase, is refused, and nothing is kept', async () => {
  const w = await world(); await assert.rejects(say(w.d, w.store, { bot: 'pr-checker', text: 'x' }), /phase 4/);
  await assert.rejects(say(w.d, w.store, { bot: 'nobody', text: 'x' }), /no bot/); await assert.rejects(say(w.d, w.store, { text: 'x' }), /a bot or a ticket/); assert.deepEqual(w.store.get().chat ?? [], []); assert.equal(w.runner.calls.length, 0);
});
test('an empty or huge message is refused', async () => { const w = await world(); await assert.rejects(say(w.d, w.store, { bot: 'senior-1', text: '   ' }), /some text/); await assert.rejects(say(w.d, w.store, { bot: 'senior-1', text: 'x'.repeat(20001) }), /at most/); await assert.rejects(say(w.d, w.store, { bot: 'senior-1' }), /some text/); });
test('a message about a ticket the company does not have, or dropped, is refused', async () => {
  const w = await world({ script: plays({ plan: ['nothing', 'nothing'] }) }); await assert.rejects(say(w.d, w.store, { ticket: 'nope', text: 'x' }), /does not have that ticket/);
  await w.go(); await answer(w.store, w.t().waiting.door, { choice: 'Drop it' }); await w.drain(); await assert.rejects(say(w.d, w.store, { ticket: 't1', text: 'x' }), /dropped/); await assert.rejects(say(w.d, w.store, { ticket: 't1', bot: 'listener', text: 'x' }), /dropped|does not work on tickets/);
});

test('a working Claude bot takes it now, and it is answered when the bot goes on after it', async () => {
  const w = await world({ script: plays({ plan: [{ hang: true, afterHang: [said] }] }) }); await w.go();
  const r = await say(w.d, w.store, { bot: 'senior-1', text: 'Keep it small.' }); assert.equal(r.how, 'now'); assert.equal(msg(w).state, 'sent'); assert.equal(msg(w).ticket, 't1');
  const turn = w.runner.calls[0]; assert.equal(turn.sent.length, 1); assert.match(turn.sent[0], /JB wrote to you while you work/); assert.match(turn.sent[0], /Keep it small\./); assert.equal(w.runner.calls.length, 1);
  w.runner.finish(); await w.drain(); assert.equal(msg(w).state, 'acked'); assert.equal(chats(w).length, 0); assert.equal(w.t().stage, 'built');
});
test('a message the bot never got to in that turn is delivered again', async () => {
  const w = await world({ script: plays({ plan: ['hang'] }) }); await w.go(); assert.equal((await say(w.d, w.store, { bot: 'senior-1', text: 'Too late.' })).how, 'now');
  w.runner.finish(); await w.drain(); assert.equal(chats(w).length, 1); assert.match(chats(w)[0].prompt, /Too late\./); assert.equal(msg(w).state, 'acked'); assert.equal(msg(w).tries, 1);
});
test('a working Codex bot gets its messages when the turn ends, in order', async () => {
  const w = await world({ script: plays({ 'review-plan': ['hang'] }) }); await w.go(); assert.equal(w.t().turn.bot, 'taqa-1');
  const a = await say(w.d, w.store, { bot: 'taqa-1', text: 'MSG-ALPHA' }); const b = await say(w.d, w.store, { bot: 'taqa-1', text: 'MSG-BRAVO' }); assert.deepEqual([a.how, b.how], ['queued', 'queued']); assert.match(a.why, /taqa-1 is working/); assert.equal(w.runner.calls.length, 2);
  w.runner.finish(); await w.drain(); const p = chats(w)[0].prompt; assert.ok(p.indexOf('MSG-ALPHA') > 0 && p.indexOf('MSG-ALPHA') < p.indexOf('MSG-BRAVO')); assert.equal(chats(w)[0].bot.id, 'taqa-1'); assert.equal(chats(w)[0].resume, true);
  await w.drain(); assert.ok(w.store.get().chat.every((m) => m.state === 'acked')); assert.equal(chats(w).length, 1); assert.equal(w.t().stage, 'built');
});
test('a message to one bot of a team waits while another bot of it works, and says so', async () => {
  const w = await world({ script: plays({ implement: ['hang'] }) }); await w.go(); const r = await say(w.d, w.store, { bot: 'senior-1', text: 'Status?' });
  assert.equal(r.how, 'queued'); assert.match(r.why, /junior-1 is working on OE-1/); w.runner.finish(); await w.drain(); assert.equal(chats(w)[0].bot.id, 'senior-1'); assert.equal(msg(w).state, 'acked');
  const order = w.runner.calls.map((c) => c.step); assert.ok(order.indexOf('chat') === order.indexOf('implement') + 1, 'the chat comes before the next step');
});
test('a bot that holds a ticket and has no turn running answers in the ticket\'s worktree', async () => {
  const w = await parked(); const r = await say(w.d, w.store, { bot: 'junior-1', text: 'What did you change?' }); const c = chats(w)[0];
  assert.equal(r.how, 'started'); assert.equal(c.cwd, w.t().worktree); assert.equal(c.bot.id, 'junior-1'); assert.equal(c.resume, true); assert.equal(c.sessionId, w.t().sessions.junior.id); assert.match(c.prompt, /What did you change\?/); assert.equal(msg(w).ticket, 't1');
  w.slot.release(); await w.drain(); assert.equal(w.t().stage, 'built'); assert.equal(msg(w).state, 'acked');
});
test('a message about a ticket goes to that role on the team that holds it', async () => {
  const w = await parked(); await say(w.d, w.store, { ticket: 't1', bot: 'junior-2', text: 'x' }); assert.equal(chats(w)[0].bot.id, 'junior-1'); assert.equal(msg(w).to, 'junior-1');
  await w.drain(); await say(w.d, w.store, { ticket: 't1', text: 'y' }); assert.equal(chats(w)[1].bot.id, 'senior-1'); w.slot.release(); await w.drain();
});

test('a chat turn that fails keeps the message and tries again', async () => {
  const w = await world({ script: plays({ chat: [{ ok: false }] }) }); await say(w.d, w.store, { bot: 'junior-3', text: 'hi' }); await w.runner.settled(); await w.d.idle();
  assert.deepEqual([msg(w).state, msg(w).tries], ['waiting', 1]); assert.equal(open(w.store.get()).length, 0); await w.drain(); assert.deepEqual([msg(w).state, msg(w).tries], ['acked', 2]); assert.equal(chats(w).length, 2);
});
test('a chat turn that could not start keeps the message', async () => {
  const w = await world({ script: plays({ chat: [{ throw: 'no such program' }] }) }); const r = await say(w.d, w.store, { bot: 'junior-3', text: 'hi' });
  assert.equal(r.how, 'queued'); assert.match(r.why, /no such program/); assert.deepEqual([msg(w).state, msg(w).tries, msg(w).attempt], ['waiting', 1, null]); assert.deepEqual(w.store.get().attempts, {}); await w.drain(); assert.equal(msg(w).state, 'acked');
});
test('a message that fails twice goes to the door with its text, and does not block', async () => {
  const w = await world({ script: plays({ chat: [{ ok: false }, { ok: false }] }) }); await say(w.d, w.store, { bot: 'junior-3', text: 'Read the README first.' }); await w.drain();
  const item = open(w.store.get())[0]; assert.equal(msg(w).state, 'failed'); assert.equal(item.blocking, false); assert.match(item.question, /Read the README first\./); assert.equal(item.bot, 'junior-3'); assert.equal(chats(w).length, 2);
  await w.drain(); assert.equal(chats(w).length, 2); // it is not tried a third time
});
test('two messages that fail are two items at the door', async () => {
  const w = await world({ script: () => ({ ok: false }) }); await say(w.d, w.store, { bot: 'junior-3', text: 'one' }); await w.drain(); await say(w.d, w.store, { bot: 'junior-3', text: 'two' }); await w.drain();
  assert.equal(open(w.store.get()).length, 2);
});
test('a ticket chat that fails does not count against the ticket\'s step', async () => {
  const w = await parked({ chat: [{ ok: false }, { ok: false }] }); await say(w.d, w.store, { bot: 'senior-1', text: 'x' }); await w.drain();
  assert.equal(msg(w).state, 'failed'); assert.equal(w.t().failures, 0); assert.equal(w.t().waiting, null); assert.equal(open(w.store.get()).filter((d) => d.blocking).length, 0); w.slot.release(); await w.drain(); assert.equal(w.t().stage, 'built');
});
test('chat waits when the PC has no room and says why', async () => {
  const w = await world(); w.pc.availGb = 3; const r = await say(w.d, w.store, { bot: 'junior-3', text: 'hi' }); assert.equal(r.how, 'queued'); assert.match(r.why, /3 GB/); assert.deepEqual([msg(w).state, msg(w).tries], ['waiting', 0]); assert.equal(w.runner.calls.length, 0);
  w.pc.availGb = 20; await w.drain(); assert.equal(msg(w).state, 'acked');
  const v = await parked(); v.pc.availGb = 3; const q = await say(v.d, v.store, { bot: 'senior-1', text: 'hi' }); assert.equal(q.how, 'queued'); assert.match(q.why, /GB of memory free/); v.pc.availGb = 20; await v.step(); assert.equal(chats(v).length, 1); v.slot.release(); await v.drain();
});
test('chat and a tick at once start one process for the bot', async () => {
  const w = await world({ script: () => ({ hang: true }) }); await Promise.all([say(w.d, w.store, { bot: 'junior-3', text: 'hi' }), w.d.tick(), w.d.tick()]); assert.equal(w.runner.calls.length, 1);
  const v = await parked({ chat: ['hang'] }); const before = v.runner.calls.length; await Promise.all([say(v.d, v.store, { bot: 'senior-1', text: 'hi' }), v.d.tick(), v.d.tick()]); assert.equal(v.runner.calls.length, before + 1);
});
test('chat while paused is kept and delivered on resume', async () => {
  const w = await world(); await w.d.pause(true); const r = await say(w.d, w.store, { bot: 'junior-3', text: 'hi' }); assert.equal(r.how, 'queued'); assert.match(r.why, /paused/); assert.equal(w.runner.calls.length, 0);
  await w.d.pause(false); await w.step(); assert.equal(w.runner.calls.length, 1);
});
test('a second message while the first is being answered at the seat goes into that turn or waits for it', async () => {
  const w = await world({ script: () => ({ hang: true, afterHang: [said] }) }); await say(w.d, w.store, { bot: 'junior-3', text: 'one' }); const r = await say(w.d, w.store, { bot: 'junior-3', text: 'two' }); assert.equal(r.how, 'now');
  const t = await say(w.d, w.store, { bot: 'taqa-3', text: 'one' }); const u = await say(w.d, w.store, { bot: 'taqa-3', text: 'two' }); assert.deepEqual([t.how, u.how], ['started', 'queued']); assert.equal(w.runner.calls.length, 2);
});

test('a message about a built ticket brings it back before the queue, and its Senior answers on the ticket\'s conversation', async () => {
  const w = await world(); await w.go(); const session = w.t().sessions.senior.id; const first = w.runner.calls.length; await w.d.queue(target('t2'));
  const r = await say(w.d, w.store, { ticket: 't1', text: 'Rename the button.' }); assert.equal(r.how, 'started'); assert.equal(w.t('t1').team, 1); assert.equal(w.t('t2').team, 2);
  const c = w.runner.calls.slice(first).find((x) => x.ticket === 't1'); assert.deepEqual([c.step, c.bot.id, c.resume, c.sessionId], ['chat', 'senior-1', true, session]); assert.match(c.prompt, /Rename the button\./);
});
test('a chat that changed nothing leaves a built ticket built, and its team is free again', async () => {
  const w = await world(); await w.go(); const moves = w.moves().length; const reads = w.cu.reads.length; await say(w.d, w.store, { ticket: 't1', text: 'Why this approach?' }); await w.drain();
  assert.equal(w.t().stage, 'built'); assert.equal(w.t().team, null); assert.equal(w.t().returning, null); assert.equal(msg(w).state, 'acked'); assert.equal(w.moves().length, moves); assert.equal(w.cu.reads.length, reads); assert.equal(chats(w).length, 1);
});
test('the ticket is placed again after a chat that changed the code', async () => {
  const edits = (o) => { fs.writeFileSync(path.join(o.cwd, 'renamed.txt'), 'x\n'); };
  const w = await world({ script: plays({ chat: [{ after: edits }], 'review-code': [undefined, 'hang'] }) }); await w.go(); const head = git(w.t().worktree, 'rev-parse', 'HEAD');
  await say(w.d, w.store, { ticket: 't1', text: 'Rename the button.' }); await w.drain();
  assert.equal(w.t().step, 'review-code'); assert.equal(w.t().stage, 'steps'); assert.notEqual(git(w.t().worktree, 'rev-parse', 'HEAD'), head); assert.equal(git(w.t().worktree, 'status', '--porcelain'), ''); assert.match(git(w.t().worktree, 'log', '--format=%s', '-1'), /in a chat with JB/); assert.equal(w.t().team, 1);
});
test('a chat that rewrote the plan sends the plan to review again', async () => {
  const rewrites = (o) => { fs.writeFileSync(path.join(o.cwd, '.superpowers', 'company', 'OE-1', 'plan.md'), '# another plan\n'); };
  const w = await parked({ chat: [{ after: rewrites }], 'review-plan': [undefined, 'hang'] }); await say(w.d, w.store, { bot: 'senior-1', text: 'Use the old table.' }); await w.drain(); assert.equal(w.t().step, 'review-plan'); assert.equal(w.t().stage, 'steps'); w.slot.release();
});
test('a chat that changed nothing leaves a ticket at the step it was at', async () => {
  const w = await world({ script: plays({ 'review-code': [{ verdict: 'corrections' }, { verdict: 'corrections' }], takeover: ['hang'] }) }); await w.go(); assert.equal(w.t().step, 'takeover');
  w.runner.onSpawn(() => {}); await interruptAndSay(w, 'senior-1', 'How far are you?'); assert.equal(chats(w).length, 1); await w.step(); assert.equal(w.t().step, 'takeover'); assert.equal(w.runner.calls.at(-1).step, 'takeover');
});
async function interruptAndSay(w, botId, text) { await say(w.d, w.store, { bot: botId, text }); await interrupt(w.d, w.store, botId); }

test('interrupt stops the turn and delivers at once, and the step runs again after', async () => {
  const w = await world({ script: plays({ 'review-plan': ['hang', 'hang'] }) }); await w.go(); const q = await say(w.d, w.store, { bot: 'taqa-1', text: 'Stop, check the table first.' }); assert.equal(q.how, 'queued');
  const r = await interrupt(w.d, w.store, 'taqa-1'); assert.equal(r.ok, true); assert.equal(w.runner.calls[1].ended, true); assert.match(chats(w)[0].prompt, /check the table first/); assert.equal(w.t().failures, 0);
  await w.drain(); assert.deepEqual(w.runner.calls.map((c) => c.step), ['plan', 'review-plan', 'chat', 'review-plan']); assert.equal(msg(w).state, 'acked'); assert.equal((await interrupt(w.d, w.store, 'junior-2')).ok, false);
});
test('a message written into a turn that is then interrupted is delivered again', async () => {
  const w = await world({ script: plays({ plan: ['hang', 'hang'] }) }); await w.go(); assert.equal((await say(w.d, w.store, { bot: 'senior-1', text: 'Now.' })).how, 'now'); await interrupt(w.d, w.store, 'senior-1');
  assert.match(chats(w)[0].prompt, /Now\./); assert.equal(msg(w).tries, 1); await w.drain(); assert.equal(msg(w).state, 'acked');
});
test('a chat cut off by a restart is delivered again, and that was no try', async () => {
  const w = await parked({ chat: ['hang'] }); await say(w.d, w.store, { bot: 'senior-1', text: 'hi' }); assert.equal(msg(w).state, 'sent');
  await w.restart(plays()); assert.deepEqual([msg(w).state, msg(w).tries, msg(w).attempt], ['waiting', 0, null]); await w.drain(); assert.equal(msg(w).state, 'acked'); assert.equal(w.t().stage, 'built');
});
test('a message to a bot that waits at the door with a question is its answer', async () => {
  const w = await world({ script: plays({ plan: [{ result: 'blocked', question: 'Blue or green?', noProof: true }] }) }); await w.go(); const item = open(w.store.get())[0];
  const r = await say(w.d, w.store, { bot: 'senior-1', text: 'Blue.' }); assert.equal(r.how, 'answered'); assert.equal(r.door, item.id); assert.equal(open(w.store.get()).length, 0); assert.deepEqual([msg(w).state, msg(w).ticket], ['acked', 't1']);
  await w.drain(); assert.ok(w.runner.calls[1].prompt.includes('Blue.')); assert.equal(w.runner.calls[1].step, 'plan'); assert.equal(w.t().stage, 'built'); assert.equal(chats(w).length, 0);
});
test('a message for a ticket that waits at the door for another reason waits, and says so', async () => {
  const w = await world({ script: plays({ plan: ['nothing', 'nothing'] }) }); await w.go(); const r = await say(w.d, w.store, { bot: 'senior-1', text: 'What went wrong?' });
  assert.equal(r.how, 'queued'); assert.match(r.why, /waits for you at the door/); await answer(w.store, w.t().waiting.door, { choice: 'Try again' }); await w.drain(); assert.equal(msg(w).state, 'acked'); assert.equal(w.t().stage, 'built');
});
test('messages of a ticket JB drops are not left waiting', async () => {
  const w = await world({ script: plays({ plan: ['nothing', 'nothing'] }) }); await w.go(); await say(w.d, w.store, { ticket: 't1', text: 'x' }); await answer(w.store, w.t().waiting.door, { choice: 'Drop it' }); await w.drain();
  assert.equal(msg(w).state, 'failed'); assert.equal(w.runner.calls.length, 2);
});

test('take over gives the command for the bot that is working, and nothing runs while JB has the ticket', async () => {
  const w = await world({ script: plays({ implement: ['hang'] }) }); await w.go(); const wt = w.t().worktree; const before = w.runner.calls.length;
  const r = await takeOver(w.d, w.store, 't1'); assert.equal(r.command, `cd ${wt} && claude --resume ${w.t().sessions.junior.id}`); assert.equal(r.bot, 'junior-1'); assert.equal(w.runner.alive('t1'), 0); assert.deepEqual(w.t().waiting, { jb: true }); assert.equal(w.t().team, 1);
  await w.drain(); assert.equal(w.runner.calls.length, before); assert.deepEqual(w.store.get().attempts, {}); assert.equal(w.t().failures, 0);
  const q = await say(w.d, w.store, { bot: 'junior-1', text: 'x' }); assert.equal(q.how, 'queued'); assert.match(q.why, /taken the ticket over/); assert.equal(w.runner.calls.length, before);
  assert.match((await takeOver(w.d, w.store, 't1', 'senior-1')).command, new RegExp(`claude --resume ${w.t().sessions.senior.id}$`));
});
test('take over of a TA/QA names the company\'s Codex home', async () => {
  const w = await world({ script: plays({ 'double-check': ['hang'] }) }); await w.go(); const r = await takeOver(w.d, w.store, 't1');
  assert.equal(r.command, `cd ${w.t().worktree} && CODEX_HOME=${path.join(w.stateDir, 'codex-home')} codex resume ${w.t().sessions.taqa.id}`);
});
test('take over is refused for a ticket no team works on, a bot of another team, and a ticket on hold', async () => {
  const w = await world({ script: plays({ plan: ['hang'] }) }); await assert.rejects(takeOver(w.d, w.store, 'nope'), /no team/); await w.go(); await assert.rejects(takeOver(w.d, w.store, 't1', 'junior-2'), /not on the team/); assert.equal(w.runner.alive('t1'), 1);
  await w.d.hold('t1', { kind: 'taken-away', question: 'q', choices: ['Carry on with it'] }); await assert.rejects(takeOver(w.d, w.store, 't1'), /on hold/); await assert.rejects(giveBack(w.d, w.store, 't1'), /not taken/);
});
test('give back sees a commit made by hand', async () => {
  const w = await world({ script: plays({ 'double-check': ['hang'], 'review-code': [undefined, 'hang'] }) }); await w.go(); assert.ok(w.t().attempts.review); await takeOver(w.d, w.store, 't1'); const wt = w.t().worktree;
  fs.writeFileSync(path.join(wt, 'by-hand.txt'), 'jb\n'); git(wt, 'add', 'by-hand.txt'); git(wt, 'commit', '-q', '-m', 'fix: by hand');
  const r = await giveBack(w.d, w.store, 't1'); assert.equal(r.step, 'review-code'); assert.equal(w.t().waiting, null); await w.step(); assert.equal(w.runner.calls.at(-1).step, 'review-code');
});
test('give back commits what JB left uncommitted, and a ticket he did not touch goes on where it was', async () => {
  const w = await world({ script: plays({ 'double-check': ['hang', 'hang'], 'review-code': [undefined, 'hang'] }) }); await w.go(); await takeOver(w.d, w.store, 't1'); assert.equal((await giveBack(w.d, w.store, 't1')).step, 'double-check'); await w.step(); assert.equal(w.runner.calls.at(-1).step, 'double-check');
  await takeOver(w.d, w.store, 't1'); fs.writeFileSync(path.join(w.t().worktree, 'loose.txt'), 'jb\n'); assert.equal((await giveBack(w.d, w.store, 't1')).step, 'review-code'); assert.equal(git(w.t().worktree, 'status', '--porcelain'), ''); assert.match(git(w.t().worktree, 'log', '--format=%s', '-1'), /by hand on OE-1/);
});
test('the messages JB wrote while he had the ticket are delivered when he gives it back', async () => {
  const w = await world({ script: plays({ implement: ['hang'] }) }); await w.go(); await takeOver(w.d, w.store, 't1'); await say(w.d, w.store, { bot: 'junior-1', text: 'I fixed the import.' }); await giveBack(w.d, w.store, 't1'); await w.drain();
  assert.match(chats(w)[0].prompt, /I fixed the import\./); assert.equal(msg(w).state, 'acked'); assert.equal(w.t().stage, 'built');
});
test('the conversation with a bot is its messages, oldest first', async () => {
  const w = await world(); let n = 0; const clock = () => (n += 1); await say(w.d, w.store, { bot: 'junior-3', text: 'one' }, clock); await say(w.d, w.store, { bot: 'junior-2', text: 'other' }, clock); await say(w.d, w.store, { bot: 'junior-3', text: 'two' }, clock);
  assert.deepEqual(conversation(w.store.get(), 'junior-3').map((m) => m.text), ['one', 'two']);
});
test('a bot JB gave a name is told so in its ticket brief and at its seat', async () => {
  const { setNickname } = await import('../src/staff.mjs'); const w = await world(); await setNickname(w.store, 'senior-1', 'Mike'); await setNickname(w.store, 'junior-3', 'Tess');
  await w.go(); assert.match(w.runner.calls[0].prompt.split('\n')[0], /JB calls you Mike\.$/); assert.ok(!w.runner.calls[1].prompt.includes('JB calls you'));
  await say(w.d, w.store, { bot: 'junior-3', text: 'hi' }); assert.match(w.runner.calls.at(-1).prompt.split('\n')[0], /JB calls you Tess\.$/);
});

test('a bot at its seat is told what its team has taken, so it can say what it worked on', async () => {
  const w = await world(); await w.go(); // team 1 built t1 and keeps it
  fs.writeFileSync(path.join(w.t().worktree, '.superpowers/company/OE-1/plan.json'), JSON.stringify({ result: 'done', summary: 'A made-up plan in three tasks.' }));
  await say(w.d, w.store, { bot: 'senior-1', text: 'what did you work on before?' }); const mine = w.runner.calls.at(-1);
  assert.equal(mine.cwd, path.join(w.stateDir, 'seats', 'senior-1')); assert.match(mine.prompt, /The tickets your team has taken, newest first/);
  assert.match(mine.prompt, /- OE-1, "[^"]+": you are its Senior\. Its work was finished on \d{4}-\d\d-\d\d\. It waits for JB's review and the merge into development, and your team keeps it until ClickUp shows it as ready for qa\./); assert.match(mine.prompt, /\(plan\) A made-up plan in three tasks\./);
  await w.drain(); await say(w.d, w.store, { bot: 'taqa-1', text: 'and you?' }); assert.match(w.runner.calls.at(-1).prompt, /you are its TA\/QA\./); assert.doesNotMatch(w.runner.calls.at(-1).prompt, /A made-up plan in three tasks/); // each bot its own report
  // a report that is no text is no report: the older one that is stays
  fs.writeFileSync(path.join(w.t().worktree, '.superpowers/company/OE-1/review-code.json'), JSON.stringify({ result: 'done', summary: { a: 1 } }));
  await w.drain(); await say(w.d, w.store, { bot: 'senior-1', text: 'and before?' }); assert.doesNotMatch(w.runner.calls.at(-1).prompt, /object Object/);
  await w.drain(); await say(w.d, w.store, { bot: 'junior-3', text: 'and you?' }); assert.match(w.runner.calls.at(-1).prompt, /shows no ticket that your team has taken yet/);
  await w.drain(); await say(w.d, w.store, { bot: 'dev-branch', text: 'and you?' }); assert.doesNotMatch(w.runner.calls.at(-1).prompt, /your team has taken/); // it is never given a ticket
});
