// The ground plan: where the CEO room, each company and each repo office lie. No DOM and no Three.js in this file.
// A rectangle is { x, z, w, d } with (x, z) its corner of smallest x and z. The passage runs along z = 0.
import { roomOf } from './placement.js';

export const ROOM = { w: 16, d: 13 };       // one repo office
export const SHARED_D = 13;                 // the shared part of a company: game room, front desk, release, PR check
export const ACROSS = 4;                    // repo offices in a row
export const MAX_ROWS = 2;                  // a company has at most eight
export const CEO = { x: -9, z: -7, w: 18, d: 14 };
const GAP = 12;                             // the passage between two buildings
const PLOT = ACROSS * ROOM.w;               // a company's plot is as wide as its widest building, so no building ever moves

export function campus(offices) {
  const companies = (offices?.companies ?? []).map((c, i) => {
    const left = i % 2 === 0; const n = Math.floor(i / 2);
    const repos = (c.repos ?? []).slice(0, ACROSS * MAX_ROWS);
    const rows = Math.ceil(repos.length / ACROSS);
    const w = Math.max(2, Math.min(ACROSS, repos.length)) * ROOM.w; const d = SHARED_D + rows * ROOM.d;
    // The side that faces the CEO room stays where it is; the building grows away from it.
    const near = CEO.w / 2 + GAP + n * (PLOT + GAP);
    const x = left ? -near - w : near; const z = -SHARED_D / 2 - rows * ROOM.d;
    const rooms = repos.map((r, k) => {
      const col = k % ACROSS; const row = Math.floor(k / ACROSS);
      return { id: r.id, x: left ? x + w - (col + 1) * ROOM.w : x + col * ROOM.w, z: -SHARED_D / 2 - (row + 1) * ROOM.d, w: ROOM.w, d: ROOM.d };
    });
    return { id: c.id, x, z, w, d, door: [left ? x + w : x, 0], shared: { x, z: -SHARED_D / 2, w, d: SHARED_D }, rooms };
  });
  return { ceo: { ...CEO }, companies };
}

// Where a bot stands: { company, repo, room }. A bot whose turn runs is in its ticket's repo office; one with no
// ticket, or waiting, is in the game room of Browns Office.
export function standOf(bot, ticket, offices) {
  const room = roomOf(bot);
  const known = (id) => (offices?.companies ?? []).some((c) => c.id === id);
  const home = known('browns') ? 'browns' : offices?.companies?.[0]?.id ?? null;
  const company = known(ticket?.office?.company) ? ticket.office.company : home;
  if (room === 'door') return { company, repo: null, room };
  if (room === 'game' || !['plan', 'dev', 'review'].includes(room)) return { company: home, repo: null, room };
  const repo = (offices?.companies ?? []).find((c) => c.id === company)?.repos?.some((r) => r.id === ticket?.office?.repo) ? ticket.office.repo : null;
  return { company, repo, room };
}
