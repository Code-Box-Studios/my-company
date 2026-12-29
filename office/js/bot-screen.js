// What is on a bot's own screen while it works: what it thinks, what it does and what it codes, as JB sees it
// through the bot's eyes. No DOM and no Three.js in this file.
import { displayName, titleOf } from './ceo-screen.js';

const CHANGE = { edit: 'edited', write: 'written', command: 'changed by a command', add: 'added', update: 'updated', delete: 'deleted' };
const one = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();
const rows = (text, mark) => (text == null || text === '' ? [] : String(text).replace(/\n$/, '').split('\n').map((l) => ({ mark, text: l.replace(/\t/g, '  ') })));

// data = what /api/bot gives: { bot, ticket, feed }.
// → { name, role, model, step, ticket, state, startedAt, think, thinking, say, acts, done, code, files, changed, hands, running }
// state: 'working' (a turn runs and has a feed), 'starting' (it works, nothing came yet), 'ended' (the feed is of
// its last turn), 'idle'. code: the newest change that has text, { key, file, lang, change, hidden, cut, lines: [{ mark, text }] }.
// hands: what the bot's hands are on now: 'code' (it wrote that change last), 'terminal' (a command or a read came
// after it), or 'none'. running: its newest call has not ended yet.
export function botScreen(data) {
  const b = data?.bot ?? {}; const t = data?.ticket ?? null; const f = data?.feed ?? null;
  const working = b.status === 'working'; const live = working && Boolean(f);
  const edits = Array.isArray(f?.edits) ? f.edits : []; const acts = Array.isArray(f?.acts) ? f.acts : [];
  const worded = (e) => (e?.added != null && e.added !== '') || (e?.removed != null && e.removed !== '') || Boolean(e?.hidden);
  const last = edits.filter(worded).at(-1) ?? null; const lastAct = acts.at(-1) ?? null;
  const hands = last && (!lastAct || (Number(last.at) || 0) >= (Number(lastAct.at) || 0)) ? 'code' : lastAct ? 'terminal' : last ? 'code' : 'none';
  // The company says when each call ended (`took`). One that started before it did so says nothing: then a call
  // counts as running while the bot is not thinking.
  const timed = acts.some((a) => a?.took != null);
  const running = Boolean(live && lastAct && hands === 'terminal' && (timed ? lastAct.took == null : !f.thinking));
  return {
    name: displayName(b), role: String(b.title ?? titleOf(b.id) ?? ''), model: String(f?.model ?? b.model ?? ''),
    step: String((working ? b.step : null) ?? f?.step ?? ''), ticket: String(t?.code ?? f?.code ?? ''),
    state: live ? 'working' : working ? 'starting' : f ? 'ended' : 'idle', startedAt: live ? f.startedAt ?? null : null,
    think: f ? String(f.think ?? '').trim() : '', thinking: Boolean(live && f.thinking), say: f ? one(f.say) : '',
    acts: acts.slice(-9).map((a) => ({ at: Number(a?.at) || 0, tool: String(a?.tool ?? ''), summary: one(a?.summary), ...(a?.line ? { line: one(a.line) } : {}), ...(a?.took != null ? { took: Number(a.took) || 0, ok: a.ok !== false } : {}) })), done: acts.length,
    hands, running,
    code: last ? { key: `${last.file ?? ''}\n${last.at ?? ''}\n${edits.length}`, file: String(last.file ?? ''), lang: langOf(last.file), change: CHANGE[last.change] ?? String(last.change ?? ''), hidden: Boolean(last.hidden), cut: Boolean(last.cut), lines: [...rows(last.removed, '-'), ...rows(last.added, '+')] } : null,
    files: edits.slice(-6).reverse().map((e) => ({ file: String(e?.file ?? ''), change: CHANGE[e?.change] ?? String(e?.change ?? '') })), changed: edits.length,
  };
}

// How many letters a change takes to type: the added lines, each with its line end.
export const typingChars = (lines) => (lines ?? []).filter((l) => l.mark === '+').reduce((n, l) => n + l.text.length + 1, 0);

// A change after `chars` letters were typed: the removed lines stand at once, the added ones come letter by letter,
// and the line being typed carries the caret. → { lines, done }
export function typed(lines, chars) {
  let left = Math.max(0, Math.floor(Number(chars) || 0)); const out = [];
  for (const l of lines ?? []) {
    if (l.mark !== '+') { out.push(l); continue; }
    const cost = l.text.length + 1;
    if (left >= cost) { out.push(l); left -= cost; continue; }
    out.push({ mark: '+', text: l.text.slice(0, left), caret: true });
    return { lines: out, done: false };
  }
  return { lines: out, done: true };
}

