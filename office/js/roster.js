// The staff as a list of buttons, so every bot can be reached without a mouse. A button opens the same panel, and
// takes the same view, as a click on the floor.
import { displayName, dutyOf } from './ceo-screen.js';
import { avatar } from './avatar.js';
import { roleBadge } from './badge.js';

const WORDS = { working: 'working', idle: 'break', waiting: 'waits', door: 'needs you' };

export function createRoster({ head, list, app }) {
  let key = '';
  function render() {
    const st = app.state; const staff = st?.staff ?? [];
    const rows = [{ id: 'ceo', name: 'CEO JB', sub: 'your own screen and the limits board', status: '', word: (st?.door ?? []).some((d) => d.blocking) ? 'is needed' : '', actor: { id: 'ceo' } },
      ...staff.map((b) => { const t = b.ticketId ? st.tickets?.[b.ticketId] : null; return { id: b.id, name: displayName(b), sub: [b.nickname ? b.title : null, dutyOf(b), t?.code, b.step].filter(Boolean).join(' · ') || (b.engine === 'codex' ? 'Codex' : 'Claude'), status: b.status, word: WORDS[b.status] ?? b.status, actor: { id: b.id } }; })];
    const next = JSON.stringify([rows, app.selected]); if (next === key) return; key = next;
    head.innerHTML = `<h4>Staff<span class="n">${staff.length}</span></h4><div class="src">A bot's button opens its panel and shows the office from its eyes.</div>`;
    const had = document.activeElement?.closest?.('.roster button')?.dataset.id;
    const box = document.createElement('div'); box.className = 'roster';
    for (const r of rows) {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.id = r.id; if (app.selected === r.id) b.setAttribute('aria-current', 'true');
      const i = avatar(r.actor, 28);
      const n = document.createElement('span'); n.textContent = r.name; const badge = roleBadge(r.id); if (badge) n.append(badge); const s = document.createElement('small'); s.textContent = r.sub; n.append(s);
      const w = document.createElement('span'); w.className = `st ${r.status}`; w.textContent = r.word;
      b.append(i, n, w); box.append(b);
    }
    list.replaceChildren(box);
    if (had) list.querySelector(`button[data-id="${CSS.escape(had)}"]`)?.focus({ preventScroll: true });
  }
  list.addEventListener('click', (e) => { const b = e.target.closest('.roster button'); if (b) app.select(b.dataset.id, { focusBack: true }); });
  return { render, redraw() { key = ''; render(); } };
}
