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

// The list the Offices dialog draws. Every placed office can be renamed; only what JB added can be removed.
export function officeRows(offices) {
  const rows = [];
  for (const c of offices?.companies ?? []) {
    rows.push({ id: c.id, name: c.name ?? c.id, kind: 'company', depth: 0, canRename: true, canRemove: !c.builtin, note: '', repos: (c.repos ?? []).length });
    for (const r of c.repos ?? []) rows.push({ id: r.id, name: r.name ?? r.id, kind: 'repo', depth: 1, canRename: true, canRemove: !r.fromConfig, note: r.fromConfig ? 'from the config file' : '', repos: 0 });
  }
  for (const r of offices?.unplaced ?? []) rows.push({ id: r.id, name: r.name ?? r.id, kind: 'repo', depth: 0, canRename: false, canRemove: false, note: 'the config file names an office that does not exist', repos: 0 });
  return rows;
}
