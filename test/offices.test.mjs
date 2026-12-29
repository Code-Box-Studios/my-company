import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openState } from '../src/state.mjs';
import { BUILTIN, officesOf, addCompany, addRepoOffice, renameOffice, removeOffice, hideOffice, placeOf, officesOfTicket, staffedRepos } from '../src/offices.mjs';
import { resolveTarget } from '../src/listener.mjs';
import { fakeWorld, cleanup, ME } from './helpers/fake-clickup.mjs';

const dirs = [];
test.after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); cleanup(); });

// A made-up home: two repositories where the built-in companies keep theirs, and a client folder with one more.
async function fresh() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'company-offices-'))); dirs.push(home);
  for (const d of ['Documents/Github/fe/.git', 'Documents/cbs/site/.git', 'Clients/acme/app/.git', 'Clients/zeta', 'wt', '.local/state/my-company']) fs.mkdirSync(path.join(home, d), { recursive: true });
  fs.writeFileSync(path.join(home, 'a-file'), 'x'); fs.symlinkSync('/etc', path.join(home, 'link-to-etc'));
  const stateDir = path.join(home, '.local/state/my-company');
  const cfg = { stateDir, repos: [{ name: 'fe', path: path.join(home, 'Documents/Github/fe'), worktreeDir: path.join(home, 'wt'), office: 'browns', clickupLists: ['L1'] }] };
  const store = await openState(stateDir);
  return { home, cfg, store, stateDir, env: { cfg, home } };
}
const acme = async (f) => { assert.equal((await addCompany(f.store, { name: 'Acme', folder: '~/Clients/acme' }, f.env)).ok, true); assert.equal((await addRepoOffice(f.store, { name: 'App', company: 'co-acme', folder: '~/Clients/acme/app' }, f.env)).ok, true); };

