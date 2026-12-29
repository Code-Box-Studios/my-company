// The papers of a finished ticket in "Needs you": its pictures, what each file changes, its commits. A file's
// difference is read when JB opens it, and what comes for a card that is gone is dropped. Everything git or a bot gave
// is set as text. One large view, for a picture or a file, is shared by all cards.
import { get, q } from './api.js';
import { diffLines, pictureWords } from './land.js';

const FIRST = 8;
const make = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
const button = (cls, text, on) => { const b = make('button', cls, text); b.type = 'button'; b.addEventListener('click', on); return b; };
const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

function diffBox(d) {
  if (d.binary) return make('p', 'none', 'It is not a text file, so its lines cannot be shown.');
  const lines = diffLines(d.text); const box = make('div', 'diff'); box.tabIndex = 0; box.setAttribute('role', 'region'); box.setAttribute('aria-label', `What changes in ${d.file}`);
  const inner = make('div', 'in');
  for (const l of lines) { const n = make('i', '', l.n == null ? '' : String(l.n)); n.setAttribute('aria-hidden', 'true'); const sign = l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''; inner.append(make('div', `l ${l.kind}`, n, make('b', '', sign), make('span', '', l.text))); }
  if (!lines.length) inner.append(make('p', 'none', 'No line of it differs.')); if (d.clipped) inner.append(make('p', 'none', 'The rest is left out: this file changes too much to show here.'));
  box.append(inner); return box;
}

// ---------- the large view ----------

let big = null; // { el, card, show }
function large() {
  if (big) return big;
  const el = make('dialog', 'big'); const title = make('h3', ''); title.id = 'big-title'; el.setAttribute('aria-labelledby', title.id); const body = make('div', 'big-body');
  const back = button('', 'Previous', () => big.step(-1)); const on = button('', 'Next', () => big.step(1)); const shut = button('x', '×', () => el.close()); shut.setAttribute('aria-label', 'Close');
  el.append(make('div', 'big-head', title, back, on, shut), body); document.body.append(el);
  let list = []; let at = 0;
  const draw = () => { const x = list[at]; title.textContent = x.title; body.replaceChildren(x.node()); body.scrollTop = 0; back.hidden = on.hidden = list.length < 2; back.disabled = at === 0; on.disabled = at === list.length - 1; };
  big = { el, card: null, step: (by) => { const to = at + by; if (to >= 0 && to < list.length) { at = to; draw(); } }, show: (card, items, i) => { big.card = card; list = items; at = i; draw(); if (!el.open) el.showModal(); } };
  el.addEventListener('keydown', (e) => { if (list.length < 2 || e.target.closest('.diff')) return; if (e.key === 'ArrowRight') big.step(1); else if (e.key === 'ArrowLeft') big.step(-1); });
  el.addEventListener('click', (e) => { if (e.target === el) el.close(); });
  return big;
}
// The card is gone: what is open about it says nothing any more.
export function cardClosed(card) { if (big?.el.open && big.card === card) big.el.close(); }

// ---------- the papers ----------

function pictures(card, names) {
  const src = (name) => `/api/ticket/proof-picture?${q({ card, name })}`; const img = (name) => { const i = make('img', ''); i.src = src(name); i.alt = pictureWords(name); return i; };
  const items = names.map((name) => ({ title: pictureWords(name), node: () => img(name) }));
  return make('div', 'shots', ...names.map((name, i) => { const pic = img(name); pic.loading = 'lazy'; const b = button('shot', '', () => large().show(card, items, i)); b.append(pic, make('span', '', pictureWords(name))); return b; }));
}

function fileRow(card, f, live) {
  const cut = f.name.lastIndexOf('/') + 1; const name = make('span', 'fn', make('span', 'dir', f.name.slice(0, cut)), make('b', '', f.name.slice(cut))); name.title = `${f.name}${f.from ? `, before: ${f.from}` : ''}${f.both ? '. Both sides changed it.' : ''}`;
  const sum = document.createElement('summary'); sum.append(name, ...(f.both ? [make('span', 'sr', ', both sides changed it')] : []), ...(f.binary ? [make('span', 'bin', 'not text')] : [make('span', 'plus', `+${f.added}`), make('span', 'minus', `−${f.removed}`)]));
  const fold = make('details', f.both ? 'file both' : 'file', sum); let state = 'new';
  fold.addEventListener('toggle', async () => {
    if (!fold.open || state === 'reading' || state === 'read') return; state = 'reading'; const wait = make('p', 'none', 'Reading what changes in it…'); fold.replaceChildren(sum, wait);
    const r = await get(`/api/ticket/diff?${q({ card, file: f.name })}`);
    if (!live() || !fold.isConnected) return; // the card is gone, or was drawn anew
    if (!r.ok || r.data?.card !== card || r.data?.file !== f.name) { state = 'new'; wait.textContent = `It could not be read: ${r.why ?? 'the answer is about something else'}. Close and open it to try again.`; return; }
    state = 'read'; const d = r.data; fold.replaceChildren(sum, diffBox(d), ...(d.binary ? [] : [button('wide', 'Open it large', () => large().show(card, [{ title: f.name, node: () => diffBox(d) }], 0))]));
  });
  return fold;
}
function files(card, x, live) {
  const own = x.files.filter((f) => f.own || f.both); const rest = x.files.filter((f) => !f.own && !f.both); const out = [];
  const list = (all) => { const box = make('div', 'files', ...all.slice(0, FIRST).map((f) => fileRow(card, f, live))); if (all.length > FIRST) { const more = button('wide', `Show all ${all.length} files`, () => { more.replaceWith(...all.slice(FIRST).map((f) => fileRow(card, f, live))); }); box.append(more); } return box; };
  out.push(own.length ? list(own) : make('p', 'none', 'The ticket itself changes no file.'));
  if (rest.length) { const sum = document.createElement('summary'); sum.textContent = `${many(rest.length, 'more file')} that main has and development does not`; const fold = make('details', '', sum); fold.addEventListener('toggle', () => { if (fold.open && fold.childElementCount === 1) fold.append(list(rest)); }); out.push(fold); }
  if (x.left) out.push(make('p', 'none', `${many(x.left, 'more file')} are not listed here.`));
  return out;
}

// One paper of a finished ticket. → the elements to show, or null when it is a paper of another kind.
// live(): whether the card is still there.
export function reviewPaper(card, x, live) {
  const head = (text, more = '') => { const h = make('h6', '', text); if (more) h.append(make('small', '', more)); return h; };
  if (Array.isArray(x.pictures)) return [head(String(x.title), String(x.pictures.length)), pictures(card, x.pictures)];
  if (Array.isArray(x.files)) return [head(String(x.title), `${many(x.files.length + (x.left ?? 0), 'file')}, +${x.added} −${x.removed}`), ...files(card, x, live)];
  if (Array.isArray(x.commits)) { const sum = document.createElement('summary'); sum.textContent = many(x.commits.length, 'commit'); return [make('details', '', sum, make('ul', 'commits', ...x.commits.map((c) => make('li', '', make('code', '', c.sha), ` ${c.subject}`))))]; }
  if (typeof x.note === 'string') return [head(String(x.title)), make('p', 'none', x.note)];
  return null;
}
