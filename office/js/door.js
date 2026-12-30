// "Needs you": what waits at JB's door, and where he answers it. An item is a card: what is wanted of him, why, each
// way to answer with what it does, and the one that is recommended. An item without a card (raised before there were
// cards, or a note) gets its buttons and its box from its kind. Everything that waits is a card
// that folds: one is open at a time, or none, with the ways to answer first and below them what it is about, in parts
// that fold too: the files, the papers the bots left, and what they last said. What JB folds stays folded.
import { get, post } from './api.js';
import { kindOf, titleOf, nameWithRole, displayName, answerWays as waysOf, wordsFor, talkOf, lastSaid, sidesOf } from './ceo-screen.js';
import { roleBadge } from './badge.js';
import { drafts } from './drafts.js';
import { md } from './md.js';
import { cardClosed, reviewPaper } from './review.js';

const KIND = { approve: 'Decide', ask: 'Question', note: 'Note' };
const ORDER = ['approve', 'ask', 'note'];
const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);
const ago = (ms) => { const m = Math.floor((Date.now() - ms) / 60000); return !(m >= 1) ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`; };
const CALM = 700; // ms in which the item that opened by itself takes no press: it was meant for the one before

export function createDoor({ el, app }) {
  const asks = () => Boolean(app.state?.features?.includes('ask-card')); const answerWays = (d) => waysOf(d, { asks: asks() });
  const made = new Map(); // id → { node, sig }
  const info = new Map(); // id → { state, papers, sides, err, sig }
  // What JB folded is kept in his browser: the whole panel, the card that is open, the parts of a card.
  const KEY = 'my-company-door'; let mem = {}; try { mem = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { mem = {}; }
  const keep = (more) => { Object.assign(mem, more); try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch { /* it lasts for this visit only */ } };
  // The open card. undefined: none was chosen, so the first one opens. null: JB folded it, and all stay folded.
  let cur = mem.cur === null ? null : typeof mem.cur === 'string' ? mem.cur : undefined; let turned = 0; // when another one took its place by itself
  el.innerHTML = '<h4 aria-live="polite"><button type="button" class="hd" data-fold aria-controls="door-items"><span>Needs you</span><span class="n" hidden></span><i class="chev"></i></button></h4><p class="ok" data-calm>Nothing needs you. The bots are getting on with it.</p><div data-items id="door-items"></div>';
  const items = el.querySelector('[data-items]');
  const put = (e, words) => { if (e.textContent !== words) e.textContent = words; };

  // Its card: a head that folds it, with the ticket, what it is called and what is wanted of JB.
  function cardOfItem(id) {
    const wrap = document.createElement('section'); wrap.className = 'dcard'; const b = document.createElement('button'); b.type = 'button'; b.className = 'row'; b.dataset.pick = id; b.setAttribute('aria-controls', `door-item-${id}`);
    const part = (tag, cls, ...kids) => { const s = document.createElement(tag); s.className = cls; s.append(...kids); return s; };
    b.append(part('span', 'code'), part('span', 'dtext', part('span', 'dname'), part('span', 'dneed')), part('span', 'mark'), part('span', 'kind'), part('i', 'chev')); wrap.append(b); return { wrap, row: b };
  }
  function drawRow(m, d, kind) {
    const t = d.ticket ? app.state.tickets?.[d.ticket] : null; const [code, two, mark, chip] = m.row.children; const [name, sub] = two.children; const on = d.id === cur;
    const need = d.ask?.need || d.question; const title = t?.title || need; put(code, t?.code ?? ''); code.hidden = !t?.code; put(name, title); put(sub, need); sub.hidden = on || title === need; if (m.row.title !== title) m.row.title = title;
    const begun = !on && [...m.node.querySelectorAll('textarea')].some((x) => x.value.trim()) || (!on && drafts().waysOf(d).length > 0); const told = !on && (d.talk ?? []).at(-1)?.from !== 'JB' && (d.talk ?? []).length > 0; mark.hidden = !begun && !told; put(mark, begun ? 'your draft' : told ? 'answered you' : '');
    const cls = `kind ${kind}`; if (chip.className !== cls) chip.className = cls; put(chip, d.after?.text ? 'Asks again' : answerWays(d).word ?? KIND[kind]);
    if (m.row.getAttribute('aria-expanded') !== String(on)) m.row.setAttribute('aria-expanded', String(on)); m.wrap.classList.toggle('on', on);
  }
  // The card JB opened stands at the top when there is no room for all of it.
  const bring = (id) => { const w = made.get(id)?.wrap; if (!w) return; const a = w.getBoundingClientRect(); const b = items.getBoundingClientRect(); if (a.top < b.top || a.bottom > b.bottom) items.scrollTop += a.top - b.top; };
  // A box that belongs to one way to answer ("Send it back") is there once that way is chosen, or has words in it. When
  // two ways take words, it goes under the one he chose, and has what he wrote for that one.
  const aims = new Map(); // card → the way its box stands under
  const wordWays = (node) => [...node.querySelectorAll('.opt[data-words]')].map((b) => b.dataset.choice);
  // → the way what is in the box goes with | null: the card has one box for all of it
  const wayOf = (node) => { const all = wordWays(node); const at = aims.get(node.dataset.id); return all.includes(at) ? at : all[0] ?? null; };
  const reply = (node, on = true, choice = aims.get(node.dataset.id)) => {
    const r = node.querySelector('.reply'); if (!r) return; r.hidden = !on; const all = [...node.querySelectorAll('.opt[data-words]')]; const at = all.find((b) => b.dataset.choice === choice) ?? all[0]; if (!at) return;
    if (on) aims.set(node.dataset.id, at.dataset.choice); if (at.nextSibling !== r) at.after(r); const o = { label: at.dataset.choice, words: at.dataset.words }; const send = r.querySelector('button[data-words]');
    Object.assign(send.dataset, { choice: o.label, words: o.words }); send.textContent = o.label; const box = r.querySelector('textarea'); box.placeholder = wordsFor(o); const has = drafts().draftOf({ id: node.dataset.id }, o.label); if (box.value !== has) box.value = has; for (const b of all) b.setAttribute('aria-expanded', String(on && b === at));
  };
  // Puts what he has begun back into the card's box. The way he was at comes first, then one that has words.
  const fill = (node, d) => {
    const box = node.querySelector('textarea'); if (!box) return; const ways = wordWays(node); if (!ways.length) { box.value = box.dataset.askbox ? box.value : drafts().ofCard(d); return; }
    const begun = ways.filter((w, i) => drafts().ofCard(d, w, i === 0)); if (begun.length) reply(node, true, begun.includes(wayOf(node)) ? wayOf(node) : begun[0]); else box.value = '';
  };

  function build(d, kind) {
    const st = app.state; const node = document.createElement('div'); node.className = 'item'; node.dataset.id = d.id; node.id = `door-item-${d.id}`;
    const bot = d.bot ? st.staff.find((b) => b.id === d.bot) : null; const t = d.ticket ? st.tickets?.[d.ticket] : null;
    const from = document.createElement('div'); from.className = 'from';
    const ways = answerWays(d); const badge = bot ? roleBadge(bot) : null;
    const link = (words, key, value, title) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'lnk'; b.dataset[key] = value; b.textContent = words; if (title) b.title = title; return b; };
    const who = document.createElement('span'); who.className = 'by'; who.append(bot?.nickname || titleOf(d.bot) || 'Dispatcher', ...(badge ? [badge] : [])); const when = document.createElement('span'); when.className = 'ago'; from.append(who, when);
    if (bot) { const see = link('Show', 'bot', bot.id, 'See the office from its eyes'); see.setAttribute('aria-label', `Show ${nameWithRole(bot, bot.nickname || bot.title)}`); from.append(see); }
    if (t?.code) { const open = link('Ticket', 'ticket', d.ticket, 'Open the ticket'); open.setAttribute('aria-label', `Open the ticket ${t.code}`); from.append(open); }
    const text = document.createElement('div'); text.className = ways.word ? 'q need' : 'q'; text.textContent = d.ask?.need || d.question; node.append(from, text);
    if (ways.why) { const why = document.createElement('div'); why.className = 'why'; why.textContent = ways.why; node.append(why); }
    const bullets = (cls, all) => { const ul = document.createElement('ul'); ul.className = cls; for (const x of all) { const li = document.createElement('li'); li.textContent = x; ul.append(li); } node.append(ul); };
    if (ways.lines) bullets('says', ways.lines);
    if (ways.run) { // a command that only JB can run
      const row = document.createElement('div'); row.className = 'torun'; const cmd = document.createElement('code'); cmd.className = 'cmd'; cmd.textContent = ways.run;
      const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = 'Copy'; copy.setAttribute('aria-label', 'Copy the command'); copy.addEventListener('click', async (e) => { e.stopPropagation(); try { await navigator.clipboard.writeText(ways.run); copy.textContent = 'Copied'; } catch { copy.textContent = 'Select it'; } setTimeout(() => { copy.textContent = 'Copy'; }, 2000); });
      const how = document.createElement('div'); how.className = 'help'; how.textContent = `${ways.first ? `${ways.first} Then run` : 'Run'} this in a terminal. It asks for your password and can take some minutes.`; row.append(cmd, copy); node.append(how, row);
    }
    const info = document.createElement('div'); info.className = 'info'; info.hidden = !d.blocking; // the ways to answer stay above it
    if (ways.options?.length) {
      const opts = document.createElement('div'); opts.className = 'opts';
      for (const o of ways.options) {
        const b = document.createElement('button'); b.type = 'button'; b.className = o.recommended ? 'opt rec' : 'opt'; b.dataset.choice = o.choice; if (o.withText) b.dataset.withText = '1'; if (o.enter) b.dataset.enter = '1'; if (o.words) b.dataset.words = o.words; if (o.alone) b.dataset.alone = o.alone;
        const line = (cls, words) => { const s = document.createElement('span'); s.className = cls; s.textContent = words; return s; };
        const top = document.createElement('span'); top.className = 'top'; top.append(line('lab', o.label), ...(o.recommended ? [line('best', 'Recommended')] : [])); b.append(top);
        if (o.means) b.append(line('means', o.means)); if (o.because) b.append(line('because', `Why: ${o.because}`));
        opts.append(b);
      }
      node.append(opts);
    }
    if (ways.help) { const help = document.createElement('div'); help.className = 'help'; help.textContent = ways.help; node.append(help); }
    if (ways.box) {
      const label = document.createElement('label'); label.className = 'sr'; label.htmlFor = `door-${d.id}`; label.textContent = ways.ask && !ways.ask.own && !ways.ask.second ? 'Your question or note' : 'Your answer';
      const box = document.createElement('textarea'); box.id = `door-${d.id}`; box.maxLength = 4000; box.enterKeyHint = 'send'; box.placeholder = ways.box.placeholder;
      const wrap = document.createElement('div'); wrap.className = 'reply'; wrap.append(label, box);
      const taker = ways.options?.find((o) => o.words); if (ways.ask && !ways.ask.own) node.append(talkBox()); const at = node.querySelector('.opt[data-words]'); if (at) at.after(wrap); else node.append(wrap); // under the way it belongs to
      if (taker) {
        wrap.hidden = true; const send = document.createElement('button'); send.type = 'button'; send.className = 'pri'; send.textContent = taker.label; Object.assign(send.dataset, { choice: taker.choice, withText: '1', words: taker.words });
        const no = document.createElement('button'); no.type = 'button'; no.textContent = 'Cancel'; no.dataset.unsay = '1'; const pair = document.createElement('div'); pair.className = 'btns'; pair.append(send, no); wrap.append(pair);
      }
    }
    const btns = document.createElement('div'); btns.className = 'btns'; const send = (words, cls, title) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = words; b.dataset.ask = '1'; b.title = title; return b; };
    if (ways.ask && !ways.ask.own && !ways.ask.second) btns.append(send('Send', 'pri', 'A bot of this ticket answers you here. Nothing is decided by it.'));
    for (const w of ways.buttons) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = w.label; if (w.pri) b.className = 'pri'; if (w.title) b.title = w.title;
      if (w.choice != null) b.dataset.choice = w.choice; if (w.send) b.dataset.send = '1'; if (w.seen) b.dataset.seen = '1'; if (w.withText) b.dataset.withText = '1'; if (w.enter) b.dataset.enter = '1';
      btns.append(b);
    }
    if (ways.ask?.second) btns.append(send('Ask first', '', 'It goes to the bot as a question of yours, not as your answer. It answers you here.'));
    const err = document.createElement('div'); err.className = 'err'; err.setAttribute('role', 'alert');
    if (btns.childElementCount) node.append(btns);
    if (ways.ask?.own) {
      const row = document.createElement('div'); row.className = 'askrow'; const label = document.createElement('label'); label.className = 'sr'; label.htmlFor = `ask-${d.id}`; label.textContent = 'Ask about this';
      const box = document.createElement('textarea'); box.id = `ask-${d.id}`; box.dataset.askbox = '1'; box.maxLength = 4000; box.enterKeyHint = 'send'; box.placeholder = ways.ask.placeholder; box.value = drafts().get(`ask:${d.id}`);
      row.append(label, box, send('Send', '', 'A bot of this ticket answers you here. Nothing is decided by it.')); node.append(talkBox(), row);
    }
    node.append(err, info);
    return node;
  }

  const paper = (text) => { const e = document.createElement('div'); e.className = 'paper'; e.innerHTML = md(text); return e; };
  // What JB asked about the card and what a bot answered. It is written in place, so a text he is typing stays.
  function talkBox() { const box = document.createElement('div'); box.className = 'talk'; box.hidden = true; box.setAttribute('aria-live', 'polite'); return box; }
  function drawTalk(node, d) {
    const box = node.querySelector('.talk'); if (!box) return; const who = (id) => app.state.staff.find((b) => b.id === id); const t = talkOf(d, (id) => displayName(who(id) ?? { id }));
    const sig = JSON.stringify([t, t.messages.map((m) => who(m.bot)?.nickname)]); if (box.dataset.sig === sig) return; box.dataset.sig = sig; box.hidden = !t.messages.length;
    const line = (cls, ...kids) => { const e = document.createElement('div'); e.className = cls; e.append(...kids); return e; };
    box.replaceChildren(...t.messages.map((m) => { const b = who(m.bot); const badge = b ? roleBadge(b) : null; const words = document.createElement('div'); words.className = 'words'; if (m.mine) words.textContent = m.text; else words.append(paper(m.text));
      return line(m.mine ? 'm mine' : 'm', line('whom', m.mine ? 'You' : displayName(b ?? { id: m.bot }), ...(badge ? [badge] : []), ` ${clock(m.at)}`), words); }), ...(t.state ? [line(t.state.bad ? 'st bad' : 'st', t.state.word)] : []));
    // A short answer is shown together with the box for his next words, a long one by itself.
    const last = box.lastElementChild; if (!node.hidden && last && !t.messages.at(-1).mine) (last.offsetHeight < 200 ? node.querySelector('button[data-ask]') : last)?.scrollIntoView?.({ block: 'nearest' });
  }

  // The answer a second question follows, above the question. It is written in place every time the door is drawn and
  // is no part of what makes an item be built again: an answer JB is typing, and his caret, stay.
  function drawAfter(node, d) {
    const a = d.after && typeof d.after.text === 'string' && d.after.text ? d.after : null; let box = node.querySelector('.after');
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
  // One part of what a card is about. It shows by itself; one that JB folded stays folded, on every card.
  function part(key, title, more, nodes) {
    const e = document.createElement('details'); e.className = 'sec'; let was = mem.parts?.[key] ?? true; e.open = was;
    const sum = document.createElement('summary'); const name = document.createElement('span'); name.append(...[title].flat()); sum.append(name); if (more) { const n = document.createElement('small'); n.textContent = more; sum.append(n); }
    e.addEventListener('toggle', () => { if (e.open !== was) { was = e.open; keep({ parts: { ...mem.parts, [key]: e.open } }); } });
    const body = document.createElement('div'); body.className = 'in'; body.append(...nodes); e.append(sum, body); return e;
  }
  // Drawn again only when what it shows changed, so a list JB scrolls and a text he selects stay as they are.
  function drawInfo(node, d) {
    if (d.id !== cur || !d.blocking || mem.shut) return; const box = node.querySelector('.info');
    let rec = info.get(d.id); if (!rec) { rec = { state: 'new', papers: [], sides: [], err: '', sig: null }; info.set(d.id, rec); }
    if (rec.state === 'new') load(d, rec);
    const st = app.state; const ways = answerWays(d);
    const sig = JSON.stringify([rec.state, rec.papers, rec.sides, rec.err, ways.files, rec.sides.map((x) => st.staff.find((b) => b.id === x.bot)?.nickname)]);
    if (rec.sig === sig && rec.node === node) return; Object.assign(rec, { sig, node });
    const none = (text) => { const p = document.createElement('p'); p.className = 'none'; p.textContent = text; return p; };
    const out = [];
    // A file on one line: the folder gives way first, its name stays.
    if (ways.files) {
      const ul = document.createElement('ul'); ul.className = 'names';
      for (const x of ways.files) { const li = document.createElement('li'); const cut = x.lastIndexOf('/') + 1; const dir = document.createElement('span'); dir.className = 'dir'; dir.textContent = x.slice(0, cut); const b = document.createElement('b'); b.textContent = x.slice(cut); li.title = x; li.append(dir, b); ul.append(li); }
      out.push(part('names', ways.filesTitle, String(ways.filesCount), [ul]));
    }
    if (rec.state !== 'read') out.push(none('Reading what this is about…'));
    for (const x of rec.papers) {
      const own = reviewPaper(d.id, x, () => info.get(d.id) === rec); if (own) { out.push(part(own.key, own.title, own.more, own.nodes)); continue; }
      const title = String(x.title ?? '');
      if (Array.isArray(x.points)) { const ol = document.createElement('ol'); for (const point of x.points) { const li = document.createElement('li'); li.textContent = String(point); ol.append(li); } out.push(part('points', title, String(x.points.length), [ol])); continue; }
      out.push(part(`paper ${title}`, title, '', [paper(String(x.text ?? '')), ...(x.clipped ? [none('The file is longer. This is its start.')] : [])]));
    }
    for (const x of rec.sides) {
      const b = st.staff.find((y) => y.id === x.bot); const badge = b ? roleBadge(b) : null;
      out.push(part('said', [displayName(b), ...(badge ? [badge] : []), ' last said'], x.said.at ? clock(x.said.at) : '', [paper(x.said.text)]));
    }
    if (rec.state === 'read' && rec.err) out.push(none(`The papers could not be read: ${rec.err}`));
    box.replaceChildren(...out); box.hidden = !out.length;
  }

  function render() {
    const st = app.state; if (!st) return;
    const open = (st.door ?? []).filter((d) => d && !d.answer).map((d) => ({ d, kind: kindOf(d) })).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.d.raisedAt ?? 0) - (b.d.raisedAt ?? 0));
    const need = open.filter((x) => x.d.blocking).length;
    const n = el.querySelector('.n'); n.hidden = !open.length; n.textContent = String(open.length);
    el.querySelector('[data-calm]').hidden = open.length > 0; el.classList.toggle('calm', need === 0);
    const ids = new Set(open.map((x) => x.d.id));
    // The open item is gone: the one that asks on in its place opens, else the next.
    if (cur !== null && !ids.has(cur)) { const was = made.get(cur)?.d; const since = was ? open.filter((x) => x.d.ticket === was.ticket && (x.d.raisedAt ?? 0) > (was.raisedAt ?? 0)) : []; const next = since.find((x) => x.d.bot === was.bot) ?? since[0] ?? open[0]; cur = next?.d.id; items.scrollTop = 0; if (was) turned = Date.now(); }
    const hd = el.querySelector('.hd'); hd.disabled = !open.length; hd.setAttribute('aria-expanded', String(!mem.shut && open.length > 0)); items.hidden = !open.length || Boolean(mem.shut);
    for (const [id, m] of made) if (!ids.has(id)) { drafts().cardGone(m.d); cardClosed(id); aims.delete(id); m.wrap.remove(); made.delete(id); info.delete(id); }
    let prev = null;
    for (const { d, kind } of open) {
      const bot = d.bot ? st.staff.find((b) => b.id === d.bot) : null;
      const sig = JSON.stringify([d.question, d.choices, d.ask, d.blocking, d.kind, bot?.nickname, st.tickets?.[d.ticket]?.code]);
      let m = made.get(d.id);
      if (!m || m.sig !== sig) { const node = build(d, kind); fill(node, d); if (m) m.node.replaceWith(node); m = { ...(m ?? cardOfItem(d.id)), node, sig, d }; if (!node.parentNode) m.wrap.append(node); made.set(d.id, m); }
      if (prev ? prev.wrap.nextSibling !== m.wrap : items.firstChild !== m.wrap) items.insertBefore(m.wrap, prev ? prev.wrap.nextSibling : items.firstChild);
      if (sending.has(d.id)) lock(m.node, true); if (m.node.hidden === (d.id === cur)) m.node.hidden = d.id !== cur;
      put(m.node.querySelector('.ago'), d.raisedAt ? ago(d.raisedAt) : ''); prev = m; drawRow(m, d, kind); drawAfter(m.node, d); drawTalk(m.node, d); drawInfo(m.node, d);
    }
  }

  // An answer on its way belongs to its card, whatever happens to the box meanwhile: the row can be built again, and the
  // card can go before the server's answer is here. The words leave the box when they are sent, so what is in it after
  // that is what JB wrote since.
  const sending = new Set(); // ids of cards
  const lock = (node, on) => { for (const x of node.querySelectorAll('.btns button, .opts button')) x.disabled = on; }; // the ways to the bot, the ticket and the details stay open
  const cardOf = (node) => (app.state?.door ?? []).find((x) => x.id === node?.closest('.item')?.dataset.id);
  el.addEventListener('input', (e) => { const d = e.target.matches('.item textarea') ? cardOf(e.target) : null; if (d && e.target.dataset.askbox) drafts().set(`ask:${d.id}`, e.target.value); else if (d) drafts().setCard(d, e.target.value, wayOf(e.target.closest('.item'))); });
  // His question about a card. The card stays; what he wrote comes back into the box when it could not be sent.
  const asking = new Set();
  async function askNow(node) {
    const d = cardOf(node); if (!d || asking.has(d.id) || sending.has(d.id)) return; const own = node.querySelector('[data-askbox]'); const box = own ?? node.querySelector('textarea'); const err = node.querySelector('.err'); const text = box?.value.trim(); if (!text) { err.textContent = 'Write your question first.'; box?.focus(); return; }
    const keepIt = (words) => { box.value = words; if (own) drafts().set(`ask:${d.id}`, words); else drafts().setCard(d, words, wayOf(node)); };
    asking.add(d.id); err.textContent = ''; const was = box.value; keepIt(''); let r; try { r = await post('/api/door/ask', { id: d.id, text }); } finally { asking.delete(d.id); }
    if (!r.ok) { keepIt(box.value.trim() ? `${was}\n${box.value}` : was); err.textContent = `Not sent: ${r.why}`; return; }
    await app.refresh(); box.focus();
  }
  el.addEventListener('click', async (e) => {
    const pick = e.target.closest('[data-pick]'); if (pick) { cur = cur === pick.dataset.pick ? null : pick.dataset.pick; keep({ cur }); render(); if (cur) bring(cur); return; }
    if (e.target.closest('[data-fold]')) { keep({ shut: !mem.shut }); render(); return; }
    const see = e.target.closest('[data-bot]'); if (see) return app.select(see.dataset.bot);
    const tk = e.target.closest('[data-ticket]'); if (tk) return app.openTicket?.(tk.dataset.ticket);
    const more = e.target.closest('[data-more]');
    if (more) { const box = more.closest('.after'); const on = !box.classList.contains('open'); box.classList.toggle('open', on); more.setAttribute('aria-expanded', String(on)); more.textContent = on ? 'Show less' : 'Show all'; return; }
    const node = e.target.closest('.item'); const b = e.target.closest('button'); if (!node || !b) return;
    const err = node.querySelector('.err'); const body = { id: node.dataset.id }; if (Date.now() - turned < CALM) return;
    const typed = node.querySelector('textarea')?.value.trim() ?? '';
    if (b.dataset.ask) return askNow(node);
    if (b.dataset.unsay) { const d = cardOf(node); node.querySelector('textarea').value = ''; if (d) drafts().setCard(d, '', wayOf(node)); err.textContent = ''; reply(node, false); return; }
    const under = node.querySelector('.reply'); if (b.matches('.opt[data-words]') && (under?.hidden || b.nextSibling !== under)) { reply(node, true, b.dataset.choice); err.textContent = ''; node.querySelector('textarea').focus(); return; }
    if (b.dataset.words && b.dataset.words !== 'may' && !typed) { err.textContent = 'Write what has to change.'; node.querySelector('textarea')?.focus(); return; }
    const other = b.dataset.alone && !typed ? drafts().waysOf(cardOf(node) ?? {}).find((w) => w && wordWays(node).includes(w)) : null; if (other) reply(node, true, other); // the words he wrote for a way whose box is not open
    if (b.dataset.alone && (typed || other)) { err.textContent = `What you wrote goes only with "${b.dataset.alone}". Empty the box to press this one.`; return; }
    if (b.dataset.choice != null) { body.choice = b.dataset.choice; if (b.dataset.withText) { const words = node.querySelector('textarea')?.value.trim(); if (words) body.text = words; } } // his words go with the button
    else if (b.dataset.send) { body.text = node.querySelector('textarea').value.trim(); if (!body.text) { err.textContent = 'Write your answer first.'; return; } }
    else if (b.dataset.seen) body.text = 'seen';
    else return;
    const d = cardOf(node); if (!d || sending.has(d.id)) return; const box = node.querySelector('textarea'); const sent = box && body.text ? box.value : ''; const way = wayOf(node); const others = drafts().waysOf(d).filter((w) => w !== way);
    sending.add(d.id); lock(node, true); err.textContent = ''; if (sent) { box.value = ''; drafts().setCard(d, '', way); }
    let r; try { r = await post('/api/door/answer', body); } finally { sending.delete(d.id); }
    if (r.ok) { for (const w of others) drafts().setCard(d, '', w); return void await app.refresh(); } // he decided: what he had begun for another way is over
    // Not answered: his words come back to the card, or to the one that took its place while the answer was on its way.
    const wayOn = (x) => { const all = wordWays(made.get(x.id).node); return all.includes(way) ? way : way ? undefined : all[0] ?? null; };
    const heir = drafts().refused(d, sent, [...made.values()].filter((m) => m.d.id === d.id || m.node.querySelector('textarea')).map((m) => m.d), way, wayOn); const now = heir ? made.get(heir.id).node : null; if (!now) return;
    if (heir.id === d.id) lock(now, false); if (sent) { const w = heir.id === d.id ? way : wayOn(heir); if (w) reply(now, true, w); else fill(now, heir); } now.querySelector('.err').textContent = `Not answered: ${r.why}`;
  });

  // Enter sends the answer, Shift+Enter makes a new line, as in the chat with a bot. An Enter that only picks a word
  // while writing with an input method sends nothing, and neither does a held key or an answer on its way.
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.isComposing || e.keyCode === 229 || !e.target.matches('.item textarea')) return;
    e.preventDefault(); if (e.repeat) return;
    // Where every button means something else, Enter picks none of them.
    const row = e.target.closest('.item'); if (e.target.dataset.askbox) { askNow(row); return; } const send = e.target.closest('.reply')?.querySelector('button[data-words]') ?? row.querySelector('[data-send], [data-enter]') ?? row.querySelector('[data-ask]');
    if (!send) { row.querySelector('.err').textContent = 'Press one of the buttons. Your note goes with it.'; return; }
    if (!send.disabled) send.click();
  });

  // open(id): that card is the open one from now on, and the panel is not folded.
  // show(id): bring it into sight.
  return { render, open: (id) => { cur = id; keep({ cur, shut: false }); }, show: bring };
}
