// The texts that go out about a merged ticket: the pull request and the QA briefs. Here: which comment is which.

// A comment without what ClickUp takes off or changes when it gives one back as plain text: links to their words, the marks
// of headings, lists, quotes and emphasis, the numbers of steps, and every space. Mentions come back at the end, one after
// the other, so a text that names people only in its last line is the same in both forms.
const SIGN = /^\s*(#{1,6}\s+|>\s?|[-*+•]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/;
const plain = (line) => line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(SIGN, '').replace(SIGN, '').replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, '$1').replace(/[*_`~|]/g, '').replace(/^\s*[-:\s]+$/, '');
export const bare = (text) => String(text ?? '').split(/\r?\n/).map((l) => plain(l).replace(/\s+/g, '')).join('');
// Is this comment the one that was sent? Every letter counts: one changed step makes it another brief.
export const isSame = (text, comment) => { const a = bare(text); return a !== '' && a === bare(comment); };

export const BRIEF_PARTS = ['New Feature/Enhancement', 'QA manual testing steps'];
// Is this comment a QA brief about this pull request? 'yes', 'maybe' (some of it, or another number), 'no'.
export function isBrief(comment, { slug, pr }) {
  const lines = String(comment ?? '').split(/\r?\n/).map((l) => plain(l).trim()); const [what, steps] = BRIEF_PARTS.map((h) => lines.findIndex((l) => l.replace(/:$/, '').toLowerCase() === h.toLowerCase()));
  if (what < 0 && steps < 0) return 'no'; const filled = (from, to) => lines.slice(from + 1, to).some(Boolean);
  if (what < 0 || steps < what || !filled(what, steps) || !filled(steps, lines.length)) return 'maybe';
  const first = lines.find(Boolean); const named = /^PR:/i.test(first) ? first.slice(3).split(',').map((s) => s.trim()) : null; const own = pr == null ? null : `${String(slug).split('/')[1]}#${pr}`;
  return own === null ? (named ? 'maybe' : 'yes') : named?.includes(own) ? 'yes' : 'maybe';
}
