// P14: the ChatGPT limits read. `account/rateLimits/read` on the real `codex app-server`, with the company's own
// Codex login. Starts no model. Until this has passed, the ChatGPT row of the limits board rests on the documented
// shape of the answer alone.
import { proof, CODEX_BIN, STATE } from './lib.mjs';
import { askCodexLimits } from '../src/limits.mjs';
import { botEnv, plainEnv } from '../src/runner/env.mjs';

await proof(14, 'ChatGPT limits: the app-server gives the windows', ['codexLogin'], async () => {
  const env = botEnv({ ...plainEnv(process.env), PATH: process.env.PATH }, { stateDir: STATE, attempt: 'proof-14' });
  const r = await askCodexLimits({ bin: CODEX_BIN, env });
  const windows = r.ok ? r.windows : [];
  const pass = r.ok && windows.some((w) => typeof w.used === 'number');
  // The figures themselves are JB's: the record keeps only which windows came back.
  return { pass, details: { plan: r.plan ?? null, windows: windows.map((w) => ({ name: w.name, hasResetTime: w.resetsAt != null })) },
    note: pass ? `${windows.length} window(s): ${windows.map((w) => w.name).join(', ')}` : `no window came back: ${r.why ?? 'the answer held none'}` };
});
