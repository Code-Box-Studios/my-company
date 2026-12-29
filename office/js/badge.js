// The role badge beside a bot's name, as an element and as markup. One look for every list of the office.
import { roleOf } from './ceo-screen.js';
import { esc } from './md.js';

export function roleBadge(bot) { const r = roleOf(bot); if (!r) return null; const e = document.createElement('span'); e.className = `rb ${r.key}`; e.textContent = r.word; return e; }
export const roleBadgeHtml = (bot) => { const r = roleOf(bot); return r ? `<span class="rb ${r.key}">${esc(r.word)}</span>` : ''; };
