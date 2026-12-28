// P9: a worker with a plan brief for a made-up ticket. Nothing of JB's may load, the plan must be written, and
// the run must not end on a question.
import fs from 'node:fs';
import path from 'node:path';
import { proof, claude, scratch } from './lib.mjs';

const OWN_TOOLS = ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep'];

await proof(9, 'worker: a plan brief loads nothing of JB\'s and ends with a plan', ['bwrap', 'socat'], async () => {
  const s = scratch('p09'); const dir = path.join(s.worktree, '.superpowers', 'company', 'OE-999'); const plan = path.join(dir, 'plan.md');
  const brief = [
    'You are a Senior Software Engineer of a small company. This is your brief for one step of one ticket.',
    'Ticket OE-999 (made up): "hello should greet by name". Today `node src/hello.mjs` prints `hello`. Wanted: with a name as its first argument it prints `hello, <name>`; with no argument it still prints `hello`. Acceptance: `node src/hello.mjs Ana` prints `hello, Ana`.',
    `Shared memory: read ${path.join(s.memoryDir, 'MEMORY.md')} first.`,
    `Your step: plan. Read the ticket and the code. Write your plan to ${plan} (make the folder). Change no other file and write no code yet.`,
    'When the plan is written, reply with one line that says so.',
  ].join('\n\n');
  const r = await claude('worker', s.ctx, brief);
  const init = r.init ?? {};
  const loaded = {
    tools: (init.tools ?? []).filter((t) => !OWN_TOOLS.includes(t)),
    mcp_servers: (init.mcp_servers ?? []).map((m) => m.name ?? m), plugins: (init.plugins ?? []).map((p) => p.name ?? p),
    skills: init.skills ?? [], agents: init.agents ?? [], slash_commands: init.slash_commands ?? [],
    hookEvents: r.msgs.filter((m) => m.type === 'system' && /hook/i.test(m.subtype ?? '')).map((m) => `${m.subtype}:${m.hook_name ?? m.hook_event ?? ''}`),
  };
  const written = fs.existsSync(plan) && fs.readFileSync(plan, 'utf8').trim().length > 40;
  const question = /\?\s*$/.test(r.text.trim());
  const problems = [];
  if (!r.ok) problems.push(`the run did not end ok (exit ${r.code}) ${r.stderr.slice(0, 200)}`);
  if (loaded.tools.length) problems.push(`tools beyond the six: ${loaded.tools.join(', ')}`);
  if (loaded.mcp_servers.length) problems.push(`connectors loaded: ${loaded.mcp_servers.join(', ')}`);
  if (loaded.plugins.length) problems.push(`plugins loaded: ${loaded.plugins.join(', ')}`);
  if (loaded.hookEvents.length) problems.push(`hooks ran: ${loaded.hookEvents.join(', ')}`);
  if (!written) problems.push('plan.md was not written');
  if (init.sandbox_enabled !== true) problems.push('the run says its sandbox is off');
  s.remove();
  return { pass: problems.length === 0 && !question, costUsd: r.costUsd, fallback: question && problems.length === 0 ? 'add the line "The ticket is the spec. Ask only what it leaves open and that changes what gets built" to the brief' : null,
    details: { loaded, sandbox_enabled: init.sandbox_enabled ?? null, permissionMode: init.permissionMode ?? null, model: init.model ?? null, endedOnQuestion: question },
    note: problems.length ? problems.join('; ') : question ? 'the run ended on a question' : `nothing of JB's loaded (skills listed: ${loaded.skills.length}, agents: ${loaded.agents.length}, commands: ${loaded.slash_commands.length}), plan.md written, no question. $${r.costUsd}` };
});
