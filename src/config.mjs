// The company's settings: one JSON file outside the repo. A file that is missing gives the defaults; a file that
// is there and wrong stops the start, so a typo never runs as "the defaults".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { slugOf } from './pulls.mjs';

export const CONFIG_FILE = path.join(os.homedir(), '.config', 'my-company', 'config.json');

const DEFAULTS = {
  stateDir: '~/.local/state/my-company',
  port: 4517,
  repos: [],
  floors: { availGb: 4, pressure: 10, estGb: 0.6 },
  listenerMinutes: 15, // how often the ticket list is read from ClickUp by itself; Refresh in the office reads it at once
  limits: { minutes: 45, usd: 10 },
  heavyLock: '~/.cache/oxygenrx-heavy.lock',
  skillsDir: '~/.claude/skills',
  tools: { path: [], ro: [] },
  staffDefaults: { listener: { model: 'haiku', effort: null } },
};
const REPO_DEFAULTS = {
  office: 'browns',
  clickupLists: [],
  codexReview: true,
  uiGlobs: ['src/**/*.tsx', 'src/**/*.css', 'public/**', 'index.html', 'tailwind.config.*'],
};
const SETUP_DEFAULTS = { env: { from: null, keep: [], install: [] }, depFiles: [], modules: [], install: [], check: [] };
const RUN_DEFAULTS = { test: null, types: null, lint: null };

const expand = (p) => (typeof p !== 'string' ? p : p === '~' ? os.homedir() : p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);
const number = (value, name) => { if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`config: ${name} must be a number`); };

function repo(entry, i) {
  for (const key of ['name', 'path', 'worktreeDir']) if (typeof entry?.[key] !== 'string' || !entry[key]) throw new Error(`config: repo ${i + 1} has no ${key}`);
  const setup = entry.setup ?? {}; const land = entry.land ?? null; const at = `config: repo ${entry.name}`;
  if (land && (typeof land.url !== 'string' || !/^[^\s-]\S*$/.test(land.url))) throw new Error(`${at}: land.url must be the address of origin`);
  if (land && !(Array.isArray(land.published ?? []) && (land.published ?? []).every((n) => typeof n === 'string' && n))) throw new Error(`${at}: land.published must be a list of package names`);
  const from = setup.env?.from ?? null; if (from !== null && !(typeof from === 'string' && from && !path.isAbsolute(from) && !/^\.\.(\/|$)|^\.?\/?$|\/$/.test(path.posix.normalize(from)))) throw new Error(`${at}: setup.env.from must be a file of the repository`);
  // checks: what is run on a merge whose conflicts a bot solved, before JB is asked: [{ name, run: [argument, …] }].
  const checks = land?.checks ?? []; if (!Array.isArray(checks) || !checks.every((c) => c && typeof c === 'object' && typeof c.name === 'string' && c.name.trim() && c.name.length <= 40 && Array.isArray(c.run) && c.run.length && c.run.every((a) => typeof a === 'string' && a && !a.includes('\0')))) throw new Error(`${at}: land.checks must be a list of { "name": "Types", "run": ["a program", "an argument"] }`);
  if (new Set(checks.map((c) => c.name)).size !== checks.length) throw new Error(`${at}: land.checks names two checks alike`);
  // pr: when it is there, the company opens the pull request of a merged ticket and hands it to QA. as: the GitHub account; cc: whom a QA brief names.
  const pr = land?.pr ?? null; const slug = pr === null ? null : slugOf(land.url); const cc = pr?.cc ?? []; const line = (x) => typeof x === 'string' && x.trim() === x && x.length > 0 && x.length <= 80 && !/[\r\n[\]()]/.test(x);
  if (pr !== null && !(pr && typeof pr === 'object' && !Array.isArray(pr) && Object.keys(pr).every((k) => ['as', 'cc'].includes(k)) && typeof pr.as === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(pr.as) && Array.isArray(cc) && cc.length <= 10 && cc.every((c) => c && typeof c === 'object' && line(c.name) && typeof c.id === 'string' && /^\d{1,20}$/.test(c.id)))) throw new Error(`${at}: land.pr must be { "as": the GitHub account, "cc": [{ "name": "A name", "id": "the number of that person in ClickUp" }], may be left out }`);
  if (pr !== null && !slug) throw new Error(`${at}: land.pr needs a land.url like git@github.com:owner/name.git`);
  // about: what the repository is, in a few words. A Senior reads it when the code of a ticket is not where it looked.
  const about = entry.about ?? null; if (about !== null && !(typeof about === 'string' && about.trim() && about.length <= 300 && !/[\r\n]/.test(about))) throw new Error(`${at}: about must be one line of at most 300 characters`);
  // modules: the node_modules folders of the packages in a workspace, beside the one at the top.
  const modules = setup.modules ?? []; if (!Array.isArray(modules) || !modules.every((m) => typeof m === 'string' && /^[^/].*\/node_modules$/.test(m) && !m.split('/').includes('..'))) throw new Error(`${at}: setup.modules must be a list of folders such as packages/ui/node_modules`);
  // pictures: the company takes the screenshots of a double check itself, with this tool. Without it the TA/QA is told to.
  // env: made-up settings for the app in the box, which has none of its own.
  const pictures = entry.pictures ?? null; const tool = pictures && typeof pictures === 'object' && !Array.isArray(pictures) && Object.keys(pictures).every((k) => ['tool', 'env'].includes(k)) ? expand(pictures.tool) : null; const shown = pictures?.env === undefined ? {} : pictures.env;
  if (pictures !== null && !(typeof tool === 'string' && path.isAbsolute(tool) && shown && typeof shown === 'object' && !Array.isArray(shown) && Object.entries(shown).every(([k, v]) => /^VITE_[A-Z0-9_]{1,60}$/.test(k) && typeof v === 'string' && v.length <= 300 && !v.includes('\0')))) throw new Error(`${at}: pictures must be { "tool": the folder of the double-check-and-show skill, "env": made-up VITE_ settings, may be left out }`);
  return {
    ...REPO_DEFAULTS, ...entry, about, pictures: pictures && { tool: path.normalize(tool), env: { ...shown } },
    path: expand(entry.path), worktreeDir: expand(entry.worktreeDir),
    setup: { ...SETUP_DEFAULTS, ...setup, env: { ...SETUP_DEFAULTS.env, ...(setup.env ?? {}), from: from && path.posix.normalize(from) } },
    run: { ...RUN_DEFAULTS, ...(entry.run ?? {}) },
    land: land && { url: land.url, published: land.published ?? [], checks: checks.map(({ name, run }) => ({ name, run })), ...(pr ? { pr: { as: pr.as, cc: cc.map(({ name, id }) => ({ name, id })), slug } } : {}) }, // without it nothing of this repository is ever sent
  };
}

