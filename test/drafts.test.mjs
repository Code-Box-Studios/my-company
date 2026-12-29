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
test('a browser that keeps nothing, or keeps rubbish, still has the drafts of this visit', () => {
  for (const store of [null, { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); }, removeItem() {} }, { ...shelf(), getItem: () => '{broken' }, { ...shelf(), getItem: () => '[1]' }]) { const a = createDrafts(store); assert.equal(a.get('x'), ''); a.set('x', 'words'); assert.equal(a.get('x'), 'words'); }
});
test('only the newest drafts are kept', () => { const a = createDrafts(shelf()); for (let i = 0; i < 60; i += 1) a.set(`k${i}`, 'w'); assert.equal(a.get('k0'), ''); assert.equal(a.get('k59'), 'w'); });
