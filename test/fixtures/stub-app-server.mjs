// A stand-in for `codex app-server --listen stdio://`, for the tests of the limits read. One JSON object per line.
// STUB_MODE: ok (default) | unavailable | silent | noise | early-exit. STUB_LOG: a file that gets every line it was sent.
import fs from 'node:fs';

const mode = process.env.STUB_MODE ?? 'ok'; const log = process.env.STUB_LOG;
const note = (line) => { if (log) fs.appendFileSync(log, `${line}\n`); };
const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
note(JSON.stringify({ argv: process.argv.slice(2), home: process.env.CODEX_HOME ?? null, attempt: process.env.COMPANY_ATTEMPT ?? null, pid: process.pid }));
if (mode === 'early-exit') process.exit(0);
if (mode === 'silent') setInterval(() => {}, 1000); // answers nothing and stays

let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  for (let i = buf.indexOf('\n'); i !== -1; i = buf.indexOf('\n')) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1); note(line);
    let m; try { m = JSON.parse(line); } catch { continue; }
    if (mode === 'silent') continue;
    if (m.method === 'initialize') { if (mode === 'noise') { process.stdout.write('not json at all\n'); say({ method: 'some/notification', params: {} }); } say({ id: m.id, result: { userAgent: 'stub' } }); }
    if (m.method === 'account/rateLimits/read') {
      if (mode === 'unavailable') say({ id: m.id, error: { code: -32600, message: 'usage is unavailable', data: { reason: 'usageUnavailable' } } });
      else say({ id: m.id, result: { rateLimits: { primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1800000000 }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1800500000 }, planType: 'pro' } } });
    }
  }
});
process.stdin.on('end', () => { if (mode !== 'silent') process.exit(0); });
