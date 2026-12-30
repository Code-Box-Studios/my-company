import test from 'node:test';
import assert from 'node:assert/strict';
import { sidebarFor, officeRows, placeChoices, placeLabel, shownOffices, hiddenCount, hiddenWords, placesOf } from '../office/js/sidebar.js';
import { limitRows, limitsAfter } from '../office/js/limits.js';
import { codeHtml } from '../office/js/code.js';
import { companyWords, statusNow, teamsTaken } from '../office/js/tickets.js';
import { landWords, qaWords, diffLines, pictureWords } from '../office/js/land.js';
import { ceoScreen, displayName, shortName, dutyOf, roleOf, nameWithRole, saysRole, answerWays, wordsFor, kindOf, lastSaid, sidesOf } from '../office/js/ceo-screen.js';

// added in v7: test/office-panels.test.mjs
test('the offices dialog lets JB rename every placed office and remove only what he added', () => {
  const rows = officeRows({ companies: [{ id: 'browns', name: 'Browns Office', builtin: true, repos: [{ id: 'browns/fe', name: 'fe', fromConfig: true }, { id: 'browns/be', name: 'be', fromConfig: false }] }, { id: 'co-acme', name: 'Acme', builtin: false, repos: [] }], unplaced: [{ id: 'unplaced/x', name: 'x', fromConfig: true }] });
  assert.deepEqual(rows.map((r) => [r.id, r.depth, r.canRename, r.canRemove]), [['browns', 0, true, false], ['browns/fe', 1, true, false], ['browns/be', 1, true, true], ['co-acme', 0, true, true], ['unplaced/x', 0, false, false]]); assert.match(rows[4].note, /does not exist/);
});
const offices = { companies: [{ id: 'browns', name: 'Browns Office', lists: ['L1', 'L2'], repos: [{ id: 'browns/fe', name: 'fe', lists: ['L1'] }, { id: 'browns/sched', name: 'sched', lists: ['L2'] }] }, { id: 'cbs', name: 'Code Box Studios', lists: [], repos: [] }] };
const tickets = [{ id: 'a', offices: [{ company: 'browns', repo: 'browns/fe' }] }, { id: 'b', offices: [{ company: 'browns', repo: 'browns/sched' }] }, { id: 'c', offices: [] }];
const hand = [{ pid: 1, office: 'cbs', repo: null }, { pid: 2, office: 'browns', repo: 'browns/fe' }];
const ids = (s) => s.groups.flatMap((g) => g.tickets.map((t) => t.id));
test('in Browns Office the left side shows the tickets of its lists and no others', () => assert.deepEqual(ids(sidebarFor({ at: 'company', id: 'browns' }, offices, tickets, hand)), ['a', 'b']));
test('in a repo office it shows that repository\'s tickets', () => assert.deepEqual(ids(sidebarFor({ at: 'repo', id: 'browns/sched' }, offices, tickets, hand)), ['b']));
test('in an office with no ClickUp list there is no ticket list, only the sessions run by hand there', () => { const s = sidebarFor({ at: 'company', id: 'cbs' }, offices, tickets, hand); assert.equal(s.kind, 'sessions'); assert.deepEqual(s.sessions.map((x) => x.pid), [1]); });
test('on the campus and in the CEO room every ticket is shown, under its company', () => { const s = sidebarFor({ at: 'campus' }, offices, tickets, hand); assert.deepEqual(ids(s), ['a', 'b', 'c']); assert.deepEqual(s.groups.map((g) => g.name), ['Browns Office', 'Other lists']); assert.deepEqual(ids(sidebarFor({ at: 'ceo' }, offices, tickets, hand)), ['a', 'b', 'c']); });
test('a limit row has its bars, its reset times and its age', () => {
  const now = 1_800_000_000_000; const rows = limitRows({ claude: { ok: true, at: now - 180_000, windows: [{ name: '5-hour', used: 42.5, resetsAt: now + 7_800_000 }, { name: 'Weekly', used: 88, resetsAt: now + 273_600_000 }] }, codex: { ok: false, why: 'no company Codex login yet' } }, now);
  assert.deepEqual(rows[0].windows.map((w) => [w.label, w.pct, w.fill, w.resets]), [['5-hour', 42.5, 0.425, 'resets in 2 h 10 min'], ['Weekly', 88, 0.88, 'resets in 3 d 4 h']]); assert.equal(rows[0].age, 'read 3 min ago'); assert.deepEqual([rows[1].name, rows[1].windows, rows[1].why], ['ChatGPT', [], 'no company Codex login yet']);
});
test('a ChatGPT window over 100 fills its bar and keeps its number, and one with no reset time says nothing about it', () => { const w = limitRows({ claude: { ok: false, why: 'x' }, codex: { ok: true, at: 0, plan: 'pro', windows: [{ name: 'Weekly', used: 130, resetsAt: null }] } }, 5)[1].windows[0]; assert.deepEqual([w.pct, w.fill, w.resets], [130, 1, '']); });
test('a row with no reading carries the line to add when there is one', () => assert.equal(limitRows({ claude: { ok: false, why: 'no reading yet', setup: 'node /x/limits-statusline.mjs --' }, codex: { ok: false, why: 'y' } }, 0)[0].setup, 'node /x/limits-statusline.mjs --'));
test('a window that has reset shows no number', () => { const w = limitRows({ claude: { ok: true, at: 0, windows: [{ name: '5-hour', used: null, reset: true, resetsAt: 1 }] }, codex: { ok: false, why: 'x' } }, 5)[0].windows[0]; assert.deepEqual([w.pct, w.fill, w.resets], [null, 0, 'has reset']); });
test('a board that stays open lets go of a number at its reset and of a whole reading after an hour, from the same answer', () => {
  const T = 1_800_000_000_000; const kept = { claude: { ok: true, at: T, windows: [{ name: '5-hour', used: 42.5, resetsAt: T + 600_000 }, { name: 'Weekly', used: 88, resetsAt: T + 90_000_000 }] }, codex: { ok: true, at: T, plan: 'pro', windows: [{ name: '5-hour', used: 12, resetsAt: T + 600_000 }] } };
  const at = (ms) => limitRows(kept, T + ms).map((r) => r.windows.map((w) => w.pct));
  assert.deepEqual(at(60_000), [[42.5, 88], [12]]); assert.deepEqual(at(600_001), [[null, 88], [null]]); assert.equal(limitRows(kept, T + 600_001)[1].windows[0].resets, 'has reset');
  const old = limitRows(kept, T + 3_600_001); assert.deepEqual(old.map((r) => r.windows), [[], []]); assert.deepEqual(old.map((r) => r.why), ['the last reading is 1 h old', 'the last reading is 1 h old']);
});
test('a refresh that is refused keeps the last answer, which still expires by the clock', () => {
  const T = 1_800_000_000_000; const prev = { claude: { ok: false, why: 'x' }, codex: { ok: true, at: T, windows: [{ name: '5-hour', used: 12, resetsAt: T + 600_000 }] } };
  assert.equal(limitsAfter(prev, { ok: false, status: 409, why: '3 GB of memory free' }), prev); const next = { claude: prev.claude, codex: { ok: false, why: 'y' } }; assert.equal(limitsAfter(prev, { ok: true, limits: next }), next);
  assert.equal(limitRows(limitsAfter(prev, { ok: false }), T + 600_001)[1].windows[0].pct, null);
});
test('the page and the server use the one rule', async () => { const page = await import('../office/js/limits.js'); const server = await import('../src/limits.mjs'); assert.equal(server.shown, page.shown); });
test('code in the panel is shown, not run', () => { const h = codeHtml({ file: 'src/a.ts', change: 'edit', removed: 'a < b', added: '<script>alert(1)</script>\nsecond' }); assert.ok(!h.includes('<script>')); assert.ok(h.includes('&lt;script&gt;')); assert.ok(h.indexOf('- a &lt; b') < h.indexOf('+ &lt;script&gt;')); assert.ok(h.includes('+ second')); });
test('a piece of code that was cut says so, and one with no text shows its file', () => { assert.ok(codeHtml({ file: 'a', change: 'write', added: 'x', cut: true }).includes('… cut')); const h = codeHtml({ file: 'src/<b>.ts', change: 'update' }); assert.ok(h.includes('src/&lt;b&gt;.ts')); assert.ok(!h.includes('<pre>')); });
test('JB\'s screen lists what waits for him: approvals and questions first, then notes', () => {
  const door = [{ id: '1', blocking: false, kind: 'note', question: 'FYI', bot: null, ticket: 't9', raisedAt: 1 }, { id: '2', blocking: true, kind: 'question', question: 'Blue or green?', bot: 'senior-1', ticket: 't1', raisedAt: 3 }, { id: '3', blocking: true, kind: 'failed', question: 'x'.repeat(200), choices: ['Try again', 'Drop it'], bot: 'junior-1', ticket: 't2', raisedAt: 2 }, { id: '4', blocking: true, kind: 'question', question: 'answered', answer: { text: 'y' }, raisedAt: 0 }];
  const s = ceoScreen(door, { 'senior-1': 'Mike' }); assert.deepEqual(s.lines.map((l) => [l.kind, l.who]), [['approve', 'Junior Software Engineer'], ['ask', 'Mike (Senior)'], ['note', 'Dispatcher']]); assert.equal(s.lines[0].text.length, 90); assert.equal(s.more, 0);
});
test('the order is approvals, then questions, then notes, whatever their ages, and the oldest first inside each', () => {
  const it = (id, raisedAt, blocking, choices) => ({ id, raisedAt, blocking, choices, kind: 'x', question: id });
  const s = ceoScreen([it('note-new', 9, false, null), it('ask-old', 1, true, null), it('approve-new', 8, true, ['a', 'b']), it('note-old-with-choices', 0, false, ['OK']), it('approve-old', 3, true, ['a']), it('ask-new', 7, true, null)], {});
  assert.deepEqual(s.lines.map((l) => l.id), ['approve-old', 'approve-new', 'ask-old', 'ask-new', 'note-old-with-choices', 'note-new']);
});
test('the desk screen asks with the words of the card, and leaves the ticket\'s code to its place', () => {
  const s = ceoScreen([{ id: 'a', blocking: true, kind: 'conflict', ticket: 't1', question: 'DM-1: Who merges it?', choices: ['x'], ask: { type: 'choose', need: 'Who merges it?', options: [] } }, { id: 'b', blocking: true, kind: 'question', question: 'Which name?' }], {});
  assert.deepEqual(s.lines.map((l) => [l.word, l.text]), [['Choose', 'Who merges it?'], [null, 'Which name?']]);
});
test('the screen shows six lines and counts the rest', () => { const s = ceoScreen(Array.from({ length: 9 }, (_, i) => ({ id: String(i), blocking: true, kind: 'question', question: 'q', raisedAt: i })), {}); assert.equal(s.lines.length, 6); assert.equal(s.more, 3); });
test('a label is the nickname, else the title', () => { assert.equal(displayName({ title: 'TA/QA', nickname: 'Mike' }), 'Mike'); assert.equal(displayName({ title: 'TA/QA', nickname: null }), 'TA/QA'); });
test('a ticket of a list two offices share is shown once in its company and in both repo offices', () => {
  const t = [{ id: 's', offices: [{ company: 'browns', repo: 'browns/fe' }, { company: 'browns', repo: 'browns/sched' }] }];
  assert.deepEqual(ids(sidebarFor({ at: 'campus' }, offices, t, [])), ['s']); assert.deepEqual(ids(sidebarFor({ at: 'repo', id: 'browns/fe' }, offices, t, [])), ['s']); assert.deepEqual(ids(sidebarFor({ at: 'repo', id: 'browns/sched' }, offices, t, [])), ['s']);
});
test('a view of an office that is gone shows what the campus shows', () => assert.deepEqual(ids(sidebarFor({ at: 'company', id: 'gone' }, offices, tickets, hand)), ['a', 'b', 'c']));
test('a change made by a command, and one whose text is hidden, show the file and say so', () => { assert.ok(codeHtml({ file: 'a.ts', change: 'command' }).includes('changed by a command')); const h = codeHtml({ file: '.env', change: 'write', hidden: true }); assert.ok(h.includes('not shown')); assert.ok(!h.includes('<pre>')); });

