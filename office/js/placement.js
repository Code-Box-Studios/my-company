// Where a bot stands, from what it is doing. No DOM in this file.

const BY_STEP = {
  plan: 'plan', 'revise-plan': 'plan', 'fix-instructions': 'plan', 'answer-junior': 'plan',
  implement: 'dev', correct: 'dev', fix: 'dev', takeover: 'dev',
  'review-plan': 'review', 'review-code': 'review', 'double-check': 'review',
};
const BY_ROLE = { senior: 'plan', junior: 'dev', taqa: 'review', branch: 'release', 'pr-checker': 'prcheck', listener: 'frontdesk' };

// → 'plan' (a Senior's desk under the whiteboard) | 'dev' (a Junior's desk) | 'review' (the booth) | 'release' | 'prcheck' | 'frontdesk' | 'game' | 'door'
export function roomOf(bot) {
  if (!bot) return 'game';
  if (bot.status === 'door') return 'door';
  if (bot.status !== 'working') return 'game';
  return BY_STEP[bot.step] ?? BY_ROLE[bot.role] ?? 'game';
}
