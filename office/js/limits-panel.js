// The subscription limits in the right panel: the same rows as the board in the CEO room, from the same rule.
import { post } from './api.js';
import { esc } from './md.js';
import { limitRows, limitsAfter } from './limits.js';

export function createLimitsPanel({ app }) {
  const el = document.createElement('div'); el.className = 'limits'; let busy = false; let said = '';

  function render() {
    const rows = limitRows(app.limits, Date.now());
    const html = rows.map((r) => `<div class="lim"><h6>${esc(r.name)}<small>${esc([r.plan, r.age].filter(Boolean).join(' · '))}</small></h6>${r.windows.length
      ? r.windows.map((w) => `<div class="w"><span>${esc(w.label)}</span><span class="bar" role="img" aria-label="${w.pct == null ? esc(w.resets) : `${Math.round(w.pct)} percent used`}"><i class="${w.fill >= 1 ? 'full' : w.fill >= 0.8 ? 'hot' : ''}" style="width:${Math.round(w.fill * 100)}%"></i></span><span class="pct">${w.pct == null ? '' : `${Math.round(w.pct)}%`}</span><span class="rs">${esc(w.resets)}</span></div>`).join('')
      : `<p class="why">${esc(r.why ?? 'not read yet')}</p>${r.setup ? `${r.how ? `<p class="how">${esc(r.how)}</p>` : ''}<div class="cmd" tabindex="0" aria-label="The key to add">${esc(r.setup)}</div>${r.how ? `<div class="btns"><button type="button" data-copy="${esc(r.setup)}">Copy the key</button></div>` : ''}` : ''}`}</div>`).join('');
    const next = `<h5>Subscription limits</h5>${html}<div class="btns"><button type="button" data-read${busy ? ' disabled' : ''}>${busy ? 'Reading…' : 'Read again'}</button></div><div class="err" role="status">${esc(said)}</div>`;
    if (el.dataset.key === next) return; el.dataset.key = next;
    const focused = el.contains(document.activeElement); el.innerHTML = next; if (focused) el.querySelector('[data-read]')?.focus({ preventScroll: true });
  }

  el.addEventListener('click', async (e) => {
    const copy = e.target.closest('[data-copy]');
    if (copy) { try { await navigator.clipboard.writeText(copy.dataset.copy); said = 'Copied. Paste it in ~/.claude/settings.json.'; } catch { said = 'Not copied: select the key and copy it by hand.'; } render(); return; }
    if (!e.target.closest('[data-read]') || busy) return;
    busy = true; said = ''; render();
    const r = await post('/api/limits/refresh');
    busy = false; said = r.ok ? 'Read just now.' : `Not read: ${r.why}`;
    app.setLimits(limitsAfter(app.limits, r.ok ? { ok: true, limits: r.data.limits } : { ok: false }), r.ok);
    render();
  });

  return { el, render };
}