// ---------- the picker of offices in the views bar ----------

const PLACES = { companies: [{ id: 'browns', name: 'Browns Office', repos: [{ id: 'fe', name: 'frontend' }, { id: 'sched', name: 'scheduling' }] }, { id: 'cbs', name: 'Code Box Studios', repos: [] }] };
test('the offices to go to: each company, and its repo offices under it', () => {
  const rows = placeChoices(PLACES, { co: { browns: 3 }, repo: { fe: 2 } });
  assert.deepEqual(rows.map((r) => [r.label, r.depth, r.badge]), [['Browns Office', 0, 3], ['frontend', 1, 2], ['scheduling', 1, 0], ['Code Box Studios', 0, 0]]);
  assert.deepEqual(JSON.parse(rows[1].value), { at: 'repo', id: 'fe' }); assert.deepEqual(JSON.parse(rows[3].value), { at: 'company', id: 'cbs' });
  assert.equal(rows[1].hint, 'Browns Office', 'a repo office says whose it is, for when the list is searched'); assert.equal(rows[1].mono, true);
  assert.deepEqual(placeChoices(null), []); assert.deepEqual(placeChoices({ companies: [{ id: 'x', name: 'X' }] }).length, 1);
});
test('the picker says where JB is', () => {
  const nowhere = { text: 'Offices', value: '', in: false, company: null, repo: null };
  assert.deepEqual(placeLabel({ at: 'campus' }, PLACES), nowhere);
  assert.deepEqual(placeLabel({ at: 'company', id: 'cbs' }, PLACES), { text: 'Code Box Studios', value: JSON.stringify({ at: 'company', id: 'cbs' }), in: true, company: 'Code Box Studios', repo: null });
  const r = placeLabel({ at: 'repo', id: 'sched' }, PLACES); assert.equal(r.text, 'Browns Office / scheduling'); assert.equal(r.value, JSON.stringify({ at: 'repo', id: 'sched' })); assert.equal(r.in, true); assert.deepEqual([r.company, r.repo], ['Browns Office', 'scheduling']);
  assert.deepEqual(placeLabel({ at: 'company', id: 'gone' }, PLACES), nowhere, 'an office that is gone is nowhere'); assert.deepEqual(placeLabel(null, null), nowhere);
});
test('the name over a head is short: the nickname, else the job and its number', () => {
  assert.equal(shortName({ id: 'senior-2', title: 'Senior Software Engineer' }), 'Senior 2'); assert.equal(shortName({ id: 'junior-3' }), 'Junior 3'); assert.equal(shortName({ id: 'taqa-1', title: 'TA/QA' }), 'TA/QA 1');
  assert.equal(shortName({ id: 'dev-branch', title: 'Senior Software Engineer' }), 'Dev branch'); assert.equal(shortName({ id: 'qa-branch' }), 'QA branch'); assert.equal(shortName({ id: 'pr-checker' }), 'PR checker'); assert.equal(shortName({ id: 'listener' }), 'Listener');
  assert.equal(shortName({ id: 'senior-2', nickname: 'Mike' }), 'Mike'); assert.equal(shortName({ id: 'ceo', title: 'CEO JB' }), 'CEO JB'); assert.equal(shortName(null), 'Bot');
});