test('with nothing added there are the two companies, and a config repo is a room of its company', async () => {
  const { cfg, home } = await fresh(); const o = officesOf({}, cfg, home); assert.deepEqual(o.companies.map((c) => c.id), ['browns', 'cbs']); assert.deepEqual(o.companies.map((c) => [c.name, c.builtin, c.folder]), [['Browns Office', true, path.join(home, 'Documents/Github')], ['Code Box Studios', true, path.join(home, 'Documents/cbs')]]);
  const fe = o.companies[0].repos[0]; assert.deepEqual([fe.id, fe.company, fe.fromConfig, fe.staffed, fe.lists], ['browns/fe', 'browns', true, true, ['L1']]); assert.deepEqual(fe.folders, [path.join(home, 'Documents/Github/fe'), path.join(home, 'wt')]); assert.deepEqual(o.companies[0].lists, ['L1']); assert.deepEqual(o.companies[1].lists, []); assert.deepEqual(o.unplaced, []);
  assert.equal(BUILTIN.length, 2);
});
test('a config repo with no office key is a room of Browns Office, where the bots work', async () => {
  const { cfg, home } = await fresh(); const bare = { ...cfg, repos: [{ ...cfg.repos[0], office: undefined }] }; assert.equal(officesOf({}, bare, home).companies[0].repos[0].staffed, true); assert.deepEqual(staffedRepos(bare).map((r) => r.name), ['fe']);
});
test('a config repo whose office is not a known company is placed nowhere and is not a place the bots work', async () => {
  const { cfg, home } = await fresh();
  const typo = { ...cfg, repos: [...cfg.repos, { name: 'x', path: path.join(home, 'Documents/Github/x'), worktreeDir: path.join(home, 'wt'), office: 'brwons', clickupLists: ['L7'] }] };
  const o = officesOf({}, typo, home); assert.deepEqual(o.unplaced.map((r) => [r.id, r.staffed, r.company]), [['unplaced/x', false, null]]); assert.ok(!o.companies[0].repos.some((r) => r.name === 'x')); assert.deepEqual(staffedRepos(typo).map((r) => r.name), ['fe']);
  // A ticket that passes every earlier check of resolveTarget: in JB's list, read fresh, assigned to JB, with a code in its name. Only its list's repo is in question.
  const w = await fakeWorld({ 7: 'selected for development' }, { list: { 7: 'L7' } });
  const r = await resolveTarget('7', { cfg: typo, snapshot: [{ id: '7' }], clickup: w.clickup, me: ME }); assert.equal(r.ok, false); assert.match(r.why, /no repo is configured for the list/);
  const good = { ...typo, repos: typo.repos.map((x) => (x.name === 'x' ? { ...x, office: 'browns' } : x)) }; assert.equal((await resolveTarget('7', { cfg: good, snapshot: [{ id: '7' }], clickup: w.clickup, me: ME })).target.repo, 'x'); // the same ticket is a target once the key is right
});
test('a config repo that names a company JB added is a room there, and still gets no bots', async () => {
  const f = await fresh(); await acme(f); const cfg = { ...f.cfg, repos: [...f.cfg.repos, { name: 'portal', path: path.join(f.home, 'Clients/acme/portal'), worktreeDir: path.join(f.home, 'wt2'), office: 'co-acme', clickupLists: ['L8'] }] };
  const o = officesOf(f.store.get(), cfg, f.home); const room = o.companies.find((c) => c.id === 'co-acme').repos.find((r) => r.id === 'co-acme/portal'); assert.deepEqual([room.fromConfig, room.staffed, room.lists], [true, false, ['L8']]); assert.deepEqual(o.unplaced, []);
  const w = await fakeWorld({ 8: 'selected for development' }, { list: { 8: 'L8' } });
  for (const offices of [undefined, o]) { const r = await resolveTarget('8', { cfg, snapshot: [{ id: '8' }], clickup: w.clickup, me: ME, offices }); assert.equal(r.ok, false); assert.match(r.why, /no repo is configured for the list/); }
  assert.equal((await removeOffice(f.store, 'co-acme', { cfg, home: f.home })).ok, false, 'a company a config repo belongs to stays');
});
test('a company JB adds is listed, kept in the state, and gets no bots', async () => {
  const { store, env, cfg, home } = await fresh(); const r = await addCompany(store, { name: 'Acme', folder: '~/Clients/acme' }, env); assert.equal(r.ok, true); assert.equal(r.office.id, 'co-acme'); assert.equal(r.office.folder, path.join(home, 'Clients/acme'));
  assert.equal((await addRepoOffice(store, { name: 'App', company: 'co-acme', folder: '~/Clients/acme/app' }, env)).office.id, 'co-acme/app');
  const co = officesOf(store.get(), cfg, home).companies.find((c) => c.id === 'co-acme'); assert.deepEqual(co.repos.map((x) => [x.id, x.staffed, x.fromConfig]), [['co-acme/app', false, false]]); assert.equal(co.builtin, false); assert.deepEqual(staffedRepos(cfg, officesOf(store.get(), cfg, home)).map((x) => x.name), ['fe']);
  assert.deepEqual(store.get().offices.companies, [{ id: 'co-acme', name: 'Acme', folder: path.join(home, 'Clients/acme') }]);
});
test('a repo office JB adds under Browns Office is watch-only too', async () => {
  const { store, env, cfg, home } = await fresh(); fs.mkdirSync(path.join(home, 'Documents/Github/be/.git'), { recursive: true }); await addRepoOffice(store, { name: 'be', company: 'browns', folder: '~/Documents/Github/be' }, env);
  assert.equal(officesOf(store.get(), cfg, home).companies[0].repos.find((x) => x.id === 'browns/be').staffed, false);
});
test('two offices whose names give the same slug get different ids', async () => {
  const { store, env, home } = await fresh(); fs.mkdirSync(path.join(home, 'Clients/b')); const a = await addCompany(store, { name: 'A & B', folder: '~/Clients/acme' }, env); const b = await addCompany(store, { name: 'A + B', folder: '~/Clients/b' }, env);
  assert.deepEqual([a.office.id, b.office.id], ['co-a-b', 'co-a-b-2']);
});

