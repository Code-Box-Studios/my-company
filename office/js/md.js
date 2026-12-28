// Text of other people, made safe to show. Everything is escaped first; then a few marks are turned back on.
// No DOM in this file.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Only a web address becomes a link. It is escaped already, so a quote in it cannot end the attribute.
const LINK = /(^|[\s(])(https?:\/\/[^\s<)]*[^\s<).,;:!?])/g;
const A = '<a href="$2" target="_blank" rel="noopener noreferrer">';

// Plain text with its web addresses made clickable.
export const plain = (t) => esc(t).replace(LINK, `$1${A}$2</a>`);

function inline(t) {
  return String(t).split(/(`[^`]+`)/).map((part, i) => (i % 2 ? `<code>${esc(part.slice(1, -1))}</code>` : esc(part)
    .replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, (m, alt, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">image${alt ? `: ${alt}` : ''}</a>`)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(LINK, `$1${A}$2</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
    .replace(/(^|[\s(])_([^_]+)_(?=[\s).,!?:;]|$)/g, '$1<i>$2</i>'))).join('');
}
const item = (indent, mark, text) => `<div class="li" style="margin-left:${Math.min(3, Math.floor(indent.replace(/\t/g, '  ').length / 2)) * 18}px">${mark}<span>${inline(text)}</span></div>`;
const RULE = /^\s*\|?[\s:|-]+\|?\s*$/;

// Small, safe markdown: headings, lists, check boxes, quotes, rules, tables, code.
export function md(src) {
  let html = ''; let code = null; let table = null;
  const endTable = () => {
    if (!table) return;
    const head = table.length > 1 && RULE.test(table[1]);
    const rows = table.filter((r) => !RULE.test(r)).map((r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
    html += `<div class="tbl"><table>${rows.map((r, i) => `<tr>${r.map((c) => (head && i === 0 ? `<th>${inline(c)}</th>` : `<td>${inline(c)}</td>`)).join('')}</tr>`).join('')}</table></div>`;
    table = null;
  };
  for (const line of String(src ?? '').replace(/\r/g, '').split('\n')) {
    if (/^\s*```/.test(line)) { endTable(); if (code === null) code = []; else { html += `<pre>${esc(code.join('\n'))}</pre>`; code = null; } continue; }
    if (code !== null) { code.push(line); continue; }
    if (/^\s*\|.*\|\s*$/.test(line)) { (table = table || []).push(line); continue; }
    endTable();
    let m;
    if (!line.trim()) html += '<div class="gap"></div>';
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) html += '<hr>';
    else if ((m = line.match(/^(#{1,6})\s+(.*)/))) html += `<h4 class="${m[1].length <= 2 ? 'h-big' : 'h-small'}">${inline(m[2])}</h4>`;
    else if ((m = line.match(/^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)/))) html += item(m[1], `<i class="box${m[2] === ' ' ? '' : ' on'}"></i>`, m[3]);
    else if ((m = line.match(/^(\s*)[-*+]\s+(.*)/))) html += item(m[1], '<i class="dot"></i>', m[2]);
    else if ((m = line.match(/^(\s*)(\d+)[.)]\s+(.*)/))) html += item(m[1], `<i class="num">${m[2]}.</i>`, m[3]);
    else if ((m = line.match(/^>\s?(.*)/))) html += `<div class="q">${inline(m[1])}</div>`;
    else if ((m = line.match(/^\*\*([^*]+)\*\*:?\s*$/))) html += `<h4 class="h-small">${inline(m[1])}</h4>`;
    else if ((m = line.match(/^\s*`([^`]+)`\s*$/)) && m[1].length > 40) html += `<pre>${esc(m[1])}</pre>`;
    else html += `<p>${inline(line)}</p>`;
  }
  endTable();
  if (code !== null) html += `<pre>${esc(code.join('\n'))}</pre>`;
  return html;
}
