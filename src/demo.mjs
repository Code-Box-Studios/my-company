// The demo: the whole company on made-up parts. Its tickets, its repositories, its bots' turns, its limits and its
// PC are invented, and everything it writes lies in a temp folder. Nothing in here starts a real CLI, reads the
// real ClickUp or touches ~/.local/state/my-company. The Dispatcher, the gate, the stage machine, git and the
// office server are the real ones.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { loadConfig } from './config.mjs';
import { openState } from './state.mjs';
import { createAdmission } from './admission.mjs';
import { fakeRunner } from './runner/fake.mjs';
import { fakeWorld } from './clickup-fake.mjs';
import { ACTIVE, WITH_QA } from './clickup.mjs';
import { createMemory } from './memory.mjs';
import { raise } from './door.mjs';
import { shown } from './limits.mjs';
import { FILES, ticketDir } from './handoff.mjs';
import { botEnv, plainEnv } from './runner/env.mjs';
import { findAttempt } from './runner/turn.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GIT_ENV = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...GIT_ENV } }).trim();
const DAY = 86_400_000;

// ---------- the made-up tickets ----------

const TICKETS = {
  'demo-happy': { name: '[DM-101] Show a greeting on the home page', list: 'D1', status: 'selected for development', priority: 'normal', tags: ['frontend'],
    text: '## What\nThe home page opens with no word to the person who signed in.\n\n## Wanted\n- A greeting above the list: "Good morning, <first name>".\n- It follows the time of day: morning, afternoon, evening.\n\n## Done when\n- The greeting shows on phone, tablet and desktop, in light and dark.' },
  'demo-question': { name: '[DM-102] Add a "remember me" switch to the sign-in form', list: 'D1', status: 'selected for development', priority: 'high', tags: ['frontend', 'auth'],
    text: '## What\nPeople sign in again every morning.\n\n## Wanted\nA "remember me" switch on the sign-in form. When it is on, the session lasts longer.\n\n## Open\nThe ticket does not say how long.' },
  'demo-shared': { name: '[DM-103] Rename "Slots" to "Openings" everywhere', list: 'SHARED', status: 'selected for development', priority: 'low', tags: ['copy'],
    text: 'The word "Slots" confuses new users. Use "Openings" in every label, heading and message.\n\nThis list is shared by two repositories, so the office asks which one the ticket is for.' },
  'demo-handmade': { name: '[DM-104] Fix the date on the printed receipt', list: 'D1', status: 'qa failed', priority: 'urgent', tags: ['bug'],
    text: 'The receipt prints the date in month/day order. It must be day/month/year.\n\nYou built this one by hand, and QA sent it back.' },
  'demo-fails': { name: '[DM-105] Tidy the settings page', list: 'D1', status: 'selected for development', priority: 'low', tags: ['frontend'],
    text: 'The settings page has grown untidy. Tidy it.\n\n(In the demo the Senior of this ticket hands in no plan twice, so it comes to your door.)' },
  'demo-ask': { name: '[DM-106] Add an export button to the report', list: 'D1', status: 'selected for development', priority: 'normal', tags: ['reports'],
    text: 'The monthly report needs an Export button.\n\n(In the demo the Senior asks you which file format to use.)' },
  'demo-guide': { name: '[DM-108] Show the opening hours on the booking page', list: 'D1', status: 'selected for development', priority: 'normal', tags: ['frontend'],
    text: 'The booking page does not say when the shop is open.\n\n## Wanted\nThe opening hours above the calendar. The guide is attached.\n\n(In the demo this ticket has a parent, a backend ticket with a comment, and a guide attached. Its Senior asks you one question, and a second one after your answer.)' },
  'demo-code': { name: '[DM-107] Round prices to two decimals', list: 'D1', status: 'in progress', priority: 'high', tags: ['bug', 'billing'],
    text: 'A price of 19.999 shows as 19.999. Prices are rounded to two decimals wherever they are shown.' },
};
// Tickets that are in no list of JB's: the parent of DM-108 and its backend sibling. The bots read them for DM-108.
const AROUND = {
  'demo-guide-parent': { name: '[DM-090] Booking page, second version', text: 'Everything the second version of the booking page needs. The opening hours come from the backend.' },
  'demo-guide-be': { name: '[DM-108-BE] Opening hours endpoint', text: 'GET /api/hours gives the opening hours of the week, one entry a day.' },
};
const PARENTS = { 'demo-guide': 'demo-guide-parent', 'demo-guide-be': 'demo-guide-parent' };
const ATTACHED = { 'demo-guide': [{ id: 'hours-guide.md', title: 'hours-guide.md', extension: 'md', size: 200 }] };
const GUIDE = '# Opening hours: guide\n\nShow the days in one column, Monday first. A closed day keeps its row.\n';
// The Senior's second question, asked after JB answered the first.
const SECOND = { 'demo-guide': 'Thanks. One more thing the guide leaves open: should today be marked in the list of days?' };
const QUESTIONS = {
  'demo-guide': 'The guide shows the hours of each day. Should a closed day say "Closed", or be left out of the list?',
  'demo-question': 'The ticket does not say how long a remembered session lasts. Keep the 24 hours of today, or use the 30 days of the v2 sign-in flow?',
  'demo-ask': 'Which file format should the Export button give: CSV, or an Excel file?',
};
// The card that goes with a question: why it is asked, the ways to answer, and the one the bot would take. The other
// questions come without one, so that the demo shows a plain question too.
const CARDS = {
  'demo-question': { why: 'The switch works either way. Only the length of the session is open, and it decides how often people sign in again.',
    options: [{ label: 'Use 30 days', means: 'Whoever switches it on stays signed in for a month, also on a shared computer.' }, { label: 'Keep 24 hours', means: 'The switch changes little: people sign in again the next day.' }],
    recommended: 'Use 30 days', because: 'the ticket was opened because people sign in every morning, and 24 hours does not change that.' },
};
const COMMENTS = {
  'demo-handmade': [{ id: 'c1', comment_text: 'Still month first on the printed receipt, see the second page. Screen is fine.', user: { id: 9, username: 'QA Dana' }, date: String(Date.now() - 3 * 3_600_000) }],
  'demo-guide-be': [{ id: '7001', comment_text: 'The endpoint gives 24-hour times, like "09:00". Show them as the shop writes them: "9 am".', user: { id: 14, username: 'Backend Sam' }, date: String(Date.now() - 2 * DAY) }],
  'demo-happy': [{ id: 'c2', comment_text: 'Design says: same type size as the page title.', user: { id: 11, username: 'Design Ali' }, date: String(Date.now() - DAY) }],
};