test('a bot that is on no team says what it keeps', () => {
  assert.equal(dutyOf({ id: 'dev-branch' }), 'Development branch'); assert.equal(dutyOf({ id: 'qa-branch' }), 'QA branch'); assert.equal(dutyOf({ id: 'pr-checker' }), 'Pull requests'); assert.equal(dutyOf({ id: 'listener' }), 'ClickUp');
  assert.equal(dutyOf({ id: 'senior-1' }), null); assert.equal(dutyOf(null), null);
});

const SOME_HIDDEN = { companies: [
  { id: 'browns', name: 'Browns Office', home: true, hidden: false, lists: ['L1', 'L2'], repos: [{ id: 'browns/fe', name: 'fe', lists: ['L1'], hidden: false, fromConfig: true }, { id: 'browns/sched', name: 'sched', lists: ['L2'], hidden: true, fromConfig: true }] },
  { id: 'cbs', name: 'Code Box Studios', home: false, hidden: true, builtin: true, lists: ['L9'], repos: [{ id: 'cbs/site', name: 'site', lists: ['L9'], hidden: false }, { id: 'cbs/shop', name: 'shop', lists: [], hidden: true }] },
  { id: 'co-acme', name: 'Acme', home: false, hidden: false, lists: [], repos: [] },
], unplaced: [{ id: 'unplaced/x', name: 'x' }] };
test('an office JB hid is out of the campus, the picker and the ticket list, and a hidden company takes its repo offices with it', () => {
  const shown = shownOffices(SOME_HIDDEN); assert.deepEqual(shown.companies.map((c) => [c.id, c.repos.map((r) => r.id)]), [['browns', ['browns/fe']], ['co-acme', []]]); assert.equal(shown.unplaced, SOME_HIDDEN.unplaced);
  assert.equal(SOME_HIDDEN.companies[0].repos.length, 2); // the list it was made from is untouched: the dialog still shows every office
  assert.deepEqual(placeChoices(shown).map((r) => r.label), ['Browns Office', 'fe', 'Acme']);
  const rows = [{ id: 'a', offices: [{ company: 'browns', repo: 'browns/fe' }] }, { id: 'b', offices: [{ company: 'browns', repo: 'browns/sched' }] }, { id: 'c', offices: [{ company: 'cbs', repo: 'cbs/site' }] }, { id: 'd', offices: [] }];
  const side = sidebarFor({ at: 'campus' }, shown, rows, []); assert.deepEqual(side.groups.map((g) => [g.name, g.tickets.map((t) => t.id)]), [['Browns Office', ['a', 'b']], ['Other lists', ['d']]]); // a ticket of a hidden repo office stays with its company; the hidden company's tickets are out
  assert.equal(hiddenCount(SOME_HIDDEN), 2); assert.equal(hiddenCount(shown), 0); assert.equal(hiddenCount(null), 0);
  assert.equal(shownOffices(null), null); assert.equal(shownOffices(undefined), undefined); assert.deepEqual(shownOffices({}).companies, []);
});
test('the offices dialog lists every office, says which are out of sight, and offers Hide for all but the bots\' own company', () => {
  const rows = officeRows(SOME_HIDDEN);
  assert.deepEqual(rows.map((r) => [r.id, r.canHide, r.hidden, r.unseen]), [['browns', false, false, false], ['browns/fe', true, false, false], ['browns/sched', true, true, true], ['cbs', true, true, true], ['cbs/site', true, false, true], ['cbs/shop', true, true, true], ['co-acme', true, false, false], ['unplaced/x', false, false, false]]);
});

