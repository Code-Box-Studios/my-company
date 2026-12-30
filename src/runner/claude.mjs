// The Claude Code CLI as a bot: the arguments of a turn, the line that carries a message in, and the reading of
// its stream. Field names are those of the recorded runs in test/fixtures (proofs P1 and P4).
import { profile } from './profiles.mjs';
import { summarize, programOf, lineOf, text, json, codeOf } from './events.mjs';

// opts = { kind, ctx, sessionId?, resume?, model?, effort?, usd? }. The prompt is not an argument: it goes in on
// stdin as claudeInput(prompt). Several profile options take a list, and a prompt after one would join the list.
export function claudeArgs({ kind, ctx, sessionId, resume = false, model, effort, usd }) {
  const p = profile(kind, ctx);
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json'];
  if (sessionId) args.push(resume ? '--resume' : '--session-id', sessionId);
  if (model) args.push('--model', model);
  if (effort) args.push('--effort', effort);
  if (usd != null) args.push('--max-budget-usd', String(usd));
  args.push(...(resume ? p.resumed : p.fresh));
  return args;
}

// One message to the bot, as one line. The same line starts a turn and reaches a turn that is running (proof P3).
export const claudeInput = (message) => `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: String(message) }] } })}\n`;

// What the CLI itself calls denied. A command that merely failed (also one the sandbox stopped) is not in here:
// in the stream it looks the same as any command with a non-zero exit.
function refusal(tool, input, id, why) {
  const what = tool === 'Bash' ? (programOf(input?.command) || 'a command') : summarize(tool, input) || 'a call';
  return { kind: 'refused', tool, summary: why ? `${what}: ${why}` : what, id };
}
const commandIn = (message) => /with command ([\s\S]*?) has been denied/.exec(String(message ?? ''))?.[1];

export function claudeParse(line) {
  const m = json(line);
  if (!m) return [];
  if (m.type === 'system') {
    if (m.subtype === 'init') return [{ kind: 'session', sessionId: m.session_id, model: m.model ?? null, sandbox: m.sandbox_enabled === true }];
    if (m.subtype === 'permission_denied') return [refusal(m.tool_name, m.tool_name === 'Bash' ? { command: commandIn(m.message) } : {}, m.tool_use_id, m.decision_reason ? text(m.decision_reason, 120) : '')];
    if (m.subtype === 'model_refusal_fallback') return [{ kind: 'note', model: m.fallback_model ?? null, text: `A safeguard stopped a reply (${m.api_refusal_category ?? 'no category given'}). The model changed from ${m.original_model} to ${m.fallback_model}${m.scope === 'session' ? ' for the rest of this conversation' : ''}.` }];
    return [];
  }
  if (m.type === 'assistant') {
    const out = [];
    for (const c of Array.isArray(m.message?.content) ? m.message.content : []) {
      if (c.type === 'text' && c.text) out.push({ kind: 'say', text: text(c.text) });
      else if (c.type === 'thinking') out.push({ kind: 'think', text: text(c.thinking) });
      else if (c.type === 'tool_use') {
        out.push({ kind: 'act', tool: c.name, summary: summarize(c.name, c.input), ...lineOf(c.name, c.input), id: c.id });
        const code = codeOf(c.name, c.input, c.id); if (code) out.push(code); // asked for: its result says whether it happened
      }
    }
    return out;
  }
  // The CLI's own report of how each tool call ended (the recording of proof P4 has 23, ten of them errors).
  if (m.type === 'user') {
    return (Array.isArray(m.message?.content) ? m.message.content : [])
      .filter((c) => c?.type === 'tool_result' && c.tool_use_id)
      .map((c) => ({ kind: 'result', id: c.tool_use_id, ok: c.is_error !== true }));
  }
  if (m.type === 'result') {
    const ok = m.subtype === 'success' && m.is_error !== true;
    // Every denial is listed once more here. Some have no event of their own, so they are all reported; the turn
    // counts each id once.
    const denied = (Array.isArray(m.permission_denials) ? m.permission_denials : []).map((d) => refusal(d.tool_name, d.tool_input, d.tool_use_id, ''));
    const error = ok ? null : text([m.subtype, m.api_error_status, typeof m.result === 'string' ? m.result : '', ...(Array.isArray(m.errors) ? m.errors.filter((e) => typeof e === 'string') : [])].filter(Boolean).join(': '), 300) || 'the turn failed';
    return [...denied, { kind: 'end', ok, costUsd: typeof m.total_cost_usd === 'number' ? m.total_cost_usd : null, error }];
  }
  return [];
}