const bad = [['an empty name', { name: '  ', folder: '~/Clients/acme' }], ['a name of 41 characters', { name: 'x'.repeat(41), folder: '~/Clients/acme' }], ['a name with a control character', { name: 'a\u0007b', folder: '~/Clients/acme' }], ['a name with markup', { name: '<b>Acme</b>', folder: '~/Clients/acme' }], ['a name with a quote mark', { name: 'Ac"me', folder: '~/Clients/acme' }], ['a name with a backtick', { name: 'Ac`me`', folder: '~/Clients/acme' }], ['a name with a line break', { name: 'Ac\nme', folder: '~/Clients/acme' }], ['a name with a slash', { name: 'Ac/me', folder: '~/Clients/acme' }], ['a name that is not text', { name: 7, folder: '~/Clients/acme' }], ['the name of another company', { name: 'browns office', folder: '~/Clients/acme' }],
  ['a relative folder', { name: 'A', folder: 'Clients/acme' }], ['no folder', { name: 'A' }], ['a folder that is not there', { name: 'A', folder: '~/nope' }], ['a file', { name: 'A', folder: '~/a-file' }], ['a folder outside home', { name: 'A', folder: '/etc' }], ['home itself', { name: 'A', folder: '~' }], ['the state folder', { name: 'A', folder: '<stateDir>' }], ['a folder inside the state folder', { name: 'A', folder: '<stateDir>/sub' }], ['a link that leaves home', { name: 'A', folder: '~/link-to-etc' }], ['a folder another company has', { name: 'A', folder: '~/Documents/cbs' }]];
