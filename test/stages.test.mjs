import test from 'node:test';
import assert from 'node:assert/strict';
import { STEPS, nextMove, placeTicket, planOk, codeOk, checkOk, stageOf } from '../src/stages.mjs';

const T = (step, o = {}) => ({ step, rounds: { plan: 0, code: 0, check: 0 }, asks: 0, failures: 0, ...o });
const on = { codexReview: true }, off = { codexReview: false }, ok = { ok: true };
const rows = [
  ['plan', { planSha: 'a' }, on, 'review-plan'], ['plan', { planSha: 'a' }, off, 'implement'],
  ['review-plan', { planVerdict: 'APPROVED' }, on, 'implement'], ['review-plan', { planVerdict: 'CHANGES' }, on, 'revise-plan'],
  ['revise-plan', { planSha: 'b', planChanged: true }, on, 'review-plan'],
  ['implement', { headMoved: true, clean: true }, on, 'review-code'],
  ['review-code', { review: 'corrections' }, on, 'correct'], ['correct', { headMoved: true, clean: true }, on, 'review-code'],
  ['review-code', { review: 'accepted' }, on, 'double-check'], ['takeover', { headMoved: true, clean: true }, on, 'double-check'],
  ['double-check', { check: 'issues' }, on, 'fix-instructions'], ['fix-instructions', { instructions: true }, on, 'fix'], ['fix', { headMoved: true, clean: true }, on, 'review-code'],
];
for (const [step, facts, cfg, want] of rows) test(`${step} goes to ${want}${cfg === off ? ' without Codex review' : ''} on ${Object.keys(facts).join('+')}`, () => assert.equal(nextMove(T(step), facts, cfg, ok).step, want));

