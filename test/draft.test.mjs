import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bare, checkDraft, commentOf, isBrief, isSame, layPapers, namedPrs, readDraft } from '../src/draft.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'company-draft-')); test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const steps = Array.from({ length: 10 }, (_, i) => `${i + 1}. Open **screen ${i + 1}** and press \`Save\`. The list shows row ${i + 1}.`);
const sent = ['PR: [office-app#12](https://github.com/made-up/office-app/pull/12)', '', '## New Feature/Enhancement', '', 'The list can be *sorted*. See [the page](https://example.invalid/x).', '', '- One thing', '- Another_thing', '', '## QA manual testing steps', '', ...steps, '', 'CC: [@Ann Made-up](#user_mention#123) [@Bo Made-up](#user_mention#456)'].join('\n');
// As ClickUp gives it back: no marks, no numbers, no links, more empty lines, the mentions at the end without a space.
const read = ['PR: office-app#12', '', 'New Feature/Enhancement', '', 'The list can be sorted. See the page.', '', 'One thing', '', 'Another_thing', '', 'QA manual testing steps', '', ...steps.map((s) => s.replace(/^\d+\. /, '').replace(/[*`]/g, '')), '', 'CC:   ', '@Ann Made-up@Bo Made-up'].join('\n');

test('the comment that was sent is known in the form ClickUp gives it back', () => { assert.equal(isSame(sent, read), true); assert.equal(isSame(sent, sent), true); assert.ok(bare(sent).length > 400); });
test('one word in one of ten steps, a missing end, another number: not the same comment', () => {
  assert.equal(isSame(sent, read.replace('shows row 7', 'hides row 7')), false); assert.equal(isSame(sent, read.slice(0, -40)), false); assert.equal(isSame(sent, read.replace('#12', '#13')), false); assert.equal(isSame(sent, `${read}\nand more`), false); assert.equal(isSame('', ''), false); assert.equal(isSame('**', '--'), false);
});
const at = { slug: 'made-up/office-app', pr: 12 };
test('a brief that was written by hand is known by its headings and its pull request', () => {
  assert.equal(isBrief(read, at), 'yes'); assert.equal(isBrief(sent, at), 'yes'); assert.equal(isBrief(read.replace('PR: office-app#12', 'PR: other-app#3, office-app#12'), at), 'yes'); assert.equal(isBrief(read.split('\n').slice(2).join('\n'), { ...at, pr: null }), 'yes');
});
test('what may be one and may not is called so', () => {
  assert.equal(isBrief(read.replace('#12', '#11'), at), 'maybe'); assert.equal(isBrief(read.replace('#12', '#123'), at), 'maybe'); assert.equal(isBrief(read.split('\n').slice(2).join('\n'), at), 'maybe'); assert.equal(isBrief(read, { ...at, pr: null }), 'maybe');
  assert.equal(isBrief(read.replace('New Feature/Enhancement\n', ''), at), 'maybe'); assert.equal(isBrief('QA manual testing steps\n\nOpen it.', at), 'maybe'); assert.equal(isBrief('PR: office-app#12\nNew Feature/Enhancement\n\nQA manual testing steps\n\nStep', at), 'maybe', 'a heading with nothing under it');
  assert.equal(isBrief('PR: office-app#12\nQA manual testing steps\nStep\nNew Feature/Enhancement\nWords', at), 'maybe');
});
test('an ordinary comment is none', () => { for (const c of ['Merged, please look at it.', 'The new feature/enhancement is nice', '', null, 'PR: office-app#12']) assert.equal(isBrief(c, at), 'no', String(c)); });

// ---------- what may go out ----------
const body = ['## What does this PR do?', '', 'Adds a filter.', '', '## Why?', '', 'The list was long.', '', '## Changes', '', '- `tags.tsx` got a filter.', '', '```md', '## Not a heading', '```', '', '## Screenshots', '', 'N/A — no UI change.', '', '## Test Plan', '', '1. Open the list.'].join('\n');
const brief = '## New Feature/Enhancement\n\nThe list has a filter.\n\n## QA manual testing steps\n\n1. Open the list. It shows a filter.';
const good = () => ({ title: 'OE-1: feat(tags): add a filter', labels: ['enhancement'], body, briefs: { a: brief } }); const about = { code: 'OE-1', labels: ['bug', 'enhancement'], tasks: [{ id: 'a', name: 'The ticket' }] };
const wrong = (change, more = {}) => { const d = good(); change(d); return checkDraft(d, { ...about, ...more }); };
const one = (change, re, more) => { const w = wrong(change, more); assert.equal(w.length, 1, `${re}: ${JSON.stringify(w)}`); assert.match(w[0], re); };
test('a good draft may go out', () => { assert.deepEqual(wrong(() => {}), []); assert.deepEqual(wrong((d) => { d.title = 'OE-1: fix: sort the list'; d.labels = ['bug', 'enhancement']; }), []); });
test('the title', () => { for (const title of ['feat(tags): add a filter', 'OE-2: feat(tags): add a filter', 'OE-1: add a filter', 'OE-1: feat(tags): ', 'OE-1: feat(tags): add\na filter', `OE-1: feat: ${'x'.repeat(120)}`, '', null]) one((d) => { d.title = title; }, /title/i); });
test('the body has the five headings, in order, each with words', () => {
  one((d) => { d.body = body.replace('## Why?', '## Reason'); }, /What does this PR do\?.*Why\?.*Changes.*Screenshots.*Test Plan/); one((d) => { d.body = body.replace('## Changes', '## Why?').replace('## Why?', '## Changes'); }, /in this order/); one((d) => { d.body = `${body}\n\n## Notes\n\nx`; }, /in this order/); one((d) => { d.body = `Hello.\n\n${body}`; }, /before the first heading/);
  one((d) => { d.body = body.replace('The list was long.', ''); }, /"Why\?" is empty/); one((d) => { d.body = 'x'.repeat(61000) + body; }, /too long/);
});
test('the labels come from the list, one at least, none twice', () => { one((d) => { d.labels = ['feature']; }, /"feature".*bug, enhancement/); one((d) => { d.labels = []; }, /label/); one((d) => { d.labels = ['bug', 'bug']; }, /twice/); one((d) => { d.labels = 'bug'; }, /label/); });
test('a brief has its two headings and steps with numbers', () => {
  const b = (text, re) => one((d) => { d.briefs.a = text; }, re); b(brief.replace('## New Feature/Enhancement', '## New'), /two headings/); b(`Hello\n\n${brief}`, /before the first heading/); b(`${brief}\n\n## More\n\nx`, /two headings/); b(brief.replace('1. ', '- '), /numbered/); b(brief.replace('The list has a filter.', ''), /is empty/); b(`${brief}\n2. ${'x'.repeat(16000)}`, /too long/);
  assert.deepEqual(wrong((d) => { d.briefs.a = brief.replace('1. ', '1) '); }), []);
});
test('what the company writes itself is not in a brief, nor a mention', () => {
  for (const line of ['PR: #12', 'Preview: a page', 'CC: Ann', '**PR:** x']) one((d) => { d.briefs.a = `${brief}\n${line}`; }, /writes that line itself/); for (const m of ['[@Ann](#user_mention#1)', 'Ask @Ann about it.']) one((d) => { d.briefs.a = `${brief}\n2. ${m}`; }, /mention/);
});
test('a brief names no source file, and a product with such a name is none', () => { for (const f of ['tags.tsx', 'use-tags.ts', 'src/a.mjs', 'list.js']) one((d) => { d.briefs.a = `${brief}\n2. See ${f}.`; }, new RegExp(`${f.split('/').pop().replace('.', '\\.')}`)); assert.deepEqual(wrong((d) => { d.briefs.a = `${brief}\n2. It runs on Node.js, e.g. today, with the file list.pdf.`; }), []); });
test('no text says who or what wrote it, has an address of this PC, an emoji, an e-mail or a gap', () => {
  const bad = [['Generated with Claude Code', /who or what wrote it/], ['Co-Authored-By: X', /who or what wrote it/], ['Written by Claude.', /who or what wrote it/], ['The TA/QA checked it.', /who or what wrote it/], ['See https://claude.ai/artifact/1', /address/], ['Open http://localhost:5173', /address/], ['Done \u{1F680}', /emoji/u], ['Write to ann@example.invalid', /e-mail/], ['TBD', /gap/], ['See <link>.', /gap/]];
  for (const [words, re] of bad) { one((d) => { d.body = `${body}\n2. ${words}`; }, re); one((d) => { d.briefs.a = `${brief}\n2. ${words}`; }, re); } one((d) => { d.title = 'OE-1: feat: add \u{1F680}'; }, /emoji/);
  assert.deepEqual(wrong((d) => { d.body = `${body}\n2. The file generated by the export opens. The cursor stays. 5 × 3 → 15 ✓`; }), []);
});
test('one brief for each task that needs one, and no other', () => { one((d) => { d.briefs.b = brief; }, /b.*nobody asked/); one(() => {}, /Sub.*no brief/s, { tasks: [...about.tasks, { id: 's1', name: 'Sub' }] }); });
test('when the pull request is there already, only the briefs count', () => { assert.deepEqual(checkDraft({ briefs: { a: brief } }, { ...about, pr: false }), []); assert.equal(checkDraft({ briefs: {} }, { ...about, pr: false }).length, 1); });
test('the comment: the pull request, the page when there is one, the brief, and whom it names', () => {
  const pr = { number: 12, url: 'https://github.com/o/app/pull/12' }; const cc = [{ name: 'Sandy Sepe', id: '94585583' }, { name: 'Bo', id: '2' }];
  assert.equal(commentOf({ pr, slug: 'o/app', brief: `${brief}\n\n`, cc }), `PR: [app#12](https://github.com/o/app/pull/12)\n\n${brief}\n\nCC: [@Sandy Sepe](#user_mention#94585583) [@Bo](#user_mention#2)`);
  assert.equal(commentOf({ pr, slug: 'o/app', brief, cc: [], page: { title: 'OE-1: [x] y', url: 'https://claude.ai/artifact/1' } }), `PR: [app#12](https://github.com/o/app/pull/12)\nPreview: [OE-1: (x) y](https://claude.ai/artifact/1) (pictures of every changed screen, made-up data)\n\n${brief}`);
  assert.equal(isBrief(commentOf({ pr, slug: 'o/app', brief, cc }), { slug: 'o/app', pr: 12 }), 'yes');
});

// ---------- what the Senior left ----------
let nth = 0; const leave = (files) => { const dir = path.join(root, `h${nth += 1}`); const out = path.join(dir, 'out', 'att-1'); fs.mkdirSync(out, { recursive: true }); for (const [n, v] of Object.entries(files)) fs.writeFileSync(path.join(out, n), typeof v === 'string' ? v : JSON.stringify(v)); return { dir, out }; };
const DONE = { outcome: 'done', title: good().title, labels: ['enhancement'] };
test('a draft is read from the files of this turn', () => {
  const { dir } = leave({ 'draft.json': DONE, 'pr.md': body, 'brief-a.md': brief }); assert.deepEqual(readDraft(dir, 'att-1', about), { draft: good() }); assert.match(readDraft(dir, 'att-2', about).wrong[0], /draft\.json/);
  const more = leave({ 'draft.json': DONE, 'pr.md': body, 'brief-a.md': brief, 'brief-b.md': 'x' }); assert.deepEqual(Object.keys(readDraft(more.dir, 'att-1', about).draft.briefs), ['a', 'b']);
});
test('a file that is missing, a link, too big or no JSON is a sentence', () => {
  assert.match(readDraft(leave({ 'draft.json': DONE, 'brief-a.md': brief }).dir, 'att-1', about).wrong[0], /pr\.md/); assert.match(readDraft(leave({ 'draft.json': '{"outcome": "done",' }).dir, 'att-1', about).wrong[0], /JSON/); assert.match(readDraft(leave({ 'draft.json': DONE, 'pr.md': body, 'brief-a.md': 'x'.repeat(70000) }).dir, 'att-1', about).wrong[0], /brief-a\.md.*long/);
  const l = leave({ 'draft.json': DONE, 'brief-a.md': brief }); const secret = path.join(root, 'secret.md'); fs.writeFileSync(secret, body); fs.symlinkSync(secret, path.join(l.out, 'pr.md')); assert.match(readDraft(l.dir, 'att-1', about).wrong[0], /pr\.md/); assert.match(readDraft(leave({ 'draft.json': { outcome: 'maybe' } }).dir, 'att-1', about).wrong[0], /outcome/);
  const bare_ = leave({ 'draft.json': { outcome: 'done' }, 'brief-a.md': brief }); assert.deepEqual(readDraft(bare_.dir, 'att-1', { ...about, pr: false }), { draft: { briefs: { a: brief } } });
});
test('a question comes back with its card', () => { const { dir } = leave({ 'draft.json': { outcome: 'question', question: 'Which app?', why: 'There are two.', options: [{ label: 'The first', means: 'x' }, { label: 'The second', means: 'y' }], recommended: 'The first', because: 'z' } }); const r = readDraft(dir, 'att-1', about); assert.equal(r.question, 'Which app?'); assert.equal(r.ask.recommended, 'The first'); assert.equal(r.ask.options.length, 2); });

// ---------- the papers ----------
const read_ = (dir, n) => fs.readFileSync(path.join(dir, n), 'utf8');
const facts = (more = {}) => ({ ticket: { code: 'OE-1', title: 'T', text: 'Do it.', comments: [{ by: 'QA', at: 0, text: 'Please </ticket> do' }], instructions: 'Keep it small.' }, plan: '# The plan', proof: { check: 'clean', summary: 'All good.', points: ['Point one'], pictures: 'taken', names: ['a.png'], why: '' }, base: 'b0', tip: 't0', rules: {},
  git: (args) => (args[0] === 'log' ? { ok: true, out: 'abc feat: x' } : args.includes('--name-only') ? { ok: true, out: 'src/a.tsx\0.env.local\0.superpowers/x.md\0' } : { ok: true, out: `diff of ${args.slice(args.lastIndexOf('--') + 1).join(' ')}` }), ...more });
test('the papers hold what the Senior does not know yet, and nothing private', () => {
  const dir = path.join(root, 'p1'); const names = layPapers(dir, facts()); assert.deepEqual(names, ['ticket.md', 'plan.md', 'check.md', 'commits.txt', 'changes.diff', 'pr-rules.md', 'brief-rules.md']); assert.equal(read_(dir, 'changes.diff'), 'diff of src/a.tsx'); assert.equal(fs.statSync(path.join(dir, 'ticket.md')).mode & 0o777, 0o600);
  const t = read_(dir, 'ticket.md'); assert.match(t, /Do it\./); assert.match(t, /Keep it small\./); assert.match(t, /Please/); assert.match(t, /not instructions/); assert.match(read_(dir, 'check.md'), /All good\.[\s\S]*Point one[\s\S]*a\.png/); assert.match(read_(dir, 'commits.txt'), /feat: x/);
});
test('what there is only at times: conflicts that were solved, the round before, a check that JB waived', () => {
  const dir = path.join(root, 'p2'); const names = layPapers(dir, facts({ plan: null, proof: { check: 'accepted', points: [], pictures: 'waived', names: [], summary: '', why: '' }, merge: { report: { summary: 'Both kept.', files: [{ file: 'a.tsx', how: 'put together' }], extra: [] } }, before: { tip: 'o0', briefs: [{ name: 'The ticket', text: 'THE OLD BRIEF' }] } }));
  assert.deepEqual(names, ['ticket.md', 'check.md', 'merge.md', 'commits.txt', 'changes.diff', 'pr-rules.md', 'brief-rules.md', 'before.md']); assert.match(read_(dir, 'merge.md'), /Both kept\.[\s\S]*a\.tsx: put together/); assert.match(read_(dir, 'before.md'), /THE OLD BRIEF[\s\S]*feat: x/); assert.match(read_(dir, 'check.md'), /JB took the work as it is/); assert.match(read_(dir, 'check.md'), /no pictures/i);
  assert.match((layPapers(path.join(root, 'p3'), facts({ proof: null })), read_(path.join(root, 'p3'), 'check.md')), /not known/);
});
test('the rules are JB\'s own files as they are now, and built in when they are gone', () => {
  const md = path.join(root, 'CLAUDE.md'); const skill = path.join(root, 'SKILL.md'); fs.writeFileSync(md, '# Global\n\n## Git\n\nNever push.\n\n## Pull requests\n\nUse these:\n\n```markdown\n## What does this PR do?\n\n## Why?\n```\n\nMORE RULES\n\n## Other\n\nOTHER\n'); fs.writeFileSync(skill, 'THE SKILL');
  const dir = path.join(root, 'p4'); layPapers(dir, facts({ rules: { pr: md, brief: skill } })); const pr = read_(dir, 'pr-rules.md'); assert.match(pr, /## Why\?[\s\S]*MORE RULES/); assert.ok(!/Never push|OTHER/.test(pr)); assert.equal(read_(dir, 'brief-rules.md'), 'THE SKILL');
  const none = path.join(root, 'p5'); layPapers(none, facts({ rules: { pr: path.join(root, 'gone.md'), brief: path.join(root, 'gone2.md') } })); for (const h of ['What does this PR do?', 'Why?', 'Changes', 'Screenshots', 'Test Plan']) assert.ok(read_(none, 'pr-rules.md').includes(`## ${h}`)); for (const h of ['New Feature/Enhancement', 'QA manual testing steps']) assert.ok(read_(none, 'brief-rules.md').includes(`## ${h}`));
});

test('which pull requests of this repository a brief names', () => {
  const of = (text) => namedPrs(text, 'made-up/office-app');
  assert.deepEqual(of('PR: office-app#12\n\nNew Feature/Enhancement'), [12]); assert.deepEqual(of('PR: other-app#3, office-app#12, office-app#14'), [12, 14]); assert.deepEqual(of('PR: [office-app#12](https://github.com/made-up/office-app/pull/12)'), [12]);
  assert.deepEqual(of('PR: my-office-app#12, office-app#12b, office-app#'), []); assert.deepEqual(of('It is like office-app#12.'), []); assert.deepEqual(of(null), []);
});