test('what the dialog says after hiding is true of the ticket list: a company takes its tickets out, a repo office leaves them with its company', () => {
  const rows = officeRows(SOME_HIDDEN); const repo = rows.find((r) => r.kind === 'repo' && r.depth === 1); const company = rows.find((r) => r.kind === 'company');
  assert.equal(repo.company, 'Browns Office'); assert.match(hiddenWords(repo), /Its tickets stay in the list of Browns Office\./); assert.doesNotMatch(hiddenWords(repo), /out of the list/);
  assert.match(hiddenWords(company), /its tickets are out of the list/); assert.match(hiddenWords(null), /out of the office picker/);
  for (const r of [repo, company]) assert.match(hiddenWords(r), /Nothing was removed, and "Show" brings it back\.$/);
});

// ---------- the role badge beside a bot's name ----------

test('every bot of the staff has a role badge, and what is no bot has none', () => {
  assert.deepEqual(['senior-1', 'junior-3', 'taqa-2', 'dev-branch', 'qa-branch', 'pr-checker', 'listener'].map((id) => roleOf(id).word), ['Senior', 'Junior', 'TA/QA', 'Dev branch', 'QA branch', 'PR checker', 'Listener']);
  assert.deepEqual(roleOf({ id: 'taqa-2', nickname: 'Kevin' }), { word: 'TA/QA', key: 'taqa' }); assert.equal(roleOf('junior-1').key, 'junior'); assert.equal(roleOf('dev-branch').key, roleOf('qa-branch').key);
  for (const none of ['ceo', 'hand-3', 'coderabbit', '', null, undefined, {}]) assert.equal(roleOf(none), null);
});
test('in plain words a nickname is followed by the role, and a name that already is the role is left alone', () => {
  assert.equal(nameWithRole({ id: 'taqa-2', nickname: 'Kevin' }), 'Kevin (TA/QA)'); assert.equal(nameWithRole('senior-1', 'JC'), 'JC (Senior)'); assert.equal(nameWithRole({ id: 'dev-branch', nickname: 'Dev' }), 'Dev (Dev branch)');
  assert.equal(nameWithRole({ id: 'senior-1', title: 'Senior Software Engineer' }), 'Senior Software Engineer'); assert.equal(nameWithRole({ id: 'listener', title: 'Ticket listener' }), 'Ticket listener');
  assert.equal(nameWithRole({ id: 'dev-branch', title: 'Senior Software Engineer' }), 'Senior Software Engineer (Dev branch)'); // its title is a Senior's; the badge says what it keeps
  assert.equal(nameWithRole('taqa-1', shortName({ id: 'taqa-1' })), 'TA/QA 1'); assert.equal(nameWithRole({ id: 'ceo' }, 'CEO JB'), 'CEO JB'); assert.equal(nameWithRole(undefined, 'a session by hand'), 'a session by hand');
  assert.equal(saysRole('Senior 1', roleOf('senior-1')), true); assert.equal(saysRole('Kevin', roleOf('taqa-2')), false); assert.equal(saysRole('x', null), false);
});
test('the badge is markup the office made: a nickname with markup in it stays text beside it', async () => {
  const { roleBadgeHtml } = await import('../office/js/badge.js');
  assert.equal(roleBadgeHtml('taqa-2'), '<span class="rb taqa">TA/QA</span>'); assert.equal(roleBadgeHtml({ id: 'junior-1' }), '<span class="rb junior">Junior</span>'); assert.equal(roleBadgeHtml('ceo'), ''); assert.equal(roleBadgeHtml(null), '');
  const { worksHtml } = await import('../office/js/tickets.js');
  const state = { queue: [], staff: [{ id: 'senior-1', role: 'senior', team: 1, nickname: '<i>X</i>', ticketId: 't1', status: 'working', step: 'plan' }], tickets: { t1: { id: 't1', code: 'DM-1', title: 'T', stage: 'steps', step: 'plan', team: 1, turn: { bot: 'senior-1', step: 'plan' } } } };
  const html = worksHtml(state, { at: 'campus' }, null); assert.match(html, /&lt;i&gt;X&lt;\/i&gt;<span class="rb senior">Senior<\/span> · plan/); assert.doesNotMatch(html, /<i>X<\/i>/);
});

