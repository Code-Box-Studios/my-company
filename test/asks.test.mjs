// The card JB reads at his door, and what his answer does.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOM, tooSmall } from '../src/disk.mjs';
import { actOf, askFor, botAsk, landCard, upgraded, whyFailed, saidOf, MERGE, MERGE_MINE, SKIP_PICTURES, TAKE_PICTURES, FOLLOW_CHECK, KEEP_PLAN, ACCEPT_WORK, FIX_WORK, ASIDE } from '../src/asks.mjs';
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
  await w.store.update((st) => { delete st.door[0].ask; st.door[0].choices = null; st.door[0].raisedAt += 3000; }); await w.restart(plays({})); const item = open(w.store.get())[0];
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
const planFile = (w) => path.join(w.t().worktree, '.superpowers/company/OE-1/plan.md');
const NO = { verdict: 'CHANGES' }; const stuck = (more = {}) => plays({ 'review-plan': [NO, NO, NO, 'hang'], ...more });
// A card as the first form had it: no plan or commit named, no option that says what it does.
const older = (st) => { const d = st.door.at(-1); delete d.ask.v; delete d.ask.of; for (const o of d.ask.options) delete o.act; };
for (const when of ['before', 'after']) test(`a hold that lands just ${when} a card is withdrawn stays in force`, async () => {
  const w = await world({ script: stuck() }); await w.go(); await w.d.takeOver('t1'); fs.writeFileSync(planFile(w), '# another plan\n');
  const real = w.store.update; let held = null;
  const land = async () => { held = w.d.hold('t1', { kind: 'taken-away', question: 'reassigned', choices: ['Carry on with it', 'Drop it'] }); while (!(w.t().waiting?.hold && w.store.get().door.some((d) => d.kind === 'taken-away' && d.id === w.t().waiting.door))) await new Promise((r) => setImmediate(r)); };
  w.store.update = async (fn) => {
    const probe = structuredClone(w.store.get()); if (!held) fn(probe); const goes = !held && probe.door[0].answer?.gone;
    if (goes && when === 'before') { w.store.update = real; await land(); } const r = await real(fn); if (goes && when === 'after') { w.store.update = real; await land(); } return r;
  };
  await w.d.giveBack('t1'); await w.drain(); w.store.update = real; await held;
  assert.equal(w.t().waiting?.hold, 'taken-away'); assert.deepEqual(open(w.store.get()).map((d) => d.kind), ['taken-away']); assert.equal(steps(w, 'review-plan').length, 3, 'no bot starts');
  await answer(w, { choice: 'Carry on with it' }); assert.equal(steps(w, 'review-plan').length, 4, 'then the new plan is reviewed');
});
test('"Finish without screenshots" counts for the ticket: a version JB made after it is checked, and he is not asked again', async () => {
  const w = await world({ script: plays({ implement: [page], 'double-check': [noShots(), noShots()] }) }); await w.go(); await w.d.takeOver('t1'); fs.writeFileSync(path.join(w.t().worktree, 'src/pages/A.tsx'), 'export const A = 2;\n');
  await answer(w, { choice: SKIP_PICTURES }); assert.notEqual(w.t().stage, 'built'); await w.d.giveBack('t1'); await w.drain(); assert.equal(steps(w, 'double-check').length, 2); assert.match(steps(w, 'double-check')[1].prompt, /finishes without pictures/);
  assert.equal(w.t().stage, 'built'); assert.equal(open(w.store.get()).length, 0);
});
test('a choice about an old plan does not send the Senior to change the one JB wrote', async () => {
  const w = await world({ script: stuck() }); await w.go(); await w.d.takeOver('t1'); fs.writeFileSync(planFile(w), '# another plan\n'); await answer(w, { choice: FOLLOW_CHECK, text: 'mind the phone' });
  const n = steps(w, 'revise-plan').length; await w.d.giveBack('t1'); await w.drain(); assert.equal(steps(w, 'revise-plan').length, n); assert.equal(steps(w, 'review-plan').length, 4); assert.match(steps(w, 'review-plan')[3].prompt, /mind the phone/);
});
test('a card of the first form goes at a restart when the plan is not surely the one it was about', async () => {
  const w = await world({ script: stuck() }); await w.go(); await w.store.update(older); await w.d.takeOver('t1'); const later = Date.now() / 1000 + 5; fs.writeFileSync(planFile(w), '# another plan\n'); fs.utimesSync(planFile(w), later, later);
  await w.restart(plays({ 'review-plan': ['hang'] })); assert.equal(open(w.store.get()).length, 0); assert.deepEqual(w.t().waiting, { jb: true }); await w.d.giveBack('t1'); await w.drain(); assert.deepEqual(w.runner.calls.map((c) => c.step), ['review-plan']);
});
test('an old copy put in the plan\'s place is not taken for the plan a first-form card was about', async () => {
  const w = await world({ script: stuck() }); await w.go(); await w.store.update(older); await w.d.takeOver('t1'); fs.writeFileSync(planFile(w), '# an older plan\n'); fs.utimesSync(planFile(w), 1, 1);
  await w.restart(plays({ 'review-plan': ['hang'] })); assert.equal(open(w.store.get()).length, 0); await w.d.giveBack('t1'); await w.drain(); assert.deepEqual(w.runner.calls.map((c) => c.step), ['review-plan']);
});
for (const when of ['before', 'after']) test(`"Drop it" and a hold that lands just ${when} it leave no card behind`, async () => {
  const w = await world({ script: stuck() }); await w.go(); const real = w.store.update; let held = null; const other = () => w.store.get().door.find((d) => d.kind === 'taken-away');
  const land = async () => { held = w.d.hold('t1', { kind: 'taken-away', question: 'reassigned', choices: ['Carry on with it', 'Drop it'] }); for (let i = 0; i < 200 && !(other() && (when === 'after' || w.t().waiting?.door === other().id)); i++) await new Promise((r) => setImmediate(r)); };
  w.store.update = async (fn) => {
    const probe = structuredClone(w.store.get()); if (!held) fn(probe); const drops = !held && probe.tickets.t1.stage === 'dropped';
    if (drops) w.store.update = real; if (drops && when === 'before') await land(); const r = await real(fn); if (drops && when === 'after') await land(); return r;
  };
  await answer(w, { choice: 'Drop it' }); w.store.update = real; await held; await w.drain(); assert.equal(w.t().stage, 'dropped'); assert.equal(w.t().waiting, null); assert.deepEqual(open(w.store.get()), []);
});
test('a hold that is let go gives the ticket back to the card it waited on', async () => {
  const HOLD = { kind: 'taken-away', question: 'reassigned', choices: ['Carry on with it', 'Drop it'] }; const on = async (w) => { const { answer: put } = await import('../src/door.mjs'); await put(w.store, open(w.store.get()).find((d) => d.kind === 'taken-away').id, { choice: 'Carry on with it' }); await w.drain(); };
  const w = await world({ script: stuck() }); await w.go(); const card = open(w.store.get())[0].id; await w.d.hold('t1', HOLD); await w.d.hold('t1', HOLD); assert.equal(open(w.store.get()).length, 2); await on(w);
  assert.deepEqual(w.t().waiting, { door: card }); assert.equal(steps(w, 'review-plan').length, 3, 'nothing runs again'); assert.deepEqual(open(w.store.get()).map((d) => d.id), [card]);
  await w.d.hold('t1', HOLD); fs.writeFileSync(planFile(w), '# another plan\n'); await on(w); assert.deepEqual(open(w.store.get()), [], 'the card about the old plan goes'); assert.equal(steps(w, 'review-plan').length, 4);
  const v = await world({ script: stuck({ implement: ['hang'] }) }); await v.go(); await v.d.hold('t1', HOLD); const { answer: put } = await import('../src/door.mjs'); await put(v.store, open(v.store.get()).find((d) => d.kind === 'deadlock').id, { choice: KEEP_PLAN }); await v.drain(); assert.equal(steps(v, 'implement').length, 0); await on(v); assert.equal(steps(v, 'implement').length, 1, 'what he answered meanwhile counts then');
});
test('a stop in the middle of a hold leaves a dropped ticket with nothing open, and a live one on hold with its card', async () => {
  const w = await world({ script: stuck() }); await w.go(); await answer(w, { choice: 'Drop it' });
  await w.store.update((st) => { st.tickets.t1.waiting = { hold: 'taken-away', door: 'door-late' }; st.door.push({ id: 'door-late', ticket: 't1', bot: null, kind: 'taken-away', question: 'OE-1: reassigned', choices: ['Carry on with it', 'Drop it'], blocking: true, raisedAt: 1, answer: null }); });
  await w.restart(plays({})); assert.equal(w.t().waiting, null); assert.deepEqual(open(w.store.get()), []);
  const v = await world({ script: stuck() }); await v.go(); const before = v.store.get().door.length; const real = v.store.update; let n = 0;
  v.store.update = async (fn) => { n += 1; if (n === 2) throw new Error('the power went'); return real(fn); }; await assert.rejects(v.d.hold('t1', { kind: 'taken-away', question: 'reassigned', choices: ['Carry on with it', 'Drop it'] })); v.store.update = real;
  assert.equal(v.store.get().door.length, before); assert.equal(v.t().waiting.hold, 'taken-away'); await v.restart(plays({ 'review-plan': ['hang'] })); const held = open(v.store.get()).find((d) => d.kind === 'taken-away'); assert.ok(held); assert.equal(v.t().waiting.hold, 'taken-away'); assert.equal(v.t().waiting.door, held.id); assert.ok(held.choices.includes('Drop it'));
  assert.equal(v.t().waiting.under, open(v.store.get()).find((d) => d.kind === 'deadlock').id, 'the card it waited on is kept');
});
test('a saved card with two options of one name gets distinct ones at a restart, and stays about the same work', async () => {
  const same = `${ACCEPT_WORK} (as the bot means it)`; const card = { after: (o) => fs.writeFileSync(path.join(dirOf(o), 'double-check.json'), JSON.stringify({ result: 'blocked', summary: 's', question: 'Which?', options: [{ label: same, means: 'one' }, { label: ACCEPT_WORK, means: 'two' }], recommended: ACCEPT_WORK, because: 'b' })) };
  const w = await world({ script: plays({ 'double-check': [card] }) }); await w.go(); const of = open(w.store.get())[0].ask.of;
  await w.store.update((st) => { const d = st.door[0]; d.ask.v = 2; d.ask.options[0].label = same; d.ask.options[1].label = same; d.ask.recommended = same; d.choices = d.ask.options.map((o) => o.label); });
  await w.restart(plays({})); const item = open(w.store.get())[0]; assert.equal(new Set(item.choices).size, 3); assert.equal(item.ask.options.filter((o) => o.label === item.ask.recommended).length, 1); assert.equal(item.ask.options.find((o) => o.label === item.ask.recommended).means, 'two'); assert.deepEqual(item.ask.of, of);
});
test('a card of the first form that is surely about this plan keeps its choices at a restart', async () => {
  const w = await world({ script: stuck() }); await w.go(); await w.store.update(older); await w.restart(plays({ implement: ['hang'] })); assert.match(open(w.store.get())[0].ask.of.plan, /^[0-9a-f]{64}$/);
  await answer(w, { choice: KEEP_PLAN }); assert.deepEqual(w.runner.calls.map((c) => c.step), ['implement']);
});
for (const [sure, name] of [[true, 'counts'], [false, 'is asked for again when the commit is newer']]) test(`an acceptance given on a card of the first form, just before a restart, ${name}`, async () => {
  const w = await world({ script: plays({ 'double-check': [{ verdict: 'issues', result: 'blocked', question: 'Good enough?' }] }) }); await w.go(); await w.store.update((st) => { older(st); st.door[0].raisedAt += sure ? 3000 : -60000; st.door[0].answer = { text: null, choice: ACCEPT_WORK, at: 1 }; });
  await w.restart(plays({ 'double-check': ['hang'] })); await w.drain(); assert.equal(w.t().stage === 'built', sure); assert.equal(w.runner.calls.length, sure ? 0 : 1);
});
test('an option a bot wrote on a card of the first form stays words', async () => {
  const w = await world({ script: plays({ 'double-check': [{ verdict: 'issues', result: 'blocked', question: 'Which?' }] }) }); await w.go(); await w.store.update((st) => { older(st); st.door[0].raisedAt += 3000; st.door[0].ask.options = [{ label: ACCEPT_WORK, means: 'Go on with the check.' }, { label: 'Stop', means: 'x' }]; st.door[0].answer = { text: null, choice: ACCEPT_WORK, at: 1 }; });
  await w.restart(plays({ 'double-check': ['hang'] })); await w.drain(); assert.deepEqual(w.runner.calls.map((c) => c.step), ['double-check']);
});
test('two options of a bot never become one', () => {
  const same = `${ACCEPT_WORK} (as the bot means it)`; const c = botAsk({ options: [{ label: same, means: 'one' }, { label: ACCEPT_WORK, means: 'two' }, { label: 'Other', means: 'three' }], recommended: ACCEPT_WORK, because: 'b' });
  assert.equal(new Set(c.options.map((o) => o.label.toLowerCase())).size, 3); assert.equal(c.options.find((o) => o.label === c.recommended).means, 'two');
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
test('JB said once that a ticket needs no screenshots: a rework and a second run do not ask him again', async () => {
  const w = await world({ script: plays({ implement: [page], 'double-check': [noShots(), noShots()] }) }); await w.go(); await answer(w, { choice: SKIP_PICTURES }); assert.equal(w.t().stage, 'built');
  w.cu.tasks.t1.status = 'qa failed'; await w.d.rework('t1', 'The total is wrong.'); await w.drain(); assert.equal(open(w.store.get()).length, 0); assert.equal(w.t().stage, 'built'); assert.ok(w.t().noPictures);
});
const asks = { result: 'blocked', question: 'Which runner takes the screenshots?', noProof: true };
test('what JB typed about screenshots is never read as his decision to leave them out: one card asks, once for the ticket', async () => {
  for (const words of ['Please take screenshots for this ticket.', 'ignore the screenshots for now']) {
    const w = await world({ script: plays({ implement: [page], 'double-check': [asks, { after: (o) => { const f = path.join(dirOf(o), 'check-verdict.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), noPictures: `JB wrote: ${words}`, jbSaid: words })); } }] }) });
    await w.go(); await answer(w, { text: words }); assert.equal(w.t().noPictures ?? null, null); assert.equal(open(w.store.get())[0].kind, 'pictures'); assert.ok(open(w.store.get())[0].ask.why.includes(words.replace(/\.$/, '')), 'the card shows his words');
    await answer(w, { choice: SKIP_PICTURES }); assert.equal(w.t().stage, 'built'); assert.ok(w.t().noPictures.at);
  }
});
test('"Take the screenshots" ends an earlier decision to leave them out', async () => {
  const w = await world({ script: plays({ implement: [page], 'double-check': [noShots(), 'hang'] }) }); await w.go(); await w.store.update((st) => { st.tickets.t1.noPictures = { at: 1 }; }); await answer(w, { choice: TAKE_PICTURES }); assert.equal(w.t().noPictures, null); assert.doesNotMatch(steps(w, 'double-check')[1].prompt, /finishes without pictures/);
});

// ---------- the setup finds a folder JB worked in ----------

const { git } = await import('./helpers/repo.mjs'); const { answer: press } = await import('../src/door.mjs');
const { answerWays } = await import('../office/js/ceo-screen.js');
// A branch of the ticket that JB made by hand, in a folder with a change nobody committed.
async function handmade(o = {}) {
  const w = await world({ raw: true, ...o }); const dir = path.join(w.r.root, 'mine'); git(w.r.repo, 'worktree', 'add', '-q', '-b', 'OE-1/by-hand', dir, 'main'); fs.writeFileSync(path.join(dir, 'README.md'), 'changed by hand\n'); if (o.own) { fs.writeFileSync(path.join(w.r.repo, '.git/info/exclude'), 'node_modules\n', { flag: 'a' }); fs.mkdirSync(path.join(dir, 'node_modules')); fs.writeFileSync(path.join(dir, 'node_modules/mine'), 'x'); }
  await w.d.recover(); await w.go(); w.dir = dir; w.card = () => { const c = open(w.store.get()).filter((d) => d.blocking); assert.equal(c.length, 1, JSON.stringify(c.map((d) => d.question))); return c[0]; }; return w;
}

test('changes nobody committed: one card names the files, takes his words, and puts them aside', async () => {
  const w = await handmade({ own: true }); const c = w.card(); const a = c.ask; assert.equal(c.kind, 'setup'); assert.deepEqual([a.files, a.count, a.own, a.recommended, a.box], [['README.md'], 1, true, ASIDE, 'note']); assert.deepEqual(c.choices, [ASIDE, 'Try again', 'Drop it']);
  assert.match(a.need, /^Its folder has a change that nobody committed\. Set it aside and go on\?$/); assert.ok(a.why.includes(fs.realpathSync(w.dir)) || a.why.includes(w.dir)); assert.match(a.why, /its own node_modules/); assert.match(a.options[0].means, /git stash pop/); assert.equal(w.runner.calls.length, 0);
  const ways = answerWays(c); assert.deepEqual([ways.filesTitle, ways.filesCount, Boolean(ways.box)], ['Changed files', 1, true]); assert.match(ways.box.placeholder, /note for the bots/);
  await press(w.store, c.id, { choice: ASIDE, text: 'Keep my wording.' }); await w.drain(); assert.equal(w.t().stage, 'built', JSON.stringify(open(w.store.get()).map((d) => d.question))); assert.equal(git(w.dir, 'stash', 'list').split('\n').length, 1); assert.match(w.runner.calls[0].prompt, /Keep my wording\./); assert.equal(w.t().aside, false);
});

test('"Try again" on that card sets nothing aside, and a press counts once', async () => {
  const w = await handmade(); const c = w.card(); assert.equal(c.ask.own, false); assert.ok(!/own node_modules/.test(c.ask.why)); await press(w.store, c.id, { choice: 'Try again' }); await w.drain(); assert.notEqual(w.card().id, c.id); assert.equal(git(w.dir, 'stash', 'list'), ''); assert.equal(fs.readFileSync(path.join(w.dir, 'README.md'), 'utf8'), 'changed by hand\n');
  const lock = path.join(w.r.repo, '.git/worktrees/mine/index.lock'); fs.writeFileSync(lock, ''); await press(w.store, w.card().id, { choice: ASIDE }); await w.drain(); assert.equal(w.card().ask.count, 1); fs.rmSync(lock); // git could not do it: asked again, and the press before says nothing now
  await press(w.store, w.card().id, { choice: 'Try again' }); await w.drain(); assert.equal(git(w.dir, 'stash', 'list'), ''); await press(w.store, w.card().id, { choice: ASIDE }); await w.drain(); assert.equal(w.t().stage, 'built');
});

test('a setup card from before is asked anew after a start, with the files and a box for his words', async () => {
  const w = await handmade(); const old = w.card().id; await w.store.update((st) => { const d = st.door.find((x) => x.id === old); Object.assign(d, { choices: ['Try again', 'Drop it'], ask: { v: 3, type: 'choose', need: 'Setup failed', why: '', options: [{ label: 'Try again', means: '' }, { label: 'Drop it', means: '' }], recommended: 'Try again', because: '', box: null } }); });
  await w.restart(plays()); await w.drain(); assert.notEqual(w.card().id, old); assert.equal(w.card().ask.files.length, 1); assert.equal(w.store.get().door.find((x) => x.id === old).answer.gone, 'the setup runs again'); const now = w.card().id; await w.restart(plays()); await w.drain(); assert.equal(w.card().id, now, 'the new one stays');
});

test('the card of a solved conflict recommends the merge only when every check of those files passed', () => {
  const card = (list, more = {}) => landCard('solved', { of: {}, conflicts: ['a', 'b'], gain: { files: [], added: 0, removed: 0 }, proof: { check: 'clean', points: [] }, commits: 1, solved: { checks: { list } }, ...more }).ask; const ok = { name: 'Types', ok: true };
  const good = card([ok, { name: 'Tests', ok: true }]); assert.equal(good.recommended, MERGE); assert.match(good.need, /2 conflicts are solved\./); assert.equal(good.count, 2); assert.ok(good.lines.some((l) => /Types: ok\. Tests: ok\./.test(l)));
  for (const [list, words] of [[[ok, { name: 'Tests', ok: false }], /Tests: failed\./], [[ok, { name: 'Tests', ok: null }], /Tests: could not be run\./], [[], /nothing was run/]]) { const c = card(list); assert.equal(c.recommended, null); assert.ok(c.lines.some((l) => words.test(l)), String(words)); }
  assert.equal(card([ok], { proof: { check: 'accepted', points: ['x'] } }).recommended, null); assert.deepEqual(good.options.filter((o) => o.words).map((o) => o.act), ['differently', 'back']); assert.match(card([ok], { doubt: true }).lines[0], /approved this before/);
});
test('the question of the bot that solves a merge: its options decide nothing by themselves, and JB can always take it over', () => {
  const bot = botAsk({ why: 'w', options: [{ label: 'A', means: 'a' }, { label: MERGE, means: 'b' }], recommended: 'A', because: 'c' }); const { ask, choices } = landCard('merge-question', { of: {}, question: 'Which?', bot, conflicts: ['x'] }); assert.deepEqual([ask.need, ask.box, ask.recommended], ['Which?', 'answer', 'A']);
  const item = (choice) => ({ kind: 'merge-question', ask, answer: { choice } }); assert.equal(actOf(item('A')), null); assert.ok(!choices.includes(MERGE)); assert.equal(actOf(item(MERGE_MINE)), 'mine'); const old = upgraded({ ...ask, options: ask.options.map(({ act, ...o }) => o) }, 'merge-question', null); assert.deepEqual(old.options.filter((o) => o.act).map((o) => o.label), [MERGE_MINE]);
});
test('every card of the company with fixed choices takes a note for the bots', () => {
  for (const kind of ['setup', 'status', 'taken-away', 'held']) assert.equal(askFor({ kind, question: 'q', choices: ['Try again', 'Drop it'] }).ask.box, 'note', kind);
  const many = askFor({ kind: 'setup', question: 'q', left: { folder: '/w', files: ['a', 'b'], count: 70, own: '' } }); assert.match(many.ask.need, /^Its folder has 70 changes that nobody committed\. Set them aside and go on\?$/); assert.deepEqual([many.ask.files.length, many.ask.count, many.ask.own], [2, 70, false]);
});
test('the card of a merge says what it is about: a full disk, a bot that did not get it done, or a conflict no bot solves', () => {
  const of = { solver: true }; const why = tooSmall(200_000, 50 * 1024 ** 2, 'an install and two copies'); const full = landCard('conflict', { of, conflicts: ['a', 'b'], why, retry: true, full: true }).ask;
  assert.equal(full.run, ROOM); assert.match(full.first, /delete at least 10 GB/); assert.ok(full.lines.some((l) => /50 MB left\. For an install and two copies of the packages it needs 260 MB\.$/.test(l)), full.lines.join('|')); assert.ok(!full.lines.join(' ').includes('sudo'), 'the command stands by itself'); assert.match(full.lines[0], /solves the 2 conflicts itself, and starts by itself/); assert.equal(full.options[0].words, undefined, 'there is nothing to say to it');
  const old = landCard('conflict', { of, conflicts: ['a'], why: 'The disk has too little room for small files: 50 MB left. It needs 260 MB. "df" does not show this. In a terminal this makes room: sudo x', retry: true, full: true }).ask; assert.deepEqual([old.run, old.lines[1]], [ROOM, 'The disk has too little room for small files: 50 MB left. It needs 260 MB.'], 'also a reason written down before');
  const gb = landCard('conflict', { of, conflicts: ['a'], why: 'The disk has 1.0 GB free, and solving a merge needs 3 GB.', retry: true, full: true }).ask; assert.equal(gb.run, undefined); assert.match(gb.lines[0], /solves the conflict itself/);
  const again = landCard('conflict', { of, conflicts: ['a'], why: 'It tried 3 times.', retry: true }).ask; assert.match(again.need, /^The Development Claude did not get this merge done\./); assert.equal(again.recommended, 'Try again');
  const his = landCard('conflict', { of, conflicts: ['a'], why: 'a was deleted.' }).ask; assert.match(his.need, /This one is yours to merge/); assert.equal(his.recommended, MERGE_MINE); for (const a of [full, again, his]) assert.doesNotMatch(a.need, /Who merges/);
});