// Text broken into lines no wider than `width`, by a `measure(text) → width` the caller gives (a canvas's). A word
// longer than a line is cut where the line ends. Paragraphs stay apart.
export function wrap(text, width, measure) {
  const out = [];
  for (const para of String(text ?? '').split(/\n+/)) {
    let line = '';
    for (let word of para.trim().split(/\s+/).filter(Boolean)) {
      for (;;) {
        const next = line ? `${line} ${word}` : word;
        if (measure(next) <= width) { line = next; break; }
        if (line) { out.push(line); line = ''; continue; }
        let n = word.length; while (n > 1 && measure(word.slice(0, n)) > width) n -= 1;
        out.push(word.slice(0, n)); word = word.slice(n); if (!word) break;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

// A text that grows on the screen as it is written. `was` is what stood there, `shown` how much of it was on the
// screen. → where the typing of `text` starts: after what both have in common and was already shown.
export function typeFrom(was, shown, text) {
  const a = String(was ?? ''); const b = String(text ?? ''); let n = 0; const max = Math.min(a.length, b.length, Math.max(0, Math.floor(shown) || 0));
  while (n < max && a.charCodeAt(n) === b.charCodeAt(n)) n += 1;
  return n;
}
// What a line of the terminal and of the Live tab says for one call. A command is written as it was run (`line`,
// which the company has masked); `why` is what a Claude bot said the command is for. Any other call keeps its tool
// and its short words.
export function actWords(act) {
  const line = one(act?.line); const summary = one(act?.summary); const tool = String(act?.tool ?? '');
  if (!line) return { command: false, tool, words: summary, why: '' };
  return { command: true, tool, words: line, why: summary && !/^ran /.test(summary) ? summary : '' };
}
// How long a call took, in a few letters: "8 s", "2 min 05 s".
export const tookWords = (ms) => { const s = Math.max(0, Math.round((Number(ms) || 0) / 1000)); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`; };

// ---------- the colours of code, as an editor shows them ----------
const LANGS = { ts: 'TypeScript', tsx: 'TypeScript JSX', js: 'JavaScript', mjs: 'JavaScript', cjs: 'JavaScript', jsx: 'JavaScript JSX', json: 'JSON', md: 'Markdown', css: 'CSS', scss: 'SCSS', html: 'HTML', yml: 'YAML', yaml: 'YAML', py: 'Python', sh: 'Shell Script', sql: 'SQL' };
// The language an editor would name for a file, from its ending.
export const langOf = (file) => { const name = String(file ?? '').split('/').pop(); return (name.includes('.') ? LANGS[name.split('.').pop().toLowerCase()] : null) ?? 'Plain Text'; };
const KEYS = new Set('const let var function return import export from default class extends new this typeof instanceof in of async await interface type enum implements public private protected readonly static void null undefined true false as satisfies keyof declare abstract super yield delete def lambda None True False self select where and or not'.split(' '));
const FLOW = new Set('if else elif for while do switch case break continue try catch except finally throw raise then fi done'.split(' '));
const HASH = new Set(['Python', 'Shell Script', 'YAML']);
const WORD = /(\/\/.*$|\/\*.*?(?:\*\/|$)|#.*$|"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|`(?:[^`\\]|\\.)*`?|\d[\w.]*|[A-Za-z_$][\w$]*|\s+|.)/g;
// One line of code in pieces, each with the kind an editor colours it by.
// → [{ text, kind }], kind: 'key' | 'flow' | 'str' | 'com' | 'num' | 'fn' | 'type' | 'name' | 'head' | 'text'
export function tokens(line, lang = 'Plain Text') {
  const s = String(line ?? ''); const out = []; const put = (text, kind) => { const last = out.at(-1); if (last && last.kind === kind) last.text += text; else out.push({ text, kind }); };
  if (!s) return out;
  if (lang === 'Plain Text') return [{ text: s, kind: 'text' }];
  if (lang === 'Markdown') {
    if (/^\s{0,3}#{1,6}\s/.test(s)) return [{ text: s, kind: 'head' }];
    const lead = /^(\s*(?:[-*+]|\d+\.)\s)/.exec(s)?.[1] ?? ''; if (lead) put(lead, 'key');
    for (const part of s.slice(lead.length).split(/(`[^`]*`?)/)) if (part) put(part, part.startsWith('`') ? 'str' : 'text');
    return out;
  }
  const parts = s.match(WORD) ?? [];
  parts.forEach((w, i) => {
    if (w.startsWith('//') || w.startsWith('/*')) return put(w, 'com');
    if (w.startsWith('#') && w.length > 1) { if (HASH.has(lang)) return put(parts.slice(i).join(''), 'com'); return put(w[0], 'text'), put(w.slice(1), 'text'); }
    if (out.at(-1)?.kind === 'com' && HASH.has(lang) && out.at(-1).text.startsWith('#')) return undefined; // already inside the comment
    if (/^["'`]/.test(w)) return put(w, 'str');
    if (/^\d/.test(w)) return put(w, 'num');
    if (/^[A-Za-z_$]/.test(w)) {
      if (FLOW.has(w)) return put(w, 'flow'); if (KEYS.has(w)) return put(w, 'key');
      const next = parts.slice(i + 1).find((x) => x.trim()); if (next === '(') return put(w, 'fn');
      return put(w, /^[A-Z]/.test(w) ? 'type' : 'name');
    }
    return put(w, 'text');
  });
  return out;
}
// The letter a list of changes puts beside a file: A (new), D (gone), M (changed).
export const badgeOf = (change) => (change === 'added' ? 'A' : change === 'deleted' ? 'D' : 'M');