export function loadConfig(file = CONFIG_FILE) {
  let given = {};
  if (fs.existsSync(file)) {
    try { given = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw new Error(`config: ${file} cannot be read as JSON (${e.message})`); }
    if (!given || typeof given !== 'object' || Array.isArray(given)) throw new Error(`config: ${file} must hold one JSON object`);
  }
  const cfg = {
    ...DEFAULTS, ...given,
    floors: { ...DEFAULTS.floors, ...(given.floors ?? {}) },
    limits: { ...DEFAULTS.limits, ...(given.limits ?? {}) },
    tools: { ...DEFAULTS.tools, ...(given.tools ?? {}) },
    staffDefaults: { ...DEFAULTS.staffDefaults, ...(given.staffDefaults ?? {}) },
  };
  number(cfg.port, 'port'); number(cfg.listenerMinutes, 'listenerMinutes');
  for (const k of Object.keys(DEFAULTS.floors)) number(cfg.floors[k], `floors.${k}`);
  for (const k of Object.keys(DEFAULTS.limits)) number(cfg.limits[k], `limits.${k}`);
  for (const k of ['path', 'ro']) if (!Array.isArray(cfg.tools[k])) throw new Error(`config: tools.${k} must be a list`);
  if (!Array.isArray(cfg.repos)) throw new Error('config: repos must be a list');

  cfg.stateDir = expand(cfg.stateDir); cfg.heavyLock = expand(cfg.heavyLock); cfg.skillsDir = expand(cfg.skillsDir);
  cfg.tools = { path: cfg.tools.path.map(expand), ro: cfg.tools.ro.map(expand) };
  cfg.repos = cfg.repos.map(repo);
  const names = cfg.repos.map((r) => r.name);
  const twice = names.find((n, i) => names.indexOf(n) !== i);
  if (twice) throw new Error(`config: repo ${twice} is named twice`);
  return cfg;
}