for (const [what, input] of bad) test(`a company with ${what} is refused and nothing is stored`, async () => {
  const { store, env, stateDir } = await fresh(); fs.mkdirSync(path.join(stateDir, 'sub'), { recursive: true });
  const r = await addCompany(store, { ...input, ...(typeof input.folder === 'string' ? { folder: input.folder.replace('<stateDir>', stateDir) } : {}) }, env); assert.equal(r.ok, false); assert.ok(r.why); assert.equal(store.get().offices, undefined);
});
test('each refusal says what is wrong', async () => {
  const { store, env } = await fresh(); const why = async (input) => (await addCompany(store, input, env)).why;
  assert.match(await why({ name: '<b>', folder: '~/Clients/acme' }), /letters, digits/); assert.match(await why({ name: 'Browns Office', folder: '~/Clients/acme' }), /already/); assert.match(await why({ name: 'A', folder: 'x' }), /full path/); assert.match(await why({ name: 'A', folder: '~/nope' }), /does not exist/);
  assert.match(await why({ name: 'A', folder: '~/a-file' }), /not a folder/); assert.match(await why({ name: 'A', folder: '/etc' }), /inside your home/); assert.match(await why({ name: 'A', folder: '~/link-to-etc' }), /inside your home/); assert.match(await why({ name: 'A', folder: '~' }), /home folder itself/);
});
test('a repo office needs a repository, a company that is there, and a folder no other repo office has', async () => {
  const f = await fresh(); await acme(f); const add = (o) => addRepoOffice(f.store, o, f.env);
  assert.match((await add({ name: 'Zeta', company: 'co-acme', folder: '~/Clients/zeta' })).why, /repository/); assert.match((await add({ name: 'Zeta', company: 'nope', folder: '~/Documents/cbs/site' })).why, /no company/);
  assert.match((await add({ name: 'Front', company: 'browns', folder: '~/Documents/Github/fe' })).why, /already/); assert.match((await add({ name: 'Again', company: 'co-acme', folder: '~/Clients/acme/app' })).why, /already/); assert.match((await add({ name: 'app', company: 'co-acme', folder: '~/Documents/cbs/site' })).why, /already/, 'the name, without case');
  assert.equal((await add({ name: 'App', company: 'cbs', folder: '~/Documents/cbs/site' })).ok, true, 'the same name in another company is fine'); assert.equal(f.store.get().offices.repos.length, 2);
});
test('the ninth company and the ninth repo office of a company are refused', async () => {
  const { store, env, home } = await fresh();
  for (let i = 1; i <= 7; i++) { fs.mkdirSync(path.join(home, `Clients/c${i}/r/.git`), { recursive: true }); const r = await addCompany(store, { name: `C${i}`, folder: `~/Clients/c${i}` }, env); assert.equal(r.ok, i <= 6, `company ${i + 2}`); if (i === 7) assert.match(r.why, /8 companies/); }
  for (let i = 1; i <= 8; i++) { fs.mkdirSync(path.join(home, `Documents/Github/r${i}/.git`), { recursive: true }); const r = await addRepoOffice(store, { name: `R${i}`, company: 'browns', folder: `~/Documents/Github/r${i}` }, env); assert.equal(r.ok, i <= 7, `repo office ${i + 1}`); if (i === 8) assert.match(r.why, /8 repo offices/); }
});
test('a new name is held to the same rule as a first name', async () => {
  const { store, env, cfg, home } = await fresh(); assert.equal((await renameOffice(store, 'browns', '<i>B</i>', env)).ok, false); assert.equal((await renameOffice(store, 'browns', 'code box studios', env)).ok, false); assert.equal(officesOf(store.get(), cfg, home).companies[0].name, 'Browns Office'); assert.equal(store.get().offices, undefined);
});
test('a built-in company can be renamed and not removed', async () => {
  const { store, env, cfg, home } = await fresh(); assert.equal((await renameOffice(store, 'browns', 'Browns', env)).ok, true); assert.equal(officesOf(store.get(), cfg, home).companies[0].name, 'Browns'); assert.equal((await removeOffice(store, 'browns', env)).ok, false); assert.equal((await removeOffice(store, 'browns/fe', env)).ok, false);
  assert.equal((await renameOffice(store, 'browns/fe', 'Frontend', env)).ok, true); const fe = officesOf(store.get(), cfg, home).companies[0].repos[0]; assert.deepEqual([fe.id, fe.name, fe.staffed], ['browns/fe', 'Frontend', true]); assert.deepEqual(staffedRepos(cfg, officesOf(store.get(), cfg, home)).map((r) => r.name), ['fe'], 'a new name on the door does not change which repository it is');
  assert.equal((await renameOffice(store, 'browns', 'Browns', env)).ok, true, 'its own name again');
});
test('what JB added can be renamed, and an id that is not there cannot', async () => {
  const f = await fresh(); await acme(f); assert.equal((await renameOffice(f.store, 'co-acme', 'Acme Ltd', f.env)).ok, true); assert.equal((await renameOffice(f.store, 'co-acme/app', 'Mobile', f.env)).ok, true);
  const co = officesOf(f.store.get(), f.cfg, f.home).companies[2]; assert.deepEqual([co.id, co.name, co.repos[0].id, co.repos[0].name], ['co-acme', 'Acme Ltd', 'co-acme/app', 'Mobile']);
  for (const id of ['nope', 'co-acme/nope', 'unplaced/x', '', null]) { assert.equal((await renameOffice(f.store, id, 'X', f.env)).ok, false); assert.equal((await removeOffice(f.store, id, f.env)).ok, false); }
});
test('removing a company takes its added repo offices with it', async () => {
  const f = await fresh(); await acme(f); assert.equal((await removeOffice(f.store, 'co-acme', f.env)).ok, true); const o = officesOf(f.store.get(), f.cfg, f.home);
  assert.deepEqual(o.companies.map((c) => c.id), ['browns', 'cbs']); assert.deepEqual(f.store.get().offices.repos, []); assert.equal((await addCompany(f.store, { name: 'Acme', folder: '~/Clients/acme' }, f.env)).office.id, 'co-acme');
});
test('one added repo office can be removed alone', async () => { const f = await fresh(); await acme(f); assert.equal((await removeOffice(f.store, 'co-acme/app', f.env)).ok, true); assert.deepEqual(officesOf(f.store.get(), f.cfg, f.home).companies[2].repos, []); });
test('where a session is shown', async () => {
  const f = await fresh(); await acme(f); const o = officesOf(f.store.get(), f.cfg, f.home); const at = (p) => placeOf(path.join(f.home, p), o);
  assert.deepEqual(at('Documents/Github/fe/src'), { company: 'browns', repo: 'browns/fe' }); assert.deepEqual(at('wt/OE-1-x'), { company: 'browns', repo: 'browns/fe' }); // a ticket worktree
  assert.deepEqual(at('Documents/Github/other'), { company: 'browns', repo: null }); assert.deepEqual(at('Clients/acme/app'), { company: 'co-acme', repo: 'co-acme/app' }); assert.deepEqual(at('Clients/acme'), { company: 'co-acme', repo: null }); assert.deepEqual(at('Music'), { company: null, repo: null });
  assert.deepEqual(at('Documents/Github/fe-old'), { company: 'browns', repo: null }); // a name that only starts the same is not inside
  assert.deepEqual(at('Documents/cbs/site/x'), { company: 'cbs', repo: null }); assert.deepEqual(placeOf(null, o), { company: null, repo: null });
});
test('a ticket belongs to every repo office that has its list', async () => {
  const { cfg, home } = await fresh(); const two = { ...cfg, repos: [...cfg.repos, { name: 'be', path: path.join(home, 'Documents/Github/be'), worktreeDir: path.join(home, 'wt'), clickupLists: ['L1', 'L2'] }] }; const o = officesOf({}, two, home);
  assert.deepEqual(officesOfTicket({ listId: 'L2' }, o), [{ company: 'browns', repo: 'browns/be' }]); assert.deepEqual(officesOfTicket({ listId: 'L1' }, o), [{ company: 'browns', repo: 'browns/fe' }, { company: 'browns', repo: 'browns/be' }]); assert.deepEqual(officesOfTicket({ listId: 'L9' }, o), []); assert.deepEqual(officesOfTicket({}, o), []);
  assert.deepEqual(officesOfTicket({ listId: 1 }, officesOf({}, { repos: [{ name: 'n', path: '/x', clickupLists: [1] }] }, home)), [{ company: 'browns', repo: 'browns/n' }], 'a list id is compared as text');
});
test('only a repo office the bots work in can be a target', async () => {
  const f = await fresh(); await acme(f); const w = await fakeWorld({ 1: 'selected for development', 9: 'selected for development' }, { list: { 1: 'L1', 9: 'L9' } }); const offices = officesOf(f.store.get(), f.cfg, f.home);
  const no = await resolveTarget('9', { cfg: f.cfg, snapshot: [{ id: '9' }], clickup: w.clickup, me: ME, offices }); assert.equal(no.ok, false); assert.match(no.why, /no repo/);
  assert.equal((await resolveTarget('1', { cfg: f.cfg, snapshot: [{ id: '1' }], clickup: w.clickup, me: ME, offices })).target.repo, 'fe');
});

