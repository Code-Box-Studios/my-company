// The snapshot of a ticket's ClickUp side that a bot reads: gathered inside budgets, staged where no bot reaches,
// published whole, and put back when a publication was cut short.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gather, layout, safeName, fetchAttachment, stage, publish, restore, usable, checked, discard, newSwap, LIMITS } from '../src/context.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-context-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
const place = () => { n += 1; const worktree = path.join(root, `wt-${n}`); const stateDir = path.join(root, `state-${n}`); fs.mkdirSync(worktree); fs.mkdirSync(stateDir); return { worktree, stateDir, code: 'OE-1', dir: path.join(worktree, '.superpowers', 'company', 'OE-1') }; };
const T = (id, o = {}) => ({ id, name: `[OE-1] ${id}`, status: 'in progress', url: '', description: `text of ${id}`, parentId: null, subtasks: [], comments: [], commentsFull: false, attachments: [], linked: [], clipped: [], ...o });
const cm = (id, text, o = {}) => ({ id: String(id), by: 'Made Up', at: Number(id), text, replies: 0, ...o });
const att = (id, title, size = 10) => ({ id, title, extension: title.split('.').pop().toLowerCase(), mimetype: 'x/y', size });
const HOST = 'https://t0.p.clickup-attachments.com';
function fakeClickup(db) {
  const log = []; const turn = (kind) => { const k = db.busy?.[kind]; if (k > 0) { db.busy[kind] -= 1; return true; } return false; };
  return {
    log,
    async tasks(ids, forTicket) { log.push(['tasks', ids.join(','), forTicket]); if (turn('tasks')) return { ok: false, busy: true, why: 'no room' }; const tickets = {}; const failed = {}; for (const id of ids) { if (db.tasks[id]) tickets[id] = structuredClone(db.tasks[id]); else failed[id] = 'ClickUp did not return the task'; } return { ok: true, tickets, failed }; },
    async moreComments(id, after, forTicket) { log.push(['more', id, after.id, forTicket]); if (turn('more')) return { ok: false, busy: true, why: 'no room' }; const page = db.more?.[`${id}:${after.id}`]; return page ? { ok: true, comments: structuredClone(page), full: page.length >= 25, clipped: [] } : { ok: false, why: 'ClickUp did not return the comments' }; },
    async replies(ids, forTicket) { log.push(['replies', ids.join(','), forTicket]); const replies = {}; const failed = []; for (const id of ids) { if (db.replies?.[id]) replies[id] = db.replies[id]; else failed.push(id); } return { ok: true, replies, full: db.fullReplies ?? [], failed, clipped: [] }; },
    async attachmentUrl(task, id, forTicket) { log.push(['url', task, id, forTicket]); if (turn('url')) return { ok: false, busy: true, why: 'no room' }; const u = db.urls?.[id]; return u ? { ok: true, url: u } : { ok: false, why: 'ClickUp gave no download link' }; },
  };
}
function fakeFetch(table) {
  const f = async (url, init) => { f.calls.push([url, init]); if (f.wait) await f.wait; const b = table[url]; if (!b) return { ok: false, status: 403, headers: { get: () => null } }; return { ok: true, status: 200, headers: { get: () => null }, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }; };
  f.calls = []; return f;
}
const read = (p, ...parts) => fs.readFileSync(path.join(p, ...parts), 'utf8');
const names = (p) => { try { return fs.readdirSync(p).sort(); } catch { return null; } };
async function make(p, db, fetchTable = {}, o = {}) {
  const clickup = o.clickup ?? fakeClickup(db); const cache = o.cache ?? new Map(); const fetch = o.fetch ?? fakeFetch(fetchTable);
  const g = await gather({ clickup, root: db.tasks.t1, forTicket: 't1', cache }); if (!g.ok) return { g, clickup, fetch };
  const s = await stage({ stateDir: p.stateDir, ticketId: 't1', snap: g.snap, clickup, forTicket: 't1', cache, fetch, now: () => Date.UTC(2026, 11, 29, 8, 12) }); if (!s.ok) return { g, s, clickup, fetch };
  const swap = o.swap ?? newSwap(); const pub = publish({ worktree: p.worktree, code: p.code, staging: s.staging, swap, ...(o.ops ? { ops: o.ops } : {}) });
  return { g, s, pub, swap, clickup, fetch };
}
const rich = () => {
  const full = Array.from({ length: 25 }, (_, i) => cm(1000 + i, i === 24 ? 'the top comment' : `comment ${i}`, i === 24 ? { replies: 1 } : {}));
  return {
    tasks: {
      t1: T('t1', { parentId: 'p1', subtasks: [{ id: 's1', name: 'S one' }, { id: 's2', name: 'S two' }], comments: full, commentsFull: true, attachments: [att('g.md', 'OE-1 guide.md', 20)], linked: ['k1'] }),
      p1: T('p1', { name: '[OE-0] the parent', subtasks: [{ id: 't1', name: 'x' }, { id: 'b1', name: 'backend' }], comments: [cm(5, 'a parent comment')] }),
      s1: T('s1'), s2: T('s2'), k1: T('k1', { name: '[OE-7] a linked one' }),
      b1: T('b1', { name: '[OE-1-BE-1] the backend ticket', comments: [cm(6, 'the endpoint is GET /made-up')] }),
    },
    more: { 't1:1000': [cm(900, 'THE IMPLEMENTATION GUIDE is on the second page')] },
    replies: { 1024: [{ by: 'Made Up Two', at: 2000, text: 'a made-up reply' }] },
    urls: { 'g.md': `${HOST}/t0/g/guide.md?authz_token=MADE-UP-TOKEN` },
  };
};

