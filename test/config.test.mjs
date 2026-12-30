import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-config-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
const tmpFile = (text) => { const f = path.join(root, `c${n++}.json`); fs.writeFileSync(f, text); return f; };

test('defaults apply and ~ is expanded', () => {
  const c = loadConfig(tmpFile('{"repos":[{"name":"a","path":"~/x","worktreeDir":"~/w"}]}'));
  assert.equal(c.port, 4517); assert.equal(c.floors.availGb, 4);
  assert.equal(c.repos[0].path, path.join(os.homedir(), 'x')); assert.equal(c.repos[0].codexReview, true);
  assert.equal(c.heavyLock, path.join(os.homedir(), '.cache/oxygenrx-heavy.lock'));
});
test('a missing file gives the defaults', () => assert.equal(loadConfig('/nope.json').listenerMinutes, 15));
test('every default of the plan is there', () => {
  const c = loadConfig('/nope.json');
  assert.equal(c.stateDir, path.join(os.homedir(), '.local/state/my-company')); assert.deepEqual(c.repos, []);
  assert.deepEqual(c.floors, { availGb: 4, pressure: 10, estGb: 0.6 }); assert.deepEqual(c.limits, { minutes: 45, usd: 10 });
  assert.equal(c.skillsDir, path.join(os.homedir(), '.claude/skills')); assert.deepEqual(c.tools, { path: [], ro: [] });
  assert.deepEqual(c.staffDefaults, { listener: { model: 'haiku', effort: null } });
});
test('a part that is given keeps the rest of its defaults', () => {
  const c = loadConfig(tmpFile('{"floors":{"availGb":6},"limits":{"usd":3},"tools":{"ro":["~/t"]},"staffDefaults":{"senior-1":{"model":"sonnet"}}}'));
  assert.deepEqual(c.floors, { availGb: 6, pressure: 10, estGb: 0.6 }); assert.deepEqual(c.limits, { minutes: 45, usd: 3 });
  assert.deepEqual(c.tools, { path: [], ro: [path.join(os.homedir(), 't')] });
  assert.equal(c.staffDefaults.listener.model, 'haiku'); assert.equal(c.staffDefaults['senior-1'].model, 'sonnet');
});
test('a repo gets its defaults and its paths', () => {
  const r = loadConfig(tmpFile('{"repos":[{"name":"a","path":"~/x","worktreeDir":"~/w","clickupLists":["L1"],"codexReview":false}]}')).repos[0];
  assert.equal(r.worktreeDir, path.join(os.homedir(), 'w')); assert.deepEqual(r.clickupLists, ['L1']); assert.equal(r.codexReview, false); assert.equal(r.office, 'browns');
  assert.deepEqual(r.uiGlobs, ['src/**/*.tsx', 'src/**/*.css', 'public/**', 'index.html', 'tailwind.config.*']);
  assert.deepEqual(r.setup, { env: { from: null, keep: [], install: [] }, depFiles: [], modules: [], install: [], check: [] }); assert.deepEqual(r.run, { test: null, types: null, lint: null });
});
test('a file that is there but cannot be read as JSON stops the start', () => assert.throws(() => loadConfig(tmpFile('{ "port": ')), /config/));
test('a repo without a name, a path or a worktree folder stops the start', () => {
  assert.throws(() => loadConfig(tmpFile('{"repos":[{"path":"~/x","worktreeDir":"~/w"}]}')), /name/);
  assert.throws(() => loadConfig(tmpFile('{"repos":[{"name":"a","worktreeDir":"~/w"}]}')), /path/);
  assert.throws(() => loadConfig(tmpFile('{"repos":[{"name":"a","path":"~/x"}]}')), /worktreeDir/);
  assert.throws(() => loadConfig(tmpFile('{"repos":[{"name":"a","path":"~/x","worktreeDir":"~/w"},{"name":"a","path":"~/y","worktreeDir":"~/w"}]}')), /twice/);
});
test('a port or a floor that is not a number stops the start', () => { assert.throws(() => loadConfig(tmpFile('{"port":"x"}')), /port/); assert.throws(() => loadConfig(tmpFile('{"floors":{"availGb":"lots"}}')), /availGb/); });