test('JB hides an office and shows it again, and nothing but the flag changes', async () => {
  const f = await fresh(); await acme(f); const all = () => officesOf(f.store.get(), f.cfg, f.home); const flags = () => all().companies.flatMap((c) => [[c.id, c.hidden], ...c.repos.map((r) => [r.id, r.hidden])]);
  assert.deepEqual(flags(), [['browns', false], ['browns/fe', false], ['cbs', false], ['co-acme', false], ['co-acme/app', false]]); assert.deepEqual(all().companies.map((c) => c.home), [true, false, false]);
  for (const id of ['browns/fe', 'cbs', 'co-acme/app']) assert.deepEqual(await hideOffice(f.store, id, true, f.env), { ok: true, office: { id, hidden: true } });
  assert.deepEqual(flags(), [['browns', false], ['browns/fe', true], ['cbs', true], ['co-acme', false], ['co-acme/app', true]]);
  // what the bots may work in, which office a ticket belongs to and where a folder is shown are as before
  assert.deepEqual(staffedRepos(f.cfg, all()).map((r) => r.name), ['fe']); assert.deepEqual(officesOfTicket({ listId: 'L1' }, all()), [{ company: 'browns', repo: 'browns/fe' }]); assert.equal(placeOf(path.join(f.home, 'Documents/Github/fe/src'), all()).repo, 'browns/fe');
  assert.equal((await hideOffice(f.store, 'cbs', true, f.env)).ok, true); assert.deepEqual(f.store.get().offices.hidden.filter((x) => x === 'cbs'), ['cbs']); // twice is once
  assert.equal((await renameOffice(f.store, 'cbs', 'CBS', f.env)).ok, true); assert.equal(all().companies[1].hidden, true); // a rename keeps it hidden
  assert.equal((await hideOffice(f.store, 'cbs', false, f.env)).ok, true); assert.equal(all().companies[1].hidden, false);
  assert.equal((await removeOffice(f.store, 'co-acme', f.env)).ok, true); assert.deepEqual(f.store.get().offices.hidden, ['browns/fe']); // a removed office leaves no flag behind
});
test('the company the bots live in cannot be hidden, and what is not an office or not yes or no is refused', async () => {
  const f = await fresh(); const no = await hideOffice(f.store, 'browns', true, f.env); assert.equal(no.ok, false); assert.match(no.why, /the bots live in Browns Office: it stays on the campus\. Its repo offices can be hidden one by one/);
  assert.equal((await hideOffice(f.store, 'browns', false, f.env)).ok, true); // showing it is never refused
  for (const id of ['nope', 'browns/nope', 'unplaced/x', '', null]) assert.equal((await hideOffice(f.store, id, true, f.env)).ok, false, String(id));
  for (const bad of [undefined, null, 'true', 1, {}]) assert.deepEqual(await hideOffice(f.store, 'cbs', bad, f.env), { ok: false, why: 'hidden is true or false' });
  assert.deepEqual(f.store.get().offices?.hidden ?? [], []);
});

