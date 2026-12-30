import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followTarget, followWords, inTheWorks, betweenWords } from '../office/js/follow.js';

// A team of three with one ticket; all names and codes are made up.
const team = (ticketId, working = null, n = 1) => [`senior-${n}`, `junior-${n}`, `taqa-${n}`].map((id) => ({ id, team: n, ticketId, status: id === working ? 'working' : ticketId ? 'waiting' : 'idle', step: id === working ? 'plan' : null }));
const ticket = (more = {}) => ({ id: 't1', code: 'DM-1', title: 'Made up', stage: 'steps', step: 'plan', team: 1, turn: null, waiting: null, office: { company: 'acme', repo: 'acme-web' }, ...more });

test('the eyes are those of the bot that works on the ticket now', () => {
  assert.deepEqual(followTarget(ticket(), team('t1', 'senior-1')), { bot: 'senior-1', state: 'working', over: false });
  assert.deepEqual(followTarget(ticket(), team('t1', 'taqa-1'), 'senior-1'), { bot: 'taqa-1', state: 'working', over: false }); // it went on: so does JB
});
test('with two of the team at work, the one whose turn the ticket names', () => {
  const staff = team('t1', 'junior-1'); staff[2].status = 'working';
  assert.equal(followTarget(ticket({ turn: { bot: 'taqa-1', step: 'review' } }), staff).bot, 'taqa-1'); assert.equal(followTarget(ticket(), staff).bot, 'junior-1');
});
test('between two turns JB stays with the bot he was with', () => {
  assert.deepEqual(followTarget(ticket(), team('t1'), 'junior-1'), { bot: 'junior-1', state: 'between', over: false });
  assert.equal(followTarget(ticket({ turn: { bot: 'taqa-1' } }), team('t1')).bot, 'taqa-1'); // no bot yet: the one of its last turn
  assert.equal(followTarget(ticket(), team('t1')).bot, 'senior-1');                        // else the first of its team
  assert.equal(followTarget(ticket(), team('t1'), 'senior-2').bot, 'senior-1');            // a bot of another team is not kept
});
test('a ticket that waits for JB, or that he took, says so and keeps the view', () => {
  assert.deepEqual(followTarget(ticket({ waiting: { door: 'd1' } }), team('t1'), 'taqa-1'), { bot: 'taqa-1', state: 'door', over: false });
  assert.equal(followTarget(ticket({ waiting: { hold: true } }), team('t1')).state, 'door'); assert.equal(followTarget(ticket({ waiting: { jb: true } }), team('t1')).state, 'jb');
  assert.equal(followTarget(ticket({ waiting: { door: 'd1' } }), team('t1', 'senior-1')).state, 'working'); // a turn that runs wins
});
test('a ticket no team has yet has no eyes to take', () => assert.deepEqual(followTarget(ticket({ stage: 'queued', team: null }), team(null)), { bot: null, state: 'queue', over: false }));
test('there is nothing to follow once it is built, dropped or gone', () => {
  assert.deepEqual(followTarget(ticket({ stage: 'built' }), team(null), 'taqa-1'), { bot: 'taqa-1', state: 'built', over: true });
  assert.deepEqual(followTarget(ticket({ stage: 'dropped' }), team(null)), { bot: null, state: 'dropped', over: true });
  assert.deepEqual(followTarget(undefined, team(null), 'junior-1'), { bot: 'junior-1', state: 'gone', over: true }); assert.deepEqual(followTarget(null, null), { bot: null, state: 'gone', over: true });
});
test('every state has its words', () => {
  for (const s of ['working', 'door', 'jb', 'between', 'queue', 'built', 'dropped', 'gone']) { const [words, tone] = followWords(s); assert.ok(words.length > 3, s); assert.match(tone, /^(green|red|amber|dim)$/); }
  assert.deepEqual(followWords('other'), ['other', 'dim']); assert.deepEqual(followWords(undefined), ['', 'dim']);
});
test('the list of what the bots have: at work first, then what waits for JB, then the queue in its order', () => {
  const state = {
    queue: ['t5', 't4'], staff: [...team('t2', 'junior-1', 1), ...team('t3', null, 2), ...team(null, null, 3)],
    tickets: { t4: ticket({ id: 't4', code: 'DM-4', stage: 'queued', team: null }), t3: ticket({ id: 't3', code: 'DM-3', team: 2, waiting: { door: 'd' } }), t2: ticket({ id: 't2', code: 'DM-2', step: 'implement' }), t5: ticket({ id: 't5', code: 'DM-5', stage: 'queued', team: null, office: { company: 'other', repo: 'o-api' } }), t6: ticket({ id: 't6', code: 'DM-6', stage: 'built' }) },
  };
  assert.deepEqual(inTheWorks(state).map((r) => [r.code, r.state, r.bot, r.step]), [['DM-2', 'working', 'junior-1', 'plan'], ['DM-3', 'door', 'senior-2', 'plan'], ['DM-5', 'queue', null, 'plan'], ['DM-4', 'queue', null, 'plan']]);
  assert.deepEqual(inTheWorks(state, { at: 'company', id: 'acme' }).map((r) => r.code), ['DM-2', 'DM-3', 'DM-4']); assert.deepEqual(inTheWorks(state, { at: 'repo', id: 'o-api' }).map((r) => r.code), ['DM-5']);
  assert.deepEqual(inTheWorks(state, { at: 'campus' }).length, 4); assert.deepEqual(inTheWorks(null), []); assert.deepEqual(inTheWorks({ tickets: {} }), []);
  assert.equal(inTheWorks(state, null, { ticket: 't3', bot: 'taqa-2' })[1].bot, 'taqa-2'); // the bot JB is with for the ticket he follows
});

