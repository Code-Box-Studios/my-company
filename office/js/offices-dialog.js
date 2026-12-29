// The Offices dialog: the companies and their repo offices, renamed in place, hidden and shown again, removed with
// one more press, and a form to add one. It lists every office, also the hidden ones. A name is shown with textContent only; what the server refuses is said in a live region.
import { post, del, q } from './api.js';
import { officeRows, hiddenWords } from './sidebar.js';
import { pickField } from './pick.js';

export function createOffices({ dialog, opener, app }) {
  const coF = pickField({ name: 'company', label: 'Company', id: 'of-co' });
  const body = dialog.querySelector('.body'); let editing = null; let asking = null; const errs = new Map(); let drawn = null; let sameKey = false;
  body.innerHTML = `<div data-rows></div>
    <form class="oform" data-add><h4 class="full" style="font-size:13px;margin-top:4px">Add an office</h4>
      <span id="of-kind-l">Kind</span><span class="seg" role="radiogroup" aria-labelledby="of-kind-l"><label><input type="radio" name="kind" value="company" checked><span>A company</span></label><label><input type="radio" name="kind" value="repo"><span>A repo office in a company</span></label></span>
      <label for="of-co" data-co hidden>Company</label><span data-co data-co-field hidden></span>
      <label for="of-name">Name</label><input id="of-name" name="name" maxlength="40" autocomplete="off" required>
      <label for="of-folder">Folder</label><input id="of-folder" name="folder" maxlength="400" autocomplete="off" spellcheck="false" required placeholder="/home/…">
      <div class="full btns" style="margin-top:0"><button class="pri" type="submit">Add</button></div>
      <div class="full err" data-said role="status" aria-live="polite"></div>
    </form>`;
  const rowsEl = body.querySelector('[data-rows]'); const form = body.querySelector('[data-add]'); const said = body.querySelector('[data-said]');
  body.querySelector('[data-co-field]').append(coF.el); let coOf = null;

  function render() {
    const offices = app.state?.allOffices ?? app.state?.offices; const rows = officeRows(offices); const canHide = Boolean(app.state?.features?.includes('hide-office'));
    // the company a repo office goes under: JB's choice stays while that company is there, else the first one
    const cos = offices?.companies ?? []; const want = cos.map((c) => `${c.id}\n${c.name}`).join('\n\n');
    if (coOf !== want) { coOf = want; coF.set(cos.map((c) => ({ value: c.id, label: c.name })), cos.some((c) => c.id === coF.value) ? coF.value : cos[0]?.id ?? ''); }
    // The page draws this dialog again with every state it reads. When nothing of it changed, nothing is touched:
    // a name JB is typing stays as he typed it. When it has to be drawn anew, his words and his caret are kept.
    const sig = JSON.stringify([rows, editing, asking, [...errs], canHide]); if (sig === drawn) return; drawn = sig;
    const was = rowsEl.querySelector('form[data-rename] input'); const draft = was && was.closest('form').dataset.rename === editing ? { value: was.value, start: was.selectionStart, end: was.selectionEnd } : null;
    const focusOn = document.activeElement?.closest?.('[data-rows] [data-act]'); const back = focusOn ? [focusOn.closest('.orow').dataset.id, focusOn.dataset.act] : null;
    const nodes = rows.map((r) => {
      const row = document.createElement('div'); row.className = `orow d${r.depth}${r.unseen ? ' off' : ''}`; row.dataset.id = r.id;
      const btn = (text, act, label) => { const b = document.createElement('button'); b.type = 'button'; b.dataset.act = act; b.textContent = text; if (label) b.setAttribute('aria-label', label); return b; };
      if (editing === r.id) {
        const f = document.createElement('form'); f.dataset.rename = r.id; f.style.cssText = 'display:contents';
        const input = document.createElement('input'); input.name = 'name'; input.value = draft?.value ?? r.name; input.maxLength = 40; input.setAttribute('aria-label', `New name for ${r.name}`); input.autocomplete = 'off';
        const save = document.createElement('button'); save.type = 'submit'; save.className = 'pri'; save.textContent = 'Save';
        f.append(input, save, btn('Cancel', 'cancel')); row.append(f);
      } else if (asking === r.id) {
        const name = document.createElement('span'); name.textContent = `Remove ${r.name}?${r.repos ? ` Its ${r.repos} repo office${r.repos > 1 ? 's' : ''} go too.` : ''}`;
        row.append(name, btn('Yes, remove', 'remove-yes'), btn('No', 'cancel'));
      } else {
        const name = document.createElement('span'); name.textContent = r.name;
        if (r.note || r.kind === 'company') { const s = document.createElement('small'); s.textContent = r.note || (r.repos ? `${r.repos} repo office${r.repos > 1 ? 's' : ''}` : 'no repo office yet'); name.append(s); }
        if (r.unseen) { const s = document.createElement('small'); s.className = 'tag'; s.textContent = r.hidden ? 'hidden' : 'hidden with its company'; name.append(s); }
        // Hide takes the office off the campus and out of the lists; nothing of it is removed, and the bots work on.
        const hide = !canHide || !r.canHide ? document.createElement('span') : r.hidden ? btn('Show', 'show', `Show ${r.name} again`) : btn('Hide', 'hide', `Hide ${r.name}`);
        if (r.kind === 'company' && !r.canHide && canHide) hide.title = 'The bots live here: it stays on the campus.';
        row.append(name, r.canRename ? btn('Rename', 'rename', `Rename ${r.name}`) : document.createElement('span'), hide, r.canRemove ? btn('Remove', 'remove', `Remove ${r.name}`) : document.createElement('span'));
      }
      if (errs.has(r.id)) { const e = document.createElement('div'); e.className = 'err'; e.setAttribute('role', 'alert'); e.textContent = errs.get(r.id); row.append(e); }
      return row;
    });
    rowsEl.replaceChildren(...nodes);
    if (editing) { const i = rowsEl.querySelector('form[data-rename] input'); if (i) { i.focus(); if (draft) i.setSelectionRange(draft.start, draft.end); else i.select(); } }
    else if (asking) rowsEl.querySelector(`.orow[data-id="${CSS.escape(asking)}"] [data-act="cancel"]`)?.focus();
    else if (back) (rowsEl.querySelector(`.orow[data-id="${CSS.escape(back[0])}"] [data-act="${back[1] === 'cancel' || back[1] === 'remove-yes' ? 'rename' : back[1]}"]`) ?? form.elements.name).focus();
  }

  // After a change both the state and the tickets are read again: which ticket belongs to which office may differ now.
  const changed = async () => { await app.refresh(); app.loadTickets?.(); };
  function giveUp() { const id = editing ?? asking; if (!id) return; const was = editing ? 'rename' : 'remove'; editing = null; asking = null; render(); rowsEl.querySelector(`.orow[data-id="${CSS.escape(id)}"] [data-act="${was}"]`)?.focus(); }
  const kind = () => { const repo = form.elements.kind.value === 'repo'; for (const x of form.querySelectorAll('[data-co]')) x.hidden = !repo; };
  form.addEventListener('change', (e) => { if (e.target.name === 'kind') kind(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = form.elements; said.textContent = '';
    const r = await post('/api/offices', { kind: f.kind.value, name: f.name.value, folder: f.folder.value, ...(f.kind.value === 'repo' ? { company: f.company.value } : {}) });
    if (!r.ok) { said.textContent = `Not added: ${r.why}`; return; }
    said.textContent = `${f.name.value.trim()} was added.`; f.name.value = ''; f.folder.value = ''; await changed(); render(); f.name.focus();
  });
  rowsEl.addEventListener('submit', async (e) => {
    e.preventDefault(); const id = e.target.dataset.rename; if (!id) return;
    const r = await post(`/api/office?${q({ id })}`, { name: e.target.elements.name.value });
    if (!r.ok) { errs.set(id, `Not renamed: ${r.why}`); return render(); }
    errs.delete(id); editing = null; await changed(); render(); rowsEl.querySelector(`.orow[data-id="${CSS.escape(id)}"] [data-act="rename"]`)?.focus();
  });
  rowsEl.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return; const id = b.closest('.orow').dataset.id; const act = b.dataset.act;
    if (act === 'rename') { editing = id; asking = null; errs.delete(id); return render(); }
    if (act === 'remove') { asking = id; editing = null; errs.delete(id); return render(); }
    if (act === 'cancel') return giveUp();
    if (act === 'hide' || act === 'show') {
      const hidden = act === 'hide'; const row = officeRows(app.state?.allOffices ?? app.state?.offices).find((x) => x.id === id); b.disabled = true; const r = await post(`/api/office/hidden?${q({ id })}`, { hidden });
      if (!r.ok) { errs.set(id, `Not ${hidden ? 'hidden' : 'shown'}: ${r.why}`); drawn = null; return render(); }
      errs.delete(id); await changed(); render(); said.textContent = hidden ? hiddenWords(row) : 'It is back on the campus.';
      return (rowsEl.querySelector(`.orow[data-id="${CSS.escape(id)}"] [data-act="${hidden ? 'show' : 'hide'}"]`) ?? form.elements.name).focus();
    }
    if (act === 'remove-yes') {
      const r = await del(`/api/office?${q({ id })}`); asking = null;
      if (!r.ok) { errs.set(id, `Not removed: ${r.why}`); return render(); }
      errs.delete(id); await changed(); render(); said.textContent = 'The office was removed.'; form.elements.name.focus();
    }
  });
  // Esc in a rename, or in the question before a removal, gives that up and leaves the dialog open. Only the key
  // press that gave it up is kept from closing the dialog: the next Esc, however soon, closes it.
  rowsEl.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (editing || asking)) { e.preventDefault(); e.stopPropagation(); sameKey = true; setTimeout(() => { sameKey = false; }, 0); giveUp(); } });
  dialog.addEventListener('cancel', (e) => { if (editing || asking) { e.preventDefault(); giveUp(); } else if (sameKey) e.preventDefault(); });
  dialog.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) dialog.close(); });
  dialog.addEventListener('close', () => { editing = null; asking = null; errs.clear(); said.textContent = ''; drawn = null; coF.pick.close(false); opener.focus(); });

  return { render: () => { if (dialog.open) render(); }, open: () => { if (dialog.open) return; kind(); render(); dialog.showModal(); } };
}
