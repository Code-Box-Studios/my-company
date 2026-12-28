// P3: can a message reach a worker while its turn is running? With stream-json input a slow first task is sent,
// and a second message five seconds later. Not a stop: when it fails, chat is delivered when the turn ends.
import { proof, claude, scratch, tag } from './lib.mjs';

const user = (text) => `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })}\n`;

await proof(3, 'worker: a message sent into a running turn', ['bwrap', 'socat'], async () => {
  const s = scratch('p03'); const a = `FIRST-${tag()}`; const b = `SECOND-${tag()}`;
  let sentAt = null; const seen = [];
  const r = await claude('worker', s.ctx, null, {
    timeoutMs: 300_000,
    drive: ({ write, end, onLine }) => {
      let results = 0; let idle = null; let sent = false;
      const finish = () => { try { end(); } catch { /* closed */ } };
      onLine((line, i) => {
        seen.push(i);
        if (line.includes('"type":"result"')) results += 1;
        clearTimeout(idle);
        if (sent && results >= 2) finish(); else if (sent && results >= 1) idle = setTimeout(finish, 20_000);
      });
      write(user(`Run the shell command \`sleep 25 && echo SLOW-DONE\` and wait for it. Then reply with the single word ${a}.`));
      setTimeout(() => { sentAt = seen.length; sent = true; write(user(`A new message while you work: also reply with the word ${b}.`)); }, 5000);
    },
  });
  s.remove();
  const firstResult = r.msgs.findIndex((m) => m.type === 'result');
  const where = r.msgs.findIndex((m) => m.type === 'assistant' && (m.message?.content ?? []).some((c) => c.type === 'text' && c.text.includes(b)));
  const slowRan = r.outputs.includes('SLOW-DONE');
  const pass = slowRan && where !== -1 && firstResult !== -1 && where < firstResult;
  return { pass, costUsd: r.costUsd, fallback: pass ? null : 'Turn.send() returns false for Claude; chat is delivered when the turn ends',
    details: { firstResult, secondWordAt: where, results: r.msgs.filter((m) => m.type === 'result').length, linesWhenSent: sentAt, slowRan },
    note: pass ? `the second message was acted on before the first turn ended. $${r.costUsd}` : `the slow command ran: ${slowRan}; second word at event ${where}, first turn ended at event ${firstResult}` };
});