test('the list on top of the tickets names each ticket, who has it, and which one is followed', async () => {
  const { worksHtml } = await import('../office/js/tickets.js');
  const state = { queue: ['t4'], staff: [...team('t2', 'junior-1', 1), ...team('t3', null, 2)], tickets: { t2: ticket({ id: 't2', code: 'DM-2', title: 'A <b>made up</b> title' }), t3: ticket({ id: 't3', code: 'DM-3', team: 2, waiting: { door: 'd' } }), t4: ticket({ id: 't4', code: 'DM-4', stage: 'queued', team: null }) } };
  state.staff[1].nickname = 'Ana';
  const html = worksHtml(state, { at: 'campus' }, { ticket: 't3', bot: 'taqa-2' });
  assert.match(html, /With the bots<span>3<\/span>/); assert.equal(html.split('data-follow=').length - 1, 3);
  assert.match(html, /data-follow="t2" aria-pressed="false"[^>]*>.*DM-2.*A &lt;b&gt;made up&lt;\/b&gt; title.*Ana<span class="rb junior">Junior<\/span> · plan.*Follow<\/span>/); // a title is text, never markup; the name wears its role badge
  assert.match(html, /class="fw on" data-follow="t3" aria-pressed="true"/); assert.match(html, /<span class="at red">waits for you<\/span><span class="go">.*Following<\/span>/);
  assert.match(html, /<span class="at amber">in the queue<\/span>/);
  assert.equal(worksHtml({ tickets: {}, staff: [] }, { at: 'campus' }, null), ''); assert.equal(worksHtml(state, { at: 'repo', id: 'none' }, null), '');
});

test('a ticket whose next turn has not started says what holds it, or which step comes next', () => {
  const staff = [{ id: 'senior-1', ticketId: 't1', status: 'idle' }];
  const held = inTheWorks({ staff, queue: [], tickets: { t1: { id: 't1', code: 'DM-1', title: 'T', stage: 'steps', step: 'review-plan', pending: { what: 'the review-plan step', why: 'only 3.4 GB of memory free' } } } })[0];
  assert.deepEqual(held.wait, { what: 'the review-plan step', why: 'only 3.4 GB of memory free' });
  const [words, tone, title] = betweenWords(held); assert.equal(words, 'waits: only 3.4 GB of memory free'); assert.equal(tone, 'amber'); assert.match(title, /^Held back: only 3\.4 GB of memory free\. It starts by itself/);
  const free = inTheWorks({ staff, queue: [], tickets: { t1: { id: 't1', code: 'DM-1', title: 'T', stage: 'steps', step: 'review-plan', pending: null } } })[0];
  assert.equal(free.wait, null); assert.deepEqual(betweenWords(free).slice(0, 2), ['next: review-plan', 'dim']); assert.deepEqual(betweenWords({ step: null, wait: null }).slice(0, 2), ['waits for its next turn', 'dim']);
  // with the team known, the next bot is named with what it does, also while the company is paused
  const team = [{ id: 'senior-1', role: 'senior', team: 1, ticketId: 't1', status: 'waiting' }, { id: 'taqa-1', role: 'taqa', team: 1, nickname: 'Reed', ticketId: 't1', status: 'waiting' }]; const t1 = { id: 't1', code: 'DM-1', title: 'T', stage: 'steps', step: 'review-plan', team: 1, pending: null };
  assert.deepEqual(betweenWords(inTheWorks({ staff: team, queue: [], tickets: { t1 } })[0]).slice(0, 2), ['next: Reed (TA/QA) checks the plan', 'dim']);
  const [p, , why] = betweenWords(inTheWorks({ staff: team, queue: [], paused: true, pausedWhy: 'a made-up update.', tickets: { t1 } })[0]); assert.equal(p, 'waits: paused'); assert.equal(why, 'Next: Reed (TA/QA) checks the plan. The company is paused: a made-up update.');
});

