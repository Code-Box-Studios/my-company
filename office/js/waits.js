// What a bot that has a ticket and no turn waits for, in words JB can act on: who works on the ticket now, what holds
// the next turn back, and who comes next with what. No DOM in this file.
import { displayName, nameWithRole } from './ceo-screen.js';

// Each step: which bot of the team does it, and what that bot does, as the end of a sentence about it.
const STEP = {
  plan: ['senior', 'writes the plan'], 'review-plan': ['taqa', 'checks the plan'], 'revise-plan': ['senior', 'changes the plan'],
  implement: ['junior', 'writes the code'], 'review-code': ['senior', 'reviews the code'], correct: ['junior', 'corrects the code'], takeover: ['senior', 'finishes the code'],
  'double-check': ['taqa', 'checks the finished work'], 'fix-instructions': ['senior', 'writes down how to fix what the check found'], fix: ['junior', 'fixes what the check found'],
  'answer-junior': ['senior', "answers the Junior's question"], chat: [null, 'reads what you wrote'], solve: [null, 'solves the conflicts with development'], write: [null, 'writes the pull request and the QA brief'],
};
export const doesOf = (step) => STEP[step]?.[1] ?? (step ? `does the step ${step}` : 'goes on');
const STAGE = { queued: 'It is in the queue until a team is free.', setup: 'The company sets the ticket up: its branch, its folder and its papers.', finish: 'The company finishes the ticket: it moves to dev review in ClickUp.' };
const clock = (ms) => new Date(ms).toTimeString().slice(0, 5);

// Who takes the next turn of a ticket. → the bot of the staff | null
export const nextBot = (t, staff) => (t?.team == null ? null : (staff ?? []).find((b) => b.team === t.team && b.role === STEP[t.step]?.[0]) ?? null);
// What holds the next turn of a ticket back, or '' when nothing does.
export function heldBack(t, state) {
  if (state?.paused) return state.pausedWhy ? `The company is paused: ${state.pausedWhy}` : 'The company is paused. Press "Paused: resume" at the top to go on.';
  return t?.pending?.why ? `Held back: ${t.pending.why}. It starts by itself when that has passed.` : '';
}
// bot: a bot of the staff; t: the ticket its team has, as /api/state or /api/bot gives it.
// → { chip, text, door? } | null for a bot that works, or that has no ticket. door: the item that waits for JB.
export function waitsFor(bot, t, state) {
  if (!bot || !t || bot.status === 'working') return null;
  const staff = state?.staff ?? []; const code = t.code ?? 'the ticket';
  const card = t.stage === 'built' ? t.land?.card ?? t.qa?.card ?? null : null; if (card) { const d = (state?.door ?? []).find((x) => x.id === card); return { chip: 'Waits for you', text: d?.ask?.need || `${code} waits for your ${t.land?.card ? 'review' : 'answer'}.`, door: card }; }
  if (t.waiting?.jb) return { chip: 'You have it', text: `You took ${code} yourself. The bots go on when you give it back.` };
  if (t.waiting?.door || t.waiting?.hold) { const d = (state?.door ?? []).find((x) => x.id === t.waiting.door); return { chip: 'Waits for you', text: d?.ask?.need || d?.question || `${code} needs your answer.`, door: t.waiting.door ?? null }; }
  const cur = t.turn ? staff.find((b) => b.id === t.turn.bot) : null;
  if (cur && cur.id !== bot.id) return { chip: `Waits for ${displayName(cur)}`, text: `${nameWithRole(cur)} ${doesOf(t.turn.step)}${t.turn.startedAt ? `, since ${clock(t.turn.startedAt)}` : ''}.` };
  const held = heldBack(t, state); const next = nextBot(t, staff);
  const then = STAGE[t.stage] ?? (next ? `Next: ${next.id === bot.id ? 'it' : nameWithRole(next)} ${doesOf(t.step)}.${held ? '' : ' That starts in a moment.'}` : '');
  const chip = state?.paused ? 'Paused' : t.pending?.why ? 'Held back' : next && next.id !== bot.id ? `Waits for ${displayName(next)}` : 'Its turn is next';
  return { chip, text: [then, held].filter(Boolean).join(' ') || 'Its next turn starts in a moment.' };
}
