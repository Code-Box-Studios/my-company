// The Codex CLI as a bot: `codex exec --json`. Until proof P2 has recorded a real turn, the event names are those
// of Codex's own event schema (codex-rs/exec/src/exec_events.rs and the TypeScript SDK's items.ts): thread.started,
// turn.completed, turn.failed, item.started, item.completed, error.
import { profile } from './profiles.mjs';
import { summarize, lineOf, text, json } from './events.mjs';

// opts = { kind, ctx, sessionId?, resume?, model?, effort? }. The prompt is not an argument: the last argument is
// "-", and the prompt goes in on stdin, which is then closed. A brief can be longer than one argument may be, and
// arguments can be read by every process of the same user.
// No sandbox flag and no --ignore-user-config: a TA/QA's limits are in the company's own Codex config and in the
// view it is started in. Codex has no spend cap; `usd` is not used.
export function codexArgs({ kind, ctx, sessionId, resume = false, model, effort }) {
  const p = profile(kind, ctx);
  const opts = [...(model ? ['-m', model] : []), ...(effort ? ['--effort', effort] : [])];
  return resume ? ['exec', 'resume', sessionId, '--json', ...p.resumed, ...opts, '-'] : ['exec', '--json', ...p.fresh, ...opts, '-'];
}

function item(it, done) {
  if (!it || typeof it !== 'object') return [];
  if (it.type === 'command_execution') {
    // Shown when it starts, so the office says what the bot is doing now. A command Codex declined is a refusal.
    if (!done) return [{ kind: 'act', tool: 'command', summary: summarize('command', it), ...lineOf('command', it), id: it.id }];
    const ended = { kind: 'result', id: it.id, ok: it.status === 'completed' && it.exit_code === 0 };
    return it.status === 'declined' ? [{ kind: 'refused', tool: 'command', summary: summarize('command', it), id: it.id }, ended] : [ended];
  }
  if (!done) return [];
  if (it.type === 'agent_message') return it.text ? [{ kind: 'say', text: text(it.text) }] : [];
  if (it.type === 'reasoning') return [{ kind: 'think', text: text(it.text) }];
  if (it.type === 'file_change') {
    // Only a change Codex reports as completed happened. The stream carries the files and no text.
    if (it.status !== 'completed') return [{ kind: 'act', tool: 'edit', summary: `${summarize('edit', it)} (not applied)`.trim(), id: it.id }];
    const changes = (Array.isArray(it.changes) ? it.changes : []).filter((c) => typeof c?.path === 'string' && c.path);
    return [{ kind: 'act', tool: 'edit', summary: summarize('edit', it), id: it.id }, ...changes.map((c) => ({ kind: 'code', id: it.id, file: c.path, change: typeof c.kind === 'string' ? c.kind : 'update', applied: true }))];
  }
  if (it.type === 'mcp_tool_call') return [{ kind: 'act', tool: `${it.server ?? 'mcp'}.${it.tool ?? ''}`, summary: '', id: it.id }];
  if (it.type === 'web_search') return [{ kind: 'act', tool: 'web search', summary: '', id: it.id }];
  if (it.type === 'error') return [{ kind: 'note', text: text(it.message, 300) }];
  return [];
}

export function codexParse(line) {
  const m = json(line);
  if (!m) return [];
  if (m.type === 'thread.started') return m.thread_id ? [{ kind: 'session', sessionId: m.thread_id }] : [];
  if (m.type === 'item.started') return item(m.item, false);
  if (m.type === 'item.completed') return item(m.item, true);
  if (m.type === 'turn.completed') return [{ kind: 'end', ok: true, costUsd: null, error: null }];
  if (m.type === 'turn.failed') return [{ kind: 'end', ok: false, costUsd: null, error: text(m.error?.message ?? 'the turn failed', 300) }];
  if (m.type === 'error') return [{ kind: 'note', text: text(m.message ?? 'an error', 300) }]; // can come before a retry: not the end
  return [];
}
