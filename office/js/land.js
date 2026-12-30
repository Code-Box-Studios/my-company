// A finished ticket on its way into `development`, in the words JB reads, and a git difference as lines. No DOM here.
const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);
const sentence = (s) => { const t = String(s ?? '').trim(); return t && !/[.!?]$/.test(t) ? `${t}.` : t; };

// → { short, tone, line, card } | null for a ticket that is not on this way.
// short: two or three words for a list. line: a sentence for the ticket itself. card: what waits at JB's door for it.
export function landWords(t, { paused = false } = {}) {
  const l = t?.stage === 'built' ? t.land : null; if (!l) return null;
  const again = l.why ? ` ${sentence(l.why)}${l.nextAt ? ` Tried again at ${clock(l.nextAt)}.` : ''}` : '';
  switch (l.state) {
    case 'look': return { short: 'getting ready', tone: 'amber', line: `The company gets it ready for your review.${again}`, card: null };
    case 'ask': if (l.full) return { short: 'waits for disk room', tone: 'red', line: 'Your disk is full. The Development Claude merges it, and starts by itself once there is room.', card: l.card ?? null };
      return { short: 'for your review', tone: 'red', line: 'It waits for your review.', card: l.card ?? null };
    case 'solve': { const n = l.solve?.files ?? 0; const all = n === 1 ? '1 conflict' : `${n} conflicts`; return { short: l.solve?.checking ? 'checking the merge' : `solving ${all}`, tone: 'green', line: `${l.solve?.checking ? 'The company runs its checks on the solved files.' : `The Development Claude solves its ${all} with development. You are asked before anything is merged.`}${l.why ? ` It waits: ${sentence(l.why)}${l.nextAt ? ` Tried again at ${clock(l.nextAt)}.` : ''}` : ''}`, card: null }; }
    case 'go': return { short: 'merging', tone: 'amber', line: paused && !l.sending ? 'You approved it. It is merged into development when the company goes on: it is paused now.' : `Merging into development.${again}`, card: null };
    case 'mine': return { short: 'you merge it', tone: 'amber', line: 'You merge it yourself. The company sees it when your merge is on GitHub.', card: null };
    case 'end': return { short: 'finishing', tone: 'amber', line: `You finished it. The company makes sure that development still has it.${again}`, card: null };
    case 'done': return { short: 'in development', tone: 'green', line: `In development${t.merged?.at ? ` since ${clock(t.merged.at)}` : ''}${t.merged ? (t.merged.by === 'company' ? ', merged by the company' : ', merged by hand') : ''}.${t.kept == null ? '' : ' Its bots stay on it, and take no other ticket, until ClickUp shows it as ready for qa.'}`, card: null };
    default: return null;
  }
}

// What git calls a difference, as lines to draw. → [{ kind: 'at' | 'add' | 'del' | 'same' | 'note', n, text }]
// n: the line's number in the new file, for a line that is gone the number it had.
export function diffLines(text) {
  const out = []; let was = 0; let is = 0; let inside = false;
  const rows = String(text ?? '').split('\n'); if (rows.at(-1) === '') rows.pop();
  for (const row of rows) {
    const at = /^@@+ -(\d+)(?:,\d+)? .*?\+(\d+)(?:,\d+)? @@+(.*)$/.exec(row);
    if (at) { was = Number(at[1]); is = Number(at[2]); inside = true; out.push({ kind: 'at', n: null, text: at[3].trim() || `line ${is}` }); continue; }
    if (row.startsWith('diff ')) { inside = false; continue; }
    if (!inside) { const said = /^(new file|deleted file|rename from .*|rename to .*|Binary files .*)/.exec(row)?.[1]; if (said) out.push({ kind: 'note', n: null, text: said }); continue; }
    if (row.startsWith('\\')) { out.push({ kind: 'note', n: null, text: row.slice(1).trim() }); continue; }
    const body = row.slice(1);
    if (row[0] === '+') { out.push({ kind: 'add', n: is, text: body }); is += 1; } else if (row[0] === '-') { out.push({ kind: 'del', n: was, text: body }); was += 1; } else { out.push({ kind: 'same', n: is, text: body }); is += 1; was += 1; }
  }
  return out;
}
export const pictureWords = (name) => String(name).replace(/\.[a-z]+$/i, '').replace(/[-_]+/g, ', ');
