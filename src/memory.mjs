// One shared memory for Claude and Codex: the repository's own Claude memory folder. Bots read it and cannot write
// it. They hand in notes in their ticket folder; the Dispatcher files a finding as a finding, and a rule only in
// JB's own words and only after he said yes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ticketDir, insideWorktree } from './handoff.mjs';
import { raise } from './door.mjs';

// Claude Code names a project's folder after its path, with every character that is not a letter, a digit or a
// dash turned into a dash (seen on this PC: ".worktrees" under a repo gives "--worktrees").
export const projectFolder = (dir) => path.resolve(dir).replace(/[^A-Za-z0-9-]/g, '-');
export const memoryDir = (repoPath) => path.join(os.homedir(), '.claude', 'projects', projectFolder(repoPath), 'memory');

export function preamble(repoPath) {
  const dir = memoryDir(repoPath);
  return `The shared memory of this repository is in ${dir}. Before you work, read ${path.join(dir, 'MEMORY.md')}, once in a conversation, and the notes it lists that apply to your task. A note marked \`kind: finding\` is something a bot saw, not a rule: check it against the code before you rely on it. You cannot write in that folder.`;
}

const oneLine = (text, max = 120) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const kebab = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'note';
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex');

// Front matter: the lines between a first `---` line and the next one, each `key: value`.
export function parseNote(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(String(text));
  if (!m) return null;
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) { const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line); if (kv) meta[kv[1]] = kv[2].trim().replace(/^(['"])(.*)\1$/, '$2'); }
  return { meta, body: m[2].trim() };
}

const MAX_NOTES = 20; const MAX_BODY = 4000;

// The notes a turn handed in. A note counts when it is a regular file directly inside the notes folder and names
// this attempt.
export function collect(worktree, code, attempt) {
  const dir = path.join(ticketDir(worktree, code), 'notes');
  if (!attempt || !insideWorktree(worktree, dir)) return [];
  let entries; try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  const notes = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!e.isFile() || !e.name.endsWith('.md')) continue; // a link is not a file here
    const file = path.join(dir, e.name);
    let st; try { st = fs.lstatSync(file); } catch { continue; }
    if (!st.isFile() || st.size > 64 * 1024) continue;
    const parsed = parseNote(fs.readFileSync(file, 'utf8'));
    if (!parsed) continue;
    const { meta, body } = parsed; const title = oneLine(meta.title);
    if (meta.attempt !== attempt || !['finding', 'rule'].includes(meta.kind) || !title) continue;
    if (meta.kind === 'rule' && !meta.quote) continue;
    notes.push({ file, kind: meta.kind, title, body: body.slice(0, MAX_BODY), ...(meta.quote ? { quote: meta.quote } : {}) });
    if (notes.length >= MAX_NOTES) break;
  }
  return notes;
}

