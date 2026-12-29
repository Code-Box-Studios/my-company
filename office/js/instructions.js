// JB's own instructions for a ticket, as the ticket viewer shows them. No DOM in this file.

export const INSTRUCTIONS_MAX = 8000;
const WITH_BOTS = new Set(['queued', 'setup', 'steps', 'finish']);
const clockOf = (ms) => new Date(ms).toTimeString().slice(0, 5);

// mine: the ticket as the company has it (from /api/state), or nothing. draft: what JB typed since he opened the
// ticket, or null when he typed nothing. inList: the ticket is in JB's own list, so a bot can be put on it.
// → null (the viewer shows no box) | { mode, value, saved, changed, hint }
// mode 'queue': the bots do not have the ticket; the words go with "Put a bot on it".
// mode 'save': the bots have it; the words are saved with their own button and reach the next turn.
export function instructionsBox(mine, draft, inList, clock = clockOf) {
  const has = Boolean(mine && WITH_BOTS.has(mine.stage));
  if (!has && !inList) return null;
  const before = String(mine?.instructions?.text ?? ''); const saved = has ? before : '';
  const value = draft ?? before; const changed = has && value.trim() !== saved.trim();
  let hint;
  if (!has) hint = before && draft == null ? 'These are the instructions you gave the last time. Change them, or leave them as they are.' : 'Optional. Every bot that works on the ticket reads them, in every step.';
  else if (changed) hint = saved ? 'Changed, not saved yet.' : 'Not saved yet.';
  else if (saved) hint = `Saved${mine.instructions?.at ? ` at ${clock(mine.instructions.at)}` : ''}. Every bot reads them at the start of its next turn.`;
  else hint = 'None given. What you save here is read by every bot at the start of its next turn.';
  return { mode: has ? 'save' : 'queue', value, saved, changed, hint };
}