test('work the bots could not agree on is answered in words, and a failed step takes words with its new try', () => {
  const dead = answerWays({ kind: 'deadlock', blocking: true, choices: ['Try again', 'Drop it'] });
  assert.match(dead.help, /go to the Senior/); assert.match(dead.box.placeholder, /Say how to go on/);
  assert.deepEqual(dead.buttons.map((b) => [b.label, b.choice ?? null, Boolean(b.send), Boolean(b.pri)]), [['Send my decision', null, true, true], ['Three more rounds', 'Try again', false, false], ['Drop the ticket', 'Drop it', false, false]]);
  assert.match(dead.buttons[1].title, /three more rounds on the same points/); assert.equal(dead.buttons[1].withText, true);
  const failed = answerWays({ kind: 'failed', blocking: true, choices: ['Try again', 'Drop it'] });
  assert.match(failed.box.placeholder, /^Optional/); assert.deepEqual(failed.buttons.map((b) => [b.label, b.choice, Boolean(b.withText), Boolean(b.enter)]), [['Try again', 'Try again', true, true], ['Drop the ticket', 'Drop it', false, false]]);
  // a failed item that can only be dropped, and every other choice, stay buttons as the company named them
  assert.deepEqual(answerWays({ kind: 'failed', blocking: true, choices: ['Drop it'] }), { help: '', box: null, buttons: [{ label: 'Drop it', choice: 'Drop it', pri: true }] });
  assert.deepEqual(answerWays({ kind: 'status', blocking: true, choices: ['Try again', 'I moved it myself', 'Drop it'] }).buttons.map((b) => b.label), ['Try again', 'I moved it myself', 'Drop it']);
  const ask = answerWays({ kind: 'question', blocking: true, choices: null }); assert.match(ask.box.placeholder, /^Your answer\. Enter sends/); assert.deepEqual(ask.buttons, [{ label: 'Send answer', send: true, pri: true }]);
  assert.deepEqual(answerWays({ kind: 'note', blocking: false }), { help: '', box: null, buttons: [{ label: 'OK, seen', seen: true }] }); assert.deepEqual(answerWays(null).buttons, [{ label: 'OK, seen', seen: true }]);
});

test('a card says what is wanted, what each answer does, and which one is recommended', () => {
  const opts = [{ label: 'Finish', means: 'It moves on.' }, { label: 'Check again', means: 'One more run.' }, { label: 'Drop it', means: 'The bots stop.' }];
  const card = (ask, more = {}) => ({ kind: 'pictures', blocking: true, choices: opts.map((o) => o.label), ask: { type: 'approve', need: 'OK?', why: 'One thing is missing.', options: opts, recommended: 'Finish', because: 'it is done.', box: 'note', ...ask }, ...more });
  const a = answerWays(card()); assert.equal(a.word, 'Approve'); assert.equal(a.why, 'One thing is missing.');
  assert.deepEqual(a.options.map((o) => [o.label, o.choice, o.recommended, o.because, o.withText, Boolean(o.enter)]), [['Finish', 'Finish', true, 'it is done.', true, false], ['Check again', 'Check again', false, '', true, false]]);
  assert.deepEqual(a.buttons.map((b) => [b.label, b.choice]), [['Drop the ticket', 'Drop it']], 'dropping stands apart'); assert.match(a.box.placeholder, /goes with the button/);
  // a failed step: Enter takes the recommended new try
  const f = answerWays(card({ type: 'choose' }, { kind: 'failed' })); assert.equal(f.word, 'Choose'); assert.equal(f.options[0].enter, true); assert.match(f.box.placeholder, /Enter tries again/);
  // a question with options takes his own words too, and one without options only them
  const q = answerWays(card({ type: 'choose', box: 'answer', options: opts.slice(0, 2) }, { kind: 'question' })); assert.deepEqual(q.buttons, [{ label: 'Send my own words', send: true }]); assert.equal(kindOf(card()), 'approve');
  const plain = { kind: 'question', blocking: true, choices: null, ask: { type: 'answer', need: 'Which name?', why: '', options: [], recommended: null, because: '', box: 'answer' } };
  assert.deepEqual(answerWays(plain).buttons, [{ label: 'Send answer', send: true, pri: true }]); assert.equal(answerWays(plain).word, 'Answer'); assert.equal(kindOf(plain), 'ask');
  assert.equal(kindOf({ ...plain, blocking: false }), 'note'); assert.equal(answerWays({ ...plain, blocking: false }).word, undefined);
});