export function createMemory({ dir, store, today = () => new Date().toISOString().slice(0, 10) }) {
  // Every write goes through one queue: two notes never race for a file name or for the index.
  let chain = Promise.resolve();
  const inTurn = (fn) => { const next = chain.then(fn); chain = next.catch(() => {}); return next; };
  const index = path.join(dir, 'MEMORY.md');

  const own = () => { try { return fs.readdirSync(dir).filter((n) => /^company-[a-z0-9-]+\.md$/.test(n)); } catch { return []; } };
  const metaOf = (name) => { try { return parseNote(fs.readFileSync(path.join(dir, name), 'utf8'))?.meta ?? {}; } catch { return {}; } };
  const filedSources = () => new Set(own().map((n) => metaOf(n).source).filter(Boolean));

  function write({ title, kind, by, ticket, source, body }) {
    fs.mkdirSync(dir, { recursive: true });
    const base = `company-${kebab(title)}`; const head = oneLine(title);
    for (let n = 1; n < 1000; n++) {
      const name = n === 1 ? `${base}.md` : `${base}-${n}.md`;
      const text = `---\nname: ${name.slice(0, -3)}\ndescription: ${head}\nmetadata:\n  type: project\nkind: ${kind}\nby: ${by}\nticket: ${ticket}\ndate: ${today()}\nsource: ${source}\n---\n\n${body.trim()}\n`;
      try { fs.writeFileSync(path.join(dir, name), text, { flag: 'wx' }); } catch (e) { if (e.code === 'EEXIST') continue; throw e; } // never over a note that is there
      const line = `- [${head.replace(/[[\]]/g, '')}](${name}) — ${kind} by ${by} on ${ticket}\n`;
      const before = fs.existsSync(index) ? fs.readFileSync(index, 'utf8') : '';
      fs.writeFileSync(index, `${before}${before && !before.endsWith('\n') ? '\n' : ''}${line}`);
      return name;
    }
    throw new Error('no free file name for the note');
  }

  // meta = { by, ticket (its code), ticketId, attempt }
  const fileFinding = (note, meta) => inTurn(() => {
    const source = `${meta.ticket}/${meta.attempt}/${sha(`${note.kind}\n${note.title}\n${note.body}`)}`;
    if (filedSources().has(source)) return { filed: false, reason: 'already filed' };
    return { filed: true, file: write({ title: note.title, kind: 'finding', by: meta.by, ticket: meta.ticket, source, body: note.body ?? '' }) };
  });

  // A rule is never the bot's words. The bot points at something JB said in chat on that ticket; JB's own message
  // is what is shown to him and, after his yes, filed.
  const propose = (note, meta) => inTurn(async () => {
    const quote = String(note.quote ?? '').trim(); const state = store.get();
    const jbs = (state.chat ?? []).filter((m) => (m.from == null || m.from === 'jb') && m.ticket != null && m.ticket === (meta.ticketId ?? meta.ticket));
    const message = quote.length >= 12 ? jbs.find((m) => String(m.text ?? '').includes(quote)) : null;
    if (!message) {
      await raise(store, { ticket: meta.ticketId ?? meta.ticket, bot: meta.by, kind: `rule-refused:${sha(`${meta.attempt}${note.title}`).slice(0, 12)}`, blocking: false, choices: ['OK'],
        question: `${meta.by} wanted to file a rule ("${oneLine(note.title, 80)}") on ${meta.ticket} and named no words of yours that say it. Nothing was filed.` });
      return { proposed: false, reason: 'no quote from JB' };
    }
    if ((state.proposals ?? []).some((p) => p.messageId === message.id)) return { proposed: false, reason: 'already proposed' };
    const id = `rule-${crypto.randomUUID()}`;
    await store.update((s) => { s.proposals ??= []; s.proposals.push({ id, messageId: message.id, text: message.text, by: meta.by, ticket: meta.ticket, filed: null }); });
    await raise(store, { ticket: meta.ticketId ?? meta.ticket, bot: meta.by, kind: `rule:${id}`, blocking: false, choices: ['File it as a rule', 'No'],
      question: `${meta.by} asks to keep this as a rule for the repository. You wrote on ${meta.ticket}:\n\n${message.text}` });
    return { proposed: true, id };
  });

  const approve = (proposalId) => inTurn(async () => {
    const p = (store.get().proposals ?? []).find((x) => x.id === proposalId);
    if (!p) throw new Error(`there is no proposal ${proposalId}`);
    if (p.filed) return { filed: false, reason: 'already filed', file: p.filed };
    const source = `${p.ticket}/jb/${p.messageId}`;
    const there = own().find((n) => metaOf(n).source === source); // filed before a stop, not yet marked
    const file = there ?? write({ title: oneLine(p.text, 60), kind: 'rule', by: 'JB', ticket: p.ticket, source, body: p.text });
    await store.update((s) => { const x = (s.proposals ?? []).find((y) => y.id === proposalId); if (x) x.filed = file; });
    return { filed: true, file };
  });

  const reject = (proposalId) => store.update((s) => { s.proposals = (s.proposals ?? []).filter((x) => x.id !== proposalId || x.filed); });

  const list = () => own().sort().map((file) => { const m = metaOf(file); return { file, kind: m.kind ?? null, title: m.description ?? file, by: m.by ?? null, ticket: m.ticket ?? null, date: m.date ?? null }; });

  // Any note of the folder, by its plain name. Nothing outside the folder, and no link.
  function read(file) {
    if (typeof file !== 'string' || path.basename(file) !== file || !file.endsWith('.md')) throw new Error('not a note of the memory folder');
    const full = path.join(dir, file); const st = fs.lstatSync(full);
    if (!st.isFile()) throw new Error('not a note of the memory folder');
    return fs.readFileSync(full, 'utf8');
  }

  return { fileFinding, propose, approve, reject, list, read };
}
