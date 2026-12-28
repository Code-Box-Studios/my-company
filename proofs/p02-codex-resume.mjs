// P2: the same as P1 for a TA/QA: codex exec, then codex exec resume, both in the company's Codex home and view.
import { proof, codex, scratch, saveFixture, tag } from './lib.mjs';

await proof(2, 'taqa: a resumed turn remembers the first', ['bwrap', 'codexLogin'], async () => {
  const s = scratch('p02'); const word = `hazel-${tag()}`;
  const first = await codex('taqa', s.ctx, `Remember this made-up word: ${word}. Reply with the single word: stored.`);
  const second = first.sessionId ? await codex('taqa', s.ctx, 'What was the made-up word I gave you? Reply with the word only.', { sessionId: first.sessionId, resume: true }) : { ok: false, text: '', code: null, stderr: '' };
  s.stop();
  const pass = first.ok && second.ok && second.text.includes(word);
  if (first.ok) saveFixture('codex-turn.jsonl', first.lines, [[word, 'hazel-made-up']]);
  return { pass, details: { root: s.root, sessionId: first.sessionId, ctx: s.ctx, usage: first.usage },
    note: pass ? 'the word came back in the resumed turn' : `first ok: ${first.ok} (exit ${first.code}), session: ${first.sessionId}, resumed ok: ${second.ok} (exit ${second.code}). ${JSON.stringify(first.failure ?? second.failure ?? '').slice(0, 300)} ${(first.stderr || second.stderr || '').slice(-300)}` };
});
