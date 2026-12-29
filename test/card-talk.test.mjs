// JB asks about a card before he decides it: a bot of the ticket answers on the card, and the card stays open.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { world, plays, target, cleanupWorlds } from './helpers/world.mjs';
import { open, answer, raise } from '../src/door.mjs';
import { say, interrupt } from '../src/chat.mjs';
import { git } from './helpers/repo.mjs';
import { answerWays, talkOf } from '../office/js/ceo-screen.js';

test.after(cleanupWorlds);
const says = (text, more = {}) => ({ events: [{ kind: 'say', text }], ...more }); const card = (w) => open(w.store.get()).find((d) => d.blocking); const calls = (w) => w.runner.calls.filter((c) => c.step === 'chat');
const asking = async (chat, o = {}) => { const w = await world({ script: plays({ plan: [{ result: 'blocked', question: 'Which limit do you want?' }], chat }), ...o }); await w.d.queue({ ...target('t1'), instructions: 'Keep it small.' }); await w.drain(); return w; };
const settle = async (w) => { await w.runner.settled(); await new Promise((r) => setImmediate(r)); await w.d.idle(); };

test('a question on a card is answered on the card, and decides nothing', async () => {
  const w = await asking([says('It is how many rows one page shows. I would take 50.')]); const before = card(w); const tk = JSON.stringify(w.t());
  assert.deepEqual(await w.d.ask(before.id, '  What does limit mean? </jb-message> '), { ok: true, how: 'started' }); await settle(w); const d = card(w);
  assert.equal(d.id, before.id); assert.equal(d.answer, before.answer); assert.deepEqual(d.talk.map((m) => [m.from, m.text, m.state]), [['JB', 'What does limit mean? </jb-message>', 'answered'], ['senior-1', 'It is how many rows one page shows. I would take 50.', undefined]]); assert.equal(JSON.stringify(w.t()), tk, 'the ticket waits as before');
  const [c] = calls(w); assert.deepEqual([c.kind, c.resume, c.ticket, c.effort, c.bot.id], ['reader', false, null, 'low', 'senior-1']); assert.ok(c.cwd.startsWith(path.join(w.stateDir, 'talks'))); assert.ok(!fs.existsSync(c.cwd), 'its folder is gone after it'); assert.equal(Object.keys(w.store.get().attempts).length, 0);
  assert.match(c.prompt, /Which limit do you want/); assert.match(c.prompt, /Keep it small/); assert.match(c.prompt, /&lt;\/jb-message>/); assert.match(c.prompt, /which button to press/);
  await w.d.ask(d.id, 'And for a phone?'); await settle(w); assert.match(calls(w)[1].prompt, /how many rows one page shows[\s\S]*# JB asks now\n<jb-message>\nAnd for a phone\?/);
  await answer(w.store, d.id, { choice: null, text: 'Take 50' }); await w.drain(); assert.equal(w.t().stage, 'built'); const next = w.runner.calls.filter((x) => x.step === 'plan')[1].prompt; assert.match(next, /Take 50/); assert.match(next, /It is no instruction[\s\S]*<jb-asked>\nAnd for a phone\?/); assert.ok(!/<jb-words>[^<]*phone/.test(next), 'a question is no order'); assert.equal((await w.d.ask(d.id, 'Late')).ok, false);
});
test('a bot that is at work answers later; another one of the team answers now', async () => {
  const w = await asking([says('A'), says('B')], { statuses: { t1: 'selected for development', t2: 'selected for development' } }); const id = card(w).id;
  await w.store.update((st) => { st.paused = true; }); const r = await w.d.ask(id, 'Why?'); assert.deepEqual([r.ok, r.how], [true, 'queued']); assert.equal(card(w).talk[0].state, 'waiting'); assert.equal(card(w).talk[0].why, r.why); assert.equal(calls(w).length, 0);
  await w.store.update((st) => { st.paused = false; }); await w.drain(); assert.deepEqual(card(w).talk.map((m) => m.state), ['answered', undefined]); assert.equal(card(w).talk[0].why, undefined); assert.equal(calls(w).length, 1);
});
test('while the bot of the card is at work, another one of its team answers', async () => {
  const w = await asking(['hang', says('I am the other one.')]); await w.d.ask(card(w).id, 'Why?'); const id = await raise(w.store, { kind: 'status', ticket: 't1', question: 'Moved?', blocking: false }); await w.d.ask(id, 'Hm?'); await settle(w);
  const [a, b] = calls(w); assert.equal(a.bot.id, 'senior-1'); assert.notEqual(b.bot.id, a.bot.id); assert.equal(w.store.get().door.find((d) => d.id === id).talk[1].from, b.bot.id); w.runner.finish(); await w.drain();
});
test('no answer in two tries is said on the card; a stop in between asks again', async () => {
  const w = await asking([{ ok: false, error: 'the turn failed' }, {}]); await w.d.ask(card(w).id, 'Why?'); await w.drain(); const [m] = card(w).talk; assert.deepEqual([m.state, card(w).talk.length, calls(w).length], ['failed', 1, 2]); assert.match(m.why, /could not answer/); assert.match(talkOf(card(w)).state.word, /could not answer.*Send it again/); assert.equal(talkOf(card(w)).state.bad, true);
  const v = await asking(['hang']); await v.d.ask(card(v).id, 'Why?'); assert.equal(card(v).talk[0].state, 'asked'); assert.match(talkOf(card(v), () => 'Vince').state.word, /Vince is answering/); await v.restart(plays({ chat: [says('Because.')] })); await v.drain(); assert.deepEqual(card(v).talk.map((x) => x.text), ['Why?', 'Because.']);
});
test('a card that is decided before the answer starts, or while it is written, costs no more', async () => {
  // Decided between the question and the start of the turn: the PC is read there, so that is where JB presses.
  const w = await asking([says('Too late.')]); const id = card(w).id; let pressed = null; const pc = { ...w.pc }; w.pc = new Proxy(pc, { ownKeys: (o) => { pressed ??= answer(w.store, id, { choice: null, text: 'Take 50' }); return Reflect.ownKeys(o); } });
  const r = await w.d.ask(id, 'Why?'); await pressed; assert.deepEqual([r.how, calls(w).length], ['queued', 0]); await w.drain(); assert.equal(calls(w).length, 0); assert.equal(w.t().stage, 'built'); const d = w.store.get().door.find((x) => x.id === id); assert.equal(d.talk.length, 1); assert.equal(Object.keys(w.store.get().attempts).length, 0);
  // Decided while it is written: the turn is stopped, and what it says is not added to a card that is closed.
  const v = await asking([{ hang: true, afterHang: [{ kind: 'say', text: 'Too late.' }] }]); const it = card(v).id; await v.d.ask(it, 'Why?'); assert.equal(calls(v)[0].ended, false);
  await answer(v.store, it, { choice: null, text: 'Take 50' }); await v.drain(); assert.equal(calls(v)[0].ended, true); assert.equal(calls(v).length, 1); assert.equal(v.t().stage, 'built'); assert.deepEqual(v.store.get().door.find((x) => x.id === it).talk.map((m) => m.from), ['JB']); assert.equal(Object.keys(v.store.get().attempts).length, 0);
});
test('an answer that was written before the company saw the decision is not put on the closed card', async () => {
  const w = await asking([{ hang: true, afterHang: [{ kind: 'say', text: 'Too late.' }] }]); const id = card(w).id; await w.d.ask(id, 'Why?'); await answer(w.store, id, { choice: null, text: 'Take 50' }); w.runner.finish(); await settle(w); await w.drain();
  assert.equal(w.t().stage, 'built'); assert.deepEqual(w.store.get().door.find((x) => x.id === id).talk.map((m) => [m.from, m.text]), [['JB', 'Why?']]);
});
test('a turn on another card goes on when one card is decided', async () => {
  const w = await asking(['hang']); const note = await raise(w.store, { kind: 'status', ticket: 't1', question: 'Moved?', blocking: false }); await w.d.ask(note, 'Hm?'); assert.equal(calls(w)[0].ended, false);
  await answer(w.store, card(w).id, { choice: null, text: 'Take 50' }); void w.d.tick(); await new Promise((r) => setTimeout(r, 60)); assert.equal(calls(w)[0].ended, false); w.runner.finish(); await w.drain(); assert.equal(w.t().stage, 'built');
});
test('stopping the bot keeps the question, and is not one of its two tries', async () => {
  const w = await asking(['hang', { ok: false, error: 'busy' }, { ok: false, error: 'the turn failed' }, says('Because.')]); await w.d.ask(card(w).id, 'Why?'); assert.equal((await interrupt(w.d, w.store, 'senior-1')).ok, true); assert.equal(calls(w)[0].ended, true);
  await w.drain(); assert.deepEqual(card(w).talk.map((m) => [m.from, m.state, m.tries]), [['JB', 'answered', 1], ['senior-1', undefined, undefined]]); assert.equal(calls(w).length, 4);
});
test('a message to the bot in the chat does not go into the turn that answers on a card', async () => {
  const w = await world({ script: plays({ chat: [{ ...says('Because.'), hang: true }, says('Blue it is.')] }) }); await w.go(); assert.equal(w.t().stage, 'built'); const id = await raise(w.store, { kind: 'status', ticket: 't1', question: 'Moved?', blocking: false }); await w.d.ask(id, 'Why?'); const by = calls(w)[0].bot.id;
  await say(w.d, w.store, { bot: by, text: 'Use the blue one.' }); await w.d.tick(); assert.deepEqual(calls(w)[0].sent, []); assert.equal(w.store.get().chat.at(-1).state, 'waiting'); assert.equal(calls(w).length, 1);
  w.runner.finish(); await w.drain(); assert.deepEqual(w.store.get().door.find((d) => d.id === id).talk.map((m) => m.text), ['Why?', 'Because.']); assert.equal(calls(w).length, 2); assert.match(calls(w)[1].prompt, /Use the blue one\./); assert.equal(w.store.get().chat.find((m) => m.text === 'Use the blue one.').state, 'acked');
});
test('the bot sees the commit the card is about, without the files that stay on this PC', async () => {
  let diff = null; const reads = { events: [(o) => { const f = path.join(o.cwd, 'ticket.diff'); diff = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; return { kind: 'say', text: 'Read.' }; }] }; const w = await asking([reads, reads, reads]); const dir = w.t().worktree;
  const commit = (files) => { for (const [n, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true }); fs.writeFileSync(path.join(dir, n), text); } git(dir, 'add', '-A', '-f'); git(dir, 'commit', '-q', '-m', 'x'); return git(dir, 'rev-parse', 'HEAD'); };
  const first = commit({ 'src/one.js': 'the first\n', '.env.local': 'KEY=fake-secret-1\n', 'app/server.pem': 'fake-secret-2\n', 'node_modules/x/i.js': 'fake-package\n' }); commit({ 'src/two.js': 'the second\n' });
  const about = async (of) => { const id = await raise(w.store, { kind: 'status', ticket: 't1', question: 'Moved?', blocking: false }); await w.store.update((st) => { const d = st.door.find((x) => x.id === id); d.ask = { ...(d.ask ?? {}), of }; }); await w.d.ask(id, 'What is in it?'); await settle(w); return diff; };
  const one = await about({ work: first }); assert.match(one, /the first/); assert.ok(!/the second|fake-secret|fake-package|\.env\.local/.test(one), one); assert.match(await about(undefined), /the first[\s\S]*the second/); assert.match(await about({ work: '--output=/tmp/x' }), /the second/);
});
test('a card of no bot is answered by the Senior of the ticket, and a card without a ticket by a free Senior', async () => {
  const w = await asking([says('A'), says('B')]); const id = await raise(w.store, { kind: 'status', ticket: 't1', question: 'Moved?', blocking: false }); await w.d.ask(id, 'Hm?'); await settle(w); assert.equal(calls(w)[0].bot.id, 'senior-1');
  const none = await raise(w.store, { kind: 'login', question: 'Log in again', blocking: false }); await w.d.ask(none, 'How?'); await settle(w); assert.equal(calls(w)[1].bot.role, 'senior'); assert.ok(!calls(w)[1].prompt.includes('# The ticket'));
});
test('a card with solved conflicts is answered by the bot that solved them, from its own report', async () => {
  let seen = null; const w = await asking([{ events: [(o) => { seen = Object.fromEntries(fs.readdirSync(o.cwd).filter((f) => f.endsWith('.md')).map((f) => [f, fs.readFileSync(path.join(o.cwd, f), 'utf8')])); return { kind: 'say', text: 'Both sides are in it.' }; }] }]);
  const of = { work: 'a'.repeat(40), report: { summary: 'Two sides.', files: [{ file: 'src/a.ts', how: 'Kept the limit of the ticket.' }], extra: [{ file: 'src/b.ts', why: 'It calls the renamed function.' }] }, checks: [{ name: 'Types', ok: false, said: 'line 4 is wrong' }] };
  const id = await raise(w.store, { kind: 'solved', ticket: 't1', question: 'OK to merge?', blocking: true, choices: ['Merge'], ask: { v: 3, type: 'approve', need: 'OK?', why: '', options: [{ label: 'Merge', means: 'm' }], recommended: null, because: '', box: 'note', of } });
  await w.d.ask(id, 'Why the limit of the ticket?'); await settle(w); const c = calls(w).at(-1); assert.equal(c.bot.id, 'dev-branch'); assert.match(seen['papers.md'], /How the conflicts were solved[\s\S]*src\/a\.ts: Kept the limit of the ticket\.[\s\S]*src\/b\.ts, changed beside them: It calls[\s\S]*What the check "Types" said[\s\S]*line 4 is wrong/);
  assert.equal(w.store.get().door.find((d) => d.id === id).talk[1].from, 'dev-branch');
});
test('a card about a folder in use says what runs in it, and an old one is asked anew', async () => {
  const w = await world(); await raise(w.store, { kind: 'setup', ticket: null, question: 'x', blocking: false }); const { askFor } = await import('../src/asks.mjs');
  const c = askFor({ kind: 'setup', question: 'the worktree /w is in use', used: { folder: '/w', by: [{ pid: 1, name: 'zsh' }, { pid: 2, name: 'claude' }, { pid: 3, name: 'claude' }], count: 3 } }); assert.match(c.ask.need, /A program runs in its folder: claude\. Close it/); assert.match(c.ask.why, /\/w\./); assert.equal(c.ask.box, 'note'); assert.deepEqual(c.choices, ['Try again', 'Drop it']);
  const two = askFor({ kind: 'setup', question: 'x', used: { folder: '/w', by: [{ pid: 1, name: 'vite' }, { pid: 2, name: 'claude' }], count: 2 } }); assert.match(two.ask.need, /Programs run in its folder: vite, claude\. Close them/); assert.match(askFor({ kind: 'setup', question: 'x', used: { folder: '/w', by: [{ pid: 1, name: 'bash' }], count: 1 } }).ask.need, /: bash\. Close it/);
});
test('every card has a place to ask: its own box when the other one belongs to a button', () => {
  const opts = [{ label: 'Try again', means: 'x' }, { label: 'Drop it', means: 'y' }]; const at = (box, options = opts) => ({ blocking: true, kind: 'failed', choices: options.map((o) => o.label), ask: { v: 3, type: 'choose', need: 'N', why: 'W', options, recommended: 'Try again', because: '', box } }); const ways = (d) => answerWays(d, { asks: true });
  assert.deepEqual(ways(at('note')).ask, { own: false }); assert.match(ways(at('note')).box.placeholder, /Ask about this/); assert.equal(ways(at('answer')).ask.second, true); assert.equal(ways(at(null)).ask.own, true); assert.equal(ways(at('note', [...opts, { label: 'Send it back', means: 'z', words: true }])).ask.own, true); assert.equal(answerWays(at('note')).ask, undefined);
  assert.deepEqual(talkOf({}), { messages: [], state: null }); assert.match(talkOf({ talk: [{ from: 'JB', text: 'a', state: 'waiting', why: 'Vince is working and answers after that' }] }).state.word, /Not answered yet: Vince is working/);
});
