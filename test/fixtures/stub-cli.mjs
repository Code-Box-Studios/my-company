// A stand-in for a bot's CLI in tests: node stub-cli.mjs <fixture> <exit code> <delay ms> [sleeper] [echo]
// Prints the fixture's lines, waits <delay ms> before the last one, and exits with <exit code>. With "sleeper" it
// first starts a child of its own that outlives it. With "echo" it prints what it reads on stdin, one JSON line
// per input line, before the last line. Arguments after these belong to the real CLI and are ignored.
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const [fixture, code = '0', delay = '0', ...rest] = process.argv.slice(2);
const lines = fs.readFileSync(fixture, 'utf8').trim().split('\n');
if (rest.includes('sleeper')) spawn('sleep', ['60'], { stdio: 'ignore', detached: true }).unref();
const got = [];
process.stdin.on('data', (d) => { got.push(String(d)); });
process.stdin.on('error', () => {});
for (const line of lines.slice(0, -1)) console.log(line);
setTimeout(() => {
  if (rest.includes('echo')) console.log(JSON.stringify({ type: 'stub.stdin', text: got.join('') }));
  // Leave only when everything written has been read: a reader that is late (a busy PC) would otherwise lose the
  // end of a long fixture, because process.exit() does not wait for a pipe.
  process.stdout.write(`${lines.at(-1)}\n`, () => process.exit(Number(code)));
}, Number(delay));