test('the steps are the twelve of the plan, each with its bot and stage', () => {
  assert.deepEqual(Object.keys(STEPS), ['plan', 'review-plan', 'revise-plan', 'implement', 'review-code', 'correct', 'takeover', 'double-check', 'fix-instructions', 'fix', 'answer-junior', 'chat']);
  assert.deepEqual(Object.entries(STEPS).filter(([, s]) => s.after === 'commit').map(([k]) => k), ['implement', 'correct', 'takeover', 'fix']);
  assert.deepEqual(Object.values(STEPS).map((s) => s.bot), ['senior', 'taqa', 'senior', 'junior', 'senior', 'junior', 'senior', 'taqa', 'senior', 'junior', 'senior', null]);
  assert.equal(stageOf(T('correct')), 'Code review'); assert.equal(stageOf(T('answer-junior', { returnTo: 'fix' })), 'Double check');
});
test('a clean check with nothing visible finishes', () => assert.deepEqual(nextMove(T('double-check'), { check: 'clean', visible: false }, on, ok), { finish: true }));
test('a clean check of a visible change needs pictures', () => { assert.deepEqual(nextMove(T('double-check'), { check: 'clean', visible: true, pictures: false }, on, ok), { retry: true }); assert.deepEqual(nextMove(T('double-check'), { check: 'clean', visible: true, pictures: true }, on, ok), { finish: true }); });
test('without Codex review an accepted review finishes, and so does a take-over', () => { assert.deepEqual(nextMove(T('review-code'), { review: 'accepted' }, off, ok), { finish: true }); assert.deepEqual(nextMove(T('takeover'), { headMoved: true, clean: true }, off, ok), { finish: true }); });
test('a failed turn does not advance on a file that is there', () => assert.deepEqual(nextMove(T('plan'), { planSha: 'a' }, on, { ok: false, error: 'timeout' }), { retry: true }));
test('a result of failed does not advance', () => assert.deepEqual(nextMove(T('review-plan'), { planVerdict: 'APPROVED', result: { result: 'failed' } }, on, ok), { retry: true }));
test('a second failed turn goes to JB with the reason', () => { const m = nextMove(T('plan', { failures: 1 }), { planSha: 'a' }, on, { ok: false, error: 'timeout' }); assert.equal(m.escalate.kind, 'failed'); assert.match(m.escalate.question, /timeout/); });
test('the third plan disagreement goes to JB', () => assert.equal(nextMove(T('review-plan', { rounds: { plan: 2, code: 0, check: 0 } }), { planVerdict: 'CHANGES' }, on, ok).escalate.kind, 'deadlock'));
test('a plan round is counted', () => assert.deepEqual(nextMove(T('review-plan', { rounds: { plan: 1, code: 0, check: 0 } }), { planVerdict: 'CHANGES' }, on, ok).rounds, { plan: 2, code: 0, check: 0 }));
test('a plan that was not changed is no revision', () => { assert.deepEqual(nextMove(T('revise-plan'), { planSha: 'a', planChanged: false }, on, ok), { retry: true }); });
test('the third failed double check goes to JB', () => assert.equal(nextMove(T('double-check', { rounds: { plan: 0, code: 0, check: 2 } }), { check: 'issues' }, on, ok).escalate.kind, 'deadlock'));
test('a second missed correction hands the code to the senior', () => assert.equal(nextMove(T('review-code', { rounds: { plan: 0, code: 1, check: 0 } }), { review: 'corrections' }, on, ok).step, 'takeover'));
test('the review of a fix starts its corrections count again', () => assert.equal(nextMove(T('fix', { rounds: { plan: 0, code: 1, check: 1 } }), { headMoved: true, clean: true }, on, ok).rounds.code, 0));
test('a commit with a dirty tree is no proof', () => assert.deepEqual(nextMove(T('implement'), { headMoved: true, clean: false }, on, ok), { retry: true }));
test('a Junior\'s question goes to its Senior, not to JB', () => { const m = nextMove(T('implement'), { result: { result: 'blocked', question: 'Which table?' } }, on, ok); assert.equal(m.step, 'answer-junior'); assert.equal(m.asks, 1); assert.equal(m.returnTo, 'implement'); });
test('the answer sends the Junior back to its step', () => { const m = nextMove(T('answer-junior', { returnTo: 'implement', asks: 1 }), { answers: true }, on, ok); assert.equal(m.step, 'implement'); assert.equal(m.asks, 1); assert.equal(m.returnTo, null); });
test('a third question in one step hands the code to the senior', () => assert.equal(nextMove(T('implement', { asks: 2 }), { result: { result: 'blocked', question: 'q' } }, on, ok).step, 'takeover'));
test('a new step starts its question count again', () => assert.equal(nextMove(T('implement', { asks: 2 }), { headMoved: true, clean: true }, on, ok).asks, 0));
test('a Senior\'s question goes to JB', () => assert.deepEqual(nextMove(T('plan'), { result: { result: 'blocked', question: 'Which flow?' } }, on, ok).escalate, { kind: 'question', question: 'Which flow?' }));
test('a TA/QA\'s question goes to JB, and so does a Senior\'s while answering its Junior', () => { assert.equal(nextMove(T('double-check'), { result: { result: 'blocked', question: 'q' } }, on, ok).escalate.kind, 'question'); assert.equal(nextMove(T('answer-junior', { returnTo: 'fix' }), { result: { result: 'blocked', question: 'q' } }, on, ok).escalate.kind, 'question'); });
test('a blocked turn with proof on disk still asks', () => assert.equal(nextMove(T('implement'), { headMoved: true, clean: true, result: { result: 'blocked', question: 'q' } }, on, ok).step, 'answer-junior'));
test('talk without proof is retried once, then goes to JB', () => { assert.deepEqual(nextMove(T('plan'), {}, on, ok), { retry: true }); assert.equal(nextMove(T('plan', { failures: 1 }), {}, on, ok).escalate.kind, 'failed'); });
test('after a chat the ticket is placed by its facts', () => { assert.equal(nextMove(T('chat'), { planSha: 'a' }, on, ok).step, 'review-plan'); assert.deepEqual(nextMove(T('chat'), { planSha: 'a', planVerdict: 'APPROVED', headMoved: true, clean: true, review: 'accepted', check: 'clean' }, on, ok), { finish: true }); });
test('a step nobody knows goes to JB', () => assert.equal(nextMove(T('dance'), {}, on, ok).escalate.kind, 'failed'));
test('a ticket is placed by its facts', () => {
  assert.equal(placeTicket({}, T('x'), on), 'plan'); assert.equal(placeTicket({ planSha: 'a' }, T('x'), on), 'review-plan');
  assert.equal(placeTicket({ planSha: 'a', planVerdict: 'APPROVED' }, T('x'), on), 'implement'); assert.equal(placeTicket({ planSha: 'a' }, T('x'), off), 'implement');
  assert.equal(placeTicket({ planSha: 'a', planVerdict: 'APPROVED', headMoved: true, clean: true }, T('x'), on), 'review-code');
  assert.equal(placeTicket({ planSha: 'a', planVerdict: 'APPROVED', headMoved: true, clean: true, review: 'accepted' }, T('x'), on), 'double-check');
  assert.equal(placeTicket({ planSha: 'a', planVerdict: 'APPROVED', headMoved: true, clean: true, review: 'accepted', check: 'clean' }, T('x'), on), 'finish');
  assert.equal(placeTicket({ planSha: 'a', headMoved: true, clean: true, review: 'accepted' }, T('x'), off), 'finish');
});
const built = { planSha: 'a', planVerdict: 'APPROVED', headMoved: true, clean: true };
test('placing a ticket never skips a review that asked for corrections', () => assert.equal(placeTicket({ ...built, review: 'corrections' }, T('x'), on), 'correct'));
test('placing a ticket never skips a check that found issues', () => assert.equal(placeTicket({ ...built, review: 'accepted', check: 'issues' }, T('x'), on), 'fix-instructions'));
test('placing a ticket never finishes a visible change without pictures', () => assert.equal(placeTicket({ ...built, review: 'accepted', check: 'clean', visible: true, pictures: false }, T('x'), on), 'double-check'));
test('placing a ticket whose plan needs changes goes to the revision', () => assert.equal(placeTicket({ planSha: 'a', planVerdict: 'CHANGES' }, T('x'), on), 'revise-plan'));
test('placing a ticket with changes that are not committed goes to the review, whatever was accepted before', () => assert.equal(placeTicket({ ...built, clean: false, changed: true, review: 'accepted', check: 'clean' }, T('x'), on), 'review-code'));
test('the acceptance tests', () => {
  assert.equal(planOk({ planVerdict: 'APPROVED' }, on), true); assert.equal(planOk({ planSha: 'a' }, on), false); assert.equal(planOk({ planSha: 'a' }, off), true); assert.equal(planOk({}, off), false);
  assert.equal(codeOk({ review: 'accepted' }), true); assert.equal(codeOk({ review: 'corrections' }), false);
  assert.equal(checkOk({}, off), true); assert.equal(checkOk({ check: 'clean' }, on), true); assert.equal(checkOk({ check: 'clean', visible: true }, on), false); assert.equal(checkOk({ check: 'clean', visible: true, pictures: true }, on), true); assert.equal(checkOk({ check: 'issues' }, on), false);
});
