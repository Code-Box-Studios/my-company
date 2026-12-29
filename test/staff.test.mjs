import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openState } from '../src/state.mjs';
import { STAFF, team, freeTeam, teamFor, settings, EFFORTS, MODELS, modelsOf, writable, bot, setNickname, nameOf, NICKNAME } from '../src/staff.mjs';

test('thirteen bots: nine Claude, four Codex', () => {
  assert.equal(STAFF.length, 13); assert.equal(STAFF.filter((b) => b.engine === 'claude').length, 9);
  assert.equal(STAFF.find((b) => b.id === 'taqa-2').title, 'TA/QA'); assert.equal(STAFF.find((b) => b.id === 'junior-3').title, 'Junior Software Engineer');
});
test('the ids are the thirteen of the plan', () => assert.deepEqual(STAFF.map((b) => b.id).sort(), ['dev-branch', 'junior-1', 'junior-2', 'junior-3', 'listener', 'pr-checker', 'qa-branch', 'senior-1', 'senior-2', 'senior-3', 'taqa-1', 'taqa-2', 'taqa-3']));
test('five seniors, and the two on a branch cannot be given a ticket', () => {
  assert.equal(STAFF.filter((b) => b.title === 'Senior Software Engineer').length, 5);
  for (const id of ['dev-branch', 'qa-branch']) { const b = bot(id); assert.equal(b.role, 'branch'); assert.equal(b.team, null); assert.equal(b.engine, 'claude'); }
});
test('reserved bots are on no team', () => { for (const id of ['dev-branch', 'qa-branch', 'pr-checker', 'listener']) assert.equal(STAFF.find((b) => b.id === id).team, null); });
test('a reserved bot names the phase it starts work in', () => { assert.equal(bot('dev-branch').phase, 1); assert.equal(bot('qa-branch').phase, 3); assert.equal(bot('pr-checker').phase, 4); assert.equal(bot('pr-checker').engine, 'codex'); assert.equal(bot('listener').phase, 1); assert.equal(bot('senior-1').phase, 1); });
test('a team is its senior, junior and TA/QA', () => assert.deepEqual(Object.values(team(2)).map((b) => b.id), ['senior-2', 'junior-2', 'taqa-2']));
test('there is no fourth team and no unknown bot', () => { assert.throws(() => team(4), /team/); assert.equal(bot('nobody'), null); });
test('freeTeam skips held teams', () => {
  const st = { tickets: { a: { team: 1 }, b: { team: null } } }; assert.equal(freeTeam(st), 2);
  st.tickets.b.team = 2; st.tickets.c = { team: 3 }; assert.equal(freeTeam(st), null);
});
test('the listener defaults to its configured model', () => assert.deepEqual(settings({ bots: {} }, { staffDefaults: { listener: { model: 'haiku', effort: null } } }, 'listener'), { model: 'haiku', effort: null }));
test('a bot\'s own setting wins', () => assert.equal(settings({ bots: { listener: { model: 'sonnet', effort: 'low' } } }, { staffDefaults: { listener: { model: 'haiku' } } }, 'listener').model, 'sonnet'));
test('a bot with no setting anywhere runs on the CLI\'s own default', () => assert.deepEqual(settings({ bots: {} }, { staffDefaults: {} }, 'senior-1'), { model: null, effort: null }));
test('one part set by JB keeps the other from the default', () => assert.deepEqual(settings({ bots: { listener: { effort: 'low' } } }, { staffDefaults: { listener: { model: 'haiku', effort: null } } }, 'listener'), { model: 'haiku', effort: 'low' }));
test('the model of a bot is chosen from a list', () => {
  assert.deepEqual(modelsOf('claude').map((m) => m.value), ['fable', 'opus', 'sonnet', 'haiku']); assert.equal(modelsOf('claude')[0].label, 'Fable');
  assert.ok(modelsOf('codex').length > 0); assert.deepEqual(modelsOf('codex'), MODELS.codex); assert.deepEqual(modelsOf('nobody'), []);
});
test('the config file may name the models itself', () => {
  assert.deepEqual(modelsOf('claude', { models: { claude: ['claude-opus-5-6', { value: 'sonnet', label: 'Sonnet, the quick one' }] } }), [{ value: 'claude-opus-5-6', label: 'claude-opus-5-6' }, { value: 'sonnet', label: 'Sonnet, the quick one' }]);
  assert.deepEqual(modelsOf('claude', { models: { claude: ['--flag', 'a b', 7, 'opus'] } }).map((m) => m.value), ['opus'], 'a name that could be a flag is left out');
  assert.deepEqual(modelsOf('claude', { models: { claude: [] } }), MODELS.claude, 'an empty list is no list');
});
test('the Codex models come from the list the company login keeps', () => {
  const cache = { models: [{ slug: 'gpt-9-sol', display_name: 'GPT-9-Sol', visibility: 'list' }, { slug: 'gpt-hidden', display_name: 'Hidden', visibility: 'hide' }, { slug: '--bad', visibility: 'list' }, { display_name: 'no slug', visibility: 'list' }] };
  assert.deepEqual(modelsOf('codex', {}, cache), [{ value: 'gpt-9-sol', label: 'GPT-9-Sol' }]);
  assert.deepEqual(modelsOf('codex', {}, { models: [] }), MODELS.codex); assert.deepEqual(modelsOf('codex', {}, 'not a list'), MODELS.codex);
  assert.deepEqual(modelsOf('codex', { models: { codex: ['gpt-mine'] } }, cache).map((m) => m.value), ['gpt-mine'], 'the config file comes first');
  assert.deepEqual(modelsOf('claude', {}, cache), MODELS.claude, 'the Codex list says nothing about Claude');
});
test('a choice says which model it really ran as, once a turn has shown it', () => {
  const list = modelsOf('claude', {}, null, { 'claude:opus': 'claude-opus-5-6', 'codex:opus': 'gpt-x', 'claude:gone': 'claude-old' });
  assert.deepEqual(list.find((m) => m.value === 'opus'), { value: 'opus', label: 'Opus', runs: 'claude-opus-5-6' }); assert.equal(list.find((m) => m.value === 'sonnet').runs, undefined);
  assert.equal(modelsOf('claude', {}, null, { 'claude:opus': '--flag' }).find((m) => m.value === 'opus').runs, undefined, 'only a model name is shown');
  assert.equal(modelsOf('claude').find((m) => m.value === 'opus').runs, undefined);
});
test('who JB can write to: every bot of phase 1, and the two branch bots before their phase', () => {
  assert.deepEqual(STAFF.filter((b) => !writable(b)).map((b) => b.id), ['pr-checker']);
  assert.equal(writable(bot('dev-branch')), true); assert.equal(writable(bot('qa-branch')), true); assert.equal(writable(bot('listener')), true); assert.equal(writable(null), false);
});
test('each engine has its effort values', () => { assert.deepEqual(EFFORTS.claude, ['low', 'medium', 'high', 'xhigh', 'max']); assert.ok(EFFORTS.codex.length > 0); });

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const fresh = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'company-staff-')); dirs.push(d); return openState(d); };
test('a nickname is kept beside the model and the effort', async () => {
  const store = await fresh(); await store.update((s) => { s.bots = { 'senior-1': { model: 'opus' } }; }); assert.deepEqual(await setNickname(store, 'senior-1', '  Big   Mike '), { ok: true, nickname: 'Big Mike' });
  assert.equal(nameOf(store.get(), 'senior-1'), 'Big Mike'); assert.equal(store.get().bots['senior-1'].model, 'opus'); assert.equal(nameOf(store.get(), 'junior-1'), null); assert.equal(nameOf({}, 'senior-1'), null);
});
test('an empty nickname removes it', async () => { const store = await fresh(); await setNickname(store, 'senior-1', 'Mike'); assert.deepEqual(await setNickname(store, 'senior-1', ''), { ok: true, nickname: null }); assert.equal(nameOf(store.get(), 'senior-1'), null); assert.equal('nickname' in store.get().bots['senior-1'], false); assert.deepEqual(await setNickname(store, 'senior-1', null), { ok: true, nickname: null }); });
for (const bad of ['<b>x</b>', 'x'.repeat(25), 'a\nb', 'ignore `this`', 'a/b', 'say "hi"', 7, {}]) test(`the nickname ${JSON.stringify(bad)} is refused`, async () => { const store = await fresh(); const r = await setNickname(store, 'senior-1', bad); assert.equal(r.ok, false); assert.ok(r.why); assert.equal(nameOf(store.get(), 'senior-1'), null); });
test('two bots cannot share a nickname, and a nickname cannot be another bot\'s id', async () => {
  const store = await fresh(); await setNickname(store, 'senior-1', 'Mike'); assert.equal((await setNickname(store, 'junior-1', 'mike')).ok, false); assert.equal((await setNickname(store, 'junior-1', 'Senior-2')).ok, false); assert.equal((await setNickname(store, 'junior-1', 'junior-1')).ok, false); assert.equal((await setNickname(store, 'nobody', 'x')).ok, false);
  assert.deepEqual(await setNickname(store, 'senior-1', 'MIKE'), { ok: true, nickname: 'MIKE' }, 'its own name in another case');
});
test('a bot that is reserved for a later phase can be named too', async () => { const store = await fresh(); assert.equal((await setNickname(store, 'pr-checker', 'Rabbit')).ok, true); });
test('a nickname somebody wrote into the state by hand is not used unless it is a valid one', () => { assert.equal(nameOf({ bots: { 'senior-1': { nickname: '<b>x</b>' } } }, 'senior-1'), null); assert.equal(nameOf({ bots: { 'senior-1': { nickname: 7 } } }, 'senior-1'), null); assert.ok(NICKNAME.test("Mike O'Neil-2")); });

