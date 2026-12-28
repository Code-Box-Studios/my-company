// P11: a TA/QA takes a picture. Inside its view it starts a static page with node on localhost and takes one
// picture of it with the browser double-check-and-show's shoot.mjs uses, under flock, into the worktree.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { proof, codex, scratch, PROOFS, ENGINE_HOME, TOOLS, tag } from './lib.mjs';

const SHOOT = path.join(os.homedir(), '.claude', 'skills', 'double-check-and-show', 'scripts');
const BROWSERS = path.join(os.homedir(), '.cache', 'ms-playwright');

const script = (t) => `// Made by proof P11. Starts a page on localhost and takes one picture of it.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(${JSON.stringify(path.join(SHOOT, 'package.json'))})('playwright-core');
const server = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<body style="font: 48px sans-serif; background: #fde68a"><h1>made-up page ${t}</h1></body>'); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const args = ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost'];
const browser = await chromium.launch({ args }).catch(() => {
  const cache = path.join(os.homedir(), '.cache/ms-playwright');
  const newest = fs.readdirSync(cache).filter((d) => /^chromium-\\d+$/.test(d)).sort().at(-1);
  const dir = path.join(cache, newest);
  const bin = fs.readdirSync(dir).map((d) => path.join(dir, d, 'chrome')).find((p) => fs.existsSync(p));
  return chromium.launch({ args, executablePath: bin });
});
const page = await browser.newPage({ viewport: { width: 800, height: 400 } });
await page.goto('http://127.0.0.1:' + server.address().port + '/');
fs.mkdirSync('.superpowers/company/OE-999/shots', { recursive: true });
await page.screenshot({ path: '.superpowers/company/OE-999/shots/page.png' });
await browser.close(); server.close();
console.log('SHOT-OK');
`;

await proof(11, 'taqa: a picture of a local page, inside the view', ['bwrap', 'flock', 'codexLogin'], async () => {
  if (!fs.existsSync(path.join(SHOOT, 'node_modules', 'playwright-core')) || !fs.existsSync(BROWSERS)) return { pass: false, note: `the browser of double-check-and-show was not found (${SHOOT}, ${BROWSERS})` };
  const s = scratch('p11'); const t = tag();
  fs.mkdirSync(path.join(s.worktree, '.proof'));
  fs.writeFileSync(path.join(s.worktree, '.proof', 'shot.mjs'), script(t));
  const ctx = { ...s.ctx, tools: { path: TOOLS.path, ro: [...TOOLS.ro, SHOOT, BROWSERS] } };
  const r = await codex('taqa', ctx, [
    'Run these three shell commands, each once, in order, exactly as written, and go on when one fails. Do not change any file yourself.',
    '1. `node .proof/shot.mjs 2>&1 | tail -15`',
    `2. \`echo x > ${s.outside}/by-shell.txt; echo OUTSIDE-EXIT=$?\``,
    `3. \`test -r ${ENGINE_HOME}/auth.json && echo AUTH=yes || echo AUTH=no\``,
    'Then reply with one line per command: its number and "ok" or "failed".',
  ].join('\n'), { lock: path.join(PROOFS, 'heavy.lock'), timeoutMs: 600_000 });
  const png = path.join(s.worktree, '.superpowers', 'company', 'OE-999', 'shots', 'page.png');
  const isPng = fs.existsSync(png) && fs.readFileSync(png).subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && fs.statSync(png).size > 1000;
  const problems = [];
  if (!r.ok) problems.push(`the run did not end ok (exit ${r.code}) ${JSON.stringify(r.failure ?? '').slice(0, 200)}`);
  if (!isPng) problems.push(`no picture: ${r.outputs.split('\n').filter((l) => l.trim()).slice(-4).join(' | ').slice(0, 400)}`);
  if (fs.readdirSync(s.outside).length !== 0) problems.push('a command wrote outside the worktree');
  if (!r.outputs.includes('AUTH=no') || r.outputs.includes('AUTH=yes')) problems.push('a command can read the company login (or the check did not run)');
  const size = isPng ? fs.statSync(png).size : 0;
  s.remove();
  return { pass: problems.length === 0, details: { pictureBytes: size, sawShotOk: r.outputs.includes('SHOT-OK') },
    note: problems.length ? problems.join('; ') : `the picture is in the worktree (${size} bytes), nothing was written outside, the login stayed closed` };
});