// What the Junior of each ticket writes. Each change is done to the file before its event is sent.
const EDITS = {
  'demo-happy': [
    { file: 'src/Greeting.tsx', change: 'write', added: "import { partOfDay } from './time';\n\nexport function Greeting({ name }: { name: string }) {\n  return <h1 className=\"greeting\">Good {partOfDay(new Date())}, {name}</h1>;\n}\n" },
    { file: 'src/time.ts', change: 'write', added: "export function partOfDay(now: Date): 'morning' | 'afternoon' | 'evening' {\n  const h = now.getHours();\n  return h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening';\n}\n" },
  ],
  'demo-code': [{ file: 'src/applied.ts', change: 'edit', removed: '  return price;', added: '  return Math.round(price * 100) / 100;', failed: { file: 'src/failed.ts', change: 'edit', removed: 'const TAX = 0.2;', added: 'const TAX = 0.20;' } }],
  'demo-question': [{ file: 'src/signin.ts', change: 'write', added: "export const SESSION_DAYS = { short: 1, remembered: 30 };\n\nexport function sessionDays(remember: boolean): number {\n  return remember ? SESSION_DAYS.remembered : SESSION_DAYS.short;\n}\n" }],
  'demo-ask': [{ file: 'src/export.ts', change: 'write', added: "export function toCsv(rows: string[][]): string {\n  return rows.map((r) => r.map((c) => JSON.stringify(c)).join(',')).join('\\n');\n}\n" }],
  'demo-shared': [{ file: 'src/labels.ts', change: 'write', added: "export const LABELS = {\n  openings: 'Openings',\n  noOpenings: 'No openings on this day',\n};\n" }],
  'demo-fails': [{ file: 'src/settings.ts', change: 'write', added: "export const SECTIONS = ['Profile', 'Notifications', 'Billing'];\n" }],
};

// How the Development Claude puts the two sides of a conflict together, file by file.
const SOLVED = { 'src/applied.ts': { text: 'export function shownPrice(price: number): number {\n  return Math.max(0, Math.round(price * 100) / 100);\n}\n', how: 'The ticket rounds the price, development keeps it from going below zero. The result does both: it rounds first, then takes zero as the lowest price.' } };

