// What a bot's turn tells the company, the same for both CLIs. A TurnEvent is one of:
//   { kind: 'session', sessionId, model?, sandbox? }   the conversation this turn belongs to
//   { kind: 'say', text }                              the bot's own words
//   { kind: 'think', text }                            its thinking ('' when the CLI keeps the words to itself)
//   { kind: 'act', tool, summary, id? }                something it does
//   { kind: 'refused', tool, summary, id? }            something its limits stopped
//   { kind: 'code', id, file, change, added?, removed?, cut?, hidden?, applied? }
//                                                      an edit the bot asked for. It has happened only when `applied`
//                                                      is true, or when a `result` with its id says ok
//   { kind: 'result', id, ok }                         how the tool call with that id ended
//   { kind: 'note', text, model? }                     something the CLI reports about the turn itself
//   { kind: 'end', ok, costUsd, error }                the end of the turn
import path from 'node:path';

const clip = (s, max) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
const base = (p) => (typeof p === 'string' && p ? path.basename(p) : '');
const WORD = /^[A-Za-z][A-Za-z0-9._-]{0,24}$/;
const SUB = /^[a-z][a-z-]{1,20}$/;
const WITH_SUBCOMMAND = new Set(['git', 'gh', 'npm', 'pnpm', 'yarn', 'npx', 'node', 'docker', 'make']);

// The program a command starts, and for a few well-known programs its subcommand. Never more: a command line can
// hold a token, a header or a password, and what a bot does is shown on a page and kept in a log.
export function programOf(command) {
  let c = String(command ?? '').trim();
  const wrapped = /^(?:\/usr\/bin\/|\/bin\/)?(?:ba|z|da)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(c);
  if (wrapped) c = wrapped[2].trim();
  const [first, second] = c.split(/\s+/);
  const name = base(first);
  if (!WORD.test(name)) return '';
  return WITH_SUBCOMMAND.has(name) && SUB.test(second ?? '') ? `${name} ${second}` : name;
}

// Plain words for what a tool call does. Never the raw command.
export function summarize(tool, input = {}) {
  const i = input ?? {};
  if (tool === 'Bash') return clip(i.description, 80) || 'ran a command';
  if (tool === 'command') { const p = programOf(i.command); return p ? `ran ${p}` : 'ran a command'; }
  if (['Read', 'Edit', 'Write', 'NotebookEdit'].includes(tool)) return base(i.file_path || i.notebook_path);
  if (tool === 'Grep' || tool === 'Glob') return `search ${clip(i.pattern, 40)}`;
  if (tool === 'edit') { const names = (i.changes ?? []).map((c) => base(c?.path)).filter(Boolean); return names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', '); }
  if (tool === 'Skill') return clip(i.skill, 60);
  if (tool === 'Agent' || tool === 'Task') return clip(i.description, 80) || 'sub-agent';
  return '';
}

export const text = (s, max = 4000) => { const t = String(s ?? ''); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
export const json = (line) => { if (typeof line !== 'string' || !line.startsWith('{')) return null; try { return JSON.parse(line); } catch { return null; } };

// The edit a tool call asks for, for the office's Coding panel. Only Edit and Write carry the text; any other tool
// gives null. The text of a file that looks like it holds secrets is never carried: the panel shows its name only.
export const CODE_MAX = 4000;
const SECRETISH = /^(\.env(\..*)?|\.npmrc|\.netrc|id_[a-z0-9]+|.*\.(pem|key|p12|pfx|keystore)|.*(secret|credential|password|token)s?(\.[a-z0-9]+)*)$/i;
export function codeOf(tool, input, id) {
  const i = input ?? {};
  if ((tool !== 'Edit' && tool !== 'Write') || typeof i.file_path !== 'string' || !i.file_path) return null;
  const e = { kind: 'code', id, file: i.file_path, change: tool === 'Edit' ? 'edit' : 'write' };
  if (SECRETISH.test(base(i.file_path))) return { ...e, hidden: true };
  const put = (key, value) => { if (typeof value !== 'string') return; if (value.length > CODE_MAX) { e[key] = value.slice(0, CODE_MAX); e.cut = true; } else e[key] = value; };
  if (tool === 'Edit') put('removed', i.old_string);
  put('added', tool === 'Edit' ? i.new_string : i.content);
  return e;
}