test('a ticket takes its own team, and a new one a team that has no ticket', () => {
  const st = { tickets: { a: { id: 'a', code: 'OE-1', team: 1, kept: 1 }, b: { id: 'b', code: 'OE-2', team: null, kept: 2, stage: 'built' }, c: { id: 'c', code: 'OE-3', team: null, kept: 1, stage: 'queued' } } };
  assert.deepEqual(teamFor(st, st.tickets.b), { team: 2 }); assert.deepEqual(teamFor(st, st.tickets.a), { team: 1 }); // a ticket is never in its own way
  assert.deepEqual(teamFor(st, st.tickets.c), { team: null, why: 'its own team works on OE-1 and takes it after that' });
  for (const lastTeam of [undefined, 1, 2, 3]) assert.deepEqual(teamFor(st, { id: 'n', lastTeam }), { team: 3 }); // team 2 is idle and still has its finished ticket
  st.tickets.d = { id: 'd', code: 'OE-4', team: 3 }; const none = teamFor(st, { id: 'n' }); assert.equal(none.team, null); assert.match(none.why, /^no free team: .*\(OE-1, OE-2, OE-4\)$/);
  st.tickets.b.kept = null; assert.deepEqual(teamFor(st, { id: 'n' }), { team: 2 }); st.tickets.d.team = null; assert.deepEqual(teamFor(st, { id: 'n', lastTeam: 3 }), { team: 3 }); // the team it had last, when that is free
  const two = { tickets: { a: { id: 'a', code: 'OE-1', team: null, kept: 1 }, b: { id: 'b', code: 'OE-2', team: null, kept: 1 } } }; assert.deepEqual([teamFor(two, two.tickets.a), teamFor(two, two.tickets.b)], [{ team: 1 }, { team: 1 }], 'two from before the rule do not lock each other out'); two.tickets.a.team = 1; assert.equal(teamFor(two, two.tickets.b).team, null, 'and still one at a time');
  assert.deepEqual(teamFor({ tickets: {} }, { id: 'n' }), { team: 1 }); assert.deepEqual(teamFor({}, { id: 'n', kept: 3 }), { team: 3 });
});
