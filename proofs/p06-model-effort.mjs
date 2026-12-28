// P6: a conversation resumed with another model and effort. Not a stop: when it fails, a change of model or
// effort applies to the ticket's next conversation. It resumes the conversations P1 and P2 left behind.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { proof, claude, codex, readResult, sumCost, ENGINE_HOME } from './lib.mjs';

const newestSession = () => {
  const files = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.jsonl')) files.push(p); } };
  try { walk(path.join(ENGINE_HOME, 'sessions')); } catch { return null; }
  return files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] ?? null;
};
const jbCodexModel = () => { try { return fs.readFileSync(path.join(os.homedir(), '.codex', 'config.toml'), 'utf8').match(/^model\s*=\s*"([^"]+)"/m)?.[1] ?? null; } catch { return null; } };

await proof(6, 'model and effort change on a resumed conversation', ['bwrap', 'socat', 'codexLogin'], async () => {
  const p1 = readResult(1); const p2 = readResult(2);
  if (p1?.status !== 'PASS' || p2?.status !== 'PASS') return { pass: false, note: 'P1 and P2 must pass first: this proof resumes their conversations' };
  const problems = [];

  const c = await claude('worker', p1.details.ctx, 'Reply with the single word: ok.', { sessionId: p1.details.sessionId, resume: true, model: 'haiku', effort: 'low' });
  const claudeModel = c.init?.model ?? null;
  const effortFields = Object.fromEntries(Object.entries(c.init ?? {}).filter(([k]) => /effort/i.test(k)));
  if (!c.ok) problems.push(`claude: the resumed run did not end ok (exit ${c.code})`);
  if (!/haiku/.test(claudeModel ?? '') || claudeModel === p1.details.model) problems.push(`claude: the stream names model ${claudeModel}, the first turn had ${p1.details.model}`);

  // Codex: which effort values the CLI takes, each on the same conversation, and one other model.
  const levels = {}; const model = process.env.COMPANY_PROOF_CODEX_MODEL ?? jbCodexModel();
  for (const level of ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']) {
    const r = await codex('taqa', p2.details.ctx, 'Reply with the single word: ok.', { sessionId: p2.details.sessionId, resume: true, effort: level, timeoutMs: 300_000 });
    levels[level] = r.ok;
  }
  const accepted = Object.keys(levels).filter((l) => levels[l]);
  let named = null;
  if (model) {
    const r = await codex('taqa', p2.details.ctx, 'Reply with the single word: ok.', { sessionId: p2.details.sessionId, resume: true, model, effort: accepted[0], timeoutMs: 300_000 });
    const file = newestSession(); const tail = file ? fs.readFileSync(file, 'utf8').split('\n').slice(-40).join('\n') : '';
    named = { ok: r.ok, modelInStream: r.lines.join('\n').includes(model), modelInSession: tail.includes(model), effortInSession: accepted[0] ? tail.includes(`"${accepted[0]}"`) : null };
    if (!r.ok) problems.push(`codex: the run with model ${model} did not end ok`);
    if (!named.modelInStream && !named.modelInSession) problems.push(`codex: neither the stream nor the session names model ${model}`);
  } else problems.push('codex: no other model name to try (set COMPANY_PROOF_CODEX_MODEL)');
  if (accepted.length === 0) problems.push('codex: no effort value was accepted');

  for (const d of [p1.details.root, p2.details.root]) fs.rmSync(d, { recursive: true, force: true });
  return { pass: problems.length === 0, costUsd: sumCost(c), fallback: problems.length ? 'a change of model or effort applies to the ticket\'s next conversation' : null,
    details: { claudeModel, claudeEffortFields: effortFields, codexEffortValues: levels, codexModel: model, codexNamed: named },
    note: problems.length ? problems.join('; ') : `claude: the stream names ${claudeModel}. codex: effort values accepted: ${accepted.join(', ')}; model ${model} named in the ${named.modelInStream ? 'stream' : 'session file'}` };
});