test('what a bot said on another ticket is not shown for this one', () => {
  const data = { events: [{ kind: 'say', text: 'about one', ticket: 't1', at: 1 }, { kind: 'say', text: 'about two', ticket: 't2', at: 2 }], feed: { ticket: 't2', say: 'the feed of two', endedAt: 3 } };
  assert.equal(lastSaid(data, 't1').text, 'about one'); assert.equal(lastSaid(data, 't2').text, 'about two'); assert.equal(lastSaid(data, 't3'), null); assert.equal(lastSaid({ events: [], feed: data.feed }, 't1'), null); assert.equal(lastSaid({ events: [], feed: data.feed }, 't2').text, 'the feed of two');
});

test('JB stays at his desk while the item that brought him there waits', async () => {
  const { deskHolds } = await import('../office/js/follow.js'); const door = [{ id: 'd1', answer: null }, { id: 'd2', answer: { text: 'x' } }];
  assert.equal(deskHolds('ceo', 'd1', door), true); assert.equal(deskHolds('ceo', 'd2', door), false); assert.equal(deskHolds('ceo', 'gone', door), false); assert.equal(deskHolds('taqa-1', 'd1', door), false); assert.equal(deskHolds('ceo', null, door), false); assert.equal(deskHolds('ceo', 'd1', null), false);
});

test('the details of an item are the last words of the bots it concerns', () => {
  assert.deepEqual(lastSaid({ events: [{ kind: 'say', text: 'first', at: 1 }, { kind: 'act', tool: 'Read', at: 2 }, { kind: 'say', text: ' the verdict ', at: 3 }, { kind: 'think', text: 'x', at: 4 }] }), { text: 'the verdict', at: 3 });
  assert.deepEqual(lastSaid({ events: [], feed: { say: 'from the feed', endedAt: 9 } }), { text: 'from the feed', at: 9 }); assert.equal(lastSaid({ events: [{ kind: 'say', text: '  ' }], feed: { say: '' } }), null); assert.equal(lastSaid(null), null);
  const state = { staff: [{ id: 'senior-1', team: 1 }, { id: 'junior-1', team: 1 }, { id: 'taqa-1', team: 1 }, { id: 'senior-2', team: 2 }], tickets: { t1: { team: 1 }, t2: { team: null } } };
  assert.deepEqual(sidesOf({ kind: 'deadlock', bot: 'taqa-1', ticket: 't1' }, state).map((b) => b.id), ['taqa-1', 'senior-1']); // both sides of what was not agreed
  assert.deepEqual(sidesOf({ kind: 'question', bot: 'senior-1', ticket: 't1' }, state).map((b) => b.id), ['senior-1']);
  assert.deepEqual(sidesOf({ kind: 'deadlock', bot: 'senior-1', ticket: 't1' }, state).map((b) => b.id), ['senior-1']); assert.deepEqual(sidesOf({ kind: 'deadlock', bot: 'taqa-1', ticket: 't2' }, state).map((b) => b.id), ['taqa-1']);
  assert.deepEqual(sidesOf({ kind: 'held', bot: null, ticket: 't1' }, state), []); assert.deepEqual(sidesOf(null, null), []);
});

// ---------- a finished ticket on its way into development ----------

test('a finished ticket says where it stands, in the list and in words', () => {
  const at = new Date(2026, 11, 29, 14, 20).getTime(); const t = (land, more) => ({ stage: 'built', land, ...more }); const of = (land, more, o) => landWords(t(land, more), o);
  const end = of({ state: 'end', why: 'GitHub could not be read', nextAt: at }); assert.deepEqual([end.short, end.card], ['finishing', null]); assert.match(end.line, /development still has it\. GitHub could not be read\. Tried again at 14:20\./);
  assert.equal(landWords({ stage: 'built' }), null); assert.equal(landWords({ stage: 'steps', land: { state: 'ask' } }), null); assert.equal(landWords(null), null); assert.equal(of({ state: 'away' }), null);
  assert.deepEqual(of({ state: 'ask', card: 'd1' }), { short: 'for your review', tone: 'red', line: 'It waits for your review.', card: 'd1' });
  assert.equal(of({ state: 'go' }).line, 'Merging into development.'); assert.equal(of({ state: 'go', why: 'GitHub could not be reached: no network', nextAt: at }).line, 'Merging into development. GitHub could not be reached: no network. Tried again at 14:20.');
  assert.match(of({ state: 'go' }, {}, { paused: true }).line, /paused/); assert.equal(of({ state: 'go', sending: true }, {}, { paused: true }).line, 'Merging into development.', 'what is on its way is not held back'); assert.match(of({ state: 'look', why: 'x', nextAt: null }).line, /ready for your review\. x\.$/);
  assert.equal(of({ state: 'done' }, { merged: { at, by: 'company' } }).line, 'In development since 14:20, merged by the company.'); assert.match(of({ state: 'done' }, { merged: { at, by: 'hand' } }).line, /by hand/); assert.match(of({ state: 'mine' }).line, /yourself/);
  assert.deepEqual(companyWords(t({ state: 'ask' })), ['for your review', 'var(--red)']); assert.deepEqual(companyWords({ stage: 'built' }), ['built', 'var(--green)']); assert.deepEqual(companyWords(t({ state: 'ask' }, { waiting: { door: 'd' } }))[0], 'waits for you');
});
test('a card with "Send it back" takes JB\'s words for that alone', () => {
  const d = (more) => ({ kind: 'review', blocking: true, choices: ['Merge', 'Send it back'], ask: { v: 3, type: 'approve', need: 'OK?', why: 'One. Two.', lines: ['One.', 'Two.'], recommended: 'Merge', because: 'it is clean', box: 'note', options: [{ label: 'Merge', means: 'm' }, { label: 'Send it back', means: 'b', words: true }], ...more } });
  const w = answerWays(d()); assert.deepEqual(w.lines, ['One.', 'Two.']); assert.equal(w.why, ''); assert.equal(w.files, undefined); assert.match(w.box.placeholder, /^For "Send it back"/);
  assert.deepEqual(w.options.map((o) => [o.label, o.withText, o.words ?? false, o.alone ?? null, o.enter ?? false]), [['Merge', false, false, 'Send it back', false], ['Send it back', true, true, null, true]]);
  assert.deepEqual(answerWays(d({ files: ['a.ts', 7] })).files, ['a.ts']); assert.equal(answerWays(d({ box: null })).box, null); assert.equal(answerWays(d({ lines: undefined })).why, 'One. Two.');
});
test('a git difference as lines', () => {
  const text = 'diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -3,3 +3,4 @@ function a() {\n same\n---- a dash line\n+++ a plus line\n+new\n last\n\\ No newline at end of file\n@@ -20 +21 @@\n-old\n+new\n';
  assert.deepEqual(diffLines(text).map((l) => [l.kind, l.n, l.text]), [['at', null, 'function a() {'], ['same', 3, 'same'], ['del', 4, '--- a dash line'], ['add', 4, '++ a plus line'], ['add', 5, 'new'], ['same', 6, 'last'], ['note', null, 'No newline at end of file'], ['at', null, 'line 21'], ['del', 20, 'old'], ['add', 21, 'new']]);
  assert.deepEqual(diffLines('diff --git a/x b/y\nsimilarity index 90%\nrename from x\nrename to y\n').map((l) => l.text), ['rename from x', 'rename to y']); assert.deepEqual(diffLines(''), []); assert.deepEqual(diffLines(null), []);
  assert.equal(pictureWords('desktop-dark_2.png'), 'desktop, dark, 2');
});

