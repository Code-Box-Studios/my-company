// What a bot is coding, as HTML that is safe to show. No DOM in this file.
import { esc } from './md.js';

const CHANGE = { edit: 'edited', write: 'written', command: 'changed by a command', add: 'added', update: 'updated', delete: 'deleted' };
const lines = (text, mark, cls) => String(text).replace(/\n$/, '').split('\n').map((l) => `<span class="${cls}">${mark} ${esc(l)}</span>`);

// entry = { file, change, removed?, added?, cut?, hidden? }
export function codeHtml(entry) {
  const e = entry ?? {};
  const head = `<div class="code-h"><b>${esc(e.file ?? '')}</b><span>${esc(CHANGE[e.change] ?? e.change ?? '')}${e.hidden ? ', its text is not shown' : ''}</span></div>`;
  const body = [...(e.removed != null && e.removed !== '' ? lines(e.removed, '-', 'del') : []), ...(e.added != null && e.added !== '' ? lines(e.added, '+', 'add') : [])];
  if (!body.length) return head;
  if (e.cut) body.push('<span class="cut">… cut</span>');
  return `${head}<pre>${body.join('\n')}</pre>`;
}
