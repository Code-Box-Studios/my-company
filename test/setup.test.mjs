// What is missing before a ticket of a repository can start: the program its install runs must be where a bot can
// run it. A bot does not see JB's home folder, and its PATH is the config's tools.path and the system's folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installProblem } from '../src/main.mjs';

function place() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-home-')); const bin = path.join(home, 'tools', 'bin'); const lib = path.join(home, 'tools', 'lib');
  fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(lib, { recursive: true });
  fs.writeFileSync(path.join(lib, 'pm-real'), '#!/bin/sh\n', { mode: 0o755 }); fs.symlinkSync(path.join(lib, 'pm-real'), path.join(bin, 'pm'));
  return { home, bin, lib, repo: (install) => ({ name: 'shop', setup: { install } }) };
}

test('a program on the system path needs nothing', () => {
  const p = place(); assert.equal(installProblem(p.repo(['sh', '-c', 'true']), { path: [], ro: [] }, { home: p.home }), null);
  assert.equal(installProblem({ name: 'shop', setup: {} }, { path: [], ro: [] }, { home: p.home }), null);
});
// A bot's sandbox passes over a copy it cannot see and runs the next one on its path: so does the check.
test('a hidden copy first on the path does not matter when a later one can be run', () => {
  const p = place(); fs.writeFileSync(path.join(p.bin, 'sh'), '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(installProblem(p.repo(['sh', '-c', 'true']), { path: [p.bin], ro: [] }, { home: p.home }), null);
});
test('a program named by its full path must be there, and where a bot sees it', () => {
  const p = place();
  const gone = installProblem(p.repo(['/usr/local/bin/no-such-installer-of-the-company']), { path: [], ro: [] }, { home: p.home });
  assert.equal(gone.id, 'install:shop'); assert.match(gone.what, /is not there/);
  assert.match(installProblem(p.repo([path.join(p.bin, 'pm')]), { path: [], ro: [] }, { home: p.home }).fix, /tools\.ro/);
  assert.equal(installProblem(p.repo([path.join(p.bin, 'pm')]), { path: [], ro: [path.join(p.home, 'tools')] }, { home: p.home }), null);
  assert.equal(installProblem(p.repo(['/usr/bin/env', 'true']), { path: [], ro: [] }, { home: p.home }), null);
  assert.equal(installProblem(p.repo(['node_modules/.bin/x']), { path: [], ro: [] }, { home: p.home }), null); // beside the dependency files: only the install can tell
});
test('a program that is on no path of a bot is named, with the repository and the fix', () => {
  const p = place(); const x = installProblem(p.repo(['pm', 'install']), { path: [], ro: [] }, { home: p.home });
  assert.equal(x.id, 'install:shop'); assert.equal(x.repo, 'shop'); assert.match(x.what, /pm/); assert.match(x.what, /shop/); assert.match(x.fix, /tools\.path/);
});
test('a program in the home folder must also be in a folder a bot may read, and so must what it links to', () => {
  const p = place(); const repo = p.repo(['pm', 'install']);
  assert.match(installProblem(repo, { path: [p.bin], ro: [] }, { home: p.home }).fix, /tools\.ro/);
  assert.match(installProblem(repo, { path: [p.bin], ro: [p.bin] }, { home: p.home }).what, /pm-real/); // the link's end is still hidden
  assert.equal(installProblem(repo, { path: [p.bin], ro: [p.bin, p.lib] }, { home: p.home }), null);
  assert.equal(installProblem(repo, { path: [p.bin], ro: [path.join(p.home, 'tools')] }, { home: p.home }), null);
});
