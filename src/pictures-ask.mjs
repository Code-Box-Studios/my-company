// Asks the company for pictures and waits for them. It takes some minutes.
//   node take.mjs            every scene of scenes.mjs, which lies beside this file
//   node take.mjs one,two    only these
// They count once every scene of the file has a picture, and only for the scenes file as it is then.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url)); const id = crypto.randomUUID(); const args = process.argv.slice(2);
if (args.length > 1) { console.error('Usage: node take.mjs [scene,scene]'); process.exit(2); }
const only = args[0] ? args[0].split(',').map((s) => s.trim()).filter(Boolean) : null; const fresh = path.join(dir, `.${id}`);
fs.writeFileSync(fresh, JSON.stringify({ id, only })); fs.renameSync(fresh, path.join(dir, `ask-${id}.json`));
console.log('Asked. This takes some minutes: wait for it.');
const file = path.join(dir, `answer-${id}.json`); const until = Date.now() + 12 * 60_000;
for (;;) {
  let a = null; try { a = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* not there yet */ }
  if (a) {
    if (a.said) console.log(`\n${a.said.trim()}\n`); console.log(a.ok ? 'Taken.' : `Not taken: ${a.why}`);
    if (a.pictures.length) console.log(`Look at each of these. ${a.counts.length ? 'They count' : 'They do not count yet: every scene of the file has to have one'}.\n${a.pictures.map((p) => `  ${path.join(dir, p)}`).join('\n')}`);
    if (a.failed.length) console.log(`These do not count, they show what went wrong:\n${a.failed.map((p) => `  ${path.join(dir, p)}`).join('\n')}`);
    if (a.missing.length) console.log(`Not taken yet: ${a.missing.join(', ')}`);
    process.exit(a.ok ? 0 : 1);
  }
  if (Date.now() > until) { console.log('Not taken: the company did not answer. Go on without pictures and say so.'); process.exit(1); }
  await new Promise((r) => setTimeout(r, 300));
}
