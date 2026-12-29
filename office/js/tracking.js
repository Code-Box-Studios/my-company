// The Hubstaff line of the head card: which task JB tracks his time on, and whether the timer runs.
import { codeOf, titleOf } from './tickets.js';

const span = (min) => (min < 60 ? `${min} min` : min % 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min / 60} h`);

// h = the Hubstaff reading of the state, or null when this PC has no Hubstaff. rows = the tickets the page lists.
// → null (nothing to show) | { tone: 'on' | 'off' | 'none', head, code, name, project, today, ticket }
// ticket: the id of the listed ticket with the same code, so the line can open it. null when there is none.
export function trackingLine(h, rows = []) {
  if (!h) return null;
  if (!h.ok) return { tone: 'none', head: 'Not read', code: '', name: String(h.why ?? 'not read'), project: '', today: '', ticket: null };
  const task = h.task?.name ?? ''; const code = codeOf(task);
  const ticket = code ? (rows ?? []).find((r) => codeOf(r.name) === code)?.id ?? null : null;
  const today = typeof h.todayMin === 'number' && h.todayMin >= 0 ? `${span(h.todayMin)} today` : '';
  // With no task picked, time goes on the project alone.
  const name = task ? titleOf(task) : h.project?.name ?? '';
  return { tone: h.tracking ? 'on' : 'off', head: h.tracking ? 'Tracking' : name ? 'Timer stopped. Last:' : 'Timer stopped', code, name, project: task ? h.project?.name ?? '' : '', today, ticket };
}
