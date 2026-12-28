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