test('a built ticket whose conflicts are being solved is followed to the Development Claude', () => {
  const dev = (more = {}) => ({ id: 'dev-branch', role: 'branch', team: null, title: 'Development Claude', status: 'idle', ticketId: null, ...more });
  const t = (land = {}) => ticket({ stage: 'built', land: { state: 'solve', solve: { files: 5, checking: false }, ...land } });
  assert.deepEqual(followTarget(t(), [...team(null), dev({ status: 'working', ticketId: 't1' })], 'taqa-1'), { bot: 'dev-branch', state: 'working', over: false });
  assert.deepEqual(followTarget(t(), [...team(null), dev({ status: 'working', ticketId: 't2' })], 'taqa-1'), { bot: 'dev-branch', state: 'between', over: false }, 'it works on another one');
  // Before that the company looks whether it fits development: JB stays with the last bot, and is told what goes on.
  const look = ticket({ stage: 'built', land: { state: 'look' } }); assert.deepEqual(followTarget(look, team(null), 'taqa-1'), { bot: 'taqa-1', state: 'between', over: false });
  const row = inTheWorks({ staff: team(null), queue: [], tickets: { t1: look } }, null, { ticket: 't1', bot: 'taqa-1' }); assert.deepEqual([row.length, row[0].bot], [1, 'taqa-1']); assert.match(betweenWords(row[0]).join(' '), /looks whether it fits development/);
  assert.match(betweenWords(inTheWorks({ staff: [], queue: [], tickets: { t1: ticket({ stage: 'built', land: { state: 'look', why: 'GitHub could not be read' } }) } })[0])[0], /waits: GitHub could not be read/);
  assert.equal(followTarget(ticket({ stage: 'built', land: { state: 'ask' } }), team(null), 'dev-branch').over, true, 'solved: it is over');
  const list = (land, more) => inTheWorks({ staff: [...team(null), dev(more)], queue: [], tickets: { t1: t(land) } }); const one = list({}, { status: 'working', ticketId: 't1' }); assert.deepEqual([one.length, one[0].bot, one[0].state], [1, 'dev-branch', 'working']);
  assert.match(betweenWords(list({ solve: { files: 5, checking: true } })[0]).join(' '), /checks the solved files/); assert.match(betweenWords(list({ why: 'the PC has no room now' })[0]).join(' '), /the PC has no room now/);
  assert.equal(inTheWorks({ staff: [dev()], queue: [], tickets: { t1: ticket({ stage: 'built', land: { state: 'ask' } }) } }).length, 0);
});

test('a merged ticket on its way to QA is followed: its Senior while it writes, the desk while it asks, and over once it is there', () => {
  const t = (qa) => ticket({ stage: 'built', kept: 1, land: { state: 'done' }, qa: { state: 'read', card: null, why: null, ...qa } }); const jc = (more) => ({ id: 'senior-1', role: 'senior', team: 1, status: 'idle', step: null, ticketId: null, ...more }); const busy = jc({ status: 'working', step: 'write', ticketId: 't1' });
  assert.deepEqual(followTarget(t({ state: 'write' }), [busy], 'dev-branch'), { bot: 'senior-1', state: 'working', over: false }); assert.deepEqual(followTarget(t({ state: 'open' }), [jc()], 'senior-1'), { bot: 'senior-1', state: 'between', over: false }); assert.equal(followTarget(t({ state: 'ask', card: 'd1' }), [jc()], 'senior-1').state, 'door');
  for (const state of ['done', 'mine']) assert.equal(followTarget(t({ state }), [jc()], 'senior-1').over, true, state); const list = (qa, staff = [jc()]) => inTheWorks({ staff, queue: [], tickets: { t1: t(qa) } });
  assert.deepEqual([list({ state: 'write' }, [busy])[0].bot, list({ state: 'write' }, [busy])[0].step], ['senior-1', 'write']); assert.equal(list({ state: 'post' })[0].next, 'the company posts the QA brief'); assert.match(betweenWords(list({ state: 'open', why: 'gh is not signed in' })[0])[0], /waits: gh is not signed in/); assert.equal(list({ state: 'done' }).length, 0);
});