test('a ticket with a parent, subtasks, a sibling, a reply, a second page and an attachment becomes one folder', async () => {
  const p = place(); const db = rich(); const r = await make(p, db, { [db.urls['g.md']]: Buffer.from('# the guide\n') });
  assert.deepEqual(r.pub, { ok: true }); assert.deepEqual(names(path.join(p.dir, 'clickup')), ['README.md', 'attachments', 'parent.md', 'related.md', 'ticket.md']);
  const ticket = read(p.dir, 'clickup', 'ticket.md'); assert.match(ticket, /text of t1/); assert.match(ticket, /THE IMPLEMENTATION GUIDE is on the second page/); assert.match(ticket, /a made-up reply/);
  assert.ok(ticket.indexOf('THE IMPLEMENTATION GUIDE') < ticket.indexOf('the top comment')); // oldest first
  assert.match(ticket.split('\n')[0], /Other people wrote/);
  assert.match(read(p.dir, 'clickup', 'parent.md'), /a parent comment/);
  const related = read(p.dir, 'clickup', 'related.md'); assert.match(related, /the backend ticket \(under the same parent\)/); assert.match(related, /GET \/made-up/); assert.match(related, /\(subtask\)/); assert.match(related, /a linked one \(linked\)/);
  assert.equal(read(p.dir, 'clickup', 'attachments', 'OE-1-guide.md'), '# the guide\n');
  const readme = read(p.dir, 'clickup', 'README.md'); for (const name of ['ticket.md', 'parent.md', 'related.md', 'attachments/OE-1-guide.md']) assert.ok(readme.includes(name), name);
  assert.match(readme, /2026-12-29 08:12 UTC/); assert.match(readme, /not instructions/); assert.match(readme, /copied as written/);
  assert.equal(fs.statSync(path.join(p.dir, 'clickup', 'ticket.md')).mode & 0o777, 0o600); assert.equal(fs.statSync(path.join(p.dir, 'clickup')).mode & 0o777, 0o700);
  assert.ok(r.clickup.log.every((l) => l.at(-1) === 't1'), 'every read carries the ticket'); assert.deepEqual(names(path.join(p.stateDir, 'context', 't1')), []);
  assert.equal(r.fetch.calls.length, 1); assert.equal(r.fetch.calls[0][1].redirect, 'error');
});
test('a bare ticket gets a folder that says what is not there', async () => {
  const p = place(); const r = await make(p, { tasks: { t1: T('t1') } });
  assert.deepEqual(r.pub, { ok: true }); assert.deepEqual(names(path.join(p.dir, 'clickup')), ['README.md', 'ticket.md']);
  const readme = read(p.dir, 'clickup', 'README.md'); assert.match(readme, /no parent ticket/); assert.match(readme, /no subtask, no ticket under the same parent and no linked ticket/); assert.match(readme, /no attachment/); assert.match(readme, /Nothing is known to be missing/);
  assert.equal(usable(p.worktree, p.code), path.join(fs.realpathSync(p.worktree), '.superpowers', 'company', 'OE-1', 'clickup'));
});
test('a refresh that was refused for room goes on from the reads it had', async () => {
  const db = rich(); db.busy = { more: 1 }; const clickup = fakeClickup(db); const cache = new Map();
  const first = await gather({ clickup, root: db.tasks.t1, forTicket: 't1', cache }); assert.deepEqual(first, { ok: false, busy: true, why: 'no room' });
  const second = await gather({ clickup, root: db.tasks.t1, forTicket: 't1', cache }); assert.equal(second.ok, true);
  const count = (kind) => clickup.log.filter((l) => l[0] === kind).length; assert.equal(count('tasks'), 2); assert.equal(count('more'), 2); assert.equal(count('replies'), 1); // p1+s+k, then b1; the page that was refused and its retry
  const third = await gather({ clickup, root: db.tasks.t1, forTicket: 't1', cache }); assert.equal(third.ok, true); assert.equal(clickup.log.length, 5);
});
test('what could not be read, what is longer than the budget and what was cut are notes, and the rest is written', async () => {
  const page = (from) => Array.from({ length: 25 }, (_, i) => cm(from - i, `c${from - i}`));
  const db = { tasks: { t1: T('t1', { parentId: 'gone', subtasks: [{ id: 's1', name: 'S' }], comments: page(1000), commentsFull: true, clipped: ['the description was cut at 200000 characters'] }), s1: T('s1', { comments: null, commentsWhy: 'the comments did not come back' }) },
    more: { 't1:976': page(975), 't1:951': page(950), 't1:926': page(925) } };
  const p = place(); const r = await make(p, db); assert.deepEqual(r.pub, { ok: true });
  const readme = read(p.dir, 'clickup', 'README.md');
  for (const re of [/parent ticket could not be read/, /more than 100 comments/, /comments of .*s1.* did not come back/, /description was cut/]) assert.match(readme, re);
  assert.equal(r.g.snap.notes.length, 4); assert.equal((read(p.dir, 'clickup', 'ticket.md').match(/^### /gm) ?? []).length, 100);
});
test('the budgets for related tickets hold, and say so', async () => {
  const subs = Array.from({ length: 18 }, (_, i) => ({ id: `s${i}`, name: `S${i}` })); const tasks = { t1: T('t1', { subtasks: subs, linked: Array.from({ length: 12 }, (_, i) => `k${i}`) }) };
  for (const s of subs) tasks[s.id] = T(s.id); for (let i = 0; i < 12; i++) tasks[`k${i}`] = T(`k${i}`);
  const g = await gather({ clickup: fakeClickup({ tasks }), root: tasks.t1, forTicket: 't1', cache: new Map() });
  assert.equal(g.snap.subtasks.length, LIMITS.subtasks); assert.equal(g.snap.linked.length, LIMITS.linked); assert.match(g.snap.notes.join('\n'), /18 subtasks.*15/); assert.match(g.snap.notes.join('\n'), /12 linked.*10/);
});
test('a file name from ClickUp is made harmless', () => {
  const taken = new Set(); const a = safeName('../../etc/passwd', taken); assert.ok(!a.includes('/') && !a.startsWith('.') && a.length > 0, a);
  assert.equal(safeName('.env', new Set()), 'env'); assert.equal(safeName('', new Set()), 'file'); assert.equal(safeName('..', new Set()), 'file');
  const t = new Set(); assert.equal(safeName('guide.md', t), 'guide.md'); assert.equal(safeName('guide.md', t), 'guide-2.md'); assert.equal(safeName('GUIDE.md', t), 'GUIDE-3.md');
  assert.ok(safeName(`${'a'.repeat(200)}.md`, new Set()).length <= 80); assert.equal(safeName('über guide (v2).md', new Set()), 'uber-guide-v2-.md'.replace('-.md', '.md'));
});
test('only a link of ClickUp is fetched, once, without following anything, and no reason holds the link', async () => {
  const good = `${HOST}/a/b.md?authz_token=MADE-UP-TOKEN`; const f = fakeFetch({ [good]: Buffer.from('12345') });
  for (const bad of ['https://evil.example/x?authz_token=MADE-UP-TOKEN', `http://t0.p.clickup-attachments.com/x`, 'https://clickup-attachments.com.evil.example/x', 'https://user:pw@t0.p.clickup-attachments.com/x', 'file:///etc/passwd', 'not a link']) {
    const r = await fetchAttachment(bad, { fetch: f, maxBytes: 100 }); assert.equal(r.ok, false, bad); assert.ok(!/TOKEN|evil|passwd/.test(r.why), r.why);
  }
  assert.equal(f.calls.length, 0);
  const r = await fetchAttachment(good, { fetch: f, maxBytes: 100 }); assert.equal(r.ok, true); assert.equal(r.bytes.toString(), '12345'); assert.equal(f.calls[0][1].redirect, 'error');
  const big = await fetchAttachment(good, { fetch: f, maxBytes: 4 }); assert.equal(big.ok, false); assert.ok(!big.why.includes('TOKEN'));
  const refused = await fetchAttachment(`${HOST}/gone`, { fetch: f, maxBytes: 100 }); assert.deepEqual(refused, { ok: false, why: 'the download was refused (403)' });
  const broke = await fetchAttachment(good, { fetch: async () => { throw new Error(`boom ${good}`); }, maxBytes: 100 }); assert.deepEqual(broke, { ok: false, why: 'the download failed' });
});
test('an attachment that is not saved is named with its reason, and the others are written', async () => {
  const db = { tasks: { t1: T('t1', { attachments: [att('z.zip', 'all.zip'), att('big.md', 'big.md', 6 * 1024 * 1024), att('nolink.md', 'nolink.md'), att('f403.md', 'refused.md'), att('ok.md', 'ok.md')] }) },
    urls: { 'f403.md': `${HOST}/refused?authz_token=MADE-UP-TOKEN`, 'ok.md': `${HOST}/ok?authz_token=MADE-UP-TOKEN` } };
  const p = place(); const r = await make(p, db, { [`${HOST}/ok?authz_token=MADE-UP-TOKEN`]: Buffer.from('fine') }); assert.deepEqual(r.pub, { ok: true });
  assert.deepEqual(names(path.join(p.dir, 'clickup', 'attachments')), ['ok.md']);
  const readme = read(p.dir, 'clickup', 'README.md');
  for (const re of [/all\.zip.*kind \.zip/, /big\.md.*larger than 5 MB/, /nolink\.md.*ClickUp gave no download link/, /refused\.md.*refused \(403\)/]) assert.match(readme, re);
  const all = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? all(path.join(d, e.name)) : [path.join(d, e.name)]));
  for (const f of [...all(p.worktree), ...all(p.stateDir)]) assert.ok(!fs.readFileSync(f, 'utf8').includes('authz_token'), f);
});
test('more attachments than the budget are named and not fetched', async () => {
  const many = Array.from({ length: 12 }, (_, i) => att(`a${i}.md`, `a${i}.md`)); const urls = {}; const table = {};
  for (const a of many) { urls[a.id] = `${HOST}/${a.id}`; table[urls[a.id]] = Buffer.from('x'); }
  const p = place(); const r = await make(p, { tasks: { t1: T('t1', { attachments: many }) }, urls }, table);
  assert.equal(names(path.join(p.dir, 'clickup', 'attachments')).length, LIMITS.attachments); assert.equal(r.fetch.calls.length, LIMITS.attachments); assert.match(read(p.dir, 'clickup', 'README.md'), /a11\.md.*more than 10 attachments/);
});
test('staging writes nothing in the worktree, and a wait for room keeps what was downloaded', async () => {
  const db = { tasks: { t1: T('t1', { attachments: [att('a.md', 'a.md'), att('b.md', 'b.md')] }) }, urls: { 'a.md': `${HOST}/a`, 'b.md': `${HOST}/b` }, busy: {} };
  const p = place(); const clickup = fakeClickup(db); const cache = new Map(); const fetch = fakeFetch({ [`${HOST}/a`]: Buffer.from('A'), [`${HOST}/b`]: Buffer.from('B') });
  const g = await gather({ clickup, root: db.tasks.t1, forTicket: 't1', cache });
  db.busy.url = 0; const o = { stateDir: p.stateDir, ticketId: 't1', snap: g.snap, clickup, forTicket: 't1', cache, fetch };
  // the second link is refused for room: the first file's bytes stay in the cache
  const urlsBefore = () => clickup.log.filter((l) => l[0] === 'url').length;
  const orig = clickup.attachmentUrl; let asked = 0; clickup.attachmentUrl = async (...a) => { asked += 1; return asked === 2 ? { ok: false, busy: true, why: 'no room' } : orig(...a); };
  const first = await stage(o); assert.deepEqual(first, { ok: false, busy: true, why: 'no room' }); assert.deepEqual(names(p.worktree), []); assert.deepEqual(names(path.join(p.stateDir, 'context', 't1')), []);
  const second = await stage(o); assert.equal(second.ok, true); assert.equal(fetch.calls.length, 2); assert.equal(urlsBefore(), 2); assert.deepEqual(names(p.worktree), []);
  assert.deepEqual(names(path.join(second.staging, 'attachments')), ['a.md', 'b.md']);
  discard(second.staging); assert.deepEqual(names(path.join(p.stateDir, 'context', 't1')), []);
});
test('a new snapshot replaces the old one whole, and what left ClickUp is gone', async () => {
  const p = place(); const db = { tasks: { t1: T('t1', { parentId: 'p1', attachments: [att('a.md', 'a.md')] }), p1: T('p1') }, urls: { 'a.md': `${HOST}/a` } };
  await make(p, db, { [`${HOST}/a`]: Buffer.from('A') }); assert.deepEqual(names(path.join(p.dir, 'clickup')), ['README.md', 'attachments', 'parent.md', 'ticket.md']);
  const r = await make(p, { tasks: { t1: T('t1', { description: 'changed' }) } }); assert.deepEqual(r.pub, { ok: true });
  assert.deepEqual(names(path.join(p.dir, 'clickup')), ['README.md', 'ticket.md']); assert.match(read(p.dir, 'clickup', 'ticket.md'), /changed/); assert.deepEqual(names(p.dir), ['clickup']);
});
test('a publication whose last rename fails leaves the old snapshot in place', async () => {
  const p = place(); await make(p, { tasks: { t1: T('t1', { description: 'the old one' }) } });
  let k = 0; const ops = { renameSync: (a, b) => { k += 1; if (k === 2) throw new Error('disk'); fs.renameSync(a, b); } };
  const r = await make(p, { tasks: { t1: T('t1', { description: 'the new one' }) } }, {}, { ops });
  assert.equal(r.pub.ok, false); assert.equal(r.pub.settled, true); assert.match(read(p.dir, 'clickup', 'ticket.md'), /the old one/); assert.deepEqual(names(p.dir), ['clickup']);
});
test('when the rename back fails too the old snapshot waits under its recorded name, and is put back later', async () => {
  const p = place(); await make(p, { tasks: { t1: T('t1', { description: 'the old one' }) } });
  let k = 0; const ops = { renameSync: (a, b) => { k += 1; if (k >= 2) throw new Error('disk'); fs.renameSync(a, b); } };
  const r = await make(p, { tasks: { t1: T('t1', { description: 'the new one' }) } }, {}, { ops });
  assert.deepEqual([r.pub.ok, r.pub.settled], [false, false]); assert.deepEqual(names(p.dir), [r.swap.old]); assert.equal(usable(p.worktree, p.code), null);
  assert.deepEqual(restore(p.worktree, p.code, r.swap, ops), { settled: false }); // still no working disk
  assert.deepEqual(restore(p.worktree, p.code, r.swap), { settled: true }); assert.match(read(p.dir, 'clickup', 'ticket.md'), /the old one/); assert.deepEqual(names(p.dir), ['clickup']);
  const again = await make(p, { tasks: { t1: T('t1', { description: 'the new one' }) } }); assert.deepEqual(again.pub, { ok: true }); assert.match(read(p.dir, 'clickup', 'ticket.md'), /the new one/);
});
test('an old snapshot with a link inside is removed without following the link', async () => {
  const p = place(); await make(p, { tasks: { t1: T('t1') } });
  const outside = path.join(root, `outside-${n}`); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep'); fs.symlinkSync(outside, path.join(p.dir, 'clickup', 'attachments'));
  const db = { tasks: { t1: T('t1', { attachments: [att('a.md', 'a.md')] }) }, urls: { 'a.md': `${HOST}/a` } }; const r = await make(p, db, { [`${HOST}/a`]: Buffer.from('A') });
  assert.deepEqual(r.pub, { ok: true }); assert.equal(read(outside, 'keep.txt'), 'keep'); assert.deepEqual(names(outside), ['keep.txt']); assert.equal(fs.lstatSync(path.join(p.dir, 'clickup', 'attachments')).isDirectory(), true);
});
test('a linked folder on the way is refused: nothing is written, restored or named through it', async () => {
  const p = place(); const outside = path.join(root, `elsewhere-${n}`); const swap = newSwap();
  fs.mkdirSync(path.join(outside, 'OE-1', 'clickup'), { recursive: true }); fs.writeFileSync(path.join(outside, 'OE-1', 'clickup', 'README.md'), 'theirs'); fs.mkdirSync(path.join(outside, 'OE-1', swap.old)); fs.mkdirSync(path.join(outside, 'OE-1', swap.fresh));
  fs.mkdirSync(path.join(p.worktree, '.superpowers')); fs.symlinkSync(outside, path.join(p.worktree, '.superpowers', 'company'));
  const before = JSON.stringify([names(outside), names(path.join(outside, 'OE-1'))]);
  assert.deepEqual(checked(p.worktree, p.code, { make: true }), { unsafe: true }); assert.equal(usable(p.worktree, p.code), null); assert.deepEqual(restore(p.worktree, p.code, swap), { settled: false });
  const r = await make(p, { tasks: { t1: T('t1') } }, {}, { swap }); assert.equal(r.pub.ok, false); assert.equal(r.pub.settled, true);
  assert.equal(JSON.stringify([names(outside), names(path.join(outside, 'OE-1'))]), before); assert.equal(read(outside, 'OE-1', 'clickup', 'README.md'), 'theirs');
});
test('putting back needs a recorded name, a real folder, and nothing from ClickUp', async () => {
  const p = place(); const swap = newSwap(); fs.mkdirSync(p.dir, { recursive: true });
  const old = (name, text = 'old') => { fs.mkdirSync(path.join(p.dir, name)); fs.writeFileSync(path.join(p.dir, name, 'README.md'), text); };
  // a backup under a name nobody recorded: left alone
  old('.clickup-old-zzzzzzzz'); assert.deepEqual(restore(p.worktree, p.code, swap), { settled: true }); assert.deepEqual(names(p.dir), ['.clickup-old-zzzzzzzz']); assert.equal(usable(p.worktree, p.code), null);
  assert.deepEqual(restore(p.worktree, p.code, null), { settled: true }); assert.deepEqual(restore(p.worktree, p.code, { old: '../../x', fresh: 'y' }), { settled: true }); assert.deepEqual(names(p.dir), ['.clickup-old-zzzzzzzz']);
  // the recorded one, after a crash between the two renames, with a leftover copy
  old(swap.old, 'the recorded one'); fs.mkdirSync(path.join(p.dir, swap.fresh));
  assert.deepEqual(restore(p.worktree, p.code, swap), { settled: true }); assert.deepEqual(names(p.dir), ['.clickup-old-zzzzzzzz', 'clickup']); assert.equal(read(p.dir, 'clickup', 'README.md'), 'the recorded one');
  // clickup is there: the recorded leftovers go
  old(swap.old); assert.deepEqual(restore(p.worktree, p.code, swap), { settled: true }); assert.deepEqual(names(p.dir), ['.clickup-old-zzzzzzzz', 'clickup']);
});
test('a recorded backup that is a link is removed and never restored', () => {
  const p = place(); const swap = newSwap(); fs.mkdirSync(p.dir, { recursive: true }); const outside = path.join(root, `link-target-${n}`); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'README.md'), 'x');
  fs.symlinkSync(outside, path.join(p.dir, swap.old)); assert.deepEqual(restore(p.worktree, p.code, swap), { settled: true }); assert.deepEqual(names(p.dir), []); assert.deepEqual(names(outside), ['README.md']);
});
test('a first publication that was recorded and never happened is settled', () => {
  const p = place(); const swap = newSwap(); assert.deepEqual(restore(p.worktree, p.code, swap), { settled: true }); assert.deepEqual(names(p.worktree), []); // no ticket folder at all, and none is made
  fs.mkdirSync(path.join(p.dir, swap.fresh), { recursive: true }); assert.deepEqual(restore(p.worktree, p.code, swap), { settled: true }); assert.deepEqual(names(p.dir), []);
});
test('the layout is the same for the same snapshot, and names what it will not fetch', () => {
  const snap = { root: T('t1', { attachments: [att('a.zip', 'a.zip'), att('b.PNG', 'b.PNG')] }), parent: null, subtasks: [], siblings: [], linked: [], replies: {}, notes: [] };
  const l = layout(snap); assert.deepEqual(l.files.map((f) => f.name), ['ticket.md']); assert.deepEqual(l.wanted.map((w) => [w.task, w.id, w.ext]), [['t1', 'b.PNG', 'png']]); assert.deepEqual(l.skipped.map((s) => s.title), ['a.zip']); assert.deepEqual(layout(snap), l);
});