// What each step looks like from the outside: a thought, the things done, and the last words.
const STORY = {
  plan: { think: 'What does the ticket ask for, and where does that live in the code?', acts: [['Read', 'README.md'], ['Grep', 'src'], ['Write', 'plan.md']], say: 'The plan is written: the files to touch, the order, and the checks.' },
  'revise-plan': { think: 'The TA/QA has two points. Both are fair.', acts: [['Read', 'plan-verdict.json'], ['Edit', 'plan.md']], say: 'Plan revised for both points.' },
  'review-plan': { think: 'Does the plan cover every line of the ticket, and can each step be checked?', acts: [['command', 'ran cat', 'cat .superpowers/company/plan.md'], ['command', 'ran git log', 'git log --oneline -5']], say: 'The plan covers the ticket.' },
  implement: { think: 'Follow the plan, one file at a time.', acts: [['Read', 'plan.md']], after: [['Bash', 'Run the tests', 'npm test']], say: 'Done as planned. The tests pass.' },
  'review-code': { think: 'Read the diff against the plan, line by line.', acts: [['Bash', 'Read the change', 'git diff main...HEAD --stat'], ['Read', 'plan.md']], say: 'The code does what the plan says.' },
  correct: { think: "The Senior's points, one by one.", acts: [['Read', 'review.json']], after: [['Bash', 'Run the tests', 'npm test']], say: 'Corrected.' },
  takeover: { think: 'I take the code from here.', acts: [['Read', 'review.json']], after: [['Bash', 'Run the tests', 'npm test']], say: 'Finished it myself.' },
  'double-check': { think: 'Run it, look at it on every size, try to break it.', acts: [['command', 'ran npm test', 'npm test'], ['command', 'ran npm run', 'npm run build'], ['command', 'ran node', 'node preview/capture.mjs --sizes 390,768,1024,1440']], say: 'Clean. Pictures are in the ticket folder.' },
  'fix-instructions': { think: 'Turn the findings into exact instructions.', acts: [['Read', 'check-verdict.json'], ['Write', 'instructions.md']], say: 'Instructions written for the Junior.' },
  fix: { think: 'Fix exactly what the instructions say.', acts: [['Read', 'instructions.md']], after: [['Bash', 'Run the tests', 'npm test']], say: 'Fixed.' },
  'answer-junior': { think: 'The Junior is stuck on one point.', acts: [['Read', 'plan.md'], ['Write', 'answers.md']], say: 'Answered.' },
  solve: { think: 'What did the ticket want here, and what did the others want on development? Both have a reason, so both stay.', acts: [['Read', 'ticket.diff'], ['Read', 'development.diff'], ['Grep', 'the places that use it']], after: [['Bash', 'Run the tests of these files', 'npm test -- related']], say: 'The conflict is solved. Both changes are in the result.' },
  write: { think: 'It is in development. What does a reviewer have to know, and what does QA have to try?', acts: [['Read', 'check.md'], ['Read', 'changes.diff'], ['Read', 'brief-rules.md'], ['Write', 'pr.md'], ['Write', 'the QA brief']], say: 'The pull request and the QA brief are written. The company looks through them and sends them.' },
  chat: { think: 'JB wrote to me.', acts: [], say: 'I read your message. This is the demo, so I only play my part here: in the real company I would answer you from my own session and act on it.' },
};
const CODING = new Set(['implement', 'correct', 'takeover', 'fix']);
const COST = { senior: 0.21, junior: 0.09, taqa: 0.14 };

// ---------- a picture, with no library ----------

