// "Needs you": what waits at JB's door. A fixed choice is a button; a bot's question gets a box to answer in.
import { post } from './api.js';
import { kindOf, titleOf, nameWithRole } from './ceo-screen.js';
import { roleBadge } from './badge.js';

const KIND = { approve: 'Decide', ask: 'Question', note: 'Note' };
const ORDER = ['approve', 'ask', 'note'];
const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);

export function createDoor({ el, app }) {
  const made = new Map(); // id → { node, sig }
  el.innerHTML = '<h4>Needs you <span class="n" hidden></span></h4><p class="ok" data-calm>Nothing needs you. The bots are getting on with it.</p><div data-items></div>';
  const items = el.querySelector('[data-items]');

  function build(d, kind) {
    const st = app.state; const node = document.createElement('div'); node.className = 'item'; node.dataset.id = d.id;
    const bot = d.bot ? st.staff.find((b) => b.id === d.bot) : null; const t = d.ticket ? st.tickets?.[d.ticket] : null;
    const from = document.createElement('div'); from.className = 'from';
    const chip = document.createElement('span'); chip.className = `kind ${kind}`; chip.textContent = KIND[kind]; chip.dataset.word = KIND[kind];
    const badge = bot ? roleBadge(bot) : null;
    from.append(chip, bot?.nickname || titleOf(d.bot) || 'Dispatcher', ...(badge ? [badge] : []), ...(t?.code ? [` · ${t.code}`] : []));
    if (bot) { const see = document.createElement('button'); see.type = 'button'; see.dataset.bot = bot.id; see.textContent = 'Show'; see.style.cssText = 'margin-left:8px;padding:0 8px;font-size:10.5px'; see.setAttribute('aria-label', `Show ${nameWithRole(bot, bot.nickname || bot.title)}`); from.append(see); }
    const text = document.createElement('div'); text.className = 'q'; text.textContent = d.question;
    node.append(from, text);
    const btns = document.createElement('div'); btns.className = 'btns';
    if (Array.isArray(d.choices) && d.choices.length) {
      d.choices.forEach((c, i) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.choice = c; b.textContent = c; if (i === 0) b.className = 'pri'; btns.append(b); });
    } else if (d.blocking) {
      const label = document.createElement('label'); label.className = 'sr'; label.htmlFor = `door-${d.id}`; label.textContent = 'Your answer';
      const box = document.createElement('textarea'); box.id = `door-${d.id}`; box.maxLength = 4000; box.enterKeyHint = 'send'; box.placeholder = 'Your answer. Enter sends, Shift+Enter makes a new line.';
      const send = document.createElement('button'); send.type = 'button'; send.className = 'pri'; send.dataset.send = '1'; send.textContent = 'Send answer';
      node.append(label, box); btns.append(send);
    } else { const ok = document.createElement('button'); ok.type = 'button'; ok.dataset.seen = '1'; ok.textContent = 'OK, seen'; btns.append(ok); }
    const err = document.createElement('div'); err.className = 'err'; err.setAttribute('role', 'alert');
    node.append(btns, err);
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

  function render() {
    const st = app.state; if (!st) return;
    const open = (st.door ?? []).filter((d) => d && !d.answer).map((d) => ({ d, kind: kindOf(d) })).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || (a.d.raisedAt ?? 0) - (b.d.raisedAt ?? 0));
    const need = open.filter((x) => x.d.blocking).length;
    const n = el.querySelector('.n'); n.hidden = !open.length; n.textContent = String(open.length);
    el.querySelector('[data-calm]').hidden = open.length > 0; el.classList.toggle('calm', need === 0);
    const ids = new Set(open.map((x) => x.d.id));
    for (const [id, m] of made) if (!ids.has(id)) { m.node.remove(); made.delete(id); }
    let prev = null;
    for (const { d, kind } of open) {
      const bot = d.bot ? st.staff.find((b) => b.id === d.bot) : null;
      const sig = JSON.stringify([d.question, d.choices, d.blocking, bot?.nickname, st.tickets?.[d.ticket]?.code]);
      let m = made.get(d.id);
      if (!m || m.sig !== sig) { const node = build(d, kind); const typed = m?.node.querySelector('textarea')?.value; if (typed) { const box = node.querySelector('textarea'); if (box) box.value = typed; } if (m) m.node.replaceWith(node); m = { node, sig }; made.set(d.id, m); }
      if (prev ? prev.nextSibling !== m.node : items.firstChild !== m.node) items.insertBefore(m.node, prev ? prev.nextSibling : items.firstChild);
      prev = m.node; drawAfter(m.node, d);
    }
  }

  el.addEventListener('click', async (e) => {
    const see = e.target.closest('[data-bot]'); if (see) return app.select(see.dataset.bot);
    const more = e.target.closest('[data-more]');
    if (more) { const box = more.closest('.after'); const on = !box.classList.contains('open'); box.classList.toggle('open', on); more.setAttribute('aria-expanded', String(on)); more.textContent = on ? 'Show less' : 'Show all'; return; }
    const node = e.target.closest('.item'); const b = e.target.closest('button'); if (!node || !b) return;
    const err = node.querySelector('.err'); const body = { id: node.dataset.id };
    if (b.dataset.choice != null) body.choice = b.dataset.choice;
    else if (b.dataset.send) { body.text = node.querySelector('textarea').value.trim(); if (!body.text) { err.textContent = 'Write your answer first.'; return; } }
    else if (b.dataset.seen) body.text = 'seen';
    else return;
    for (const x of node.querySelectorAll('button')) x.disabled = true; err.textContent = '';
    const r = await post('/api/door/answer', body);
    if (!r.ok) { for (const x of node.querySelectorAll('button')) x.disabled = false; err.textContent = `Not answered: ${r.why}`; return; }
    await app.refresh();
  });

  // Enter sends the answer, Shift+Enter makes a new line, as in the chat with a bot. An Enter that only picks a word
  // while writing with an input method sends nothing, and neither does a held key or an answer on its way.
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.altKey || e.isComposing || e.keyCode === 229 || !e.target.matches('.item textarea')) return;
    e.preventDefault(); if (e.repeat) return;
    const send = e.target.closest('.item').querySelector('[data-send]'); if (send && !send.disabled) send.click();
  });

  return { render };
}