test('a ticket that changes its office changes what the list is read again for', () => {
  const a = { t1: { id: 't1', repo: 'x', stage: 'steps' }, t2: { id: 't2', repo: 'y', stage: 'queued' } }; const was = placesOf(a); assert.equal(placesOf({ t2: { ...a.t2, stage: 'steps' }, t1: a.t1 }), was, 'only its place counts');
  assert.notEqual(placesOf({ ...a, t1: { ...a.t1, repo: 'y' } }), was); assert.notEqual(placesOf({ t1: a.t1 }), was); assert.notEqual(placesOf({ ...a, t2: { ...a.t2, stage: 'dropped' } }), was); assert.equal(placesOf(null), '');
});
test('the three teams all have a ticket: which ones, unless the ticket has a team of its own', () => {
  const st = { a: { id: 'a', code: 'OE-1', team: 1, kept: 1 }, b: { id: 'b', code: 'OE-2', team: null, kept: 2, stage: 'built' }, c: { id: 'c', code: 'OE-3', team: null, kept: null, stage: 'built' } };
  assert.equal(teamsTaken(st, 'n'), null); st.d = { id: 'd', code: 'OE-4', team: 3, kept: 3 }; assert.deepEqual(teamsTaken(st, 'n'), ['OE-1', 'OE-2', 'OE-4']); assert.equal(teamsTaken(st, 'b'), null); assert.deepEqual(teamsTaken(st, 'c'), ['OE-1', 'OE-2', 'OE-4']); assert.equal(teamsTaken(undefined, 'n'), null);
});
test('a ticket in development says that its bots stay until it is ready for qa', () => {
  const t = { stage: 'built', land: { state: 'done' }, merged: { at: 0, by: 'company' }, kept: 1 }; assert.match(landWords(t).line, /Its bots stay on it, and take no other ticket, until ClickUp shows it as ready for qa\.$/); assert.ok(!landWords({ ...t, kept: null }).line.includes('stay'));
});

test('a card with two ways that take words gives each its own, and says so', () => {
  const o = (label, more = {}) => ({ label, means: 'm', ...more }); const card = (options, kind = 'solved') => ({ blocking: true, kind, choices: options.map((x) => x.label), ask: { v: 3, type: 'approve', need: 'OK to merge this?', why: '', files: ['a.ts'], options, recommended: 'Merge', because: 'b', box: 'note' } });
  const w = answerWays(card([o('Merge'), o('Solve it differently', { words: true }), o('Send it back', { words: true }), o('I merge it myself')]), { asks: true });
  assert.deepEqual(w.options.map((x) => [x.label, x.words ?? null, x.withText, x.alone ?? null]), [['Merge', null, false, 'Solve it differently" or "Send it back'], ['Solve it differently', true, true, null], ['Send it back', true, true, null], ['I merge it myself', null, false, 'Solve it differently" or "Send it back']]);
  assert.match(w.box.placeholder, /^For "Solve it differently": /); assert.match(wordsFor(w.options[2]), /^For "Send it back": /); assert.equal(w.files, undefined, 'its papers name each file, with how it was solved'); assert.equal(w.ask.own, true, 'and a box of its own to ask in');
  const again = answerWays(card([o('Try again', { words: 'may' }), o('I merge it myself')], 'conflict')); assert.equal(again.options[0].words, 'may'); assert.match(again.box.placeholder, /^Optional/); assert.equal(again.filesTitle, 'Files in conflict');
});
test('a ticket whose conflicts are being solved says how many, who does it, and why it waits', () => {
  const at = new Date(2026, 11, 29, 14, 20).getTime(); const of = (land) => landWords({ stage: 'built', land: { state: 'solve', ...land } });
  const l = of({ solve: { files: 5, checking: false } }); assert.deepEqual([l.short, l.tone, l.card], ['solving 5 conflicts', 'green', null]); assert.match(l.line, /The Development Claude solves its 5 conflicts with development\. You are asked before anything is merged\./);
  assert.equal(of({ solve: { files: 1 } }).short, 'solving 1 conflict'); assert.equal(of({ solve: { files: 1, checking: true } }).short, 'checking the merge');
  assert.match(of({ solve: { files: 2 }, why: 'the Development Claude is busy with something else', nextAt: at }).line, /It waits: the Development Claude is busy with something else\. Tried again at 14:20\./i);
});
test('a merge that waits for room on the disk says so, with the command beside the words', () => {
  const l = landWords({ stage: 'built', land: { state: 'ask', card: 'd1', full: true } }); assert.deepEqual([l.short, l.card], ['waits for disk room', 'd1']); assert.match(l.line, /starts by itself/);
  const w = answerWays({ kind: 'conflict', blocking: true, choices: ['Try again'], ask: { v: 3, type: 'room', need: 'x', lines: ['y'], run: 'sudo x', first: 'Delete.', options: [{ label: 'Try again', means: 'z' }], box: 'note' } }); assert.deepEqual([w.word, w.run, w.first], ['Make room', 'sudo x', 'Delete.']); assert.equal(answerWays({ kind: 'conflict', blocking: true, choices: ['A'], ask: { v: 3, type: 'choose', need: 'x', options: [] } }).run, undefined);
});