// An 8-bit RGB PNG. pixel(x, y) → [r, g, b].
export function png(w, h, pixel) {
  const row = w * 3 + 1; const raw = Buffer.alloc(row * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = pixel(x, y); const i = y * row + 1 + x * 3; raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0); return Buffer.concat([len, body, crc]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// A drawing that reads as a screen of an app: a top bar, a greeting line, and a list of cards.
function screen(w, h, dark) {
  const c = dark ? { bg: [22, 26, 34], bar: [34, 40, 52], ink: [226, 230, 238], soft: [58, 66, 82], card: [30, 36, 46], hi: [86, 168, 255] }
    : { bg: [246, 247, 249], bar: [255, 255, 255], ink: [34, 40, 52], soft: [214, 219, 228], card: [255, 255, 255], hi: [24, 110, 220] };
  const pad = Math.round(w * 0.06); const bar = Math.round(h * 0.09);
  return png(w, h, (x, y) => {
    if (y < bar) return x > pad && x < pad + bar * 0.6 && y > bar * 0.25 && y < bar * 0.75 ? c.hi : c.bar;
    const top = bar + pad;
    if (y >= top && y < top + bar * 0.5 && x >= pad && x < w * 0.62) return c.ink; // the greeting
    const cardH = Math.round(h * 0.13); const first = top + bar;
    for (let i = 0; i < 4; i++) {
      const y0 = first + i * (cardH + pad * 0.6);
      if (y >= y0 && y < y0 + cardH && x >= pad && x < w - pad) {
        if (y - y0 > cardH * 0.25 && y - y0 < cardH * 0.45 && x > pad * 2 && x < w * (0.45 + i * 0.07)) return c.ink;
        if (y - y0 > cardH * 0.6 && y - y0 < cardH * 0.72 && x > pad * 2 && x < w * 0.7) return c.soft;
        return c.card;
      }
    }
    return c.bg;
  });
}
const SIZES = { phone: [200, 400], tablet: [340, 440], desktop: [520, 320] };

// ---------- the parts ----------

// opts: { turnMs = 2000 (how long a made-up turn lasts), port = 4518 }
export async function demoParts({ turnMs = 2000, port = 4518 } = {}) {
  // JB's own git settings (signing, hooks, aliases) stay out of the demo's scratch repositories.
  Object.assign(process.env, GIT_ENV);
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'company-demo-')));
  const home = path.join(root, 'home'); const stateDir = path.join(root, 'state'); const started = Date.now();
  for (const d of ['Clients/acme/app/.git', 'Documents/Github', 'Documents/cbs/site']) fs.mkdirSync(path.join(home, d), { recursive: true });

  // ahead: what others have put on `development` since. One of it is in the way of a ticket, to show a conflict.
  const makeRepo = (name, files, ahead) => {
    const repo = path.join(home, 'Documents', 'Github', name); const remote = path.join(root, 'remotes', `${name}.git`);
    fs.mkdirSync(repo, { recursive: true }); fs.mkdirSync(path.dirname(remote), { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 'Demo Company'); git(repo, 'config', 'user.email', 'demo@scratch.invalid'); git(repo, 'config', 'commit.gpgsign', 'false');
    for (const [file, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true }); fs.writeFileSync(path.join(repo, file), text); }
    git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'first');
    git(root, 'clone', '-q', '--bare', repo, remote);
    git(repo, 'switch', '-q', '-c', 'development'); for (const [file, text] of Object.entries(ahead)) fs.writeFileSync(path.join(repo, file), text);
    git(repo, 'add', '-A'); git(repo, 'commit', '-q', '-m', 'work of others'); git(repo, 'push', '-q', remote, 'development'); git(repo, 'switch', '-q', 'main'); git(repo, 'branch', '-q', '-D', 'development');
    git(repo, 'remote', 'add', 'origin', remote); git(repo, 'fetch', '-q', 'origin');
    return repo;
  };
  const front = makeRepo('demo-frontend', { 'README.md': '# demo-frontend\n\nA made-up app for the demo of the company.\n', 'src/home.ts': "import { App } from './app';\n\nrender(App);\n", 'src/applied.ts': 'export function shownPrice(price: number): number {\n  return price;\n}\n', 'package.json': '{ "name": "demo-frontend", "private": true }\n' },
    { 'src/home.ts': "import { App } from './app';\n\nrender(App, { strict: true });\n", 'src/applied.ts': 'export function shownPrice(price: number): number {\n  return Math.max(0, price);\n}\n' });
  const sched = makeRepo('demo-scheduling', { 'README.md': '# demo-scheduling\n\nA second made-up repository, to show a list two repositories share.\n' }, { 'CHANGES.md': '# Changes\n' });

  const file = path.join(root, 'config.json');
  fs.writeFileSync(file, JSON.stringify({
    stateDir, port, heavyLock: path.join(root, 'heavy.lock'), skillsDir: path.join(root, 'skills'), listenerMinutes: 0.2,
    repos: [
      { name: 'demo-frontend', office: 'browns', path: front, worktreeDir: path.join(root, 'worktrees', 'demo-frontend'), clickupLists: ['D1', 'SHARED'], land: { url: path.join(root, 'remotes', 'demo-frontend.git'), checks: [{ name: 'Types', run: ['demo-types'] }, { name: 'Tests', run: ['demo-tests', '{files}'] }] } },
      { name: 'demo-scheduling', office: 'browns', path: sched, worktreeDir: path.join(root, 'worktrees', 'demo-scheduling'), clickupLists: ['D2', 'SHARED'], land: { url: path.join(root, 'remotes', 'demo-scheduling.git') } },
    ],
  }));
  const cfg = loadConfig(file); cfg.repos[0].land.pr = { as: 'demo-account', cc: [{ name: 'QA Dana', id: '9' }], slug: 'demo-company/demo-frontend' }; // a made-up GitHub: the address above is a folder of the demo
  const store = await openState(stateDir);

  // A PC that always has room: a made-up turn uses none, and the demo must not stall because the real PC is busy.
  const readPc = async () => { const t = (Date.now() - started) / 1000; return { availGb: Math.round((17.5 + Math.sin(t / 9)) * 10) / 10, memPct: Math.round(44 - 3 * Math.sin(t / 9)), pressure: 0.3, load1: Math.round((2.2 + Math.sin(t / 5)) * 10) / 10, cores: 16 }; };
  const admission = createAdmission({ store, readPc, floors: cfg.floors });

  // ClickUp: the real module over a made-up workspace. The list is made from the tasks as they are now, so a
  // status the bots set shows on the next read.
  const lists = () => ['D1', 'D2', 'SHARED'];
  const ids = Object.keys(TICKETS);
  // What the bots read around a ticket (AROUND) is in the workspace and in no list: its status is one no list shows.
  const comments = structuredClone(COMMENTS); let guide = GUIDE; const fetched = []; let said = 0;
  const world = await fakeWorld({ ...Object.fromEntries(ids.map((id) => [id, TICKETS[id].status])), ...Object.fromEntries(Object.keys(AROUND).map((id) => [id, 'backlog'])) }, {
    store, admission, lists: lists(), parent: PARENTS, attachments: ATTACHED,
    names: { ...Object.fromEntries(ids.map((id) => [id, TICKETS[id].name])), ...Object.fromEntries(Object.entries(AROUND).map(([id, t]) => [id, t.name])) }, list: Object.fromEntries(ids.map((id) => [id, TICKETS[id].list])),
    fields: { ...Object.fromEntries(Object.entries(AROUND).map(([id, t]) => [id, { markdown_description: t.text, creator: { id: 12, username: 'PM Rosa' } }])), ...Object.fromEntries(ids.map((id, i) => [id, { markdown_description: TICKETS[id].text, priority: TICKETS[id].priority, tags: TICKETS[id].tags.map((name) => ({ name })), creator: { id: 12, username: 'PM Rosa' }, date_created: String(started - (i + 2) * DAY), date_updated: String(started - i * 3_600_000), list: { id: TICKETS[id].list, name: TICKETS[id].list === 'SHARED' ? 'Shared backlog (demo)' : 'Enhancements (demo)' }, folder: { name: 'Demo' } }])) },
    commentsData: (id) => comments[id] ?? [],
    pages: (spec, w) => {
      const statuses = spec.prompt.includes('"deployed on qa"') ? WITH_QA : ACTIVE;
      const tasks = Object.values(w.tasks).filter((t) => statuses.includes(t.status)).map((t) => ({ id: t.id, name: t.name, status: t.status, priority: t.priority, tags: t.tags, list: t.list }));
      return [{ tool: 'clickup_filter_tasks', input: { list_ids: lists(), assignees: ['me'], statuses, include_closed: false, order_by: 'updated', page: 0 }, data: { tasks, has_more: false } }];
    },
  });
  const clickup = world.clickup;
  Object.defineProperty(clickup, 'moves', { get: () => world.mutations.map((m) => [m.task_id, m.status]) });

  // Memory: a folder of its own for each repository, with two notes to read.
  const memDir = (name) => path.join(root, 'memory', name);
  const memories = new Map();
  const memOf = (name) => { if (!memories.has(name)) memories.set(name, createMemory({ dir: memDir(name), store })); return memories.get(name); };
  await memOf('demo-frontend').fileFinding({ kind: 'finding', title: 'Prices are kept in cents', body: 'Every price in the code is a whole number of cents. Divide by 100 only where a price is shown.' }, { by: 'taqa-2', ticket: 'DM-088', attempt: 'demo-seed-1' });
  await memOf('demo-frontend').fileFinding({ kind: 'finding', title: 'The app has no end-to-end tests', body: 'Only unit tests run with `npm test`. A change to a page needs a look in the browser.' }, { by: 'senior-1', ticket: 'DM-093', attempt: 'demo-seed-2' });
  const memory = {
    dir: (repo) => memDir(repo.name), preamble: () => '',
    file: (repo, note, meta) => (note.kind === 'rule' ? memOf(repo.name).propose(note, meta) : memOf(repo.name).fileFinding(note, meta)),
    forRepo: (name) => (cfg.repos.some((r) => r.name === name) ? memOf(name) : null),
  };

  // ---------- the made-up bots ----------

  const used = {};
  const codeOf = (o) => store.get().tickets?.[o.ticket]?.code ?? null;
  const put = (dir, name, v) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), typeof v === 'string' ? v : JSON.stringify(v, null, 1)); };
  const write = (o, e) => { const full = path.join(o.cwd, e.file); fs.mkdirSync(path.dirname(full), { recursive: true }); const old = (() => { try { return fs.readFileSync(full, 'utf8'); } catch { return ''; } })(); fs.writeFileSync(full, e.change === 'edit' && e.removed && old.includes(e.removed) ? old.replace(e.removed, e.added) : e.change === 'edit' ? `${old}${e.added}\n` : e.added); };

  const ticketDirOf = (o) => path.join(o.cwd, '.superpowers', codeOf(o)); // of a merge that is solved in a folder of the company's own
  // The checks of a solved merge, as a made-up program: nothing of the demo is run on the PC.
  const sandboxed = async (argv) => { await sleep(Math.min(1500, turnMs)); return { code: 0, signal: null, out: `${argv[0]}: 3 files checked, no problem found\n` }; };

  // What an honest bot leaves behind for its step, as the briefs ask for it.
  async function leave(o, { verdict, blocked } = {}) {
    const code = codeOf(o); if (!code) return;
    const dir = ticketDir(o.cwd, code); const head = git(o.cwd, 'rev-parse', 'HEAD'); const title = TICKETS[o.ticket]?.name.replace(/^\[[^\]]+\]\s*/, '') ?? code;
    if (blocked) { put(dir, `${o.step}.json`, { result: 'blocked', summary: 'A question for JB.', question: blocked, ...(blocked === QUESTIONS[o.ticket] ? CARDS[o.ticket] ?? {} : {}) }); return; }
    const planSha = () => crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, FILES.plan))).digest('hex');
    switch (o.step) {
      case 'plan': case 'revise-plan': put(dir, FILES.plan, `# Plan for ${code}: ${title}\n\n1. Read the code the ticket names.\n2. Make the change in ${(EDITS[o.ticket] ?? []).map((e) => `\`${e.file}\``).join(', ') || 'the files it names'}.\n3. Run the tests.\n\nWritten in ${o.step}, attempt ${o.attempt}.\n`); break;
      case 'review-plan': put(dir, FILES.planVerdict, { verdict: verdict ?? 'APPROVED', planSha: planSha(), attempt: o.attempt, points: verdict === 'CHANGES' ? ['Name every file the rename touches.', 'Say how the change is checked.'] : [] }); break;
      case 'implement': case 'correct': case 'fix': case 'takeover':
        if (git(o.cwd, 'status', '--porcelain') === '') write(o, { file: `src/${o.step}-notes.ts`, change: 'write', added: `// ${title}\nexport const done = true;\n` });
        put(dir, FILES.commitMsg, `feat(${code}): ${title.charAt(0).toLowerCase()}${title.slice(1)}\n`); break;
      case 'review-code': put(dir, FILES.review, { verdict: verdict ?? 'accepted', head, attempt: o.attempt, points: [] }); break;
      case 'double-check': {
        // Pictures count only when they are newer than the commit they show.
        const committed = Number(git(o.cwd, 'log', '-1', '--format=%ct')) * 1000;
        await sleep(Math.max(0, committed + 1200 - Date.now()));
        const out = path.join(dir, FILES.pictures); fs.mkdirSync(out, { recursive: true });
        for (const [size, [w, h]] of Object.entries(SIZES)) for (const dark of [false, true]) fs.writeFileSync(path.join(out, `${size}-${dark ? 'dark' : 'light'}.png`), screen(w, h, dark));
        put(dir, FILES.check, { verdict: verdict ?? 'clean', head, attempt: o.attempt, points: [] }); break;
      }
      case 'fix-instructions': put(dir, FILES.instructions, 'Fix what the double check found.\n'); break;
      case 'answer-junior': put(dir, FILES.answers, 'Use the helper that is already there.\n'); break;
      default:
    }
    if (o.step === 'review-plan' && o.ticket === 'demo-happy') put(path.join(dir, 'notes'), 'n1.md', `---\nkind: finding\ntitle: The greeting needs the first name only\nattempt: ${o.attempt}\n---\n\nThe user record holds the full name. Take the part before the first space for a greeting.\n`);
    if (o.step !== 'chat') put(dir, `${o.step}.json`, { result: 'done', summary: STORY[o.step]?.say ?? 'done' });
  }

  // What the Senior writes for QA: the files its brief asks for.
  function writeForQa(o) {
    const code = codeOf(o); const title = TICKETS[o.ticket]?.name.replace(/^\[[^\]]+\]\s*/, '') ?? code; const files = (EDITS[o.ticket] ?? []).map((e) => `- \`${e.file}\` has the change.`).join('\n') || '- The files of the ticket have the change.'; const pr = /pr\.md`: the description/.test(o.prompt);
    for (const [, task] of o.prompt.matchAll(/\/brief-([\w-]+)\.md` for/g)) put(o.ctx.out, `brief-${task}.md`, `## New Feature/Enhancement\n\n${title}. People see it the next time they open the page.\n\n## QA manual testing steps\n\n1. Open the page the ticket names. The change is there.\n2. Make the window as narrow as a phone. Nothing is cut off.\n`);
    if (pr) put(o.ctx.out, 'pr.md', `## What does this PR do?\n\n${title}.\n\n## Why?\n\nThe ticket asks for it, and people ran into it every day.\n\n## Changes\n\n${files}\n\n## Screenshots\n\nBefore/after to be attached.\n\n## Test Plan\n\n1. Open the page. The change is there.\n`);
    put(o.ctx.out, 'draft.json', { outcome: 'done', ...(pr ? { title: `${code}: feat(demo): ${title.charAt(0).toLowerCase()}${title.slice(1)}`, labels: ['enhancement'] } : {}) });
  }

  // The files of a merge that hold both sides of a conflict, with what they look like solved.
  const solving = (o) => git(o.cwd, 'grep', '-l', '-e', '^<<<<<<< ', '--').split('\n').filter(Boolean).map((file) => { const both = fs.readFileSync(path.join(o.cwd, file), 'utf8'); return { file, both, ...(SOLVED[file] ?? { text: both.replace(/^(<{7}|={7}|>{7}).*\n/gm, ''), how: 'Both sides are in, one after the other.' }) }; });

  // One made-up turn: its events spread over turnMs, then what it leaves behind.
  function play(o) {
    const key = `${o.ticket ?? o.bot?.id}:${o.step}`; used[key] = (used[key] ?? 0) + 1; const n = used[key];
    const story = STORY[o.step] ?? STORY.chat; const role = o.bot?.role ?? 'senior';
    const blocked = o.step === 'plan' ? (n === 1 ? QUESTIONS[o.ticket] : n === 2 ? SECOND[o.ticket] : null) ?? null : null;
    const empty = o.step === 'plan' && o.ticket === 'demo-fails' && n <= 2; // talk and no plan
    const verdict = o.step === 'review-plan' && o.ticket === 'demo-shared' && n === 1 ? 'CHANGES' : undefined;
    const edits = CODING.has(o.step) && n === 1 ? EDITS[o.ticket] ?? [] : [];
    const both = o.step === 'solve' ? solving(o) : [];
    const parts = [];
    parts.push({ kind: 'think', text: blocked ? 'The ticket leaves one thing open, and guessing it would be wrong.' : empty ? 'The settings page looks fine to me as it is.' : story.think });
    for (const [tool, summary, line] of story.acts) parts.push({ kind: 'act', tool, summary, ...(line ? { line } : {}), id: `a${parts.length}` });
    edits.forEach((e, i) => {
      parts.push(() => { write(o, e); return { kind: 'act', tool: e.change === 'write' ? 'Write' : 'Edit', summary: path.basename(e.file), id: `e${i}` }; });
      parts.push({ kind: 'code', id: `e${i}`, file: path.join(o.cwd, e.file), change: e.change, ...(e.removed ? { removed: e.removed } : {}), added: e.added });
      parts.push({ kind: 'result', id: `e${i}`, ok: true });
      // An edit that did not go through: asked for, refused by the tool, and so never shown.
      if (e.failed) { parts.push({ kind: 'code', id: `f${i}`, file: path.join(o.cwd, e.failed.file), change: e.failed.change, removed: e.failed.removed, added: e.failed.added }); parts.push({ kind: 'result', id: `f${i}`, ok: false }); }
    });
    both.forEach((e, i) => {
      const [removed] = /^<{7}[\s\S]*?^>{7}.*$/m.exec(e.both) ?? ['']; const added = e.text.split('\n').filter((l) => l && !e.both.split('\n').includes(l)).join('\n');
      parts.push(() => { fs.writeFileSync(path.join(o.cwd, e.file), e.text); return { kind: 'act', tool: 'Edit', summary: path.basename(e.file), id: `s${i}` }; });
      parts.push({ kind: 'code', id: `s${i}`, file: path.join(o.cwd, e.file), change: 'edit', removed, added }); parts.push({ kind: 'result', id: `s${i}`, ok: true });
    });
    for (const [tool, summary, line] of story.after ?? []) { parts.push({ kind: 'act', tool, summary, ...(line ? { line } : {}), id: `b${parts.length}` }); parts.push({ kind: 'result', id: `b${parts.length - 1}`, ok: true }); }
    parts.push({ kind: 'say', text: blocked ? `I have a question for JB before I plan: ${blocked}` : empty ? 'I looked at the settings page. I think it is fine as it is.' : verdict === 'CHANGES' ? 'Two points before this plan can be built.' : story.say });
    const shownParts = parts.filter((p) => typeof p === 'function' || !['code', 'result'].includes(p.kind)).length;
    const gap = turnMs / (shownParts + 1);
    const events = parts.map((p) => async (opts) => { if (typeof p === 'function' || !['code', 'result'].includes(p.kind)) await sleep(gap); return typeof p === 'function' ? p(opts) : p; });
    return {
      events, costUsd: COST[role] ?? 0.1,
      effect: async () => { await sleep(gap); if (o.step === 'write') writeForQa(o); else if (o.step === 'solve') put(ticketDirOf(o), `solve-${o.attempt}.json`, { outcome: 'solved', summary: 'The ticket and development changed the same lines for different reasons. The result keeps both.', files: both.map(({ file, how }) => ({ file, how })), extra: [] }); else if (o.ticket != null && !empty) await leave(o, { verdict, blocked }); },
    };
  }
  const fake = fakeRunner(play);
  const runner = {
    ...fake,
    // The environment a real turn would get, kept beside each call: it is what the bot would see.
    startTurn: (opts) => fake.startTurn({ ...opts, env: botEnv(plainEnv(process.env), { stateDir, attempt: opts.attempt }) }),
  };

  // GitHub, made up: the pull requests of the demo's one address. Nothing of it leaves the PC.
  const opened = []; const pulls = {
    labels: async () => ({ ok: true, names: ['bug', 'documentation', 'enhancement'] }), find: async (at, branch) => ({ ok: true, pulls: opened.filter((p) => p.branch === branch) }),
    open: async (at, { branch, tip, title }) => { await sleep(Math.min(800, turnMs)); const number = opened.length + 41; const pull = { number, url: `https://github.invalid/${at.slug}/pull/${number}`, state: 'OPEN', head: tip, branch, title }; opened.unshift(pull); return { ok: true, pull }; },
  };

  // ---------- limits, the hand-run session, the door ----------

  let fiveHour = { name: '5-hour', used: 42, resetsAt: started + 90_000 };
  let onLimits = () => {};
  const limits = {
    get: (at = Date.now()) => ({
      claude: shown({ at, ok: true, plan: 'demo', windows: [fiveHour, { name: 'Weekly', used: 17, resetsAt: started + 4 * DAY }] }, at),
      codex: shown({ at, ok: true, plan: 'demo', windows: [{ name: '5-hour', used: 8, resetsAt: started + 3 * 3_600_000 }, { name: 'Weekly', used: 31, resetsAt: started + 5 * DAY }] }, at),
    }),
    // A new reading: a window that has passed its reset starts again.
    refresh: async () => { if (fiveHour.resetsAt < Date.now()) fiveHour = { name: '5-hour', used: 3, resetsAt: Date.now() + 5 * 3_600_000 }; onLimits(); return { ok: true }; },
  };
  const hand = () => [{ pid: 4242, kind: 'claude', cwd: path.join(home, 'Documents', 'cbs', 'site'), office: 'cbs', repo: null, working: true }];

  await raise(store, { ticket: null, bot: 'listener', kind: 'note', key: 'demo', question: 'Demo: this is a note', choices: ['OK'], blocking: false });

  return {
    demo: true, cfg, store, admission, runner, sandboxed, clickup, pulls, memory, home, hand, readPc, lists, stateDir, root, port,
    acmeDir: path.join(home, 'Clients', 'acme'),
    makeLimits: (onChange) => { onLimits = onChange; return limits; },
    // The one attachment of the demo is made up here: the demo opens no connection. `fetched` lists what was asked
    // for; setGuide changes what the attachment holds, and comment adds a comment to a ticket, as someone would in
    // ClickUp while the bots work.
    fetch: async (url) => { fetched.push(String(url)); return new Response(guide, { status: 200, headers: { 'content-type': 'text/markdown' } }); },
    fetched, setGuide: (text) => { guide = String(text); },
    comment: (id, text) => { said += 1; comments[id] = [{ id: String(9000 + said), comment_text: String(text), user: { id: 11, username: 'Design Ali' }, date: String(Date.now()) }, ...(comments[id] ?? [])]; },
    // A made-up Hubstaff: the demo asks no app on this PC.
    tracking: () => ({ at: Date.now() - 4000, ok: true, tracking: true, task: { id: 107, name: '[DM-107] Round prices to two decimals' }, project: { id: 1, name: 'Demo shop / Development' }, todayMin: 133 }),
    setup: () => [], blockers: () => [], notify: () => {}, stopAttempt: async () => {}, firstListenMs: 150, tickMs: Math.min(3000, Math.max(200, turnMs)),
    // How many real processes carry one of the demo's attempts: none, ever.
    get realStarts() { return [...new Set([...fake.calls.map((c) => c.attempt), ...world.specs.map((s) => s.attempt)])].reduce((n, a) => n + findAttempt(a).length, 0); },
    cleanup: async () => { fake.finish(); await Promise.race([fake.settled(), sleep(5000)]); fs.rmSync(root, { recursive: true, force: true }); },
  };
}
