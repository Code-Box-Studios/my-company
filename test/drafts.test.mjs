// A reply JB has begun and not sent: it is still there when the box is built again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDrafts } from '../office/js/drafts.js';

const shelf = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
test('a draft is kept for its box, also after the page was loaded again, until it is sent', () => {
  const store = shelf(); const a = createDrafts(store); a.set('bot:senior-1', 'half a sen'); assert.equal(a.get('bot:senior-1'), 'half a sen'); assert.equal(a.get('bot:taqa-1'), '');
  const b = createDrafts(store); assert.equal(b.get('bot:senior-1'), 'half a sen'); b.set('bot:senior-1', ''); assert.equal(createDrafts(store).get('bot:senior-1'), '');
});
test('two open cards of one bot have a reply each; one that goes unanswered leaves its words to the next card, once', () => {
  const d = (id, more) => ({ id, ticket: 't1', bot: 'taqa-1', ...more }); const a = createDrafts(shelf()); a.setCard(d('d1'), 'use the small'); assert.equal(a.ofCard(d('d2')), ''); assert.equal(a.ofCard(d('d1')), 'use the small');
  a.cardGone(d('d1')); for (const other of [d('d3', { bot: 'taqa-2' }), d('d3', { ticket: 't2' }), { id: 'd3', ticket: null, bot: null }]) assert.equal(a.ofCard(other), ''); assert.equal(a.ofCard(d('d4')), 'use the small'); assert.equal(a.ofCard(d('d5')), '');
  a.setCard(d('d4'), ''); a.cardGone(d('d4')); assert.equal(a.ofCard(d('d6')), '', 'an answer that was sent leaves nothing'); a.setCard({ id: 'n', ticket: null, bot: null }, 'x'); a.cardGone({ id: 'n', ticket: null, bot: null }); assert.equal(a.ofCard({ id: 'm', ticket: null, bot: null }), '');
});
test('a refused answer comes back to its card, else to the one that took its place, else to the next, and nothing is written over', () => {
  const d = (id, raisedAt, more) => ({ id, ticket: 't1', bot: 'taqa-1', raisedAt, ...more }); const a = createDrafts(shelf()); const one = d('d1', 10);
  a.setCard(one, 'since'); assert.equal(a.refused(one, 'sent', [one]).id, 'd1'); assert.equal(a.ofCard(one), 'sent\nsince');
  a.setCard(one, 'beside the title'); a.cardGone(one); const two = d('d2', 20); assert.equal(a.ofCard(two), 'beside the title'); const old = d('d0', 5); const other = d('d9', 30, { bot: 'taqa-2' });
  assert.equal(a.refused(one, 'the calendar icon', [old, two, other]).id, 'd2'); assert.equal(a.ofCard(two), 'the calendar icon\nbeside the title'); assert.equal(a.ofCard(old), ''); assert.equal(a.ofCard(other), '');
  a.cardGone(two); assert.equal(a.ofCard(d('d3', 40)), 'the calendar icon\nbeside the title');
  const b = createDrafts(shelf()); assert.equal(b.refused(one, 'sent', [old]), null); b.setCard(one, 'late'); b.cardGone(one); assert.equal(b.ofCard(two), 'sent\nlate'); assert.equal(b.refused({ id: 'n', ticket: null, bot: null }, 'x', []), null); assert.equal(b.refused(one, '', [two]), null, 'a button without words says nothing on another card');
});
test('a browser that keeps nothing, or keeps rubbish, still has the drafts of this visit', () => {
  for (const store of [null, { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); }, removeItem() {} }, { ...shelf(), getItem: () => '{broken' }, { ...shelf(), getItem: () => '[1]' }]) { const a = createDrafts(store); assert.equal(a.get('x'), ''); a.set('x', 'words'); assert.equal(a.get('x'), 'words'); }
});
test('only the newest drafts are kept', () => { const a = createDrafts(shelf()); for (let i = 0; i < 60; i += 1) a.set(`k${i}`, 'w'); assert.equal(a.get('k0'), ''); assert.equal(a.get('k59'), 'w'); });
test('a card with two ways that take words keeps a reply for each of them', () => {
  const store = shelf(); const a = createDrafts(store); const d = { id: 'd1', ticket: 't1', bot: 'dev-branch', raisedAt: 1 }; const e = { ...d, id: 'd2', raisedAt: 2 }; const [again, back] = ['Solve it differently', 'Send it back'];
  a.setCard(d, 'keep the name', again); assert.equal(a.ofCard(d, back), ''); assert.equal(a.draftOf(d, again), 'keep the name'); assert.equal(a.ofCard(d), ''); a.setCard(d, 'a new icon', back); assert.deepEqual(createDrafts(store).waysOf(d), [again, back]);
  a.cardGone(d); assert.deepEqual(a.waysOf(d), []); assert.equal(a.ofCard(e, back), 'a new icon'); assert.equal(a.ofCard(e, again), 'keep the name'); assert.equal(a.ofCard({ ...d, id: 'd3' }, back), '', 'once');
  assert.equal(a.refused(e, 'sent', [e], again).id, 'd2'); assert.equal(a.draftOf(e, again), 'sent\nkeep the name'); assert.equal(a.draftOf(e, back), 'a new icon');
  const f = { ...d, id: 'd4', raisedAt: 3 }; assert.equal(a.refused(e, 'more', [f], again, () => undefined), null, 'the card that took its place has no such way'); assert.equal(a.ofCard(f, back), ''); assert.equal(a.ofCard({ ...f, id: 'd5' }, again), 'more');
  const g = createDrafts(shelf()); g.setCard(d, 'my answer'); g.cardGone(d); assert.equal(g.ofCard(e, back), ''); assert.equal(g.ofCard(e, again, true), 'my answer', 'words of a card without ways go to the first way');
});
test('a reply kept before each way had its own goes to the first way of its card, and is not left where nobody sees it', () => {
  const store = shelf(); store.setItem('office-drafts', JSON.stringify({ 'door:d1': 'make it smaller' })); const a = createDrafts(store); const d = { id: 'd1', ticket: 't1', bot: 'senior-1' }; assert.equal(a.ofCard(d, 'Send it back', true), 'make it smaller'); assert.deepEqual(a.waysOf(d), ['Send it back']);
  assert.deepEqual(createDrafts(store).waysOf(d), ['Send it back'], 'also after the page was loaded again'); a.setCard(d, ''); assert.equal(a.ofCard(d, 'Send it back', true), 'make it smaller');
  const two = shelf(); two.setItem('office-drafts', JSON.stringify({ 'door:d1': 'the old one', 'door:d1#Send it back': 'the newer one' })); const b = createDrafts(two); assert.equal(b.ofCard(d, 'Send it back', true), 'the old one\nthe newer one'); assert.deepEqual(b.waysOf(d), ['Send it back'], 'nothing is left where he does not see it');
});
