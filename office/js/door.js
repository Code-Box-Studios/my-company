// "Needs you": what waits at JB's door, and where he answers it. An item is a card: what is wanted of him, why, each
// way to answer with what it does, and the one that is recommended. An item without a card (raised before there were
// cards, or a note) gets its buttons and its box from its kind. "Details" brings JB to his
// own desk and opens what the item is about: the ticket, the papers the bots left, and what they last said.
import { get, post } from './api.js';
import { kindOf, titleOf, nameWithRole, displayName, answerWays, lastSaid, sidesOf } from './ceo-screen.js';
import { roleBadge } from './badge.js';
import { drafts } from './drafts.js';
import { md } from './md.js';
import { cardClosed, reviewPaper } from './review.js';

const KIND = { approve: 'Decide', ask: 'Question', note: 'Note' };
const ORDER = ['approve', 'ask', 'note'];
const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);

export function createDoor({ el, app }) {
  const made = new Map(); // id → { node, sig }
  // Details: opened by JB (`opened`), shut by him (`shut`), and open by themselves while he sits at his desk.
  const opened = new Set(); const shut = new Set(); const info = new Map(); // id → { state, papers, sides, err, sig }
  const atDesk = () => app.selected === 'ceo';
  const shown = (d) => Boolean(d.blocking) && !shut.has(d.id) && (opened.has(d.id) || atDesk());
  el.innerHTML = '<h4>Needs you <span class="n" hidden></span></h4><p class="ok" data-calm>Nothing needs you. The bots are getting on with it.</p><div data-items></div>';
  const items = el.querySelector('[data-items]');

  function build(d, kind) {
    const st = app.state; const node = document.createElement('div'); node.className = 'item'; node.dataset.id = d.id;
    const bot = d.bot ? st.staff.find((b) => b.id === d.bot) : null; const t = d.ticket ? st.tickets?.[d.ticket] : null;
    const from = document.createElement('div'); from.className = 'from';
    const ways = answerWays(d); const word = ways.word ?? KIND[kind];
    const chip = document.createElement('span'); chip.className = `kind ${kind}`; chip.textContent = word; chip.dataset.word = word;
    const badge = bot ? roleBadge(bot) : null;
    from.append(chip, bot?.nickname || titleOf(d.bot) || 'Dispatcher', ...(badge ? [badge] : []), ...(t?.code ? [` · ${t.code}`] : []));
    if (bot) { const see = document.createElement('button'); see.type = 'button'; see.dataset.bot = bot.id; see.textContent = 'Show'; see.style.cssText = 'margin-left:8px;padding:0 8px;font-size:10.5px'; see.title = 'See the office from its eyes'; see.setAttribute('aria-label', `Show ${nameWithRole(bot, bot.nickname || bot.title)}`); from.append(see); }
    const text = document.createElement('div'); text.className = ways.word ? 'q need' : 'q'; text.textContent = d.ask?.need || d.question;
    if (ways.lines && t?.title) { const what = document.createElement('div'); what.className = 'what'; what.textContent = t.title; node.append(from, what, text); } else node.append(from, text);
    if (ways.why) { const why = document.createElement('div'); why.className = 'why'; why.textContent = ways.why; node.append(why); }
    const list = (cls, items) => { const ul = document.createElement('ul'); ul.className = cls; for (const x of items) { const li = document.createElement('li'); li.textContent = x; ul.append(li); } node.append(ul); };
    if (ways.lines) list('says', ways.lines);
    if (ways.files) list('names', ways.files.length > 6 ? [...ways.files.slice(0, 5), `and ${ways.files.length - 5} more`] : ways.files);
    let late = null;
    if (d.blocking) {
      const more = document.createElement('button'); more.type = 'button'; more.dataset.details = '1'; more.textContent = 'Details'; more.style.cssText = 'margin-left:6px;padding:0 8px;font-size:10.5px'; more.setAttribute('aria-expanded', 'false'); more.setAttribute('aria-controls', `door-info-${d.id}`);
      from.append(more);
      const box = document.createElement('div'); box.className = 'info'; box.id = `door-info-${d.id}`; box.hidden = true; if (!ways.lines) node.append(box); else late = box; // a finished ticket brings many papers: the ways to answer stay above them
    }
    if (ways.options?.length) {
      const opts = document.createElement('div'); opts.className = 'opts';
      for (const o of ways.options) {
        const b = document.createElement('button'); b.type = 'button'; b.className = o.recommended ? 'opt rec' : 'opt'; b.dataset.choice = o.choice; if (o.withText) b.dataset.withText = '1'; if (o.enter) b.dataset.enter = '1'; if (o.words) b.dataset.words = '1'; if (o.alone) b.dataset.alone = o.alone;
        const line = (cls, words) => { const s = document.createElement('span'); s.className = cls; s.textContent = words; return s; };
        const top = document.createElement('span'); top.className = 'top'; top.append(line('lab', o.label), ...(o.recommended ? [line('best', 'Recommended')] : [])); b.append(top);
        if (o.means) b.append(line('means', o.means)); if (o.because) b.append(line('because', `Why: ${o.because}`));
        opts.append(b);
      }
      node.append(opts);
    }
    if (ways.help) { const help = document.createElement('div'); help.className = 'help'; help.textContent = ways.help; node.append(help); }
    if (ways.box) {
      const label = document.createElement('label'); label.className = 'sr'; label.htmlFor = `door-${d.id}`; label.textContent = 'Your answer';
      const box = document.createElement('textarea'); box.id = `door-${d.id}`; box.maxLength = 4000; box.enterKeyHint = 'send'; box.placeholder = ways.box.placeholder;
      node.append(label, box);
    }
    const btns = document.createElement('div'); btns.className = 'btns';
    for (const w of ways.buttons) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = w.label; if (w.pri) b.className = 'pri'; if (w.title) b.title = w.title;
      if (w.choice != null) b.dataset.choice = w.choice; if (w.send) b.dataset.send = '1'; if (w.seen) b.dataset.seen = '1'; if (w.withText) b.dataset.withText = '1'; if (w.enter) b.dataset.enter = '1';
      btns.append(b);
    }
    const err = document.createElement('div'); err.className = 'err'; err.setAttribute('role', 'alert');
    if (btns.childElementCount) node.append(btns); node.append(err); if (late) node.append(late);
    return node;
  }

  // The answer a second question follows, above the question, and the tag "Asks again". Both are written in place
  // every time the door is drawn and are no part of what makes a row be built again: an answer JB is typing, and
  // his caret, stay.
  function drawAfter(node, d) {
    const a = d.after && typeof d.after.text === 'string' && d.after.text ? d.after : null; let box = node.querySelector('.after');
    const chip = node.querySelector('.kind'); const word = a ? 'Asks again' : chip?.dataset.word; if (chip && word && chip.textContent !== word) chip.textContent = word;
    if (!a) { box?.remove(); return; }
    if (!box) {
      box = document.createElement('div'); box.className = 'after';
      const when = document.createElement('div'); when.className = 'when';
      const said = document.createElement('div'); said.className = 'said'; said.id = `door-after-${d.id}`;
      const more = document.createElement('button'); more.type = 'button'; more.className = 'more'; more.dataset.more = '1'; more.setAttribute('aria-expanded', 'false'); more.setAttribute('aria-controls', said.id); more.textContent = 'Show all'; more.hidden = true;
      box.append(when, said, more); node.querySelector('.q').before(box);
    }
    const when = box.querySelector('.when'); const said = box.querySelector('.said'); const more = box.querySelector('.more');
    const head = `You answered at ${clock(a.at)}`; if (when.textContent !== head) when.textContent = head;
    if (said.textContent !== a.text) said.textContent = a.text;
    // "Show all" is there only when two lines do not hold the answer.
    if (!box.classList.contains('open')) { const cut = said.scrollHeight > said.clientHeight + 1; if (more.hidden === cut) more.hidden = !cut; }
  }

  // What an item is about, read when its details open: the papers the company keeps for it, and the last words of
  // the bots it concerns. An answer that comes late for an item that was read again, or that is gone, is dropped.
  async function load(d, rec) {
    rec.state = 'reading';
    const st = app.state; const sides = sidesOf(d, st);
    const [papers, ...said] = await Promise.all([
      st?.features?.includes('door-details') ? get(`/api/door/item?id=${encodeURIComponent(d.id)}`) : null,
      ...sides.map((b) => get(`/api/bot?id=${encodeURIComponent(b.id)}`)),
    ]);
    if (info.get(d.id) !== rec) return;
    rec.papers = papers?.ok && Array.isArray(papers.data?.papers) ? papers.data.papers : [];
    rec.sides = sides.map((b, i) => ({ bot: b.id, said: said[i]?.ok ? lastSaid(said[i].data, d.ticket ?? null) : null })).filter((x) => x.said);
    rec.err = papers && !papers.ok ? papers.why : ''; rec.state = 'read';
    render();
  }
  // Drawn again only when what it shows changed, so a list JB scrolls and a text he selects stay as they are.
  function drawInfo(node, d) {
    const box = node.querySelector('.info'); const btn = node.querySelector('[data-details]'); if (!box || !btn) return;
    const on = shown(d); if (box.hidden === on) box.hidden = !on;
    btn.setAttribute('aria-expanded', String(on)); const word = on ? 'Hide details' : 'Details'; if (btn.textContent !== word) btn.textContent = word;
    if (!on) return;
    let rec = info.get(d.id); if (!rec) { rec = { state: 'new', papers: [], sides: [], err: '', sig: null }; info.set(d.id, rec); }
    if (rec.state === 'new') load(d, rec);
    const st = app.state; const t = d.ticket ? st.tickets?.[d.ticket] : null;
    const sig = JSON.stringify([rec.state, rec.papers, rec.sides, rec.err, t?.code, t?.title, rec.sides.map((x) => st.staff.find((b) => b.id === x.bot)?.nickname)]);
    if (rec.sig === sig) return; rec.sig = sig;
    const head = (...parts) => { const h = document.createElement('h6'); h.append(...parts); return h; };
    const paper = (text) => { const e = document.createElement('div'); e.className = 'paper'; e.innerHTML = md(text); return e; };
    const out = [];
    if (t?.code) { const tk = document.createElement('button'); tk.type = 'button'; tk.className = 'tk'; tk.dataset.ticket = d.ticket; tk.textContent = t.title ? `${t.code} · ${t.title}` : t.code; tk.title = 'Open the ticket'; out.push(tk); }
    if (rec.state !== 'read') { const p = document.createElement('p'); p.className = 'none'; p.textContent = 'Reading what this is about…'; out.push(p); }
    for (const x of rec.papers) {
      const own = reviewPaper(d.id, x, () => info.get(d.id) === rec); if (own) { out.push(...own); continue; }
      if (Array.isArray(x.points)) { const ol = document.createElement('ol'); for (const point of x.points) { const li = document.createElement('li'); li.textContent = String(point); ol.append(li); } out.push(head(String(x.title ?? '')), ol); continue; }
      const fold = document.createElement('details'); const sum = document.createElement('summary'); sum.textContent = String(x.title ?? ''); fold.append(sum, paper(String(x.text ?? '')));
      if (x.clipped) { const p = document.createElement('p'); p.className = 'none'; p.textContent = 'The file is longer. This is its start.'; fold.append(p); }
      out.push(fold);
    }
    for (const x of rec.sides) {
      const b = st.staff.find((y) => y.id === x.bot); const badge = b ? roleBadge(b) : null;
      out.push(head(displayName(b), ...(badge ? [badge] : []), ` last said${x.said.at ? ` at ${clock(x.said.at)}` : ''}`), paper(x.said.text));
    }
    if (rec.state === 'read' && !rec.papers.length && !rec.sides.length) { const p = document.createElement('p'); p.className = 'none'; p.textContent = rec.err ? `The papers could not be read: ${rec.err}` : 'The company kept no more than the question above.'; out.push(p); }
    box.replaceChildren(...out);
  }

  function render() {
    const st = app.state; if (!st) return;
    const open = (st.door ?? []).filter((d) => d && !d.answer).map((d) => ({ d, kind: kindOf(d) })).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.d.raisedAt ?? 0) - (b.d.raisedAt ?? 0));
    const need = open.filter((x) => x.d.blocking).length;
    const n = el.querySelector('.n'); n.hidden = !open.length; n.textContent = String(open.length);
    el.querySelector('[data-calm]').hidden = open.length > 0; el.classList.toggle('calm', need === 0);
    const ids = new Set(open.map((x) => x.d.id));
    for (const [id, m] of made) if (!ids.has(id)) { drafts().cardGone(m.d); cardClosed(id); m.node.remove(); made.delete(id); info.delete(id); opened.delete(id); shut.delete(id); }
    let prev = null;
    for (const { d, kind } of open) {
      const bot = d.bot ? st.staff.find((b) => b.id === d.bot) : null;
      const sig = JSON.stringify([d.question, d.choices, d.ask, d.blocking, d.kind, bot?.nickname, st.tickets?.[d.ticket]?.code]);
      let m = made.get(d.id);
      if (!m || m.sig !== sig) { const node = build(d, kind); const box = node.querySelector('textarea'); if (box) box.value = drafts().ofCard(d); if (m) m.node.replaceWith(node); m = { node, sig, d }; made.set(d.id, m); }
      if (prev ? prev.nextSibling !== m.node : items.firstChild !== m.node) items.insertBefore(m.node, prev ? prev.nextSibling : items.firstChild);
      if (sending.has(d.id)) lock(m.node, true);
      prev = m.node; drawAfter(m.node, d); drawInfo(m.node, d);
    }
  }

  // An answer on its way belongs to its card, whatever happens to the box meanwhile: the row can be built again, and the
  // card can go before the server's answer is here. The words leave the box when they are sent, so what is in it after
  // that is what JB wrote since.
  const sending = new Set(); // ids of cards
  const lock = (node, on) => { for (const x of node.querySelectorAll('.btns button, .opts button')) x.disabled = on; }; // the ways to the bot, the ticket and the details stay open
  const cardOf = (node) => (app.state?.door ?? []).find((x) => x.id === node?.closest('.item')?.dataset.id);
  el.addEventListener('input', (e) => { const d = e.target.matches('.item textarea') ? cardOf(e.target) : null; if (d) drafts().setCard(d, e.target.value); });
  el.addEventListener('click', async (e) => {
    const see = e.target.closest('[data-bot]'); if (see) return app.select(see.dataset.bot);
    const tk = e.target.closest('[data-ticket]'); if (tk) return app.openTicket?.(tk.dataset.ticket);
    const det = e.target.closest('[data-details]');
    if (det) {
      // Opening the details brings JB to his own desk, where everything that waits for him is open, and puts the
      // caret where he answers. Shutting them leaves him where he is.
      const row = det.closest('.item'); const id = row.dataset.id; const d = (app.state?.door ?? []).find((x) => x.id === id); if (!d) return;
      if (shown(d)) { shut.add(id); opened.delete(id); render(); return; }
      shut.delete(id); opened.add(id); info.delete(id); app.toDesk?.(d); render();
      (row.isConnected ? row : made.get(id)?.node)?.querySelector('textarea')?.focus({ preventScroll: true });
      return;
    }
    const more = e.target.closest('[data-more]');
    if (more) { const box = more.closest('.after'); const on = !box.classList.contains('open'); box.classList.toggle('open', on); more.setAttribute('aria-expanded', String(on)); more.textContent = on ? 'Show less' : 'Show all'; return; }
    const node = e.target.closest('.item'); const b = e.target.closest('button'); if (!node || !b) return;
    const err = node.querySelector('.err'); const body = { id: node.dataset.id };
    const typed = node.querySelector('textarea')?.value.trim() ?? '';
    if (b.dataset.words && !typed) { err.textContent = 'Write what has to change.'; node.querySelector('textarea')?.focus(); return; }
    if (b.dataset.alone && typed) { err.textContent = `What you wrote goes only with "${b.dataset.alone}". Empty the box to press this one.`; return; }
    if (b.dataset.choice != null) { body.choice = b.dataset.choice; if (b.dataset.withText) { const words = node.querySelector('textarea')?.value.trim(); if (words) body.text = words; } } // his words go with the button
    else if (b.dataset.send) { body.text = node.querySelector('textarea').value.trim(); if (!body.text) { err.textContent = 'Write your answer first.'; return; } }
    else if (b.dataset.seen) body.text = 'seen';
    else return;
    const d = cardOf(node); if (!d || sending.has(d.id)) return; const box = node.querySelector('textarea'); const sent = box && body.text ? box.value : '';
    sending.add(d.id); lock(node, true); err.textContent = ''; if (sent) { box.value = ''; drafts().setCard(d, ''); }
    let r; try { r = await post('/api/door/answer', body); } finally { sending.delete(d.id); }
    if (r.ok) return void await app.refresh();
    // Not answered: his words come back to the card, or to the one that took its place while the answer was on its way.
    const heir = drafts().refused(d, sent, [...made.values()].filter((m) => m.d.id === d.id || m.node.querySelector('textarea')).map((m) => m.d)); const now = heir ? made.get(heir.id).node : null; if (!now) return;
    if (heir.id === d.id) lock(now, false); const b2 = now.querySelector('textarea'); if (b2 && sent) b2.value = drafts().draftOf(heir); now.querySelector('.err').textContent = `Not answered: ${r.why}`;
  });

  // Enter sends the answer, Shift+Enter makes a new line, as in the chat with a bot. An Enter that only picks a word
  // while writing with an input method sends nothing, and neither does a held key or an answer on its way.
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.isComposing || e.keyCode === 229 || !e.target.matches('.item textarea')) return;
    e.preventDefault(); if (e.repeat) return;
    // Where every button means something else, Enter picks none of them.
    const row = e.target.closest('.item'); const send = row.querySelector('[data-send], [data-enter]');
    if (!send) { row.querySelector('.err').textContent = 'Press one of the buttons. Your note goes with it.'; return; }
    if (!send.disabled) send.click();
  });

  // open(id): the details of that item are open from now on, also away from JB's desk.
  // show(id): bring it into sight.
  return { render, open: (id) => { shut.delete(id); opened.add(id); }, show: (id) => made.get(id)?.node.scrollIntoView({ block: 'nearest' }) };
}
