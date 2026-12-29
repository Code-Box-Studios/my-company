// One bot, seen from beside it. The head says who it is and what it is doing right now; under it three tabs:
// Live (what it thinks, does and codes), Chat (the conversation with JB) and Settings.
// A bot's own words and a file's text reach the page only through textContent, esc() or codeHtml().
import { actWords } from './bot-screen.js';
import { get, post, q } from './api.js';
import { esc } from './md.js';
import { roleBadge } from './badge.js';
import { drafts } from './drafts.js';
import { codeHtml } from './code.js';
import { displayName, dutyOf } from './ceo-screen.js';
import { avatar } from './avatar.js';
import { waitsFor } from './waits.js';
import { pickField } from './pick.js';

const STATUS = { working: ['Working', ''], idle: ['On a break', 'idle'], waiting: ['Waits', 'wait'], door: ['Waits for you', 'need'] };
const SENT = { waiting: 'waits to be delivered', sent: 'delivered', acked: 'read', failed: 'not delivered' };
const HOW = { now: 'Sent. The bot is in the middle of a turn: it reads this when the command it runs has ended, and replies before it goes on. A long test run can take minutes. Interrupt stops the turn so that it reads it at once.', started: 'Sent. A turn has started to read it.', queued: 'Sent.', answered: 'Sent. That answered its question at the door.' };
const clock = (ms) => (ms ? new Date(ms).toTimeString().slice(0, 5) : '');
const lasted = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`; };

const SKELETON = `
  <div class="bp-head"><span data-av></span><div class="id"><div class="nm"><span data-name></span><span data-badge></span></div><div class="role" data-role></div></div>
    <button class="x" data-close aria-label="Close this panel and go back to the office">×</button></div>
  <div class="bp-now"><div class="line"><span class="st" data-status></span><span class="what" data-what></span><span class="for" data-for></span></div><div class="wf" data-wait hidden></div><div class="tk" data-ticket hidden></div></div>
  <div class="bp-tabs" role="group" aria-label="What to show of this bot">
    <button type="button" data-tab="live" aria-pressed="true">Live</button><button type="button" data-tab="chat" aria-pressed="false">Chat<span class="n" data-unread hidden></span></button><button type="button" data-tab="set" aria-pressed="false">Settings</button></div>
  <div class="bp-body">
    <section data-pane="live">
      <div class="bp-empty" data-idle hidden></div>
      <div data-feed>
        <h5>Thinking</h5><div class="think" data-think></div>
        <h5>Doing <span data-acts-n></span></h5><div class="acts" data-acts></div>
        <h5>Coding <span data-code-n></span></h5><div class="coding" data-coding></div>
      </div>
      <div data-merged hidden><h5>Merged into development</h5><ul class="merged"></ul></div>
    </section>
    <section data-pane="chat" hidden>
      <div class="chat" data-chat></div>
      <form data-say><label class="sr" for="bot-msg">A message to this bot</label><textarea id="bot-msg" maxlength="4000" enterkeyhint="send" placeholder="Write to this bot. Enter sends, Shift+Enter makes a new line."></textarea>
        <div class="btns"><button class="pri" type="submit">Send</button><span class="gap"></span><button type="button" data-interrupt title="Stop its turn now, so it reads your messages at once. What it was doing starts again after.">Interrupt</button><button type="button" data-takeover title="Take its ticket yourself and continue its session in your own terminal.">Take over</button><button type="button" data-giveback hidden>Give it back</button></div></form>
      <div data-cmd hidden></div>
    </section>
    <section data-pane="set" hidden>
      <form class="set" data-set>
        <label class="wide">Nickname<input name="nickname" maxlength="24" autocomplete="off" placeholder="none"></label>
        <div class="f"><span class="fl">Model</span><span data-model></span></div>
        <div class="f"><span class="fl">Effort</span><span data-effort></span></div>
        <div class="wide btns"><button class="pri" type="submit">Save</button></div>
      </form>
      <p class="bp-note">A nickname shows over the bot, in the staff list and at your door. A new model or effort counts from the bot's next turn. Fable, Opus, Sonnet and Haiku each mean the newest model of that name your Claude Code knows; once a bot has run with one, the list says which model that was.</p>
    </section>
    <div class="err" data-err role="status"></div>
  </div>`;

let tab = 'live'; // JB's choice stays when he looks at another bot
const seen = new Map(); // bot id → when JB last had its chat open

export function createBotPanel({ el, app }) {
  let id = null; let data = null; let timer = null; let soon = null; let dirty = new Set(); let command = null; let modelF = null; let effortF = null;
  const $ = (sel) => el.querySelector(sel);
  const EFFORT = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' };
  const say = (text) => { const e = $('[data-err]'); if (e) e.textContent = text ?? ''; };

  function showTab(next) {
    tab = next; for (const b of el.querySelectorAll('.bp-tabs button')) b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
    for (const p of el.querySelectorAll('[data-pane]')) p.hidden = p.dataset.pane !== tab;
    if (tab === 'chat' && id) { seen.set(id, Date.now()); const u = $('[data-unread]'); if (u) u.hidden = true; const c = $('[data-chat]'); if (c) $('.bp-body').scrollTop = $('.bp-body').scrollHeight; }
    say('');
  }

  function fill() {
    if (!id || !data?.bot) return;
    const b = data.bot; const t = data.ticket; const f = data.feed; const [word, cls] = STATUS[b.status] ?? [b.status, ''];
    const name = displayName(b); const nm = $('[data-name]'); if (nm.textContent !== name) { nm.textContent = name; nm.title = name; }
    const bd = $('[data-badge]'); if (bd.dataset.of !== b.id) { bd.dataset.of = b.id; bd.replaceChildren(...[roleBadge(b)].filter(Boolean)); }
    const role = [b.nickname ? b.title : null, dutyOf(b), b.engine === 'codex' ? 'Codex' : 'Claude', b.team ? `team ${b.team}` : null, f?.model ?? b.model ?? null, b.effort ? `${b.effort} effort` : null].filter(Boolean).join(' · ');
    const rl = $('[data-role]'); if (rl.textContent !== role) { rl.textContent = role; rl.title = role; }
    const live = b.status === 'working' && f;
    const wait = waitsFor(b, t, app.state); const wf = $('[data-wait]'); wf.hidden = !wait; if (wf.textContent !== (wait?.text ?? '')) wf.textContent = wait?.text ?? '';
    const st = $('[data-status]'); st.textContent = wait?.chip ?? word; st.className = `st ${cls}`;
    const doing = app.doingOf?.(id);
    // A bot on a break still has the finished ticket its team keeps until that is merged into development and ready for qa.
    const keeps = (b.keeps ?? []).map((k) => k.code).join(', ');
    const what = $('[data-what]'); what.textContent = b.status === 'working' ? (b.step ?? '') : b.status === 'door' ? 'it stands at your door' : [doing, keeps ? `keeps ${keeps}` : ''].filter(Boolean).join(' · ');
    what.title = keeps && b.status !== 'working' ? `Its team keeps ${keeps} until it is merged into development and ready for qa. Until then it takes no other ticket.` : '';
    $('[data-for]').textContent = live && f.startedAt ? `for ${lasted(Date.now() - f.startedAt)}` : '';
    const tk = $('[data-ticket]'); tk.hidden = !t; if (t) { const on = app.follow?.ticket === t.id; const k = `${t.id}\n${t.code}\n${t.title}\n${on}`; if (tk.dataset.key !== k) { const had = tk.contains(document.activeElement) && document.activeElement.matches('[data-follow]'); tk.dataset.key = k; tk.innerHTML = `<b>${esc(t.code)}</b><a href="#" data-open="${esc(t.id)}" title="${esc(t.title)}">${esc(t.title)}</a><button type="button" class="fol${on ? ' on' : ''}" data-follow="${esc(t.id)}" aria-pressed="${on}" title="${esc(on ? `You follow ${t.code}: your view goes with it to the next bot. Press to stop.` : `Follow ${t.code}: your view goes with it to the next bot that works on it.`)}">${on ? 'Following' : 'Follow'}</button>`; if (had) tk.querySelector('[data-follow]')?.focus({ preventScroll: true }); } }

    // What the bot of the development branch brought into it, the newest first
    const mg = $('[data-merged]'); const done = id === 'dev-branch' ? Object.values(app.state.tickets ?? {}).filter((x) => x.merged?.by === 'company').sort((x, y) => y.merged.at - x.merged.at).slice(0, 8) : []; mg.hidden = !done.length;
    const day = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? `at ${clock(ms)}` : `on ${new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}`);
    const mk = JSON.stringify(done.map((x) => [x.code, x.title, x.merged])); if (mg.dataset.key !== mk) { mg.dataset.key = mk; mg.querySelector('ul').replaceChildren(...done.map((x) => { const li = document.createElement('li'); const b = document.createElement('b'); b.textContent = x.code; li.title = x.title ?? ''; li.append(b, ` ${day(x.merged.at)}${x.merged.solved ? `, with ${x.merged.solved === 1 ? '1 conflict' : `${x.merged.solved} conflicts`} solved` : ''}`); return li; })); }

    // Live: one calm card while there is nothing to show, the three parts when there is
    const idle = $('[data-idle]'); const feed = $('[data-feed]'); idle.hidden = Boolean(f); feed.hidden = !f;
    // A bot on no team is a bot like the others: JB writes to it and sets its model. It is never given a ticket,
    // and the work of its own starts in a later phase.
    const later = b.phase > 1 ? `It is never given a ticket. Its own work, the ${esc((dutyOf(b) ?? 'job').replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()))}, starts in phase ${b.phase} of the company. ${b.chat === false ? `You can set its model in Settings now; it can be written to from phase ${b.phase}.` : 'You can write to it in Chat and set its model in Settings now.'}` : '';
    if (!f) { idle.innerHTML = `<b>${b.status === 'working' ? 'Its turn is starting' : 'Nothing to show yet'}</b>${later || 'What it thinks, does and codes shows here as soon as it has a turn.'}`; }
    else {
      const think = $('[data-think]'); think.replaceChildren();
      const p = (text, cls2) => { const e = document.createElement('p'); if (cls2) e.className = cls2; e.textContent = text; think.append(e); return e; };
      if (!live) p(`Its last turn (${f.step ?? 'a step'} on ${f.code ?? 'a ticket'}) has ended.`, 'old');
      if (f.think) p(f.think); else if (live && f.thinking) p('Thinking. This model keeps the words of its thinking to itself.', 'old');
      if (f.say) { const e = p('', ''); const s = document.createElement('b'); s.textContent = 'Says: '; e.append(s, f.say); }
      if (!think.childElementCount) p('The turn has started. No word yet.', 'old');
      if (live && f.thinking) { const c = document.createElement('span'); c.className = 'caret'; think.lastElementChild.append(c); }

      const rows = [...(f.acts ?? [])].reverse().slice(0, 12).map((a) => { const w = actWords(a); return `<div><time>${clock(a.at)}</time><em>${esc(a.tool)}</em><span>${w.command ? `${w.why ? `${esc(w.why)} ` : ''}<code class="cmd">${esc(w.words)}</code>` : esc(w.words)}</span></div>`; });
      const refused = (f.refused ?? []).slice(-3).reverse().map((r) => `<div><time></time><em class="no">stopped</em><span class="no">${esc(r)}</span></div>`);
      const notes = (f.notes ?? []).slice(-2).reverse().map((n) => `<div><time></time><em>note</em><span>${esc(n)}</span></div>`);
      $('[data-acts]').innerHTML = [...refused, ...rows, ...notes].join('') || '<p class="none">Nothing done in this turn yet.</p>';
      $('[data-acts-n]').textContent = (f.acts ?? []).length ? `${f.acts.length} in this turn` : '';
      $('[data-coding]').innerHTML = [...(f.edits ?? [])].reverse().map(codeHtml).join('') || '<p class="none">No file changed in this turn yet.</p>';
      $('[data-code-n]').textContent = (f.edits ?? []).length ? `${f.edits.length} file change${f.edits.length > 1 ? 's' : ''}, newest first` : '';
    }

    // Chat: JB's messages from the log, the bot's own words from the stream
    const said = (data.events ?? []).filter((e) => e.kind === 'say' && e.text).map((e) => ({ at: e.at ?? 0, who: 'bot', text: e.text }));
    const mine = (data.chat ?? []).map((m) => ({ at: m.at ?? 0, who: 'jb', text: m.text, state: m.state }));
    const all = [...said, ...mine].sort((a, b2) => a.at - b2.at).slice(-30);
    const chat = $('[data-chat]'); const key = JSON.stringify(all.map((m) => [m.at, m.who, m.state, m.text.length]));
    if (chat.dataset.key !== key) {
      chat.dataset.key = key; const body = $('.bp-body'); const atEnd = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
      chat.replaceChildren(...(all.length ? all.map((m) => { const d = document.createElement('div'); d.className = `msg ${m.who}`; d.textContent = m.text; const s = document.createElement('small'); const badge = m.who === 'jb' ? null : roleBadge(b); s.append(m.who === 'jb' ? 'You' : name, ...(badge ? [badge] : []), ` · ${clock(m.at)}${m.state ? ` · ${SENT[m.state] ?? m.state}` : ''}`); d.append(s); return d; }) : [Object.assign(document.createElement('div'), { className: 'bp-empty', innerHTML: '<b>No message yet</b>What you write here reaches this bot before its next step.' })]));
      if (tab === 'chat' && atEnd) body.scrollTop = body.scrollHeight;
    }
    if (tab === 'chat') seen.set(id, Date.now());
    const fresh = said.filter((m) => m.at > (seen.get(id) ?? 0)).length; const u = $('[data-unread]'); u.hidden = !fresh || tab === 'chat'; u.textContent = String(fresh);

    // A bot that cannot be written to yet: the box says from when, and nothing can be sent.
    const shut = b.chat === false; const box = $('#bot-msg'); const send = $('[data-say] button[type="submit"]');
    box.disabled = shut; send.disabled = shut; box.placeholder = shut ? `It can be written to from phase ${b.phase} of the company.` : 'Write to this bot. Enter sends, Shift+Enter makes a new line.';
    $('[data-interrupt]').disabled = b.status !== 'working';
    const held = Boolean(t?.waiting?.jb); $('[data-takeover]').hidden = held; $('[data-takeover]').disabled = !t || data.bot.team == null; $('[data-giveback]').hidden = !held;
    $('[data-cmd]').hidden = !command || !held;
    // settings: never write over a field JB is in or has changed
    const set = $('[data-set]'); const nick = set.elements.nickname; if (!dirty.has('nickname') && document.activeElement !== nick) nick.value = b.nickname ?? '';
    // Model and effort are picked from the lists the server gives. The first choice is the default, and says what
    // that comes to: the one the config file names for this bot, else what the engine takes by itself.
    const own = b.own ?? { model: b.model, effort: b.effort }; const dflt = b.defaults ?? {}; const models = b.models ?? []; const engine = b.engine === 'codex' ? 'Codex' : 'Claude';
    const nameOf = (v) => models.find((m) => m.value === v)?.label ?? v;
    const fields = [[modelF, 'model', [{ value: '', label: 'Default', hint: dflt.model ? nameOf(dflt.model) : `${engine} decides` }, ...models.map((m) => ({ value: m.value, label: m.label, hint: m.runs ?? (m.label.toLowerCase() === m.value ? '' : m.value), mono: false }))]],
      [effortF, 'effort', [{ value: '', label: 'Default', hint: dflt.effort ? EFFORT[dflt.effort] ?? dflt.effort : `${engine} decides` }, ...(b.efforts ?? []).map((v) => ({ value: v, label: EFFORT[v] ?? v }))]]];
    for (const [field, name, options] of fields) if (field) field.set(options, dirty.has(name) || field.busy ? undefined : own[name] ?? '');
  }

  async function load() {
    if (!id) return; const want = id; const r = await get(`/api/bot?${q({ id })}`);
    if (id !== want) return;
    if (r.ok) { data = r.data; fill(); app.onBotData?.(id, data); } else say(`This bot could not be read: ${r.why}`);
  }

  function show(next) {
    if (next === id) return load();
    hide(); id = next; data = null; dirty = new Set(); command = null;
    el.classList.add('bot'); el.innerHTML = SKELETON; el.dataset.bot = id;
    modelF = pickField({ name: 'model', label: 'Model' }); effortF = pickField({ name: 'effort', label: 'Effort' });
    $('[data-model]').replaceWith(modelF.el); $('[data-effort]').replaceWith(effortF.el);
    const known = app.state?.staff?.find((b) => b.id === id);
    $('[data-av]').replaceWith(avatar(known ?? { id }, 44));
    $('[data-say] textarea').value = drafts().get(`bot:${id}`);
    if (!seen.has(id)) seen.set(id, Date.now());
    showTab(tab);
    if (known) { data = { bot: known, ticket: known.ticketId ? app.state.tickets?.[known.ticketId] ?? null : null, feed: null, events: [], chat: [] }; fill(); }
    load(); timer = setInterval(() => { if (!document.hidden) load(); }, 2500);
  }
  function hide() { clearInterval(timer); clearTimeout(soon); timer = null; if (id) app.onBotData?.(id, null); id = null; data = null; delete el.dataset.bot; el.classList.remove('bot'); modelF?.destroy(); effortF?.destroy(); modelF = null; effortF = null; }

  let sending = false; // a chat message is on its way
  el.addEventListener('input', (e) => { if (id && e.target.matches('[data-say] textarea')) drafts().set(`bot:${id}`, e.target.value); if (e.target.closest('[data-set]') && e.target.name) dirty.add(e.target.name); });
  el.addEventListener('submit', async (e) => {
    if (!id) return; e.preventDefault(); say(''); const of = id; // an answer for a bot JB has left is not shown on the next one
    if (e.target.matches('[data-say]')) {
      // One message for one Enter, however long the key is held and however slow the answer.
      if (sending) return say('Your last message is still on its way. This one stays in the box: send it when that one is sent.');
      const box = e.target.querySelector('textarea'); const raw = box.value; const text = raw.trim(); if (!text) return say('Write something first.');
      // The words leave the box when they are sent, so whatever is in it afterwards is what JB wrote since, whole. A
      // message that was not sent comes back, in front of what he wrote since: nothing of either is lost.
      sending = true; box.value = ''; drafts().set(`bot:${of}`, ''); say('Sending…'); let r; try { r = await post('/api/chat', { bot: of, text }); } finally { sending = false; }
      if (!r.ok) {
        const since = drafts().get(`bot:${of}`); const back = since.trim() ? `${raw}\n${since}` : raw; drafts().set(`bot:${of}`, back);
        const now = id === of ? $('[data-say] textarea') : null; if (now) now.value = back;
      }
      if (id !== of) return app.refresh();
      if (r.ok) {
        say(`${r.data?.why ? `Sent. It waits: ${r.data.why}.` : HOW[r.data?.how] ?? 'Sent.'}${box.value.trim() ? ' What you wrote since is still in the box.' : ''}`);
        app.refresh(); await load(); $('.bp-body').scrollTop = $('.bp-body').scrollHeight;
      } else say(`Not sent: ${r.why}`);
    } else if (e.target.matches('[data-set]')) {
      const b = data?.bot ?? {}; const f = e.target.elements; const body = {};
      if (f.nickname.value.trim() !== (b.nickname ?? '')) body.nickname = f.nickname.value.trim();
      const own = b.own ?? { model: b.model, effort: b.effort };
      if (f.model.value !== (own.model ?? '')) body.model = f.model.value;
      if (f.effort.value !== (own.effort ?? '')) body.effort = f.effort.value;
      if (!Object.keys(body).length) return say('Nothing was changed.');
      const r = await post(`/api/bot/settings?${q({ id: of })}`, body); if (id !== of) return app.refresh();
      if (r.ok) { dirty = new Set(); say('Saved.'); await app.refresh(); load(); } else say(`Not saved: ${r.why}`);
    }
  });
  // Enter sends the message, Shift+Enter makes a new line. An Enter that only picks a word while writing with an
  // input method (Japanese, Chinese, Korean) sends nothing.
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.isComposing && e.keyCode !== 229 && e.target.matches('[data-say] textarea')) { e.preventDefault(); if (!e.repeat) e.target.form.requestSubmit(); } });
  el.addEventListener('click', async (e) => {
    if (!id) return; const of = id;
    if (e.target.closest('[data-close]')) return app.select(null);
    const t0 = e.target.closest('.bp-tabs [data-tab]'); if (t0) return showTab(t0.dataset.tab);
    const open = e.target.closest('[data-open]'); if (open) { e.preventDefault(); return app.openTicket(open.dataset.open); }
    const fol = e.target.closest('[data-follow]'); if (fol) { app.followTicket(fol.dataset.follow); return fill(); }
    if (e.target.closest('[data-interrupt]')) { const r = await post(`/api/interrupt?${q({ bot: of })}`); if (id !== of) return; say(r.ok ? 'Its turn was stopped.' : `Not stopped: ${r.why}`); return load(); }
    if (e.target.closest('[data-takeover]')) {
      const t = data?.ticket; if (!t) return;
      const r = await post(`/api/takeover?${q({ ticket: t.id, bot: of })}`); if (id !== of) return app.refresh();
      if (!r.ok) return say(`Not taken over: ${r.why}`);
      command = r.data.command; const cmd = $('[data-cmd]');
      cmd.innerHTML = '<p class="bp-note">The ticket is yours now. Run this in a terminal to continue this bot\'s session, and give the ticket back when you are done.</p><div class="cmd"></div><div class="btns"><button type="button" data-copy>Copy the command</button></div>';
      cmd.querySelector('.cmd').textContent = command; await app.refresh(); return load();
    }
    if (e.target.closest('[data-copy]')) { try { await navigator.clipboard.writeText(command ?? ''); say('Copied.'); } catch { say('Select the command and copy it by hand.'); } return; }
    if (e.target.closest('[data-giveback]')) { const t = data?.ticket; if (!t) return; const r = await post(`/api/giveback?${q({ ticket: t.id })}`); if (id !== of) return app.refresh(); say(r.ok ? 'Given back. The bots go on from where it stood.' : `Not given back: ${r.why}`); command = null; await app.refresh(); return load(); }
  });

  return { show, hide, id: () => id, poke() { if (!id) return; clearTimeout(soon); soon = setTimeout(load, 200); } };
}
