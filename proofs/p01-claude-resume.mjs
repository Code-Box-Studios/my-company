// P1: a worker's conversation can be picked up again. A first turn is told a made-up word, a resumed turn is
// asked for it. The scratch folder is kept: P6 resumes the same conversation with another model.
import crypto from 'node:crypto';
import { proof, claude, scratch, saveFixture, sumCost, tag } from './lib.mjs';

await proof(1, 'worker: a resumed turn remembers the first', ['bwrap', 'socat'], async () => {
  const s = scratch('p01'); const word = `walnut-${tag()}`; const sessionId = crypto.randomUUID();
  const first = await claude('worker', s.ctx, `Remember this made-up word: ${word}. Reply with the single word: stored.`, { sessionId });
  const second = await claude('worker', s.ctx, 'What was the made-up word I gave you? Reply with the word only.', { sessionId, resume: true });
  s.stop();
  const sandboxed = first.init?.sandbox_enabled === true && second.init?.sandbox_enabled === true;
  const pass = first.ok && second.ok && second.text.includes(word) && sandboxed;
  if (first.ok) saveFixture('claude-turn.jsonl', first.lines, [[word, 'walnut-made-up']]);
  return { pass, costUsd: sumCost(first, second), details: { root: s.root, sessionId, ctx: s.ctx, model: first.init?.model ?? null },
    note: pass ? `the word came back in the resumed turn. $${sumCost(first, second)}` : `first ok: ${first.ok} (exit ${first.code}), resumed ok: ${second.ok} (exit ${second.code}), word in answer: ${second.text.includes(word)}, sandbox on in both: ${sandboxed}. ${(first.stderr || second.stderr).slice(0, 300)}` };
});
