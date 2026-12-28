// P13: the production turn process (src/runner/turn.mjs) with the real claude. P1 to P4 start the CLI with the
// proofs' own argument list and the whole environment of the shell. The company starts it with the adapter's
// arguments (messages as lines on stdin) and a plain environment. This proof runs that: a fresh turn with a slow
// command, a message sent into it, and a resumed turn that remembers. The scratch folder is kept, like P1's.
import crypto from 'node:crypto';
import path from 'node:path';
import { proof, scratch, STATE, CLAUDE_BIN, tag } from './lib.mjs';
import { startTurn, findAttempt } from '../src/runner/turn.mjs';

await proof(13, 'the turn process with the real claude: fresh, a message into the turn, resumed', ['bwrap', 'socat'], async () => {
  const s = scratch('p13'); const word = `fig-${tag()}`; const extra = `EXTRA-${tag()}`; const sessionId = crypto.randomUUID();
  const base = { bot: 'proof', kind: 'worker', ctx: s.ctx, cwd: s.worktree, sessionId, model: 'sonnet', usd: 2, minutes: 5 };
  const deps = { bin: CLAUDE_BIN, stateDir: STATE };
  const said = (events) => events.filter((e) => e.kind === 'say').map((e) => e.text).join('\n');

  const first = []; const a1 = `proof-${tag()}`;
  const t1 = startTurn({ ...base, attempt: a1, logFile: path.join(s.root, 'turn-1.jsonl'),
    prompt: `Remember this made-up word: ${word}. Then run the shell command \`sleep 15 && echo SLOW-DONE\` and wait for it. Then reply with the single word: stored.` }, deps);
  t1.on((e) => first.push(e));
  let sent = null; const timer = setTimeout(() => { sent = t1.send(`A message while you work: also reply with the word ${extra}.`); }, 6000);
  const r1 = await t1.done; clearTimeout(timer);
  const left = findAttempt(a1).length;

  const second = [];
  const t2 = startTurn({ ...base, attempt: `proof-${tag()}`, resume: true, logFile: path.join(s.root, 'turn-2.jsonl'), prompt: 'What was the made-up word I gave you? Reply with the word only.' }, deps);
  t2.on((e) => second.push(e));
  const r2 = await t2.done;
  s.stop();

  const problems = [];
  if (!r1.ok) problems.push(`the fresh turn did not end ok: ${r1.error}`);
  if (first.find((e) => e.kind === 'session')?.sandbox !== true) problems.push('the fresh turn does not say its sandbox is on');
  if (!first.some((e) => e.kind === 'act' && e.tool === 'Bash')) problems.push('no command was seen in the fresh turn');
  if (sent !== true) problems.push(`the message could not be sent into the turn (send returned ${sent})`);
  else if (!said(first).includes(extra)) problems.push('the message sent into the turn was not acted on before it ended');
  if (left) problems.push(`${left} process(es) of the fresh turn were still there after it ended`);
  if (!r2.ok) problems.push(`the resumed turn did not end ok: ${r2.error}`);
  if (!said(second).includes(word)) problems.push('the resumed turn did not give the word back');
  if (r2.sessionId !== sessionId) problems.push('the resumed turn ran in another conversation');
  const cost = Number(((r1.costUsd ?? 0) + (r2.costUsd ?? 0)).toFixed(4));
  return { pass: problems.length === 0, costUsd: cost,
    details: { root: s.root, fresh: { ok: r1.ok, error: r1.error, model: r1.model, kinds: [...new Set(first.map((e) => e.kind))] }, resumed: { ok: r2.ok, error: r2.error, model: r2.model }, sent, left },
    note: problems.length ? problems.join('; ') : `started by startTurn with a plain environment: the fresh turn ran its command in the sandbox, took a message while it ran, and left no process; the resumed turn gave the word back. $${cost}` };
});
