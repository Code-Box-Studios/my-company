import test from 'node:test';
import assert from 'node:assert/strict';
import { bare, isBrief, isSame } from '../src/draft.mjs';

const steps = Array.from({ length: 10 }, (_, i) => `${i + 1}. Open **screen ${i + 1}** and press \`Save\`. The list shows row ${i + 1}.`);
const sent = ['PR: [office-app#12](https://github.com/made-up/office-app/pull/12)', '', '## New Feature/Enhancement', '', 'The list can be *sorted*. See [the page](https://example.invalid/x).', '', '- One thing', '- Another_thing', '', '## QA manual testing steps', '', ...steps, '', 'CC: [@Ann Made-up](#user_mention#123) [@Bo Made-up](#user_mention#456)'].join('\n');
// As ClickUp gives it back: no marks, no numbers, no links, more empty lines, the mentions at the end without a space.
const read = ['PR: office-app#12', '', 'New Feature/Enhancement', '', 'The list can be sorted. See the page.', '', 'One thing', '', 'Another_thing', '', 'QA manual testing steps', '', ...steps.map((s) => s.replace(/^\d+\. /, '').replace(/[*`]/g, '')), '', 'CC:   ', '@Ann Made-up@Bo Made-up'].join('\n');

test('the comment that was sent is known in the form ClickUp gives it back', () => { assert.equal(isSame(sent, read), true); assert.equal(isSame(sent, sent), true); assert.ok(bare(sent).length > 400); });
test('one word in one of ten steps, a missing end, another number: not the same comment', () => {
  assert.equal(isSame(sent, read.replace('shows row 7', 'hides row 7')), false); assert.equal(isSame(sent, read.slice(0, -40)), false); assert.equal(isSame(sent, read.replace('#12', '#13')), false); assert.equal(isSame(sent, `${read}\nand more`), false); assert.equal(isSame('', ''), false); assert.equal(isSame('**', '--'), false);
});
const at = { slug: 'made-up/office-app', pr: 12 };
test('a brief that was written by hand is known by its headings and its pull request', () => {
  assert.equal(isBrief(read, at), 'yes'); assert.equal(isBrief(sent, at), 'yes'); assert.equal(isBrief(read.replace('PR: office-app#12', 'PR: other-app#3, office-app#12'), at), 'yes'); assert.equal(isBrief(read.split('\n').slice(2).join('\n'), { ...at, pr: null }), 'yes');
});
test('what may be one and may not is called so', () => {
  assert.equal(isBrief(read.replace('#12', '#11'), at), 'maybe'); assert.equal(isBrief(read.replace('#12', '#123'), at), 'maybe'); assert.equal(isBrief(read.split('\n').slice(2).join('\n'), at), 'maybe'); assert.equal(isBrief(read, { ...at, pr: null }), 'maybe');
  assert.equal(isBrief(read.replace('New Feature/Enhancement\n', ''), at), 'maybe'); assert.equal(isBrief('QA manual testing steps\n\nOpen it.', at), 'maybe'); assert.equal(isBrief('PR: office-app#12\nNew Feature/Enhancement\n\nQA manual testing steps\n\nStep', at), 'maybe', 'a heading with nothing under it');
  assert.equal(isBrief('PR: office-app#12\nQA manual testing steps\nStep\nNew Feature/Enhancement\nWords', at), 'maybe');
});
test('an ordinary comment is none', () => { for (const c of ['Merged, please look at it.', 'The new feature/enhancement is nice', '', null, 'PR: office-app#12']) assert.equal(isBrief(c, at), 'no', String(c)); });
