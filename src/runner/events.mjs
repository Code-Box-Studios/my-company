// What a bot's turn tells the company, the same for both CLIs. A TurnEvent is one of:
//   { kind: 'session', sessionId, model?, sandbox? }   the conversation this turn belongs to
//   { kind: 'say', text }                              the bot's own words
//   { kind: 'think', text }                            its thinking ('' when the CLI keeps the words to itself)
//   { kind: 'act', tool, summary, line?, id? }         something it does. `line` is the command it runs, with
//                                                      what looks like a secret masked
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

// A command as the bot wrote it, without the shell that both CLIs wrap around it.
function unwrap(command) {
  const c = String(command ?? '').trim();
  const m = /^(?:\S*\/)?(?:ba|z|da)?sh\s+-[a-z]*c\s+([\s\S]+)$/.exec(c);
  if (!m) return c;
  const inner = m[1].trim(); const q = inner[0];
  return (q === '"' || q === "'") && inner.length > 1 && inner.at(-1) === q ? inner.slice(1, -1).trim() : inner;
}

// The program a command starts, and for a few well-known programs its subcommand: the short words for a command.
// Variables set in front of the program are not the program.
export function programOf(command) {
  const words = unwrap(command).split(/\s+/);
  while (words.length > 1 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0])) words.shift();
  const [first, second] = words;
  const name = base(first);
  if (!WORD.test(name)) return '';
  return WITH_SUBCOMMAND.has(name) && SUB.test(second ?? '') ? `${name} ${second}` : name;
}

// A command line can hold a token, a header or a password, and what a bot does is shown on a page. What looks like
// one is masked before the line leaves the runner. The rules mask too much sooner than too little:
//   the password of a URL; what follows Bearer, Basic or Token; a private key; a JWT; the token shapes of GitHub,
//   GitLab, Slack, AWS, Google, ClickUp and the model providers; the value of anything whose name says token,
//   secret, password, key, auth, credential, cookie or signature (name=value, "name: value", --name value);
//   the password of `-u name:password`; and any run of 32 or more letters and digits. Of a commit id the first
//   seven letters stay.
const MASK = '***';
const NAME = '[A-Za-z0-9_.-]*(?:token|secret|passw(?:or)?d|pwd|api[_-]?key|apikey|access[_-]?key|private[_-]?key|auth|credential|cookie|signature)[A-Za-z0-9_.-]*';
const SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|glpat-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{16,}|pk_[A-Za-z0-9_]{16,}|xox[abeprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,})/g,
];
export const holdsKey = (text) => SHAPES.some((s) => new RegExp(s.source).test(text)); // a key of a known shape, not a word that only sounds like one
const VALUE = `"(?:[^"\\\\]|\\\\[\\s\\S])*(?:"|$)|'[^']*(?:'|$)`; // a quoted value may run over lines, and one that is never closed ends with the text
export function redact(text) {
  let s = String(text ?? '');
  s = s.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@:'"]*:[^\s/@'"]*@/gi, `$1${MASK}@`);
  s = s.replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{6,}/g, `$1 ${MASK}`);
  for (const shape of SHAPES) s = s.replace(shape, MASK);
  s = s.replace(new RegExp(`(${NAME}=)(${VALUE}|[^\\s"'&;|)]+)`, 'gi'), `$1${MASK}`);
  s = s.replace(new RegExp(`(["']?${NAME}["']?\\s*:\\s+)(${VALUE}|[^"'\\n,}]+)`, 'gi'), `$1${MASK}`);
  s = s.replace(new RegExp(`(--?${NAME}\\s+)(${VALUE}|[^\\s-]\\S*)`, 'gi'), `$1${MASK}`);
  s = s.replace(/(\s(?:-u|--user)\s+["']?[^\s:'"]+:)[^\s'"]+/g, `$1${MASK}`);
  return s.replace(/\b(?=[A-Za-z0-9+=]*[0-9])(?=[A-Za-z0-9+=]*[A-Za-z])[A-Za-z0-9+=]{32,}/g, (run) => (/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(run) ? `${run.slice(0, 7)}…` : MASK));
}

// The command a bot runs, for the office to show: its first line, masked, and not longer than a screen can use.
// What a command writes into a file (a here-document) is not part of the line.
export const COMMAND_MAX = 400;
export function commandLine(command, max = COMMAND_MAX) {
  // The whole command is masked before it is cut to its first line: a secret that goes on over the next line has its
  // end there. How many more lines there are is counted in the command itself.
  const whole = unwrap(command); const count = whole.split(/\r?\n/).filter((l) => l.trim()).length;
  if (!count) return '';
  const first = redact(whole).split(/\r?\n/).map((l) => l.trim()).find(Boolean).replace(/\s+/g, ' ').trim(); const more = count - 1;
  return `${first.length > max ? `${first.slice(0, max - 1)}…` : first}${more ? ` … (+${more} ${more === 1 ? 'line' : 'lines'})` : ''}`;
}
// → { line } for a call that runs a command, {} for any other call.
export const lineOf = (tool, input) => { if (tool !== 'Bash' && tool !== 'command') return {}; const line = commandLine(input?.command); return line ? { line } : {}; };

// Plain words for what a tool call does. Never the raw command: that is `line`.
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
