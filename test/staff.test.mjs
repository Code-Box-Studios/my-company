import test from 'node:test';
import assert from 'node:assert/strict';
import { STAFF, team, freeTeam, settings, EFFORTS, bot } from '../src/staff.mjs';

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
test('a reserved bot names the phase it starts work in', () => { assert.equal(bot('dev-branch').phase, 2); assert.equal(bot('qa-branch').phase, 3); assert.equal(bot('pr-checker').phase, 4); assert.equal(bot('pr-checker').engine, 'codex'); assert.equal(bot('listener').phase, 1); assert.equal(bot('senior-1').phase, 1); });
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
test('each engine has its effort values', () => { assert.deepEqual(EFFORTS.claude, ['low', 'medium', 'high', 'xhigh', 'max']); assert.ok(EFFORTS.codex.length > 0); });