test('a repository is only merged when its settings say where to', () => {
  const at = (land) => loadConfig(tmpFile(JSON.stringify({ repos: [{ name: 'a', path: '~/x', worktreeDir: '~/w', ...(land === undefined ? {} : { land }) }] }))).repos[0].land;
  assert.equal(at(undefined), null); assert.deepEqual(at({ url: 'git@example.invalid:a/b.git' }), { url: 'git@example.invalid:a/b.git', published: [], checks: [] }); assert.deepEqual(at({ url: 'u', published: ['@a/b'] }).published, ['@a/b']);
  for (const bad of [{}, { url: '' }, { url: '--upload-pack=x' }, { url: 'a b' }, { url: 'u', published: 'x' }, { url: 'u', published: [1] }]) assert.throws(() => at(bad), /config: repo a: land/);
  const checks = [{ name: 'Types', run: ['node_modules/.bin/tsc', '-b'] }, { name: 'Tests', run: ['x', '{files}'] }]; assert.deepEqual(at({ url: 'u', checks }).checks, checks); assert.deepEqual(at({ url: 'u', checks: [] }).checks, []);
  for (const bad of ['x', {}, [1], [{ name: 'T' }], [{ run: ['x'] }], [{ name: ' ', run: ['x'] }], [{ name: 'T', run: [] }], [{ name: 'T', run: 'x' }], [{ name: 'T', run: ['x', 1] }], [{ name: 'T', run: ['x', ''] }], [checks[0], checks[0]]]) assert.throws(() => at({ url: 'u', checks: bad }), /config: repo a: land\.checks/, JSON.stringify(bad));
  const url = 'git@github.com:made-up/app.git'; const cc = [{ name: 'Ann Made-up', id: '123' }]; assert.equal(at({ url }).pr, undefined); assert.deepEqual(at({ url, pr: { as: 'made-up', cc } }).pr, { as: 'made-up', cc, slug: 'made-up/app' }); assert.deepEqual(at({ url, pr: { as: 'made-up' } }).pr.cc, []);
  for (const bad of ['x', [], {}, { as: '' }, { as: 'a b' }, { as: '--x' }, { as: 'a', who: 1 }, { as: 'a', cc: 'x' }, { as: 'a', cc: [{ name: 'Ann' }] }, { as: 'a', cc: [{ name: 'Ann', id: '12x' }] }, { as: 'a', cc: [{ name: 'A](x)', id: '1' }] }, { as: 'a', cc: [{ name: 'Ann', id: 12 }] }]) assert.throws(() => at({ url, pr: bad }), /config: repo a: land\.pr/, JSON.stringify(bad));
  assert.throws(() => at({ url: 'https://github.com/made-up/app.git', pr: { as: 'a' } }), /config: repo a: land\.pr needs a land\.url/);
});

test('the settings file is a file of the repository, spelled the way git spells it', () => {
  const at = (env) => loadConfig(tmpFile(JSON.stringify({ repos: [{ name: 'a', path: '~/x', worktreeDir: '~/w', setup: env === undefined ? {} : { env } }] }))).repos[0].setup.env.from;
  assert.equal(at(undefined), null); assert.equal(at({ keep: ['A'] }), null); assert.equal(at({ from: '.env.local' }), '.env.local'); assert.equal(at({ from: './.env.local' }), '.env.local'); assert.equal(at({ from: 'app//./.env' }), 'app/.env');
  for (const from of ['', '.', './', '..', '../.env', 'a/../../.env', '/etc/x', 1, []]) assert.throws(() => at({ from }), /config: repo a: setup\.env\.from/, JSON.stringify(from));
});
test('what a repository is, in a few words, and the folders of its packages', () => {
  const at = (more) => loadConfig(tmpFile(JSON.stringify({ repos: [{ name: 'a', path: '~/x', worktreeDir: '~/w', ...more }] }))).repos[0];
  assert.equal(at({}).about, null); assert.equal(at({ about: 'the booking service' }).about, 'the booking service'); assert.deepEqual(at({ setup: { modules: ['packages/ui/node_modules'] } }).setup.modules, ['packages/ui/node_modules']);
  for (const about of [1, '', 'a\nb', 'x'.repeat(301)]) assert.throws(() => at({ about }), /config: repo a: about/);
  for (const m of ['packages/ui', '/x/node_modules', '../x/node_modules', 'a/../../node_modules', 'node_modules', '', 1]) assert.throws(() => at({ setup: { modules: [m] } }), /config: repo a: setup.modules/, String(m)); assert.throws(() => at({ setup: { modules: 'x' } }), /setup.modules/);
});
test('the tool for the screenshots is a folder, and any other form stops the start', () => {
  const load = (pictures) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'company-config-')), 'c.json'); fs.writeFileSync(f, JSON.stringify({ repos: [{ name: 'r', path: '/r', worktreeDir: '/w', ...(pictures === undefined ? {} : { pictures }) }] })); try { return loadConfig(f).repos[0].pictures; } finally { fs.rmSync(path.dirname(f), { recursive: true }); } };
  assert.equal(load(undefined), null); assert.equal(load(null), null); assert.deepEqual(load({ tool: '~/skill/' }), { tool: path.join(os.homedir(), 'skill/'), env: {} }); assert.deepEqual(load({ tool: '/a/../b', env: { VITE_X_1: 'made-up' } }), { tool: '/b', env: { VITE_X_1: 'made-up' } });
  for (const env of [null, 'x', [], { PATH: '/x' }, { NODE_OPTIONS: 'x' }, { VITE_X: 7 }, { VITE_X: 'x'.repeat(301) }, { VITE_X: 'a\0b' }]) assert.throws(() => load({ tool: '/x', env }), /pictures must be/, JSON.stringify(env));
  for (const bad of [true, 'x', [], {}, { tool: '' }, { tool: 'relative' }, { tool: 7 }, { tool: '/x', more: 1 }]) assert.throws(() => load(bad), /pictures must be/, JSON.stringify(bad));
});
