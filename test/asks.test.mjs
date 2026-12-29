// The card JB reads at his door, and what his answer does.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { askFor, botAsk, whyFailed, saidOf, SKIP_PICTURES, TAKE_PICTURES, FOLLOW_CHECK, KEEP_PLAN, ACCEPT_WORK, FIX_WORK } from '../src/asks.mjs';
import { open } from '../src/door.mjs';
import { world, plays, dirOf, cleanupWorlds } from './helpers/world.mjs';

after(cleanupWorlds);
const WHY = { noPictures: 'The local server could not start' };
// A Junior whose change can be seen on screen: a page of the app.
const page = { before: (o) => { fs.mkdirSync(path.join(o.cwd, 'src/pages'), { recursive: true }); fs.writeFileSync(path.join(o.cwd, 'src/pages/A.tsx'), `export const A = '${o.attempt}';\n`); } };
// A TA/QA that finds nothing wrong with a visible change and has no screenshots.
const noShots = (more = WHY) => ({ after: (o) => { const f = path.join(dirOf(o), 'check-verdict.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...more })); } });
const shots = { after: (o) => { const d = path.join(dirOf(o), 'preview/out/contact'); fs.mkdirSync(d, { recursive: true }); const f = path.join(d, 'phone.png'); fs.writeFileSync(f, 'png'); const later = Date.now() / 1000 + 5; fs.utimesSync(f, later, later); } };
const steps = (w, step) => w.runner.calls.filter((c) => c.step === step);
const answer = async (w, body) => { const { answer: put } = await import('../src/door.mjs'); await put(w.store, open(w.store.get())[0].id, body); await w.drain(); };

test('a card of a bot is checked and cut: four options, one name each, a recommendation that names one of them', () => {
  assert.equal(botAsk(null), null); assert.equal(botAsk({ question: 'q' }), null); assert.equal(botAsk({ options: 'x', why: 7 }), null);
  const c = botAsk({ why: ' Because\n of this. ', options: [{ label: 'A', means: 'a' }, { label: 'a' }, 'B', { label: 'C' }, { nope: 1 }, { label: 'D' }, { label: 'E' }], recommended: 'b', because: 'it is short' });
  assert.deepEqual(c.options.map((o) => o.label), ['A', 'B', 'C', 'D']); assert.equal(c.why, 'Because of this.'); assert.equal(c.recommended, 'B'); assert.equal(c.because, 'it is short');
  const odd = botAsk({ options: ['A', 'B'], recommended: 'Z', because: 'x' }); assert.equal(odd.recommended, null); assert.equal(odd.because, '');
  assert.deepEqual(botAsk({ why: 'w', options: ['only one'] }).options, []); assert.equal(botAsk({ options: ['x'.repeat(200), 'y'] }).options[0].label.length, 80);
});
test('every card says what is needed, and every one of its options says what it does', () => {
  const all = [askFor({ kind: 'pictures', facts: WHY, who: 'Kevin' }), askFor({ kind: 'deadlock', step: 'review-plan', facts: { planPoints: 2 } }), askFor({ kind: 'deadlock', step: 'double-check', facts: { checkPoints: 1 } }), askFor({ kind: 'failed', step: 'implement', facts: {}, who: 'the Junior' })];
  for (const { question, choices, ask } of all) { assert.match(question, /\?/); assert.equal(ask.need, question); assert.ok(ask.why.length > 20); assert.deepEqual(choices, ask.options.map((o) => o.label)); assert.ok(ask.options.every((o) => o.means)); assert.ok(choices.includes(ask.recommended)); assert.ok(ask.because); assert.equal(choices.at(-1), 'Drop it'); }
  assert.match(all[0].ask.why, /The local server could not start/); assert.match(all[1].ask.why, /2 points/); assert.match(all[2].ask.why, /1 point\b/);
  const q = askFor({ kind: 'question', question: 'Which name?', facts: { result: { summary: 'Two names are in use.', ask: null } } }); assert.deepEqual([q.ask.type, q.choices, q.ask.why, q.ask.box], ['answer', null, 'Two names are in use.', 'answer']);
  const st = askFor({ kind: 'status', question: 'ClickUp did not move it.', choices: ['Try again', 'I moved it myself', 'Drop it'] }); assert.equal(st.ask.recommended, 'Try again'); assert.ok(st.ask.options.every((o) => o.means)); assert.equal(askFor({ kind: 'note', question: 'FYI' }).ask, null);
});
test('why a try was not accepted is said in words', () => {
  assert.match(whyFailed('plan', { planSha: null, result: { summary: 'I looked around.' } }), /without a plan.*"I looked around\."/); assert.match(whyFailed('implement', {}, { error: 'timeout' }), /ran out of time/); assert.match(whyFailed('implement', {}, { error: 'API 500.' }), /stopped with an error: API 500\.$/); assert.match(whyFailed('plan', {}, { error: 'the bot left no result file' }), /without a plan/);
  assert.match(whyFailed('double-check', { check: 'clean', visible: true, pictures: false }), /no screenshots/); assert.match(whyFailed('fix', { changed: true }), /could not be committed/);
  assert.equal(saidOf({ choice: FIX_WORK, text: 'first the button' }), 'Fix every issue the double check lists. first the button'); assert.equal(saidOf({ text: 'x' }), 'x'); assert.equal(saidOf(null), '');
});
test('a bot\'s question reaches JB as a card, and his option goes back to that bot as words', async () => {
  const card = (o) => fs.writeFileSync(path.join(dirOf(o), 'plan.json'), JSON.stringify({ result: 'blocked', summary: 's', question: 'Which length?', why: 'The ticket does not say.', options: [{ label: 'One day', means: 'As now.' }, { label: 'A month', means: 'Longer.' }], recommended: 'A month', because: 'people asked for it.' }));
  const w = await world({ script: plays({ plan: [{ noProof: true, after: card }] }) }); await w.go(); const item = open(w.store.get())[0];
  assert.equal(item.kind, 'question'); assert.deepEqual(item.choices, ['One day', 'A month']); assert.deepEqual([item.ask.type, item.ask.recommended, item.ask.why], ['choose', 'A month', 'The ticket does not say.']);
  await answer(w, { choice: 'A month', text: 'also on phones' }); assert.ok(steps(w, 'plan')[1].prompt.includes('A month. also on phones')); assert.equal(w.t().stage, 'built');
});
test('a clean check that says why there are no screenshots is not run again: JB is asked, and his yes finishes the ticket', async () => {
  const w = await world({ script: plays({ implement: [page], 'double-check': [noShots()] }) }); await w.go(); const item = open(w.store.get())[0];
  assert.equal(item.kind, 'pictures'); assert.equal(steps(w, 'double-check').length, 1, 'one check, no second one'); assert.equal(item.ask.recommended, SKIP_PICTURES); assert.match(item.ask.why, /local server could not start/);
  await answer(w, { choice: SKIP_PICTURES }); assert.equal(w.t().stage, 'built'); assert.equal(steps(w, 'double-check').length, 1); assert.deepEqual(w.moves().at(-1), ['t1', 'dev review']);
});
test('a clean check that says nothing about its missing screenshots gets one more try that is told so, then JB is asked', async () => {
  const w = await world({ script: plays({ implement: [page], 'double-check': [noShots({}), noShots({}), shots] }) }); await w.go();
  assert.equal(steps(w, 'double-check').length, 2); assert.match(steps(w, 'double-check')[1].prompt, /last try at this step was not accepted[\s\S]*no screenshots/); assert.equal(open(w.store.get())[0].kind, 'pictures');
  await answer(w, { choice: TAKE_PICTURES, text: 'use the other port' }); assert.ok(steps(w, 'double-check')[2].prompt.includes('use the other port')); assert.equal(w.t().stage, 'built');
});
test('asked for the screenshots again, the TA/QA has one try, not two', async () => {
  const w = await world({ script: plays({ implement: [page], 'double-check': [noShots(), noShots({}), 'hang'] }) }); await w.go(); await answer(w, { choice: TAKE_PICTURES });
  assert.equal(steps(w, 'double-check').length, 2); assert.equal(open(w.store.get())[0].kind, 'pictures');
});
test('JB keeps the Senior\'s plan, and the Junior starts on it without another review', async () => {
  const no = { verdict: 'CHANGES' }; const w = await world({ script: plays({ 'review-plan': [no, no, no] }) }); await w.go(); assert.deepEqual(open(w.store.get())[0].choices, [FOLLOW_CHECK, KEEP_PLAN, 'Drop it']);
  const revised = steps(w, 'revise-plan').length; await answer(w, { choice: KEEP_PLAN }); assert.equal(steps(w, 'review-plan').length, 3); assert.equal(steps(w, 'revise-plan').length, revised); assert.equal(w.t().stage, 'built');
});
test('JB accepts the work with its open issues, and it is built; or he has them fixed', async () => {
  const no = { verdict: 'issues' }; const deadlock = async () => { const w = await world({ script: plays({ 'double-check': [no, no, no] }) }); await w.go(); assert.equal(open(w.store.get())[0].kind, 'deadlock'); return w; };
  const a = await deadlock(); await answer(a, { choice: ACCEPT_WORK }); assert.equal(steps(a, 'double-check').length, 3); assert.equal(a.t().stage, 'built');
  const b = await deadlock(); const fixes = steps(b, 'fix').length; await answer(b, { choice: FIX_WORK }); assert.equal(steps(b, 'fix').length, fixes + 1); assert.ok(steps(b, 'fix-instructions').at(-1).prompt.includes('Fix every issue the double check lists.')); assert.equal(b.t().stage, 'built');
});
test('a question about finished work can be ended by taking the work, without another check', async () => {
  const w = await world({ script: plays({ 'double-check': [{ verdict: 'issues', result: 'blocked', question: 'Who takes the pictures?' }] }) }); await w.go(); const item = open(w.store.get())[0];
  assert.equal(item.kind, 'question'); assert.deepEqual(item.choices, [ACCEPT_WORK]); assert.match(item.ask.options[0].means, /No further check runs/);
  await answer(w, { choice: ACCEPT_WORK }); assert.equal(w.t().stage, 'built'); assert.equal(steps(w, 'double-check').length, 1); assert.deepEqual(w.moves().at(-1), ['t1', 'dev review']);
});
test('an item from before there were cards gets one when the company starts', async () => {
  const w = await world({ script: plays({ 'double-check': [{ verdict: 'issues', result: 'blocked', question: 'Who takes the pictures?' }] }) }); await w.go();
  await w.store.update((st) => { delete st.door[0].ask; st.door[0].choices = null; }); await w.restart(plays({})); const item = open(w.store.get())[0];
  assert.equal(item.question, 'OE-1: Who takes the pictures?'); assert.deepEqual(item.choices, [ACCEPT_WORK]); assert.equal(item.ask.need, 'Who takes the pictures?'); await answer(w, { choice: ACCEPT_WORK }); assert.equal(w.t().stage, 'built'); assert.equal(w.runner.calls.length, 0);
});
test('JB\'s decision counts right after a restart, before any turn has run', async () => {
  const w = await world({ script: plays({ implement: [page], 'double-check': [noShots()] }) }); await w.go(); await w.restart(plays({})); await answer(w, { choice: SKIP_PICTURES }); assert.equal(w.t().stage, 'built'); assert.equal(w.runner.calls.length, 0);
});
test('a bot cannot name its own option like an answer of the company', async () => {
  const c = botAsk({ options: [{ label: 'accept the work AS it is', means: 'Go on with the check.' }, { label: 'Drop it', means: 'Leave the icon out.' }, { label: 'Wait', means: 'x' }], recommended: 'Accept the work as it is', because: 'y' });
  assert.deepEqual(c.options.map((o) => o.label), ['accept the work AS it is (as the bot means it)', 'Drop it (as the bot means it)', 'Wait']); assert.equal(c.recommended, c.options[0].label); assert.ok(c.options.every((o) => o.act === undefined));
  const card = { after: (o) => fs.writeFileSync(path.join(dirOf(o), 'double-check.json'), JSON.stringify({ result: 'blocked', summary: 's', question: 'Which layout?', options: [{ label: ACCEPT_WORK, means: 'Continue the check with the current layout.' }, { label: 'Stop', means: 'x' }], recommended: ACCEPT_WORK, because: 'it is close.' })) };
  const w = await world({ script: plays({ 'double-check': [card, 'hang'] }) }); await w.go(); const item = open(w.store.get())[0]; assert.equal(item.choices.length, 3); assert.equal(item.choices[2], ACCEPT_WORK);
  await answer(w, { choice: item.ask.recommended }); assert.equal(steps(w, 'double-check').length, 2, 'the check goes on'); assert.notEqual(w.t().stage, 'built');
});
test('a decision counts for the plan the card was about, and a plan that JB replaced by hand is reviewed', async () => {
  const no = { verdict: 'CHANGES' }; const w = await world({ script: plays({ 'review-plan': [no, no, no, 'hang'] }) }); await w.go(); const item = open(w.store.get())[0]; assert.match(item.ask.of.plan, /^[0-9a-f]{64}$/);
  await w.d.takeOver('t1'); fs.writeFileSync(path.join(w.t().worktree, '.superpowers/company/OE-1/plan.md'), '# another plan\n'); assert.equal(open(w.store.get()).length, 1, 'nothing moves while JB has it');
  await w.d.giveBack('t1'); await w.drain(); assert.equal(open(w.store.get()).length, 0, 'the card about the old plan is gone'); assert.equal(steps(w, 'review-plan').length, 4); assert.equal(steps(w, 'implement').length, 0);
});
test('answered while JB has the ticket, "Keep the plan" does not cover a plan he has replaced', async () => {
  const no = { verdict: 'CHANGES' }; const w = await world({ script: plays({ 'review-plan': [no, no, no, 'hang'] }) }); await w.go(); await w.d.takeOver('t1'); await answer(w, { choice: KEEP_PLAN });
  fs.writeFileSync(path.join(w.t().worktree, '.superpowers/company/OE-1/plan.md'), '# another plan\n'); await w.d.giveBack('t1'); await w.drain(); assert.equal(steps(w, 'implement').length, 0); assert.equal(steps(w, 'review-plan').length, 4);
});
test('work the Senior finished himself can be taken too, with no review after it', async () => {
  const no = { verdict: 'corrections' }; const w = await world({ script: plays({ 'review-code': [no, no], 'double-check': [{ verdict: 'issues', result: 'blocked', question: 'Good enough?' }] }) }); await w.go(); assert.equal(steps(w, 'takeover').length, 1);
  const reviews = steps(w, 'review-code').length; await answer(w, { choice: ACCEPT_WORK }); assert.equal(w.t().stage, 'built'); assert.equal(steps(w, 'review-code').length, reviews); assert.equal(steps(w, 'double-check').length, 1);
});
test('a waiver counts for the work it was given for, not for a rework', async () => {
  const w = await world({ script: plays({ implement: [page], 'double-check': [noShots(), noShots()] }) }); await w.go(); await answer(w, { choice: SKIP_PICTURES }); assert.equal(w.t().stage, 'built');
  w.cu.tasks.t1.status = 'qa failed'; await w.d.rework('t1', 'The total is wrong.'); await w.drain(); assert.equal(open(w.store.get())[0]?.kind, 'pictures');
});
