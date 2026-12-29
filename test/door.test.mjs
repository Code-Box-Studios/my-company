import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openState } from '../src/state.mjs';
import { raise, answer, open, find, notify } from '../src/door.mjs';

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const fresh = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'company-door-')); dirs.push(d); return openState(d); };
const q = (o = {}) => ({ ticket: 't1', bot: 'senior-1', kind: 'question', question: 'Which flow?', blocking: true, ...o });

test('raising twice for the same ticket and kind keeps one item', async () => {
  const s = await fresh(); const a = await raise(s, q(), 1); const b = await raise(s, q({ question: 'Which flow, again?' }), 2);
  assert.equal(a, b); assert.equal(open(s.get()).length, 1); assert.equal(open(s.get())[0].question, 'Which flow, again?'); assert.equal(open(s.get())[0].raisedAt, 1);
});
test('another kind, or another ticket, is another item', async () => { const s = await fresh(); const a = await raise(s, q()); const b = await raise(s, q({ kind: 'failed' })); const c = await raise(s, q({ ticket: 't2' })); assert.equal(new Set([a, b, c]).size, 3); assert.equal(open(s.get()).length, 3); });
test('items of one ticket and kind with different keys stand side by side, and the same key is one item', async () => {
  const s = await fresh(); const a = await raise(s, q({ ticket: null, kind: 'chat-failed', key: 'msg-1', blocking: false })); const b = await raise(s, q({ ticket: null, kind: 'chat-failed', key: 'msg-2', blocking: false })); const again = await raise(s, q({ ticket: null, kind: 'chat-failed', key: 'msg-1', blocking: false }));
  assert.notEqual(a, b); assert.equal(a, again); assert.deepEqual(open(s.get()).map((d) => d.key), ['msg-1', 'msg-2']);
});
test('an answered item leaves the door', async () => { const s = await fresh(); const a = await raise(s, q()); const item = await answer(s, a, { text: ' yes ' }, 5); assert.equal(open(s.get()).length, 0); assert.deepEqual(item.answer, { text: 'yes', choice: null, at: 5 }); assert.equal(find(s.get(), a).answer.text, 'yes'); });
test('after an answer the same question can be raised again as a new item', async () => { const s = await fresh(); const a = await raise(s, q()); await answer(s, a, { text: 'yes' }); const b = await raise(s, q()); assert.notEqual(a, b); assert.equal(open(s.get()).length, 1); });
test('a choice must be one that was offered', async () => { const s = await fresh(); const b = await raise(s, q({ choices: ['Replace', 'Leave'] })); await assert.rejects(answer(s, b, { choice: 'Other' }), /not one of the choices/); assert.equal(open(s.get()).length, 1); assert.equal((await answer(s, b, { choice: 'Leave' })).answer.choice, 'Leave'); });
test('a choice for an item that offered none is refused, and so is an empty answer', async () => { const s = await fresh(); const a = await raise(s, q()); await assert.rejects(answer(s, a, { choice: 'Yes' })); await assert.rejects(answer(s, a, { text: '   ' }), /needs a choice or some text/); await assert.rejects(answer(s, a), /needs/); });
test('an item is answered once', async () => { const s = await fresh(); const a = await raise(s, q()); await answer(s, a, { text: 'yes' }); await assert.rejects(answer(s, a, { text: 'no' }), /already answered/); assert.equal(find(s.get(), a).answer.text, 'yes'); });
test('blocking items come first, then the oldest', async () => {
  const s = await fresh(); await raise(s, q({ ticket: 'n1', blocking: false }), 1); await raise(s, q({ ticket: 'b2' }), 3); await raise(s, q({ ticket: 'b1' }), 2); await raise(s, q({ ticket: 'n2', blocking: false }), 0);
  assert.equal(open(s.get())[0].blocking, true); assert.deepEqual(open(s.get()).map((d) => d.ticket), ['b1', 'b2', 'n2', 'n1']);
});
test('a notification fires once per item', async () => {
  const s = await fresh(); const id = await raise(s, q({ question: '--help; rm -rf ~' })); const item = find(s.get(), id); const calls = [];
  const exec = (cmd, args) => calls.push([cmd, args]);
  assert.equal(notify(item, exec), true); assert.equal(notify(item, exec), false); assert.equal(calls.length, 1); assert.equal(calls[0][0], 'notify-send');
  assert.equal(calls[0][1].indexOf('--'), 1); assert.equal(calls[0][1][3], '--help; rm -rf ~'); // the words come after "--", as one argument
});
test('a desktop with no notifier does not break the door', async () => { const s = await fresh(); const id = await raise(s, q()); assert.equal(notify(find(s.get(), id), () => { throw new Error('ENOENT'); }), true); });
test('an unknown id is refused', async () => { const s = await fresh(); await assert.rejects(answer(s, 'nope', { text: 'x' }), /no item/); });
test('the door survives a restart', async () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'company-door-')); dirs.push(d); const id = await raise(await openState(d), q()); assert.equal(open((await openState(d)).get())[0].id, id); });

