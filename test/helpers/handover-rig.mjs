// The landing's rig with what comes after it: a made-up `gh` as GitHub's own side, and a Senior that writes good texts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { plays } from './world.mjs';
import { fakeGh } from './fake-gh.mjs';
import { rig, id, MERGE } from './landing-rig.mjs';
import { git } from './repo.mjs';
import { createHandover } from '../../src/handover.mjs';
import { createPulls } from '../../src/pulls.mjs';
import { listenOnce } from '../../src/listener.mjs';
import { ME } from '../../src/clickup-fake.mjs';
import { answer, open } from '../../src/door.mjs';
import { HANDOVER } from '../../src/asks.mjs';

export { MERGE }; export const AGAIN = 'Try again'; export const MYSELF = 'I do it myself'; export const GO_ON = 'Go on with these'; export const THERE = 'It is there'; export const RESEND = 'Post it again'; export const SWAP = 'Go on with the new one';
export const IT_IS = 'Yes, it is'; export const IT_IS_NOT = "No, post the company's"; export const READY = 'Set it to ready for qa again'; export const LEAVE = 'Leave it';
export const PR = { as: 'made-up-account', cc: [{ name: 'Tess Ter', id: '11' }], slug: 'made-up/office-app' };
export const body = (word = 'thing') => ['## What does this PR do?', '', `Adds the ${word}.`, '', '## Why?', '', 'It was missing.', '', '## Changes', '', '- `thing.mjs` has it.', '', '## Screenshots', '', 'N/A — no UI change.', '', '## Test Plan', '', '1. Open the page.'].join('\n');
export const brief = (word = 'thing') => `## New Feature/Enhancement\n\nThe page has the ${word}.\n\n## QA manual testing steps\n\n1. Open the page. It shows the ${word}.`;
// The brief as JB posts it by hand, and as ClickUp gives it back.
export const byHand = (n, word) => `PR: office-app#${n}\n\n${brief(word)}`;

