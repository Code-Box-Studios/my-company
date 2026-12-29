// The memory the bots share: what they found and the rules JB gave them, one repository at a time.
import { get, q } from './api.js';
import { esc, md } from './md.js';
import { pickField } from './pick.js';

export function createMemory({ head, list, app }) {
  let repo = null; let notes = null; let why = ''; let reading = null; let loaded = '';
  const repoF = pickField({ name: 'repo', label: 'Repository', id: 'mem-repo' });

  const repos = () => app.state?.repos ?? [];
  // The repository of the office JB looks at, when that office is one of the config file.
  function fromView() { const v = app.view; if (v.at !== 'repo') return null; for (const c of app.state?.offices?.companies ?? []) { const r = c.repos.find((x) => x.id === v.id); if (r?.config && repos().includes(r.config)) return r.config; } return null; }

  async function load(force) {
    if (!repo) return; const want = repo; if (!force && loaded === want) return; loaded = want;
    const r = await get(`/api/memory?${q({ repo })}`); if (repo !== want) return;
    notes = r.ok ? r.data.notes ?? [] : null; why = r.ok ? '' : r.why; draw();
  }

  function draw() {
    const names = repos();
    // The head is written anew only when the repositories change, so the picker in it keeps its place and the focus.
    const hk = names.join('\n'); if (head.dataset.of !== hk) {
      head.dataset.of = hk; repoF.pick.close(false);
      head.innerHTML = `<h4>Shared memory</h4><div class="src">${names.length ? 'What the bots of a repository know together. Claude and Codex read the same notes.' : 'No repository is set up yet, so there is no memory to show (docs/setup.md).'}</div>`;
      if (names.length > 1) { const w = document.createElement('div'); w.className = 'mem-pick'; w.append(repoF.el); head.append(w); }
    }
    if (names.length > 1) repoF.set(names.map((n) => ({ value: n, label: n, mono: true })), repo ?? '');
    if (reading) {
      list.innerHTML = `<div class="mem"><div class="btns" style="margin:0 0 10px"><button data-back>Back to the notes</button></div><div class="reader"><div class="md">${md(reading.text.replace(/^---\n[\s\S]*?\n---\n?/, ''))}</div></div></div>`;
      list.querySelector('[data-back]').focus({ preventScroll: true }); return;
    }
    if (!names.length) { list.innerHTML = ''; return; }
    if (!notes) { list.innerHTML = `<p class="none">${why ? `The notes could not be read: ${esc(why)}` : 'Reading the notes…'}</p>`; return; }
    const part = (title, kind, none) => { const rows = notes.filter((n) => (kind === 'rule' ? n.kind === 'rule' : n.kind !== 'rule')); return `<h5>${title} <span>${rows.length}</span></h5>${rows.map((n) => `<button class="note" data-file="${esc(n.file)}">${esc(n.title || n.file)}<small>${esc([n.by, n.ticket, n.date].filter(Boolean).join(' · '))}</small></button>`).join('') || `<p class="none">${none}</p>`}`; };
    list.innerHTML = `<div class="mem">${part('Rules from you', 'rule', 'No rule yet. A bot may propose one; it is filed only when you say yes at the door.')}${part('Findings of the bots', 'finding', 'No finding yet.')}</div>`;
  }

  function render() {
    const names = repos(); const want = fromView();
    if (want && want !== repo && !reading) { repo = want; notes = null; }
    if (!repo || !names.includes(repo)) { repo = names[0] ?? null; notes = null; }
    draw(); load(false);
  }

  head.addEventListener('change', (e) => { if (e.target.name === 'repo') { repo = e.target.value; notes = null; reading = null; loaded = ''; draw(); load(true); } });
  list.addEventListener('click', async (e) => {
    if (e.target.closest('[data-back]')) { const file = reading?.file; reading = null; draw(); if (file) list.querySelector(`[data-file="${CSS.escape(file)}"]`)?.focus({ preventScroll: true }); return; }
    const b = e.target.closest('[data-file]'); if (!b) return;
    const r = await get(`/api/memory/note?${q({ repo, file: b.dataset.file })}`);
    if (r.ok) { reading = r.data; draw(); } else { b.insertAdjacentHTML('afterend', `<p class="err" role="alert">${esc(`The note could not be read: ${r.why}`)}</p>`); }
  });

  return { render, redraw() { loaded = ''; render(); } };
}
