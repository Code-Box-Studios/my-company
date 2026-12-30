// A stand-in for JB's screenshot tool: the same command line and the same files, without an app or a browser. Every scene
// of the test says itself what happens (`run`), so a test decides what the code of a bot does in there.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// The smallest real PNG there is, and one of a given size: a grey picture with a comment in it.
const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(b)); return Buffer.concat([len, b, crc]); };
export function png(note = 'x', bytes = 0) {
  const head = Buffer.alloc(13); head.writeUInt32BE(1, 0); head.writeUInt32BE(1, 4); head[8] = 8;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('tEXt', Buffer.concat([Buffer.from(`Comment\0${note}`), Buffer.alloc(bytes, 97)])), chunk('IDAT', zlib.deflateSync(Buffer.from([0, 128]))), chunk('IEND', Buffer.alloc(0))]);
}

const TOOL = `
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url'; import { ORG, profile, organization } from './fake-session.mjs';
const a = process.argv.slice(2); const flag = (n) => a[a.indexOf('--' + n) + 1];
const out = path.resolve(flag('out')); for (const d of ['shots', 'contact']) fs.mkdirSync(path.join(out, d), { recursive: true });
const x = (await import(pathToFileURL(path.resolve(a[0])))).default; const plan = typeof x === 'function' ? x({ ORG, profile, organization }) : x; const only = flag('only').split(',');
let bad = 0; const picture = Buffer.from('${png().toString('base64')}', 'base64');
for (const s of plan.scenes.filter((y) => only.includes(y.id))) {
  const r = await s.run?.({ out, fs, path, picture, app: flag('app') }) ?? {};
  if (r.picture !== false) fs.writeFileSync(path.join(out, 'contact', s.id + '.png'), r.picture ?? picture);
  if (r.stuck) fs.writeFileSync(path.join(out, 'stuck-' + s.id + '-390.png'), picture); if (r.bad) { bad = 1; console.log('PROBLEMS (1): ' + r.bad); }
}
console.log(bad ? '' : 'no problems'); process.exit(bad);
`;

// → the folder of the tool. scenes(): the text of a scenes file with these scenes, each { id: 'function text' }.
export function pictureTool(root) {
  const dir = path.join(root, 'tool'); fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'scripts', 'shoot.mjs'), TOOL); fs.writeFileSync(path.join(dir, 'scenes.md'), '# How to write scenes\n');
  fs.writeFileSync(path.join(dir, 'example-scenes.mjs'), 'export default { scenes: [] };\n');
  fs.writeFileSync(path.join(dir, 'scripts', 'fake-session.mjs'), "export const ORG = 'org-made-up'; export const profile = { name: 'Sam' }; export const organization = { id: ORG };\n");
  return dir;
}
export const scenes = (o, more = '') => `${more}\nexport default { scenes: [${Object.entries(o).map(([id, run]) => `{ id: ${JSON.stringify(id)}, run: ${run || '() => ({})'} }`).join(', ')}] };\n`;
