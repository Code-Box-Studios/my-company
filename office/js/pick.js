// One dropdown for the whole page: a button that shows the choice, and a list that opens under it. The list lies in
// the browser's top layer, so no panel, drawer or dialog cuts it off. The keyboard works it like a native select:
// arrows, Home, End, Enter, Esc, and letters to jump. A long list gets a field to find in.

const CHEV = '<svg class="chev" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CHECK = '<svg class="tick" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2.5 6.4 5 8.8l4.6-5.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
let seq = 0; let current = null;

// options() → [{ value, label, hint?, depth?, badge?, mono?, action? }]; value() → the chosen value;
// onPick(value, option). A row with `action` is not a choice but something to do: it stands last, under a line.
export function createPick({ trigger, options, value, onPick, findFrom = 9, label = '' }) {
  const id = `pick-${++seq}`;
  const list = document.createElement('div'); list.className = 'pick'; list.id = id; list.hidden = true;
  const top = typeof list.showPopover === 'function'; if (top) list.setAttribute('popover', 'manual');
  trigger.setAttribute('aria-haspopup', 'listbox'); trigger.setAttribute('aria-expanded', 'false'); trigger.setAttribute('aria-controls', id);
  let rows = []; let shown = []; let active = -1; let find = null; let typed = ''; let typedAt = 0;

  const isOpen = () => !list.hidden;
  const keyOwner = () => find ?? trigger;

  function draw() {
    const words = (find?.value ?? '').trim().toLowerCase(); const chosen = value();
    shown = rows.map((r, i) => i).filter((i) => rows[i].action || !words || `${rows[i].label} ${rows[i].hint ?? ''}`.toLowerCase().includes(words));
    const found = shown.filter((i) => !rows[i].action).length;
    const box = list.querySelector('.pick-list'); box.replaceChildren(...shown.map((i) => {
      const r = rows[i]; const o = document.createElement('div'); o.className = `opt${r.depth && !words ? ' in' : ''}${r.mono ? ' mono' : ''}${r.action ? ' act' : ''}`; o.id = `${id}-${i}`; o.dataset.i = String(i);
      o.setAttribute('role', 'option'); o.setAttribute('aria-selected', String(!r.action && r.value === chosen));
      const l = document.createElement('span'); l.className = 'lb'; l.textContent = r.label; o.append(l);
      if (r.hint && (words || !r.depth)) { const h = document.createElement('small'); h.textContent = r.hint; o.append(h); }
      if (r.badge) { const b = document.createElement('span'); b.className = 'ct'; b.textContent = String(r.badge); if (r.badgeTitle) b.title = r.badgeTitle; o.append(b); }
      o.insertAdjacentHTML('beforeend', CHECK);
      return o;
    }));
    if (!found && (words || !shown.length)) { const none = document.createElement('div'); none.className = 'none'; none.textContent = words ? 'Nothing by that name.' : 'Nothing to choose yet.'; box.prepend(none); }
    if (!shown.includes(active)) active = shown.find((i) => !rows[i].action && rows[i].value === chosen) ?? shown[0] ?? -1;
    mark(false);
  }
  function mark(scroll = true) {
    for (const o of list.querySelectorAll('.opt')) o.classList.toggle('on', Number(o.dataset.i) === active);
    const on = active < 0 ? null : list.querySelector(`#${CSS.escape(`${id}-${active}`)}`);
    if (on) keyOwner().setAttribute('aria-activedescendant', on.id); else keyOwner().removeAttribute('aria-activedescendant');
    if (on && scroll) on.scrollIntoView({ block: 'nearest' });
  }
  // Under the button when there is room, over it when there is more room there; never outside the window.
  function place() {
    const r = trigger.getBoundingClientRect(); list.style.minWidth = `${Math.max(r.width, 168)}px`; list.style.maxHeight = '';
    const below = window.innerHeight - r.bottom - 14; const above = r.top - 14; const h = list.offsetHeight; const up = h > below && above > below;
    const room = Math.max(120, up ? above : below); list.style.maxHeight = `${Math.min(room, 360)}px`;
    const tall = Math.min(h, room, 360); const w = list.offsetWidth;
    list.style.top = `${up ? Math.max(8, r.top - 6 - tall) : r.bottom + 6}px`;
    list.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  }
  const outside = (e) => { if (!list.contains(e.target) && !trigger.contains(e.target)) close(false); };
  // When something behind the list scrolls, the list follows its button; it closes when the button leaves the window.
  const moved = (e) => {
    if (e.type === 'resize') return close(false); if (list.contains(e.target)) return;
    const r = trigger.getBoundingClientRect(); if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) return close(false);
    place();
  };

  function open() {
    if (isOpen()) return; if (current && current !== api) current.close(false); current = api;
    rows = options() ?? []; const host = trigger.closest('dialog') ?? document.body; if (list.parentNode !== host) host.append(list);
    const wide = rows.filter((r) => !r.action).length >= findFrom;
    list.innerHTML = `${wide ? '<input class="pick-find" type="text" autocomplete="off" spellcheck="false" placeholder="Find…">' : ''}<div class="pick-list" role="listbox"></div>`;
    find = list.querySelector('.pick-find'); if (label) list.querySelector('.pick-list').setAttribute('aria-label', label);
    if (find) { find.setAttribute('aria-label', label ? `Find in ${label}` : 'Find'); find.setAttribute('role', 'combobox'); find.setAttribute('aria-expanded', 'true'); find.setAttribute('aria-controls', id); find.addEventListener('input', () => { active = -1; draw(); place(); }); find.addEventListener('keydown', keys); }
    active = -1; list.hidden = false; if (top) list.showPopover();
    draw(); place(); mark();
    trigger.setAttribute('aria-expanded', 'true'); trigger.classList.add('open');
    document.addEventListener('pointerdown', outside, true); window.addEventListener('resize', moved); window.addEventListener('scroll', moved, true);
    if (find) find.focus({ preventScroll: true });
  }
  function close(refocus = true) {
    if (!isOpen()) return;
    const had = list.contains(document.activeElement);
    if (top) { try { list.hidePopover(); } catch { /* it was closed already */ } } list.hidden = true; find = null; if (current === api) current = null;
    trigger.setAttribute('aria-expanded', 'false'); trigger.classList.remove('open'); trigger.removeAttribute('aria-activedescendant');
    document.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', moved); window.removeEventListener('scroll', moved, true);
    if ((refocus || had) && trigger.isConnected) trigger.focus({ preventScroll: true });
  }
  function choose(i) { const r = rows[i]; if (!r) return; close(); onPick(r.value, r); }
  function step(by, edge) {
    if (!shown.length) return; const at = shown.indexOf(active);
    active = edge === 'first' ? shown[0] : edge === 'last' ? shown.at(-1) : shown[Math.max(0, Math.min(shown.length - 1, (at < 0 ? (by > 0 ? -1 : shown.length) : at) + by))];
    mark();
  }
  function keys(e) {
    const inFind = e.currentTarget === find;
    if (e.key === 'Escape') { if (!isOpen()) return; e.preventDefault(); e.stopPropagation(); return close(); }
    if (e.key === 'Tab') return close(false);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!isOpen()) return open(); return step(e.key === 'ArrowDown' ? 1 : -1); }
    if (e.key === 'Home' || e.key === 'End') { if (!isOpen() || inFind) return; e.preventDefault(); return step(0, e.key === 'Home' ? 'first' : 'last'); }
    if (e.key === 'Enter' || (e.key === ' ' && !inFind)) { e.preventDefault(); if (!isOpen()) return open(); return active >= 0 ? choose(active) : close(); }
    // a letter jumps to the next choice that starts with what was typed
    if (!inFind && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (!isOpen()) open(); const now = Date.now(); typed = now - typedAt > 700 ? e.key : typed + e.key; typedAt = now; const want = typed.toLowerCase();
      const from = shown.indexOf(active); const order = [...shown.slice(from + (typed.length > 1 ? 0 : 1)), ...shown.slice(0, from + 1)];
      const hit = order.find((i) => rows[i].label.toLowerCase().startsWith(want)); if (hit != null) { active = hit; mark(); }
    }
  }
  trigger.addEventListener('click', () => (isOpen() ? close() : open()));
  trigger.addEventListener('keydown', keys);
  trigger.addEventListener('keyup', (e) => { if (e.key === ' ') e.preventDefault(); }); // Space was used on the way down; a button would click on the way up
  list.addEventListener('pointerdown', (e) => { if (!e.target.closest('.pick-find')) e.preventDefault(); }); // the focus stays where the keys are read
  list.addEventListener('click', (e) => { const o = e.target.closest('.opt'); if (o) choose(Number(o.dataset.i)); });
  list.addEventListener('pointermove', (e) => { const o = e.target.closest('.opt'); if (o && Number(o.dataset.i) !== active) { active = Number(o.dataset.i); mark(false); } });

  const api = { open, close, isOpen, list, destroy() { close(false); list.remove(); } };
  return api;
}