test('a merged ticket on its way to QA: which step it is at, what waits for JB, and what came of it', () => {
  const at = new Date(2026, 11, 30, 14, 20).getTime(); const t = (qa, more) => ({ id: 'b', stage: 'built', land: { state: 'done' }, merged: { at, by: 'company' }, kept: 1, qa: { state: 'read', why: null, nextAt: null, card: null, sending: null, writes: false, pr: null, posted: [], moved: [], left: [], unseen: false, ...qa }, ...more }); const of = (qa, o) => qaWords(t(qa), o);
  assert.equal(of({ state: 'write', writes: true }).line, 'Its Senior writes the pull request and the QA brief.'); assert.equal(of({ state: 'write', writes: true }).tone, 'green'); assert.match(of({ state: 'write', why: 'its Senior is busy with something else', nextAt: at }).line, /next\. its Senior is busy with something else\. Tried again at 14:20\.$/);
  assert.equal(of({ state: 'open' }).line, 'Opening the pull request.'); assert.equal(of({ state: 'post' }).line, 'Posting the QA brief.'); assert.equal(of({ state: 'move' }).line, 'Moving it to ready for qa.'); assert.match(of({ state: 'post' }, { paused: true }).line, /it is paused now\.$/); assert.ok(!/paused/.test(of({ state: 'post', sending: 'brief' }, { paused: true }).line)); assert.ok(!/paused/.test(of({ state: 'done' }, { paused: true }).line));
  const end = of({ state: 'done', pr: { number: 7, url: 'https://github.com/a/b/pull/7' }, posted: [{ id: 'a', name: 'One' }], moved: [{ id: 'a', name: 'One' }, { id: 'b', name: 'Two' }], left: [{ id: 'c', name: 'Three', status: 'backlog', why: 'it is not assigned to JB' }, { id: 'e', name: 'Five', status: 'backlog', why: 'ClickUp did not give it back' }, { id: 'd', name: 'Four', status: 'backlog', why: 'it is not assigned to JB' }], unseen: true });
  assert.deepEqual([end.short, end.tone, end.pr.number, end.card], ['with QA', 'green', 7, null]); assert.deepEqual(end.notes.slice(0, 4), ['The QA brief is on "One".', 'Set to ready for qa: "One", the ticket.', 'Left as they are: "Three", "Four". Not assigned to you.', 'Left as it is: "Five". ClickUp did not give it back.']); assert.match(end.notes[4], /no link to the screenshots/);
  assert.deepEqual([of({ state: 'ask', card: 'd1' }).short, of({ state: 'ask', card: 'd1' }).card, of({ state: 'done', card: 'd2' }).card], ['asks you', 'd1', 'd2']); assert.match(of({ state: 'mine' }).line, /sends nothing more/);
  assert.equal(qaWords({ stage: 'built', land: { state: 'done' } }), null); assert.equal(qaWords({ stage: 'queued', land: { state: 'done' }, qa: { state: 'read' } }), null); const l = landWords(t({ state: 'ask', card: 'd1' })); assert.deepEqual([l.short, l.tone, l.card, l.qa.line], ['asks you', 'red', 'd1', 'It waits for your answer before it goes to QA.']); assert.match(l.line, /^In development since 14:20/); assert.equal(landWords({ stage: 'built', land: { state: 'done' }, kept: null }).qa, null);
});

test('the head of a ticket shows the newer status: what was read of the ticket, or what the list says since', () => {
  const d = { status: 'dev review', statusColor: '#123456' }; const of = (row, listAt, readAt = 100) => statusNow(d, readAt, row, listAt);
  assert.deepEqual(of({ status: 'ready for qa' }, 200), { status: 'ready for qa', color: null }); // the colour belongs to the other status
  assert.deepEqual(of({ status: 'ready for qa', at: 150 }, 50), { status: 'ready for qa', color: null }); // the company moved it since
  assert.deepEqual(of({ status: 'in progress' }, 50), { status: 'dev review', color: '#123456' });
  assert.deepEqual(of({ status: 'Dev Review' }, 200), { status: 'dev review', color: '#123456' });
  assert.deepEqual(of(null, 200), { status: 'dev review', color: '#123456' });
  assert.deepEqual(statusNow(null, null, { status: 'in progress' }, 200), { status: 'in progress', color: null });
});
