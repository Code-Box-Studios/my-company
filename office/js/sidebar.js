// What the left side shows for a view, and the rows of the Offices dialog. No DOM in this file.

const names = (t, key) => new Set((t.offices ?? []).map((o) => o[key]).filter(Boolean));

// view = { at: 'campus' } | { at: 'ceo' } | { at: 'company', id } | { at: 'repo', id }
// → { kind: 'tickets', title, groups: [{ company, name, tickets }] } | { kind: 'sessions', title, sessions }
export function sidebarFor(view, offices, tickets, hand) {
  const companies = offices?.companies ?? []; const rows = tickets ?? []; const sessions = hand ?? [];
  if (view?.at === 'company' || view?.at === 'repo') {
    const company = companies.find((c) => (view.at === 'company' ? c.id === view.id : (c.repos ?? []).some((r) => r.id === view.id)));
    const repo = view.at === 'repo' ? company?.repos.find((r) => r.id === view.id) : null;
    const place = repo ?? company;
    if (place) {
      const title = repo ? `${repo.name}` : company.name;
      if (!(place.lists ?? []).length) return { kind: 'sessions', title, sessions: sessions.filter((s) => (repo ? s.repo === repo.id : s.office === company.id)) };
      const mine = rows.filter((t) => (repo ? names(t, 'repo').has(repo.id) : names(t, 'company').has(company.id)));
      return { kind: 'tickets', title, groups: [{ company: company.id, name: title, tickets: mine }] };
    }
  }
  const groups = companies.map((c) => ({ company: c.id, name: c.name, tickets: rows.filter((t) => names(t, 'company').has(c.id)) })).filter((g) => g.tickets.length);
  const other = rows.filter((t) => !(t.offices ?? []).length);
  if (other.length) groups.push({ company: null, name: 'Other lists', tickets: other });
  return { kind: 'tickets', title: 'My tickets', groups };
}

// The repo offices whose bots take tickets of this ClickUp list, hidden or not.
export const roomsFor = (offices, listId) => (listId == null ? [] : (offices?.companies ?? []).flatMap((c) => c.repos ?? []).filter((r) => r.staffed && (r.lists ?? []).includes(String(listId))));
// Which ticket is in which office, as one text: when it changes, the list on the left is read again.
export const placesOf = (tickets) => Object.values(tickets ?? {}).filter((t) => t.stage !== 'dropped').map((t) => `${t.id}:${t.repo}`).sort().join(' ');
// The one a ticket goes to when JB does not say: the one he picked, the one that had it, the one he looks at, the first.
export const roomOf = (rooms, { picked = null, repo = null, view = null } = {}) => rooms.find((r) => r.id === picked) ?? rooms.find((r) => r.config === repo) ?? rooms.find((r) => view?.at === 'repo' && r.id === view.id) ?? rooms[0] ?? null;

// The offices JB has not hidden: what the campus, the picker and the ticket list show. A hidden company takes its
// repo offices out of sight with it.
export function shownOffices(offices) {
  if (!offices) return offices;
  return { ...offices, companies: (offices.companies ?? []).filter((c) => !c.hidden).map((c) => ({ ...c, repos: (c.repos ?? []).filter((r) => !r.hidden) })) };
}
// How many offices are out of sight: each hidden company, and each hidden repo office of a company that shows.
export const hiddenCount = (offices) => (offices?.companies ?? []).reduce((n, c) => n + (c.hidden ? 1 : (c.repos ?? []).filter((r) => r.hidden).length), 0);

// The list the Offices dialog draws, of every office, hidden or not. Every placed office can be renamed; only what
// JB added can be removed; every office but the one the bots live in can be hidden.
// hidden: JB hid this one. unseen: it is out of sight, by itself or with its company.
export function officeRows(offices) {
  const rows = [];
  for (const c of offices?.companies ?? []) {
    rows.push({ id: c.id, name: c.name ?? c.id, kind: 'company', depth: 0, canRename: true, canRemove: !c.builtin, canHide: !c.home, hidden: Boolean(c.hidden), unseen: Boolean(c.hidden), note: '', repos: (c.repos ?? []).length });
    for (const r of c.repos ?? []) rows.push({ id: r.id, name: r.name ?? r.id, kind: 'repo', depth: 1, company: c.name ?? c.id, canRename: true, canRemove: !r.fromConfig, canHide: true, hidden: Boolean(r.hidden), unseen: Boolean(r.hidden || c.hidden), note: r.fromConfig ? 'from the config file' : '', repos: 0 });
  }
  for (const r of offices?.unplaced ?? []) rows.push({ id: r.id, name: r.name ?? r.id, kind: 'repo', depth: 0, canRename: false, canRemove: false, canHide: false, hidden: false, unseen: false, note: 'the config file names an office that does not exist', repos: 0 });
  return rows;
}

// What the dialog says when an office was hidden. A hidden company takes its tickets out of the list. A hidden repo
// office does not: the tickets are its company's, and a ticket of JB's never leaves his list because a room is out of
// sight.
export const hiddenWords = (row) => (row?.kind === 'repo'
  ? `Hidden. It is off the campus and out of the office picker. Its tickets stay in the list of ${row.company || 'its company'}. Nothing was removed, and "Show" brings it back.`
  : 'Hidden. It is off the campus and out of the office picker, and its tickets are out of the list. Nothing was removed, and "Show" brings it back.');

// The offices JB can go to, for the picker in the views bar: each company, and under it its repo offices. `busy`
// counts who works where ({ co: { id: n }, repo: { id: n } }). The value of a row is its view, as JSON.
const viewKey = (at, id) => JSON.stringify({ at, id });
export function placeChoices(offices, busy = {}) {
  const rows = [];
  for (const c of offices?.companies ?? []) {
    rows.push({ value: viewKey('company', c.id), label: c.name, depth: 0, badge: busy.co?.[c.id] ?? 0, badgeTitle: 'working here' });
    for (const r of c.repos ?? []) rows.push({ value: viewKey('repo', r.id), label: r.name, depth: 1, mono: true, hint: c.name, badge: busy.repo?.[r.id] ?? 0, badgeTitle: 'working here' });
  }
  return rows;
}
// What the picker's button says: the office in view, or "Offices" when JB looks at none.
export function placeLabel(view, offices) {
  const cos = offices?.companies ?? [];
  if (view?.at === 'company') { const c = cos.find((x) => x.id === view.id); if (c) return { text: c.name, value: viewKey('company', c.id), in: true, company: c.name, repo: null }; }
  if (view?.at === 'repo') { for (const c of cos) { const r = (c.repos ?? []).find((x) => x.id === view.id); if (r) return { text: `${c.name} / ${r.name}`, value: viewKey('repo', r.id), in: true, company: c.name, repo: r.name }; } }
  return { text: 'Offices', value: '', in: false, company: null, repo: null };
}