test('the bots begin to work in the folder of an office JB added: it stays one office, with the name he gave it', async () => {
  const f = await fresh(); fs.mkdirSync(path.join(f.home, 'Documents/Github/be/.git'), { recursive: true }); assert.equal((await addRepoOffice(f.store, { name: 'My backend', company: 'browns', folder: '~/Documents/Github/be' }, f.env)).ok, true); const old = f.store.get().offices.repos[0].id; assert.equal((await hideOffice(f.store, old, true, f.env)).ok, true);
  const cfg = { ...f.cfg, repos: [...f.cfg.repos, { name: 'be', path: path.join(f.home, 'Documents/Github/be'), worktreeDir: path.join(f.home, 'wt2'), office: 'browns', clickupLists: ['L1'] }] }; const env = { cfg, home: f.home }; const rooms = () => officesOf(f.store.get(), cfg, f.home).companies[0].repos.map((r) => [r.id, r.name, r.staffed, r.hidden]);
  assert.deepEqual(rooms(), [['browns/fe', 'fe', true, false], ['browns/be', 'My backend', true, true]]); assert.deepEqual(staffedRepos(cfg).map((r) => r.name), ['fe', 'be']);
  assert.equal((await hideOffice(f.store, 'browns/be', false, env)).ok, true); assert.equal((await renameOffice(f.store, 'browns/be', 'Backend', env)).ok, true); assert.deepEqual(rooms()[1], ['browns/be', 'Backend', true, false]);
});