// ---------- a second question shows the answer it follows ----------

const asks = async (s, o, at) => raise(s, q(o), at);
test('a first question follows nothing, and a second one carries the answer JB gave the first', async () => {
  const s = await fresh(); const a = await asks(s, {}, 100); assert.equal('after' in open(s.get())[0], false);
  await answer(s, a, { text: 'Use the blue one.' }, 200); const b = await asks(s, { question: 'Round or square?' }, 300);
  const [item] = open(s.get()); assert.equal(item.id, b); assert.deepEqual(item.after, { text: 'Use the blue one.', at: 200 }); assert.equal(item.question, 'Round or square?');
  assert.equal('after' in find(s.get(), b), false); // it is said when the door is listed; the stored item is as it was
});
test('of two earlier answers the later one is shown, and an answer given after the question was raised is not', async () => {
  const s = await fresh(); await answer(s, await asks(s, {}, 100), { text: 'first' }, 200); await answer(s, await asks(s, { question: 'B?' }, 300), { text: 'second' }, 400);
  const c = await asks(s, { question: 'C?' }, 500); assert.deepEqual(open(s.get()).find((d) => d.id === c).after, { text: 'second', at: 400 });
  const early = await asks(s, { question: 'D?', key: 'k2' }, 350); assert.deepEqual(open(s.get()).find((d) => d.id === early).after, { text: 'first', at: 200 }); // raised at 350: the answer of 400 came later
});
test('only an answered question counts: not a failure or a note of the same bot, not another bot, not another ticket', async () => {
  const s = await fresh();
  await answer(s, await raise(s, q({ kind: 'failed', question: 'The turn failed' }), 100), { text: 'Try it with less' }, 110);
  await answer(s, await raise(s, q({ kind: 'note', blocking: false, question: 'FYI' }), 120), { text: 'seen' }, 130);
  await answer(s, await asks(s, { bot: 'senior-2' }, 140), { text: 'for another bot' }, 150);
  await answer(s, await asks(s, { ticket: 't2' }, 160), { text: 'for another ticket' }, 170);
  const mine = await asks(s, { question: 'And now?' }, 300); assert.equal('after' in open(s.get()).find((d) => d.id === mine), false);
  const noBot = await raise(s, q({ bot: null, key: 'x', question: 'From the Dispatcher' }), 310); assert.equal('after' in open(s.get()).find((d) => d.id === noBot), false);
});
test('a question answered with one of its options counts too, with the words JB added to it', async () => {
  const s = await fresh(); const pick = { choices: ['Blue', 'Green'] };
  await answer(s, await asks(s, pick, 100), { choice: 'Blue' }, 110); await asks(s, { question: 'And now?' }, 120); assert.deepEqual(open(s.get())[0].after, { text: 'Blue.', at: 110 });
  const z = await fresh(); await answer(z, await asks(z, pick, 100), { choice: 'Green', text: 'but darker' }, 110); await asks(z, { question: 'And now?' }, 120); assert.equal(open(z.get())[0].after.text, 'Green. but darker');
});
test('an answer of 6000 characters comes whole, and the order of the door is as before', async () => {
  const s = await fresh(); const long = 'word '.repeat(1200).trim(); assert.equal(long.length, 5999); const whole = `${long}!`;
  await answer(s, await asks(s, {}, 100), { text: whole }, 200); const b = await asks(s, { question: 'B?' }, 300); const n = await raise(s, q({ kind: 'note', blocking: false, question: 'FYI', ticket: 't9' }), 50);
  const list = open(s.get()); assert.deepEqual(list.map((d) => d.id), [b, n]); assert.equal(list[0].after.text, whole); assert.equal(list[0].after.text.length, 6000);
});
