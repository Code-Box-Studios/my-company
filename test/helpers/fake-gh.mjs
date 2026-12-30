// A made-up `gh`: node fake-gh.mjs <folder> <arguments of gh>. It answers from <folder>/gh.json and writes each call to
// <folder>/calls.jsonl: its arguments, the names in its environment, and what the body file held.
// gh.json = { token, account, labels, branches: { name: commit }, pulls: [the fields of `gh pr list --json`],
//   create: { moveTo, code, err, only: 'say' | null, hang }, down }
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SELF = fileURLToPath(import.meta.url);
export function fakeGh(dir, state = {}) {
  const file = path.join(dir, 'gh.json'); fs.mkdirSync(dir, { recursive: true });
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8')); const write = (s) => fs.writeFileSync(file, JSON.stringify(s));
  write({ token: 'gho_madeUpToken123', account: 'made-up-account', labels: ['bug', 'enhancement', 'new feature'], branches: {}, pulls: [], create: {}, ...state });
  return {
    gh: [process.execPath, SELF, dir], read, set: (more) => write({ ...read(), ...more }),
    calls: () => { try { return fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } },
  };
}

if (process.argv[1] === SELF) {
  const [dir, ...args] = process.argv.slice(2); const file = path.join(dir, 'gh.json'); const s = JSON.parse(fs.readFileSync(file, 'utf8'));
  const of = (name) => { const i = args.indexOf(name); return i < 0 ? null : args[i + 1]; }; const bodyFile = of('--body-file');
  fs.appendFileSync(path.join(dir, 'calls.jsonl'), `${JSON.stringify({ args, env: Object.keys(process.env).sort(), token: process.env.GH_TOKEN ?? null, cwd: process.cwd(), body: bodyFile ? fs.readFileSync(bodyFile, 'utf8') : null, mode: bodyFile ? (fs.statSync(bodyFile).mode & 0o777).toString(8) : null })}\n`);
  const end = (code, out = '', err = '') => { fs.writeSync(1, out); fs.writeSync(2, err); process.exit(code); }; const what = args.slice(0, 2).join(' ');
  if (what === 'auth token') { if (s.signedOut || of('--user') !== s.account) end(1, '', `no oauth token found for github.com account ${of('--user')}\n`); end(0, `${s.token}\n`); }
  if (s.down) end(1, '', `error connecting to api.github.com ${process.env.GH_TOKEN}\n`);
  if (process.env.GH_TOKEN !== s.token) end(1, '', 'HTTP 401: Bad credentials (https://api.github.com/graphql)\n');
  if (what === 'label list') end(0, JSON.stringify(s.labels.map((name) => ({ name }))));
  if (what === 'pr list') end(0, JSON.stringify(s.pulls.filter((p) => p.headRefName === of('--head')).sort((a, b) => b.number - a.number))); // the base is for the caller to check too
  if (what === 'pr create') {
    const c = s.create ?? {}; const branch = of('--head'); if (c.moveTo) s.branches[branch] = c.moveTo;
    if (c.only !== 'say') { const number = Math.max(0, ...s.pulls.map((p) => p.number)) + 1; s.pulls.push({ number, url: `https://github.com/${of('--repo')}/pull/${number}`, state: 'OPEN', headRefName: branch, headRefOid: s.branches[branch], baseRefName: of('--base'), isCrossRepository: false, title: of('--title') }); fs.writeFileSync(file, JSON.stringify(s)); }
    if (c.hang) setInterval(() => {}, 1000); else end(c.code ?? 0, c.code ? '' : `${s.pulls.at(-1)?.url}\n`, c.err ?? '');
  } else end(1, '', `unknown command ${what}\n`);
}