// What the Senior leaves: the files its prompt asks for. item: { wrong: the title is none, question, files: { name: text },
// nothing, ok, error, hang, before, after }.
export function writes(over = {}) {
  const base = plays(over); let n = 0;
  return (o) => {
    if (o.step !== 'write') return base(o); const item = (over.write ?? [])[n] ?? {}; n += 1; if (item === 'hang') return { hang: true };
    return { ok: item.ok, error: item.error, hang: item.hang, silent: item.silent, costUsd: item.costUsd, effect: async () => {
      await item.before?.(o); if (!item.nothing) {
        const put = (name, v) => fs.writeFileSync(path.join(o.ctx.out, name), typeof v === 'string' ? v : JSON.stringify(v)); const all = item.files;
        if (item.question) put('draft.json', { outcome: 'question', question: item.question, why: 'It says both.', options: [{ label: 'The first', means: 'a' }, { label: 'The second', means: 'b' }], recommended: 'The first', because: 'it is nearer' });
        else {
          for (const [, task] of o.prompt.matchAll(/\/brief-([\w-]+)\.md` for/g)) put(`brief-${task}.md`, all?.brief ?? brief(`thing of ${task} ${n}`)); const pr = /pr\.md`: the description/.test(o.prompt); if (pr) put('pr.md', body(`thing ${n}`));
          put('draft.json', { outcome: 'done', ...(pr ? { title: item.wrong ? 'no title' : 'OE-1: feat(thing): add the thing', labels: ['enhancement'] } : {}) });
        }
      }
      await item.after?.(o);
    } };
  };
}

// o.off: `pr` is not in the settings yet. over: turns of the bots. w.before and w.after: { comment, open … }: what happens
// around a call to ClickUp or GitHub.
export async function handed(o = {}) {
  const w = await rig({ script: writes(o.over), ...o, beside: (x, land, now) => {
    x.now = now; x.cu.now = now; x.after ??= {}; const heard = (name, fn) => async (...a) => { await x.before?.[name]?.(...a); const r = await fn(...a); await x.after[name]?.(...a, r); return r; };
    x.fake ??= fakeGh(path.join(x.r.root, 'gh')); const real = createPulls({ gh: x.fake.gh }); const c = x.clickup;
    // GitHub's own side knows the branches of the made-up address, and an open pull request shows what its branch is at.
    const sync = () => { const branches = Object.fromEntries(git(x.r.remote, 'for-each-ref', '--format=%(refname:strip=2) %(objectname)', 'refs/heads').split('\n').map((l) => l.split(' '))); x.fake.set({ branches, pulls: x.fake.read().pulls.map((p) => (p.state === 'OPEN' && branches[p.headRefName] ? { ...p, headRefOid: branches[p.headRefName] } : p)) }); };
    const pulls = { labels: heard('labels', real.labels), find: heard('find', (...a) => { sync(); return real.find(...a); }), open: heard('open', (...a) => { sync(); return real.open(...a); }) };
    const hand = createHandover({ cfg: x.cfg, store: x.store, dispatcher: x.d, clickup: { ...c, comment: heard('comment', c.comment), update: heard('update', c.update), commentsSince: heard('commentsSince', c.commentsSince), tasks: heard('tasks', c.tasks), ticket: heard('ticket', c.ticket) }, pulls, merge: x.parts.merge, proof: x.parts.proof, now, log: (e) => { x.errors.push(e); }, emit: (e) => { (x.said ??= []).push(e.type); } });
    x.hand = hand; return { tick: () => { land.tick(); hand.tick(); }, idle: async () => { await land.idle(); await hand.idle(); }, stop: async () => { await Promise.all([land.stop(), hand.stop()]); } };
  } });
  if (!o.off) w.cfg.repos[0].land.pr = PR; w.on = () => { w.cfg.repos[0].land.pr = PR; };
  w.q = (t = 't1') => w.t(t).qa; w.prs = () => w.fake.read().pulls; w.creates = () => w.fake.calls().filter((c) => c.args[1] === 'create').length;
  w.posts = (t = 't1') => w.cu.posted.filter((c) => c.task === t && !c.byHand); w.status = (t = 't1') => w.cu.tasks[t].status; w.asked = () => w.runner.calls.filter((c) => c.step === 'write');
  w.held = () => open(w.store.get()).filter((d) => HANDOVER.has(d.kind)); w.one = () => { assert.equal(w.held().length, 1, JSON.stringify([w.held().map((c) => c.question), w.q()])); return w.held()[0]; };
  w.say = async (choice, text = null, card = w.held()[0] ?? w.card()) => { await answer(w.store, card.id, { choice, text }, w.now()); }; w.tell = async (choice, text) => { await w.say(choice, text, w.one()); await w.rest(); };
  // One reading of JB's list, as ClickUp has it now.
  w.list = async () => { const rows = Object.values(w.cu.tasks).filter((t) => t.assignees.some((a) => a.id === ME.id)).map((t) => ({ id: t.id, name: t.name, status: t.status, listId: t.list.id, tags: [] })); w.later(0.01); await listenOnce({ store: w.store, clickup: { ...w.clickup, list: async () => ({ ok: true, rows }) }, dispatcher: w.d, cfg: w.cfg, now: w.now }); await w.rest(); };
  // JB's list without the ticket.
  w.gone = async () => { w.later(0.01); await listenOnce({ store: w.store, clickup: { ...w.clickup, list: async () => ({ ok: true, rows: [] }) }, dispatcher: w.d, cfg: w.cfg, now: w.now }); };
  // JB, or somebody else, opened a pull request himself.
  w.opened = (number = 1, state = 'OPEN') => w.fake.set({ pulls: [{ number, url: 'x', state, headRefName: w.t().branch, headRefOid: w.tip(), baseRefName: 'main', isCrossRepository: false }] });
  // JB posts something himself.
  w.jb = (task, text, at = w.now()) => { const c = { id: String(800000 + w.cu.posted.length), task, text, at, byHand: true }; w.cu.posted.push(c); return c; };
  // Somebody pushes a commit to the ticket's branch. later: not yet, only the commit is made. → [commit, push]
  w.pushed = (file = 'theirs.txt') => { const b = w.t().branch; git(w.dev, 'fetch', '-q', 'origin'); git(w.dev, 'switch', '-q', '-C', 'tmp', `origin/${b}`); fs.writeFileSync(path.join(w.dev, file), 'x\n'); git(w.dev, 'add', '-A'); git(w.dev, ...id, 'commit', '-q', '-m', `theirs: ${file}`); return [git(w.dev, 'rev-parse', 'HEAD'), () => git(w.dev, 'push', '-q', 'origin', `tmp:${b}`)]; };
  // A colleague merges the pull request into main.
  w.mergePr = ({ gone = false } = {}) => { const b = w.t().branch; git(w.dev, 'fetch', '-q', 'origin'); git(w.dev, 'switch', '-q', '-C', 'tmp', 'origin/main'); git(w.dev, ...id, 'merge', '-q', '--no-ff', '--no-edit', `origin/${b}`); git(w.dev, 'push', '-q', 'origin', 'tmp:main'); w.fake.set({ pulls: w.prs().map((p) => (p.headRefName === b ? { ...p, state: 'MERGED' } : p)) }); if (gone) git(w.r.remote, 'update-ref', '-d', `refs/heads/${b}`); };
  await w.shows('dev review'); return w;
}
// The ticket is built and JB presses "Merge".
export async function merged(o) { const w = await handed(o); await w.build(); await w.press(MERGE); return w; }