// A field of a form that is chosen from a list. A hidden input carries its name and its value, so the form reads it
// as any other field and hears `input` and `change` from it.
export function pickField({ name, label, id = '' }) {
  const el = document.createElement('span'); el.className = 'pickf';
  const input = document.createElement('input'); input.type = 'hidden'; input.name = name;
  const button = document.createElement('button'); button.type = 'button'; button.className = 'pick-btn'; if (id) button.id = id;
  button.innerHTML = `<span class="lb"></span><small></small>${CHEV}`; el.append(input, button);
  let opts = [];
  // The button says the choice. For the first, empty choice ("Default") it also says in small what that comes to.
  const show = () => {
    const o = opts.find((x) => x.value === input.value); const text = o?.label ?? input.value; const more = o && !o.value && o.hint ? o.hint : '';
    button.querySelector('.lb').textContent = text; button.querySelector('small').textContent = more; button.setAttribute('aria-label', `${label}: ${text}${more ? `, ${more}` : ''}`);
  };
  const pick = createPick({ trigger: button, label, options: () => opts, value: () => input.value, onPick: (v) => { if (v === input.value) return; input.value = v; show(); input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); } });
  return {
    el, input, button, pick,
    // options: [{ value, label, hint? }]. With a value, the field takes it; without one it keeps its own. A value
    // that is not among the options stays, and is listed as it is.
    set(options, value) {
      if (value !== undefined) input.value = value ?? '';
      const has = !input.value || options.some((o) => o.value === input.value);
      opts = has ? options : [...options, { value: input.value, label: input.value, hint: 'not in the list now' }]; show();
    },
    get value() { return input.value; },
    destroy() { pick.destroy(); },
    get busy() { return pick.isOpen() || document.activeElement === button; },
  };
}

export const chevron = CHEV;
