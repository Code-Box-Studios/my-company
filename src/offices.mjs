// The offices of the campus. A company is a building; a repo office is a room of one company. Two companies are
// built in, and every repository of the config file is a room. JB adds more from the office page: those are kept in
// the state and are for watching only. Where the bots work is decided by the config file alone, never from here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const BUILTIN = [
  { id: 'browns', name: 'Browns Office', folder: '~/Documents/Github' },
  { id: 'cbs', name: 'Code Box Studios', folder: '~/Documents/cbs' },
];
export const MAX_COMPANIES = 8;
export const MAX_REPOS = 8; // in one company
// Letters, digits, spaces and a few marks: a name can carry no markup, no quote mark, no slash and no line break.
export const OFFICE_NAME = /^[\p{L}\p{N} .,'&()+-]{1,40}$/u;
const STAFFED = 'browns'; // the one company whose config repos the bots work in

const under = (dir, root) => dir === root || dir.startsWith(root + path.sep);
const expand = (folder, home) => (folder === '~' ? home : folder.startsWith('~/') ? path.join(home, folder.slice(2)) : folder);
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'office';
function freeId(base, taken) {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

// → { companies: [{ id, name, folder, builtin, home, hidden, lists, repos: [room] }], unplaced: [room] }
// room = { id, name, company, folder, folders, lists, fromConfig, staffed, hidden }
// hidden: JB took the office out of sight. It says only what the page draws: where the bots work, which ticket
// belongs to which office and where a folder is shown are the same for a hidden office. home: where the bots live.
export function officesOf(state, cfg, home = os.homedir()) {
  const saved = state?.offices ?? {}; const names = saved.names ?? {}; const out = new Set(saved.hidden ?? []);
  const companies = [
    ...BUILTIN.map((c) => ({ id: c.id, name: names[c.id] ?? c.name, folder: expand(c.folder, home), builtin: true })),
    ...(saved.companies ?? []).map((c) => ({ id: c.id, name: c.name, folder: c.folder, builtin: false })),
  ].map((c) => ({ ...c, home: c.id === STAFFED, hidden: out.has(c.id), lists: [], repos: [] }));
  const byId = new Map(companies.map((c) => [c.id, c])); const unplaced = [];
  // JB added the office first and the bots began to work in its folder later: one office, with the name he gave it.
  const added = (saved.repos ?? []).map((r) => ({ ...r, at: real(r.folder) })); const taken = new Set();

  for (const r of cfg?.repos ?? []) {
    const key = r.office ?? STAFFED; const co = byId.get(key) ?? null; const id = `${co ? co.id : 'unplaced'}/${r.name}`;
    const was = co ? added.find((x) => x.company === co.id && x.at === real(r.path)) : null; if (was) taken.add(was.id);
    const room = {
      id, name: names[id] ?? was?.name ?? r.name, ...(was ? { was: was.id } : {}), company: co?.id ?? null, folder: r.path, folders: [r.path, r.worktreeDir].filter(Boolean),
      lists: (r.clickupLists ?? []).map(String), fromConfig: true, config: r.name,
      staffed: Boolean(co) && key === STAFFED, // only the config file's own word makes a place the bots work
      hidden: out.has(id) || (was ? out.has(was.id) : false),
    };
    (co ? co.repos : unplaced).push(room);
  }
  for (const r of saved.repos ?? []) {
    if (taken.has(r.id)) continue;
    const co = byId.get(r.company);
    if (co) co.repos.push({ id: r.id, name: r.name, company: co.id, folder: r.folder, folders: [r.folder], lists: [], fromConfig: false, staffed: false, hidden: out.has(r.id) });
  }
  for (const c of companies) c.lists = [...new Set(c.repos.flatMap((r) => r.lists))];
  return { companies, unplaced };
}

// The repositories of the config file that a bot may work in.
export function staffedRepos(cfg, offices = officesOf({}, cfg)) {
  const names = new Set(offices.companies.flatMap((c) => c.repos).filter((r) => r.staffed).map((r) => r.config));
  return (cfg?.repos ?? []).filter((r) => names.has(r.name));
}

function nameWhy(name) {
  if (typeof name !== 'string' || !OFFICE_NAME.test(name.trim())) return 'a name is 1 to 40 letters, digits, spaces and the marks . , \' & ( ) + -';
  return null;
}

// → { ok: true, folder } with the real path, or { ok: false, why }.
function folderOf(given, { cfg, home }) {
  if (typeof given !== 'string' || !given.trim()) return { ok: false, why: 'give the folder as a full path, or one that starts with ~' };
  const asked = expand(given.trim(), home);
  if (!path.isAbsolute(asked)) return { ok: false, why: 'give the folder as a full path, or one that starts with ~' };
  let stat; try { stat = fs.statSync(asked); } catch { return { ok: false, why: `${given.trim()} does not exist` }; }
  if (!stat.isDirectory()) return { ok: false, why: `${given.trim()} is not a folder` };
  const folder = real(asked); const homeReal = real(home);
  if (folder === homeReal) return { ok: false, why: 'that is your home folder itself: give a folder inside it' };
  if (!under(folder, homeReal)) return { ok: false, why: 'an office has to be inside your home folder' };
  if (cfg?.stateDir && under(folder, real(cfg.stateDir))) return { ok: false, why: "that is the company's own state folder" };
  return { ok: true, folder };
}

// One change of what JB added, checked and written in the same update so that two requests cannot both pass.
async function change(store, work) {
  let out = { ok: false, why: 'nothing was changed' };
  await store.update((st) => {
    const offices = { companies: [...(st.offices?.companies ?? [])], repos: [...(st.offices?.repos ?? [])], names: { ...(st.offices?.names ?? {}) }, hidden: [...(st.offices?.hidden ?? [])] };
    out = work(offices, st);
    if (out.ok) st.offices = offices;
  });
  return out;
}

export function addCompany(store, { name, folder } = {}, { cfg, home = os.homedir() } = {}) {
  return change(store, (mine, st) => {
    const bad = nameWhy(name); if (bad) return { ok: false, why: bad };
    const { companies } = officesOf(st, cfg, home); const title = name.trim();
    if (companies.some((c) => same(c.name, title))) return { ok: false, why: `there is already a company named ${title}` };
    const f = folderOf(folder, { cfg, home }); if (!f.ok) return f;
    const other = companies.find((c) => real(c.folder) === f.folder);
    if (other) return { ok: false, why: `${other.name} already has that folder` };
    if (companies.length >= MAX_COMPANIES) return { ok: false, why: `the campus holds ${MAX_COMPANIES} companies: remove one first` };
    const office = { id: freeId(`co-${slugOf(title)}`, new Set(companies.map((c) => c.id))), name: title, folder: f.folder };
    mine.companies.push(office);
    return { ok: true, office };
  });
}

export function addRepoOffice(store, { name, company, folder } = {}, { cfg, home = os.homedir() } = {}) {
  return change(store, (mine, st) => {
    const bad = nameWhy(name); if (bad) return { ok: false, why: bad };
    const { companies } = officesOf(st, cfg, home); const title = name.trim();
    const co = companies.find((c) => c.id === company);
    if (!co) return { ok: false, why: 'there is no company with that id: add the company first' };
    if (co.repos.some((r) => same(r.name, title))) return { ok: false, why: `${co.name} already has a repo office named ${title}` };
    const f = folderOf(folder, { cfg, home }); if (!f.ok) return f;
    if (!fs.existsSync(path.join(f.folder, '.git'))) return { ok: false, why: 'that folder is not a git repository' };
    const other = companies.flatMap((c) => c.repos).find((r) => real(r.folder) === f.folder);
    if (other) return { ok: false, why: `the repo office ${other.name} already has that folder` };
    if (co.repos.length >= MAX_REPOS) return { ok: false, why: `a company holds ${MAX_REPOS} repo offices: remove one first` };
    const office = { id: freeId(`${co.id}/${slugOf(title)}`, new Set(co.repos.map((r) => r.id))), name: title, company: co.id, folder: f.folder };
    mine.repos.push(office);
    return { ok: true, office };
  });
}

// What an id names: { kind: 'company'|'repo', office, siblings }, or null.
function lookup(id, offices) {
  const co = offices.companies.find((c) => c.id === id);
  if (co) return { kind: 'company', office: co, siblings: offices.companies };
  for (const c of offices.companies) { const r = c.repos.find((x) => x.id === id); if (r) return { kind: 'repo', office: r, siblings: c.repos }; }
  return null;
}

export function renameOffice(store, id, name, { cfg, home = os.homedir() } = {}) {
  return change(store, (mine, st) => {
    const found = lookup(id, officesOf(st, cfg, home));
    if (!found) return { ok: false, why: 'there is no office with that id' };
    const bad = nameWhy(name); if (bad) return { ok: false, why: bad };
    const title = name.trim();
    if (found.siblings.some((o) => o.id !== id && same(o.name, title))) return { ok: false, why: `there is already ${found.kind === 'company' ? 'a company' : 'a repo office'} named ${title}` };
    const own = (found.kind === 'company' ? mine.companies : mine.repos).findIndex((o) => o.id === id);
    if (own === -1) mine.names[id] = title; // built in, or from the config file: only its name on the door changes
    else if (found.kind === 'company') mine.companies[own] = { ...mine.companies[own], name: title };
    else mine.repos[own] = { ...mine.repos[own], name: title };
    return { ok: true, office: { id, name: title } };
  });
}

export function removeOffice(store, id, { cfg, home = os.homedir() } = {}) {
  return change(store, (mine, st) => {
    const found = lookup(id, officesOf(st, cfg, home));
    if (!found) return { ok: false, why: 'there is no office with that id' };
    if (found.kind === 'company') {
      if (found.office.builtin) return { ok: false, why: `${found.office.name} is built in: it can be renamed, not removed` };
      if (found.office.repos.some((r) => r.fromConfig)) return { ok: false, why: `the config file puts a repository in ${found.office.name}: change the config file first` };
      mine.companies = mine.companies.filter((c) => c.id !== id); mine.repos = mine.repos.filter((r) => r.company !== id);
    } else {
      if (found.office.fromConfig) return { ok: false, why: `${found.office.name} comes from the config file: it can be renamed, not removed` };
      mine.repos = mine.repos.filter((r) => r.id !== id);
    }
    for (const key of Object.keys(mine.names)) if (key === id || key.startsWith(`${id}/`)) delete mine.names[key];
    mine.hidden = mine.hidden.filter((x) => x !== id && !x.startsWith(`${id}/`));
    return { ok: true };
  });
}

// JB takes an office out of sight, or brings it back. Any office can be hidden, also a built-in one and one of the
// config file, which cannot be removed. The company the bots live in stays: a bot at work must be somewhere.
export function hideOffice(store, id, hide, { cfg, home = os.homedir() } = {}) {
  return change(store, (mine, st) => {
    if (typeof hide !== 'boolean') return { ok: false, why: 'hidden is true or false' };
    const found = lookup(id, officesOf(st, cfg, home));
    if (!found) return { ok: false, why: 'there is no office with that id' };
    if (hide && found.kind === 'company' && found.office.home) return { ok: false, why: `the bots live in ${found.office.name}: it stays on the campus. Its repo offices can be hidden one by one` };
    mine.hidden = hide ? [...new Set([...mine.hidden, id])] : mine.hidden.filter((x) => x !== id && x !== found.office.was);
    return { ok: true, office: { id, hidden: hide } };
  });
}

// Where a working folder is shown: the room whose folder holds it, else the building whose folder holds it.
export function placeOf(cwd, offices) {
  if (typeof cwd !== 'string' || !cwd) return { company: null, repo: null };
  const longest = (list) => list.filter((x) => under(cwd, x.root)).sort((a, b) => b.root.length - a.root.length)[0] ?? null;
  const room = longest(offices.companies.flatMap((c) => c.repos.flatMap((r) => r.folders.map((root) => ({ root, r })))));
  if (room) return { company: room.r.company, repo: room.r.id };
  const co = longest(offices.companies.map((c) => ({ root: c.folder, c })));
  return { company: co?.c.id ?? null, repo: null };
}

// Every room whose ClickUp lists hold the ticket's list. A list two repositories share gives both.
export function officesOfTicket(ticket, offices) {
  const list = ticket?.listId == null ? null : String(ticket.listId);
  if (list == null) return [];
  return offices.companies.flatMap((c) => c.repos.filter((r) => r.lists.includes(list)).map((r) => ({ company: c.id, repo: r.id })));
}
