// The pipeline of one ticket: which step follows which, decided from facts the Dispatcher read itself (Task 7),
// never from what a bot said.
const committed = (f) => Boolean(f.headMoved && f.clean);

// `after: 'commit'`: the Dispatcher commits after the turn, and the proof is read after that commit.
export const STEPS = {
  plan: { bot: 'senior', stage: 'Plan', needs: (f) => Boolean(f.planSha) },
  'review-plan': { bot: 'taqa', stage: 'Plan review', needs: (f) => Boolean(f.planVerdict) },
  'revise-plan': { bot: 'senior', stage: 'Plan review', needs: (f) => Boolean(f.planSha && f.planChanged) },
  implement: { bot: 'junior', stage: 'Implement', after: 'commit', needs: committed },
  'review-code': { bot: 'senior', stage: 'Code review', needs: (f) => Boolean(f.review) },
  correct: { bot: 'junior', stage: 'Code review', after: 'commit', needs: committed },
  takeover: { bot: 'senior', stage: 'Code review', after: 'commit', needs: committed },
  'double-check': { bot: 'taqa', stage: 'Double check', needs: (f) => Boolean(f.check) && !(f.check === 'clean' && f.visible && !f.pictures) },
  'fix-instructions': { bot: 'senior', stage: 'Double check', needs: (f) => Boolean(f.instructions) },
  fix: { bot: 'junior', stage: 'Double check', after: 'commit', needs: committed },
  'answer-junior': { bot: 'senior', stage: null, needs: (f) => Boolean(f.answers) }, // shown as the asking step's stage
  chat: { bot: null, stage: 'Chat', after: 'commit-if-changed', needs: () => true }, // the bot is the one JB wrote to
};

// What a turn of a step looks at. A TA/QA goes on in its conversation only while this is the same.
export const aboutOf = (step, { planSha = null, head = null } = {}) => `${step}:${(step === 'review-plan' ? planSha : head) ?? 'none'}`;

export const stageOf = (ticket) => STEPS[ticket.step]?.stage ?? STEPS[ticket.returnTo]?.stage ?? null;

// The one set of acceptance tests, used by nextMove and by placeTicket.
export const planOk = (f, cfg) => f.planVerdict === 'APPROVED' || (!cfg.codexReview && Boolean(f.planSha));
export const codeOk = (f) => f.review === 'accepted';
export const checkOk = (f, cfg) => !cfg.codexReview || (f.check === 'clean' && (!f.visible || Boolean(f.pictures)));

// Where a ticket stands by its facts alone: after chat, after a take-over, after a restart. It walks the
// pipeline in order and stops at the first thing that is not accepted. Changes that are not committed are
// committed by the Dispatcher first; that commit is newer than any review, so the review comes next.
export function placeTicket(f, ticket, cfg) {
  if (f.workTaken && !f.changed) return 'finish'; // JB took this very commit: nothing is asked of it any more
  if (!f.planSha) return 'plan';
  if (!planOk(f, cfg)) return f.planVerdict === 'CHANGES' ? 'revise-plan' : 'review-plan';
  if (!f.headMoved && !f.changed) return 'implement';
  if (f.changed || !f.review) return 'review-code';
  if (f.review === 'corrections') return 'correct';
  if (!cfg.codexReview) return 'finish';
  if (!f.check) return 'double-check';
  if (f.check === 'issues') return 'fix-instructions';
  if (f.visible && !f.pictures) return 'double-check';
  return 'finish';
}

const DEADLOCK = {
  plan: 'The Senior and the TA/QA did not agree on the plan in three rounds. Say how to go on: your words go to the Senior.',
  check: 'The double check found issues three times. Say how to go on: your words go to the Senior.',
};

// → { step, rounds, asks, returnTo } | { retry: true } | { finish: true } | { escalate: { kind, question } }
// The Dispatcher counts `failures`: it adds one on a retry and clears it on every other move.
export function nextMove(ticket, facts, cfg, turn) {
  const f = facts ?? {}; const step = ticket.step; const def = STEPS[step];
  const rounds = { plan: 0, code: 0, check: 0, ...ticket.rounds }; const asks = ticket.asks ?? 0;
  const failed = () => ((ticket.failures ?? 0) >= 1
    ? { escalate: { kind: 'failed', question: `The ${step} step failed twice${turn?.error ? ` (${turn.error})` : ''}. Say how to go on.` } } : { retry: true });
  const go = (next, change = {}) => ({ step: next, rounds: { ...rounds, ...change.rounds }, asks: change.asks ?? 0, returnTo: change.returnTo ?? null });
  const done = () => (cfg.codexReview ? go('double-check') : { finish: true });
  // standing: the plan whose work is on the branch already, as its Senior said and the branch shows. It is reviewed, not written again.
  const begin = () => go(ticket.standing && ticket.standing === f.planSha ? 'review-code' : 'implement');

  if (!def) return { escalate: { kind: 'failed', question: `The ticket is at a step the company does not know: ${step}.` } };
  // A turn that ended not ok, or that says it failed, is a failed attempt whatever files it left.
  // One that says it failed and puts a question asks it: the question is the way on, and a second try is not.
  const asksJb = f.result?.result === 'blocked' || (f.result?.result === 'failed' && Boolean(f.result.question?.trim()));
  if (!turn?.ok || (f.result?.result === 'failed' && !asksJb)) return failed();
  if (asksJb) {
    const question = f.result.question || f.result.summary || 'The bot stopped and gave no question.';
    if (def.bot !== 'junior') return { escalate: { kind: 'question', question } };
    // A Junior asks its Senior. The third question in one step hands the code to the Senior.
    return asks >= 2 ? go('takeover') : go('answer-junior', { asks: asks + 1, returnTo: step });
  }
  // The work is clean and only its pictures are missing. That is no failed check: when the TA/QA says why there are
  // none, or left them out twice (once, when JB has been asked before), JB decides whether the ticket finishes without them.
  if (step === 'double-check' && f.check === 'clean' && f.visible && !f.pictures) return f.noPictures || ticket.askedPictures || (ticket.failures ?? 0) >= 1 ? { escalate: { kind: 'pictures', question: 'OK to finish this ticket without screenshots?' } } : { retry: true };
  if (!def.needs(f)) return failed(); // talk without proof

  switch (step) {
    case 'plan': return cfg.codexReview ? go('review-plan') : begin();
    case 'revise-plan': return go('review-plan');
    case 'review-plan':
      if (f.planVerdict === 'APPROVED') return begin();
      return rounds.plan >= 2 ? { escalate: { kind: 'deadlock', question: DEADLOCK.plan } } : go('revise-plan', { rounds: { plan: rounds.plan + 1 } });
    case 'implement': case 'correct': return go('review-code');
    case 'fix': return go('review-code', { rounds: { code: 0 } }); // a new review, of the fix
    case 'review-code':
      if (f.review === 'accepted') return done();
      return rounds.code >= 1 ? go('takeover') : go('correct', { rounds: { code: rounds.code + 1 } });
    case 'takeover': return done();
    case 'double-check':
      if (f.check === 'clean') return { finish: true };
      return rounds.check >= 2 ? { escalate: { kind: 'deadlock', question: DEADLOCK.check } } : go('fix-instructions', { rounds: { check: rounds.check + 1 } });
    case 'fix-instructions': return go('fix');
    case 'answer-junior': return go(ticket.returnTo ?? 'implement', { asks }); // the asks of that step go on counting
    default: { // chat: the ticket is placed again by its facts
      const at = placeTicket(f, ticket, cfg);
      return at === 'finish' ? { finish: true } : go(at);
    }
  }
}
