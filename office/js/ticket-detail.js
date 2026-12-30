// One ticket in full. Three fixed parts: the head says which ticket this is, the body is for reading, the foot
// holds the decision. Every word of other people goes through esc(), md() or plain().
import { get, post, del, q } from './api.js';
import { esc, md, plain } from './md.js';
import { roleBadgeHtml } from './badge.js';
import { codeOf, titleOf, companyWords, statusNow, teamsTaken } from './tickets.js';
import { displayName } from './ceo-screen.js';
import { roomsFor, roomOf } from './sidebar.js';
import { landWords } from './land.js';
import { instructionsBox, INSTRUCTIONS_MAX } from './instructions.js';

const fmtDate = (ms) => (ms ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const fmtDur = (ms) => { const m = Math.round(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} m` : `${m} m`; };
// "3 weeks ago" or "in 2 days": how far a date is from now, in the largest unit that fits.
export function ago(ms) {
  const d = Date.now() - ms; const a = Math.abs(d);
  for (const [size, name] of [[31536e6, 'year'], [2592e6, 'month'], [6048e5, 'week'], [864e5, 'day'], [36e5, 'hour'], [6e4, 'minute']]) {
    if (a >= size) { const n = Math.floor(a / size); const u = `${n} ${name}${n > 1 ? 's' : ''}`; return d >= 0 ? `${u} ago` : `in ${u}`; }
  }
  return 'just now';
}
// A person: initials on a colour that is always the same for the same name.
const face = (name) => {
  let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) % 360;
  const ini = String(name).trim().split(/\s+/).map((w) => w[0] ?? '').slice(0, 2).join('').toUpperCase();
  return `<i class="face" style="background:hsl(${h} 45% 42%)">${esc(ini)}</i>`;
};
const hex = (c) => /^#[0-9a-f]{3,8}$/i.test(c || '');
const clickup = (t, id) => (/^https:\/\/app\.clickup\.com\//.test(t?.url ?? '') ? t.url : `https://app.clickup.com/t/${encodeURIComponent(id)}`);

export function createTicketDetail({ el, app }) {
  let id = null; let data = null; let reading = false; let failed = ''; let hint = null; let older = false; let pics = []; let asked = null; let note = ''; let from = null; let doing = null; let did = ''; let opened = 0; // counts every opening and closing: an answer that comes back to a later viewer changes nothing in it
  // noRoom: why the PC had no room to read the ticket from ClickUp. Such a read is tried again by itself.
  let noRoom = ''; let retry = null; const RETRY_MS = 15000;
  const stopRetry = () => { clearTimeout(retry); retry = null; };
  function retryLater() { stopRetry(); const want = id; retry = setTimeout(() => { retry = null; if (id !== want || data) return; if (reading || document.hidden) retryLater(); else read(); }, RETRY_MS); }
  // doing: what JB pressed in the foot and the company has not answered yet ('queue' | 'unqueue' | 'save'). did: what came of it.
  // drafts: what JB typed into the instructions box of a ticket and has not given to the company yet. It stays
  // while he looks at another ticket. composing: he is in the middle of a word of an input method, and the viewer
  // is not drawn again until that word is done (later).
  const picks = new Map(); // the office JB picked for a ticket he has not given to the bots yet
  const drafts = new Map(); let composing = false; let later = false;
  // can: the company that runs knows instructions. An older one would take the ticket and drop the words.
  const can = () => Boolean(app.state?.features?.includes('instructions'));
  const box = () => (can() ? instructionsBox(app.state?.tickets?.[id], drafts.get(id) ?? null, Boolean(rowOf())) : null);
  // The newline after the opening tag is the one the browser drops, so words that start with an empty line keep it.
  const boxHtml = (b, off) => (!b ? '' : `<div class="td-ins"><label for="td-ins">Instructions for the bots</label><textarea id="td-ins" data-instr rows="2" maxlength="${INSTRUCTIONS_MAX}" placeholder="What the ticket does not say: the approach to take, what to leave alone, where to look." title="Enter makes a new line. Ctrl+Enter ${b.mode === 'save' ? 'saves them' : 'gives the ticket to the bots'}."${off ? ' disabled' : ''}>\n${esc(b.value)}</textarea><p class="hint" data-instr-hint>${esc(b.hint)}</p></div>`);

  const roomsHere = () => roomsFor(app.state?.allOffices ?? app.state?.offices, data?.ticket?.listId ?? rowOf()?.listId);
  const goesTo = () => roomOf(roomsHere(), { picked: picks.get(id), repo: app.state?.tickets?.[id]?.repo, view: app.view });
  // The bots decide where a ticket belongs unless JB picks an office. An older company needs one named.
  const botsDecide = () => Boolean(app.state?.features?.includes('bots-decide'));
  const picked = () => (botsDecide() ? roomsHere().find((r) => r.id === picks.get(id)) ?? null : goesTo());
  const rowOf = () => app.tickets?.rows?.find((r) => r.id === id) ?? null;

  function close() { if (!id) return; opened += 1; stopRetry(); noRoom = ''; composing = false; later = false; id = null; data = null; el.hidden = true; app.ticketChanged(null); from?.focus?.({ preventScroll: true }); from = null; }

  async function read() {
    if (reading) return;
    // the focus stays on the button that reads, also when the office itself tries again
    const onIt = () => el.contains(document.activeElement) && document.activeElement.matches('[data-fresh]'); const back = (had) => { if (had) el.querySelector('[data-fresh]')?.focus({ preventScroll: true }); };
    const want = id; let had = onIt(); reading = true; failed = ''; render(); back(had);
    const r = await post(`/api/ticket/read?${q({ id: want })}`);
    if (id !== want) return; // another ticket was opened meanwhile: its own read is under way
    reading = false; had = onIt();
    // 409: ClickUp was not asked at all, because the PC has no room for the run that reads it. That is not an
    // error of ClickUp's, and it passes: the read is tried again by itself while the ticket stays open.
    if (r.ok) { data = r.data; noRoom = ''; stopRetry(); }
    else if (r.status === 409) { if (data) failed = `Not read again, the PC is too busy right now: ${r.why}`; else { noRoom = r.why; retryLater(); } }
    else { noRoom = ''; failed = r.status === 404 ? 'This ticket is not in your list, so the company does not read it. Open it in ClickUp.' : `ClickUp did not give this ticket: ${r.why}`; }
    render(); back(had);
  }

  async function open(next, more = null) {
    if (next !== id) { opened += 1; older = false; asked = null; note = ''; did = ''; doing = null; pics = []; composing = false; later = false; from = from ?? document.activeElement; }
    stopRetry(); noRoom = '';
    id = next; hint = more; data = null; failed = ''; reading = false; el.hidden = false; app.ticketChanged(id); render();
    const want = id; const [saved, shots] = await Promise.all([get(`/api/ticket?${q({ id })}`), get(`/api/ticket/pictures?${q({ id })}`)]);
    if (id !== want) return;
    pics = shots.ok ? shots.data.pictures ?? [] : [];
    // The focus goes to the close button, unless JB is already somewhere in the viewer: in the instructions box, say.
    const toClose = () => { if (!el.contains(document.activeElement)) el.querySelector('[data-close]')?.focus({ preventScroll: true }); };
    if (saved.ok && saved.data.cached) { data = saved.data; render(); toClose(); return; }
    toClose();
    if (rowOf()) read(); else { failed = 'This ticket is not in your list, so the company does not read it. Open it in ClickUp.'; render(); }
  }

  function foot(t) {
    const st = app.state; const mine = st?.tickets?.[id]; const says = companyWords(mine); const url = clickup(data?.ticket, id); let btn = ''; const lines = [];
    // While a finished ticket waits for JB or is being merged, nothing here would take his words: "Send it back" does.
    const land = landWords(mine, { paused: Boolean(st?.paused) }); const onItsWay = Boolean(land) && (mine.land.state !== 'done' || (Boolean(land.qa) && !['done', 'mine'].includes(mine.qa.state))); const b = onItsWay ? null : box();
    let rooms = '';
    const open = `<a class="btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open in ClickUp</a>`;
    // The company is asked and has not answered: the button says so and cannot be pressed twice.
    if (doing) return `<div class="td-foot">${boxHtml(b, true)}<div class="btns"><button class="pri busy" disabled aria-busy="true">${doing === 'queue' ? 'Giving it to the bots…' : doing === 'move' ? 'Moving it…' : doing === 'letgo' ? 'Freeing its bots…' : doing === 'save' ? 'Saving…' : 'Taking it back…'}</button>${open}</div><p role="status">${doing === 'move' ? 'A bot that works on it now stops first. Then the same bots begin in the other office.' : doing === 'queue' ? 'The company checks the ticket in ClickUp and puts it in the queue. This can take some seconds.' : doing === 'save' ? 'The company saves your instructions.' : doing === 'letgo' ? 'The company lets them go.' : 'The company takes it out of the queue.'}</p></div>`;
    if (mine && mine.stage === 'queued') {
      const pos = (st.queue ?? []).indexOf(id);
      btn = '<button data-unqueue>Take it back from the queue</button>';
      lines.push(`In the queue${pos >= 0 ? `, place ${pos + 1} of ${st.queue.length}` : ''}.${mine.why ? ` It waits: ${esc(mine.why)}.` : ''}`);
    } else if (mine && mine.stage !== 'dropped' && mine.stage !== 'built') {
      const bot = mine.turn?.bot ?? st.staff.find((b) => b.ticketId === id)?.id ?? null; const who = bot ? st.staff.find((b) => b.id === bot) : null;
      btn = `<button class="pri" data-follow="${esc(id)}" title="See it through the eyes of the bot that works on it. Your view goes with it to the next bot.">Follow it</button>${bot ? `<button data-bot="${esc(bot)}">Show its bot</button>` : ''}`;
      lines.push(`The company has ${esc(mine.code)}: ${esc(says?.[0] ?? mine.stage)}${who && mine.turn ? `, ${esc(displayName(who))}${roleBadgeHtml(who)} is on it` : ''}.${mine.why ? ` ${esc(mine.why)}.` : ''}`);
    } else {
      if (!rowOf()) lines.push('Only a ticket of your own list can be given to a bot.');
      else if (asked) { btn = ''; lines.push(`${esc(asked.why)} Which repository is it for?`); }
      else {
        btn = '<button class="pri" data-queue>Put a bot on it</button>'; const all = roomsHere(); const to = picked();
        if (all.length > 1) rooms = `<div class="where"><span id="td-where">Office</span><div class="choose" role="group" aria-labelledby="td-where"${botsDecide() ? ' aria-describedby="td-where-hint"' : ''}>${botsDecide() ? `<button data-room="" aria-pressed="${!to}">Bots decide</button>` : ''}${all.map((r) => `<button data-room="${esc(r.id)}" aria-pressed="${r === to}">${esc(r.name)}</button>`).join('')}</div></div>${botsDecide() ? `<p class="hint" id="td-where-hint">${to ? `It stays in ${esc(to.name)}. If the Senior finds that the code is in another office, you are asked first.` : 'The Senior looks for the code first and takes the ticket to the office where the change belongs.'}</p>` : ''}`;
      }
      if (onItsWay) { btn = land.card ? `<button class="pri" data-review="${esc(land.card)}" title="Your desk opens with ${land.qa ? 'the question' : 'what it changes'} and the ways to answer.">${land.qa ? 'Answer it' : 'Review it'}</button>` : ''; asked = null; }
      if (land) lines.push(`${esc(mine.code)}: ${esc(land.line)}`);
      const q = land?.qa; if (q) { lines.push(`${esc(q.line)}${q.pr ? ` <a href="${esc(q.pr.url)}" target="_blank" rel="noopener noreferrer">Pull request #${esc(q.pr.number)}</a>.` : ''}`, ...q.notes.map(esc)); if (q.card && !onItsWay) btn = `<button class="pri" data-review="${esc(q.card)}" title="Your desk opens with the question and the ways to answer.">Answer it</button>${btn.replace('class="pri" ', '')}`; }
      else if (mine?.stage === 'built') {
        // Its bots stay its bots until it is merged into development and ready for qa: they know the ticket.
        const bots = mine.kept == null ? [] : st.staff.filter((x) => x.team === mine.kept && /^(senior|junior|taqa)-/.test(x.id));
        lines.push(`The company built ${esc(mine.code)} before.${bots.length ? ` Its bots keep it until it is merged into development and ready for qa, and go on with it if it comes back: ${bots.map((x) => `${esc(displayName(x))}${roleBadgeHtml(x)}`).join(', ')}.` : ''}`);
      }
      if (mine?.stage === 'dropped') lines.push(`${esc(mine.code)} was dropped before.`);
      if (rowOf() && st && btn.includes('data-queue')) { const full = teamsTaken(st.tickets, id); lines.push(full ? `All three teams have a ticket (${esc(full.join(', '))}). This one waits in the queue until one of them is merged into development and ready for qa.` : st.room?.ok ? 'The PC has room for one more bot team right now.' : `<span class="amber">No room on the PC right now (${esc((st.room?.why ?? []).join(', '))}). A queued ticket waits.</span>`); }
    }
    if (mine?.stage === 'built' && mine.kept != null && st?.features?.includes('let-go')) btn += `<button data-letgo title="They take another ticket now. This one stays as it is, and what it still needs from you stays in Needs you.">Free its bots</button>`;
    // The bots have it: it can still go to another office that takes tickets of its list.
    const others = mine && !['built', 'dropped'].includes(mine.stage) && st?.features?.includes('move') ? roomsHere().filter((r) => r.config !== mine.repo) : [];
    btn += others.map((r) => `<button data-move="${esc(r.config)}" title="The same bots begin there, with your instructions and what you said. The branch they made here stays on this PC.">Move to ${esc(r.name)}</button>`).join('');
    if (mine?.moved && !['built', 'dropped'].includes(mine.stage)) { const was = roomsHere().find((r) => r.config === mine.moved.from)?.name ?? mine.moved.from; const by = mine.moved.by === 'JB' ? 'You moved it' : 'Its Senior moved it'; lines.push(`${by} here from ${esc(was)}.${mine.moved.why && by !== 'You moved it' ? ` ${esc(mine.moved.why)}` : ''}`); }
    const choose = asked ? `<div class="choose">${asked.choices.map((c) => `<button data-repo="${esc(c)}">${esc(c)}</button>`).join('')}<button data-repo-cancel>Cancel</button></div>` : '';
    // The bots have the ticket: what JB types is saved with its own button, which wakes when the words differ.
    const save = b?.mode === 'save' ? `<button data-instr-save${b.changed ? '' : ' disabled'}>Save instructions</button>` : '';
    if (st && !can() && (rowOf() || mine)) lines.push('To write instructions for the bots here, restart the company: the one that runs is older than this page.');
    return `<div class="td-foot">${boxHtml(b, false)}${btn.includes('data-queue') ? rooms : ''}<div class="btns">${btn}${save}${open}</div>${choose}${did ? `<p class="yes" role="status">${esc(did)}</p>` : ''}${lines.map((l) => `<p${l.includes('class="amber"') ? ' class="no"' : ''}>${l}</p>`).join('')}${note ? `<p class="no" role="alert">${esc(note)}</p>` : ''}</div>`;
  }

  function render() {
    if (!id) return;
    if (composing && el.dataset.id === id) { later = true; return; }
    const row = rowOf(); const d = data?.ticket ?? null;
    const name = d?.name ?? row?.name ?? hint?.name ?? ''; const now = statusNow(d, data?.at, row, app.tickets?.at); const status = now.status || (hint?.status ?? ''); const priority = d?.priority ?? row?.priority ?? '';
    const code = codeOf(name); const urgent = priority === 'high' || priority === 'urgent';
    const cs = d?.comments ? [...d.comments].sort((x, y) => y.at - x.at) : [];
    const jump = d ? [['sec-facts', 'Details', 0], ['sec-desc', 'Description', 0], d.subtasks.length && ['sec-subs', 'Subtasks', d.subtasks.length], (cs.length || d.commentsWhy) && ['sec-cm', 'Comments', cs.length], pics.length && ['sec-pics', 'Pictures', pics.length]].filter(Boolean) : pics.length ? [['sec-pics', 'Pictures', pics.length]] : [];

    const head = `<div class="td-head"${hex(now.color) ? ` style="--st:${now.color}"` : ''}>
      <button class="x" data-close aria-label="Close this ticket">×</button>
      <div class="th">${code ? `<span class="code">${esc(code)}</span>` : ''}<span class="pill"${hex(now.color) ? ` style="background:${now.color}"` : ''}>${esc(status || 'ticket')}</span>${priority ? `<span class="pill ${urgent ? 'hi' : 'quiet'}">${esc(priority)} priority</span>` : ''}</div>
      <h3>${esc(titleOf(name) || 'Ticket')}</h3>
      ${d && (d.list || d.folder) ? `<div class="where">${esc([d.list, d.folder].filter(Boolean).join(', in '))}</div>` : ''}
      <nav class="jump" aria-label="Parts of this ticket">${jump.map(([sec, label, n]) => `<button data-jump="${sec}">${label}${n ? `<b>${n}</b>` : ''}</button>`).join('')}</nav>
    </div>`;

    let body = '';
    if (reading && !d) body = '<div class="wait" role="status">Reading this ticket from ClickUp. The first read takes about 10 seconds.</div>';
    else if (!d) body = noRoom ? `<p class="none busy" role="status">The PC is too busy to read this ticket from ClickUp right now: ${esc(noRoom)}. Nothing is wrong with the ticket. The office tries again by itself every ${RETRY_MS / 1000} seconds.</p><div class="read"><button data-fresh${reading ? ' aria-busy="true"' : ''}>${reading ? 'Trying…' : 'Try now'}</button></div>`
      : failed ? `<p class="none" role="alert">${esc(failed)}</p>${rowOf() ? '<div class="read"><button data-fresh>Try again</button></div>' : ''}` : '<div class="wait" role="status">Opening…</div>';
    else {
      const fact = (k, v, cls) => (v ? `<dt>${k}</dt><dd${cls ? ` class="${cls}"` : ''}>${v}</dd>` : '');
      const when = (ms, by) => (ms ? `${fmtDate(ms)}${by ? ` by ${esc(by)}` : ''}<small>${ago(ms)}</small>` : '');
      const parent = d.parentId ? app.tickets?.rows?.find((r) => r.id === d.parentId) : null;
      const people = (d.assignees ?? []).map((a) => a.username).filter(Boolean);
      body += `<dl class="facts" id="sec-facts">
        ${fact('Assigned to', people.length ? `<div class="people">${people.map((n) => `<span>${face(n)}${esc(n)}</span>`).join('')}</div>` : '')}
        ${fact('Opened', when(d.created, d.creator))}
        ${fact('Last updated', when(d.updated))}
        ${fact('Due', when(d.due), d.due && d.due < Date.now() ? 'late' : '')}
        ${fact('Time tracked', d.timeSpent ? fmtDur(d.timeSpent) : '')}
        ${fact('Tags', (d.tags ?? []).length ? esc(d.tags.join(', ')) : '')}
        ${fact('Part of', d.parentId ? (parent ? `<a href="#" data-open="${esc(d.parentId)}">${esc(codeOf(parent.name))} ${esc(titleOf(parent.name))}</a>` : 'a parent task that is not on your list') : '')}
      </dl>`;
      const text = String(d.description ?? '').trim();
      // a description that opens with its own "Description" heading does not get a second one
      const ownHead = /^\s*(#{1,6}\s*|\*\*)?description(\*\*)?:?\s*$/i.test(text.split('\n')[0] || '');
      body += `<section id="sec-desc">${ownHead ? '' : '<h4 class="sec">Description</h4>'}${text ? `<div class="md">${md(text)}</div>` : '<p class="none">This ticket has no description.</p>'}</section>`;
      if (d.subtasks.length) body += `<section id="sec-subs"><h4 class="sec">Subtasks <small>${d.subtasks.length}</small></h4>${d.subtasks.map((x) => `<div class="sub" data-open="${esc(x.id)}" data-name="${esc(x.name)}" data-status="${esc(x.status)}" tabindex="0" role="button"><span>${esc(x.name)}</span><span class="pill quiet">${esc(x.status)}</span></div>`).join('')}</section>`;
      if (d.commentsWhy && !d.comments) body += '<section id="sec-cm"><h4 class="sec">Comments</h4><p class="none">The comments could not be read. "Read it again" tries once more.</p></section>';
      else if (cs.length) {
        const one = (c) => {
          const txt = c.text.trim(); const long = txt.length > 700 || txt.split('\n').length > 9;
          return `<div class="cm${long ? ' long' : ''}">${face(c.by)}<div><div class="who"><b>${esc(c.by)}</b><span title="${esc(new Date(c.at).toLocaleString())}">${ago(c.at)}</span></div><div class="txt">${plain(txt)}</div>${long ? '<button class="more-txt" data-more>Show the whole comment</button>' : ''}</div></div>`;
        };
        const rest = cs.slice(5);
        body += `<section id="sec-cm"><h4 class="sec">Comments <small>${cs.length}, newest first</small></h4>${cs.slice(0, 5).map(one).join('')}${!rest.length ? '' : older ? rest.map(one).join('') : `<button class="older-btn" data-older>Show ${rest.length} older comment${rest.length > 1 ? 's' : ''}</button>`}</section>`;
      }
    }
    if (pics.length) body += `<section id="sec-pics"><h4 class="sec">Pictures <small>taken by the bots after the build</small></h4><div class="pics">${pics.map((p) => { const src = `/api/ticket/picture?${q({ id, file: p.file })}`; return `<a href="${esc(src)}" target="_blank" rel="noopener noreferrer"><img src="${esc(src)}" alt="${esc(p.file.replace(/\.png$/, '').replace(/-/g, ', '))}" loading="lazy"><span>${esc(p.file)}</span></a>`; }).join('')}</div></section>`;
    if (d) body += `<div class="read">${reading ? '<span role="status">Reading it again…</span>' : `Read from ClickUp ${ago(data.at ?? Date.now())}.${failed ? ` <span class="err" role="alert">${esc(failed)}</span>` : ''} <button data-fresh>Read it again</button>`}</div>`;

    // keep the reading position and the focus when the same ticket is drawn again
    const old = el.querySelector('.td-body'); const keep = old && el.dataset.id === id ? old.scrollTop : 0;
    const focus = el.contains(document.activeElement) ? [...Object.keys(document.activeElement.dataset)].map((k) => `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}${document.activeElement.dataset[k] ? `="${CSS.escape(document.activeElement.dataset[k])}"` : ''}]`).join('') : '';
    const was = el.dataset.id === id ? el.querySelector('[data-instr]') : null; const wasTop = was?.scrollTop ?? 0;
    el.innerHTML = `${head}<div class="td-body" tabindex="-1">${body}</div>${foot()}`;
    // The box JB types in stays the same element when the viewer is drawn again: the caret, the selection and what
    // can be undone stay with it.
    const fresh = el.querySelector('[data-instr]');
    if (was && fresh && was.value === fresh.value) { was.disabled = fresh.disabled; was.title = fresh.title; fresh.replaceWith(was); was.scrollTop = wasTop; }
    el.dataset.id = id; el.querySelector('.td-body').scrollTop = keep;
    if (focus) el.querySelector(focus)?.focus({ preventScroll: true });
  }

  // An answer belongs to the ticket it was asked for. If JB has gone on to another ticket meanwhile, nothing of it
  // is shown in the one he reads now.
  async function queue(repo) {
    if (doing) return; repo ??= roomsHere().length > 1 ? picked()?.config ?? null : null; const of = id; const view = opened; const b = box(); const sent = drafts.get(of); note = ''; did = ''; doing = 'queue'; render();
    const r = await post(`/api/queue?${q({ id: of, repo })}`, b ? { instructions: b.value } : undefined);
    if (r.ok && drafts.get(of) === sent) drafts.delete(of); // the company has the words now; what JB wrote after he sent them stays his draft
    if (id !== of || opened !== view) { if (r.ok) app.refresh(); return; }
    if (r.ok) {
      asked = null; await app.refresh(); if (id !== of || opened !== view) return;
      did = `Done: the bots have ${r.data?.code ?? 'this ticket'} now. Follow it to watch it go from bot to bot.`; // where it stands is the line under this one, which stays live
    } else if (r.choices?.length) asked = { why: r.why, choices: r.choices }; else { asked = null; note = `Not queued: ${r.why}`; }
    doing = null; render(); el.querySelector('.td-foot button:not([disabled])')?.focus({ preventScroll: true });
  }

  async function moveTo(repo) {
    if (doing) return; const of = id; const view = opened; note = ''; did = ''; doing = 'move'; render(); const r = await post(`/api/ticket/move?${q({ id: of, repo })}`); await app.refresh(); if (id !== of || opened !== view) return;
    if (r.ok) did = `Moved to ${roomsHere().find((x) => x.config === repo)?.name ?? repo}.`; else note = `Not moved: ${r.why}`;
    doing = null; render(); el.querySelector('.td-foot button:not([disabled])')?.focus({ preventScroll: true });
  }

  async function letGo() {
    if (doing) return; const of = id; const view = opened; note = ''; did = ''; doing = 'letgo'; render(); const r = await post(`/api/ticket/release?${q({ id: of })}`); await app.refresh(); if (id !== of || opened !== view) return;
    if (r.ok) did = 'Its bots are free. They take the next ticket.'; else note = `Not freed: ${r.why}`;
    doing = null; render(); el.querySelector('.td-foot button:not([disabled])')?.focus({ preventScroll: true });
  }

  // JB changes his instructions for a ticket the bots have. An empty box removes them.
  async function saveInstructions() {
    if (doing) return; const of = id; const b = box(); if (!b || b.mode !== 'save' || !b.changed) return;
    const view = opened; const sent = drafts.get(of); const text = b.value.trim(); note = ''; did = ''; doing = 'save'; render();
    const r = await post(`/api/ticket/instructions?${q({ id: of })}`, { text });
    if (r.ok && drafts.get(of) === sent) drafts.delete(of); // only the words that were sent: a draft written since stays
    if (id !== of || opened !== view) { if (r.ok) app.refresh(); return; }
    if (r.ok) {
      await app.refresh(); if (id !== of || opened !== view) return;
      did = !text ? 'Instructions removed. The next turn starts without them.' : r.data?.running ? 'Saved. The bot that works on it now goes on with what it was told; the next turn gets these.' : 'Saved. The next bot that works on it reads them.';
    } else note = `Not saved: ${r.why}`;
    doing = null; render(); (el.querySelector('[data-instr]') ?? el.querySelector('.td-foot button:not([disabled])'))?.focus({ preventScroll: true });
  }

  // What JB types is kept as he types it; the Save button and the line under the box follow without a redraw.
  el.addEventListener('input', (e) => {
    if (!e.target.matches('[data-instr]')) return;
    drafts.set(id, e.target.value); const b = box();
    const save = el.querySelector('[data-instr-save]'); if (save) save.disabled = !b?.changed;
    const line = el.querySelector('[data-instr-hint]'); if (line && b) line.textContent = b.hint;
  });
  el.addEventListener('compositionstart', (e) => { if (e.target.matches('[data-instr]')) composing = true; });
  const composed = (e) => { if (!e.target.matches?.('[data-instr]') || !composing) return; composing = false; if (later) { later = false; render(); } };
  el.addEventListener('compositionend', composed); el.addEventListener('focusout', composed); // a box that loses the focus is in no word any more

  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-close]')) return close();
    const review = e.target.closest('[data-review]'); if (review) { close(); return app.openCard(review.dataset.review); }
    const jump = e.target.closest('[data-jump]');
    if (jump) { const sec = el.querySelector(`#${jump.dataset.jump}`); if (sec) el.querySelector('.td-body').scrollTop = Math.max(0, sec.offsetTop - 12); return; }
    const more = e.target.closest('[data-more]');
    if (more) { more.closest('.cm').classList.add('open'); more.remove(); return; }
    if (e.target.closest('[data-older]')) { older = true; return render(); }
    const next = e.target.closest('[data-open]');
    if (next) { e.preventDefault(); return open(next.dataset.open, next.dataset.name ? { name: next.dataset.name, status: next.dataset.status ?? '' } : null); }
    const bot = e.target.closest('[data-bot]');
    if (bot) { close(); return app.select(bot.dataset.bot); }
    const fol = e.target.closest('[data-follow]');
    if (fol) return app.followTicket(fol.dataset.follow); // it closes this ticket and takes the view
    if (e.target.closest('[data-fresh]')) return read();
    if (e.target.closest('[data-queue]')) return queue(null);
    if (e.target.closest('[data-instr-save]')) return saveInstructions();
    const room = e.target.closest('[data-room]'); if (room) { picks.set(id, room.dataset.room); render(); return el.querySelector(`[data-room="${CSS.escape(room.dataset.room)}"]`)?.focus({ preventScroll: true }); }
    const mv = e.target.closest('[data-move]'); if (mv) return moveTo(mv.dataset.move); if (e.target.closest('[data-letgo]')) return letGo();
    const repo = e.target.closest('[data-repo]');
    if (repo) return queue(repo.dataset.repo);
    if (e.target.closest('[data-repo-cancel]')) { asked = null; return render(); }
    if (e.target.closest('[data-unqueue]')) { if (doing) return; const of = id; note = ''; did = ''; doing = 'unqueue'; render(); const r = await del(`/api/queue?${q({ id: of })}`); if (id !== of) return app.refresh(); if (!r.ok) note = `Still queued: ${r.why}`; else did = 'Taken back from the queue.'; await app.refresh(); if (id === of) { doing = null; render(); el.querySelector('.td-foot button:not([disabled])')?.focus({ preventScroll: true }); } }
  });
  el.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.sub')) { e.preventDefault(); e.target.click(); }
    // In the instructions box Enter makes a new line. Ctrl+Enter does what the first button under it does.
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing && e.target.matches('[data-instr]')) { e.preventDefault(); (el.querySelector('[data-instr-save]:not([disabled])') ?? el.querySelector('[data-queue]'))?.click(); }
  });

  return { open, close, render, id: () => id };
}
