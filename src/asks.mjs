// What JB is asked at his door, as a card that stands on its own: what is needed from him, why, what each answer
// does, and which one is recommended. A bot writes the card for its own question; the company writes it for
// everything else. Nothing here reads a file or changes the state.
import { FIRST, ROOM, SMALL } from './disk.mjs';

const text = (v, max) => { const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''; return s.length > max ? `${s.slice(0, max - 1)}…` : s; };

export const SKIP_PICTURES = 'Finish without screenshots';
export const TAKE_PICTURES = 'Take the screenshots';
export const FOLLOW_CHECK = 'Follow the TA/QA';
export const KEEP_PLAN = "Keep the Senior's plan";
export const ACCEPT_WORK = 'Accept the work as it is';
export const FIX_WORK = 'Fix what it found';
export const MERGE = 'Merge into development';
export const SEND_BACK = 'Send it back';
export const MERGE_MINE = 'I merge it myself';
export const FINISH = 'Finish the ticket';
export const SOLVE_AGAIN = 'Solve it differently';
// The cards of a finished ticket (src/landing.mjs). What JB answers on them is for the company, not for a bot's brief.
export const LANDING = new Set(['review', 'conflict', 'solved', 'merge-question', 'merge-held']);
// The cards of a merged ticket on its way to QA (src/handover.mjs). The same holds for them.
export const HANDOVER = new Set(['qa-held', 'qa-question', 'qa-back']);
const QA = { SWAP: 'Go on with the new one', AGAIN: 'Try again', MINE: 'I do it myself', PART: 'Go on with these', THERE: 'It is there', RESEND: 'Post it again', YES: 'Yes, it is', NO: "No, post the company's", READY: 'Set it to ready for qa again', LEAVE: 'Leave it' };

// What the company does by itself when JB picks one of its own options. The option carries it as `act`; an option a
// bot wrote never does, so what a bot calls its option decides nothing.
const ACT = { [SKIP_PICTURES]: 'skip-pictures', [KEEP_PLAN]: 'keep-plan', [ACCEPT_WORK]: 'accept-work', [MERGE]: 'merge', [SEND_BACK]: 'back', [MERGE_MINE]: 'mine', [FINISH]: 'finish', [SOLVE_AGAIN]: 'differently' };
const own = (label, means) => ({ label, means, ...(ACT[label] ? { act: ACT[label] } : {}) });
const ALONE = 'The company leaves it alone. Once your merge is on GitHub, the company sees it by itself.';
const ACCEPTED = 'No further check runs. The ticket moves to dev review with the work as it is now.';
// The names the company's options have. A bot's option with such a name is shown as the bot's.
const OURS = new Set([SKIP_PICTURES, TAKE_PICTURES, FOLLOW_CHECK, KEEP_PLAN, ACCEPT_WORK, FIX_WORK, MERGE, SEND_BACK, MERGE_MINE, FINISH, SOLVE_AGAIN, 'Drop it', 'Drop the ticket', ...Object.values(QA)].map((x) => x.toLowerCase()));
// The card's form. An open item with an older one gets a new card when the company starts.
export const CARD = 3;
// What JB's answer to an item does by itself. Only a bot's question can hold options that are not the company's.
const ASKED = new Set(['question', 'merge-question', 'qa-question']);
export function actOf(item) {
  const choice = item?.answer?.choice; if (choice == null) return null;
  return item.ask?.options?.find((o) => o.label === choice)?.act ?? (ASKED.has(item.kind) ? null : ACT[choice] ?? null);
}

// A card of an older form, whose options do not say what they do. In a bot's question only the option with the
// company's own explanation is the company's: a bot could give its option the same name then.
export const upgraded = (ask, kind, of) => ({ ...(ask ?? {}), v: CARD, ...(of ? { of } : {}), options: (ask?.options ?? []).map((o) => (ACT[o.label] && (!ASKED.has(kind) || o.means === ACCEPTED || (kind === 'merge-question' && o.means === ALONE)) ? { ...o, act: ACT[o.label] } : o)) });

// The card in a bot's result file. A bot wrote it, so every part is checked and cut to size, and a recommendation
// counts only when it names one of the options.
// → { why, options: [{ label, means }], recommended, because } | null when the file holds no more than a question
export function botAsk(res) {
  if (!res || typeof res !== 'object') return null;
  const options = []; const seen = new Set(); const shown = new Map(); // the bot's name for an option → the name JB sees, which no other option has
  for (const o of Array.isArray(res.options) ? res.options : []) {
    const label = text(typeof o === 'string' ? o : o?.label, 80); if (!label || seen.has(label.toLowerCase()) || options.length === 4) continue;
    const base = OURS.has(label.toLowerCase()) ? `${label} (as the bot means it)` : label; let name = base;
    for (let n = 2; options.some((x) => x.label.toLowerCase() === name.toLowerCase()); n += 1) name = `${base} (${n})`;
    seen.add(label.toLowerCase()); shown.set(label.toLowerCase(), name); options.push({ label: name, means: text(o?.means, 400) });
  }
  if (options.length === 1) options.length = 0; // one option is no choice: JB answers in words
  const recommended = options.length ? shown.get(text(res.recommended, 80).toLowerCase()) ?? null : null;
  const why = text(res.why, 1500); const because = recommended ? text(res.because, 400) : '';
  return why || options.length ? { why, options, recommended, because } : null;
}

// What a step is for, and what was missing when it ended without its proof.
const STEP = {
  plan: ['write the plan', 'It ended without a plan.'],
  'review-plan': ['check the plan', 'It ended without saying whether the plan is good.'],
  'revise-plan': ['change the plan', 'The TA/QA asked for changes, and the plan is the same as before.'],
  implement: ['write the code', 'It ended without a change to the code.'],
  'review-code': ['review the code', 'It ended without saying whether the code is accepted.'],
  correct: ['correct the code', 'It ended without a change to the code.'],
  takeover: ['finish the code', 'It ended without a change to the code.'],
  'double-check': ['check the finished work', 'It ended without a result of the check.'],
  'fix-instructions': ['write down how to fix what the check found', 'It ended without the instructions.'],
  fix: ['fix what the check found', 'It ended without a change to the code.'],
  'answer-junior': ["answer the Junior's question", 'It ended without an answer.'],
};
export const doing = (step) => STEP[step]?.[0] ?? `do the step ${step}`;

const NO_RESULT = 'the bot left no result file'; // its words end where its work should be: said as what is missing
// Why a try at a step was not accepted, in a sentence or two. The bot is told this at its next try, and JB when the
// second try fails too.
export function whyFailed(step, facts, turn) {
  const f = facts ?? {}; const said = text(f.result?.summary, 700); const quote = said ? ` Its own words: "${said}"` : '';
  if (turn?.error === 'timeout') return `It ran out of time before it was done.${quote}`;
  if (turn?.error && turn.error !== NO_RESULT) return `It stopped with an error: ${text(turn.error, 400).replace(/[.\s]+$/, '')}.${quote}`;
  if (f.result?.result === 'failed') return `It says it could not do it.${quote}`;
  if (step === 'double-check' && f.check === 'clean' && f.visible && !f.pictures) return 'The change can be seen on screen, and there are no screenshots of it.';
  if (['implement', 'correct', 'fix', 'takeover'].includes(step) && f.changed) return `It changed the code, but the change could not be committed.${quote}`;
  return `${STEP[step]?.[1] ?? 'It left nothing to go on with.'}${quote}`;
}

// JB lets the company put changes it did not make into git's stash. What it does more is said on the card.
export const ASIDE = 'Set them aside and go on';
const DROP = { label: 'Drop it', means: 'The bots stop working on this ticket. Its branch stays on this PC.' };
// What the company's own choices do. A choice that is not here is shown without a line under it.
const MEANS = {
  setup: { 'Try again': 'The company sets the ticket up once more.', "Replace them with the company's copies": 'The files that are in the way are overwritten with the files of the company.', 'Leave this ticket to me': 'The bots let go of the ticket. Nothing is changed.' },
  status: { 'Try again': 'The company tries to move the ticket in ClickUp once more.', 'I moved it myself': 'The company leaves ClickUp alone and goes on.' },
  'taken-away': { 'Carry on with it': 'The bots go on from where they were stopped.' },
};

// The button that takes a ticket to another office.
export const moveTo = (name) => `Move it to ${name}`;

// kind, question: what the company raises at the door. who: the bot's name as JB knows it ("Kevin", "the Senior").
// → { question, choices, ask }: ask = { type: 'approve' | 'choose' | 'answer', need, why, options: [{ label, means }],
//   recommended, because, box: 'answer' | 'note' | null, v, of }. of: the plan ({ plan }) or the commit ({ work }) the
//   card is about: JB's decision counts for that one, and the card goes when there is another.
// box 'answer': JB's own words are an answer by themselves.
//   box 'note': they go along with the button he presses.
// left: { folder, files, count, own }, for a worktree with changes nobody committed. own: what else JB made there and the
//   company would replace, in words, or ''.
// used: { folder, by: [{ pid, name }], count }, for a worktree in which programs of JB's run.
// goes: { from, to, why, by: 'senior' | 'list' }, for a ticket whose office JB decides (kind 'move').
export function askFor({ kind, question, step = null, facts = null, turn = null, who = 'the bot', choices = null, left = null, used = null, goes = null }) {
  const of = kind === 'deadlock' && step !== 'double-check' ? { plan: facts?.planSha ?? null } : step === 'double-check' && ['deadlock', 'pictures', 'question'].includes(kind) ? { work: facts?.head ?? null } : null;
  const card = (type, need, why, options, recommended, because, box) => ({ question: need, choices: options.length ? options.map((o) => o.label) : null, ask: { v: CARD, type, need, why, options, recommended, because, box, ...(of ? { of } : {}) } });
  const Who = who.charAt(0).toUpperCase() + who.slice(1);
  if (kind === 'question') {
    const bots = facts?.result?.ask ?? null; const q = String(question ?? '').trim();
    // A question about finished work can always be ended by taking the work as it is: no further check runs then.
    const options = [...(bots?.options ?? []), ...(step === 'double-check' ? [own(ACCEPT_WORK, ACCEPTED)] : [])];
    return card(options.length ? 'choose' : 'answer', q, bots?.why || (text(facts?.result?.summary, 700) !== text(q, 700) ? text(facts?.result?.summary, 700) : ''), options, bots?.recommended ?? null, bots?.because ?? '', 'answer');
  }
  if (kind === 'pictures') {
    const reason = text(facts?.noPictures, 500).replace(/[.\s]+$/, '');
    return card('approve', 'OK to finish this ticket without screenshots?',
      `The work was checked and no issue is open. Only the screenshots are missing${reason ? `: ${reason}` : ''}. So nobody has looked yet at how the change appears on screen.`,
      [own(SKIP_PICTURES, 'The ticket moves to dev review now. This counts for the whole ticket: you are not asked about its screenshots again.'), { label: TAKE_PICTURES, means: `${Who} runs the whole check again and tries the screenshots once more. What you write below goes with it.` }, DROP],
      SKIP_PICTURES, 'the check itself is done, and you can look at the screens yourself at dev review.', 'note');
  }
  if (kind === 'deadlock') {
    const onPlan = step !== 'double-check'; const n = (onPlan ? facts?.planPoints : facts?.checkPoints) ?? 0; const open = n ? `${n} point${n === 1 ? '' : 's'}` : 'some points';
    return onPlan
      ? card('choose', 'Whose plan do we follow? The Senior and the TA/QA do not agree.', `After three rounds the TA/QA still wants ${open} changed in the plan. No code is written yet. The points are listed under Details.`,
        [{ label: FOLLOW_CHECK, means: 'The Senior changes the plan to every point that is listed, and the TA/QA checks it again.' }, own(KEEP_PLAN, 'The plan is taken as it is, and the Junior starts on the code.'), DROP],
        FOLLOW_CHECK, 'a change to the plan costs little now, and more once the code is written.', 'answer')
      : card('choose', 'Fix it once more, or accept it? The check still finds issues.', `The work was fixed twice, and the TA/QA still finds ${open}. They are listed under Details.`,
        [{ label: FIX_WORK, means: 'The Senior and the Junior fix every point that is listed, and the TA/QA checks it again.' }, own(ACCEPT_WORK, 'The ticket moves to dev review with these issues still in it.'), DROP],
        FIX_WORK, 'the issues would otherwise reach your tester.', 'answer');
  }
  if (kind === 'failed' && step && STEP[step]) {
    const error = Boolean(turn?.error) && turn.error !== NO_RESULT;
    return card('choose', `How should ${who} go on? It failed twice to ${doing(step)}.`, `The last try: ${whyFailed(step, facts, turn)}`,
      [{ label: 'Try again', means: `${Who} does this step once more. What you write below goes with it.` }, DROP],
      'Try again', error ? 'an error is often gone at the next try. The work so far is kept.' : 'the work so far is kept. A line from you on what to do differently helps: the same try failed twice.', 'note');
  }
  if (kind === 'setup' && left) {
    const n = left.count; const own = left.own ? ` The folder also has ${left.own}: the company puts its own there and keeps yours in its state folder.` : '';
    const made = card('choose', `Its folder has ${n === 1 ? 'a change' : `${n} changes`} that nobody committed. Set ${n === 1 ? 'it' : 'them'} aside and go on?`,
      `The bots start from what is committed, and the company touches no change it did not make. The folder is ${left.folder}.${own}`,
      [{ label: ASIDE, means: 'They go into git\'s stash, and the bots start. "git stash pop" in that folder brings them back.' }, { label: 'Try again', means: 'For when you have committed or removed them yourself: the company looks at the folder once more.' }, DROP],
      ASIDE, 'nothing is lost, and what is committed on the branch stays as it is.', 'note');
    return { ...made, ask: { ...made.ask, files: left.files, count: n, own: Boolean(left.own) } };
  }
  if (kind === 'setup' && used) {
    const shells = /^(zsh|bash|fish|sh|dash)$/; const all = [...new Set(used.by.map((u) => u.name))]; const work = all.filter((n) => !shells.test(n)); const names = work.length ? work : all;
    return card('choose', `${names.length === 1 ? `A program runs` : 'Programs run'} in its folder: ${names.join(', ')}. Close ${names.length === 1 ? 'it' : 'them'} and go on?`,
      `You opened this folder yourself, in a terminal or an editor. The bots do not start while something else may change the same files. The folder is ${used.folder}.`,
      [{ label: 'Try again', means: `Press this once ${names.length === 1 ? 'it is' : 'they are'} closed: the company looks at the folder once more. An empty terminal may stay open.` }, DROP], 'Try again', '', 'note');
  }
  if (kind === 'move' && goes) {
    const listed = goes.by === 'list'; const made = card('choose', listed ? `ClickUp has this ticket on a list that ${goes.from} does not take. Move it to ${goes.to}?` : `${Who} says this belongs in ${goes.to}, not in ${goes.from}. Move it there?`,
      listed ? 'The list of the ticket changed after it was given to the bots. Nothing was started in this office.' : text(goes.why, 700),
      [{ label: moveTo(goes.to), means: 'The same bots begin there with your instructions and what they found out. What they made here stays on this PC.' }, ...(listed ? [] : [{ label: `Keep it in ${goes.from}`, means: `${Who} plans it here, with what you write below.` }]), DROP],
      moveTo(goes.to), listed ? 'the bots of that office take tickets of this list.' : 'the Senior has read the code of both.', 'note');
    return { ...made, ask: { ...made.ask, to: goes.to } };
  }
  // Everything else is a sentence of the company with fixed choices. What JB writes with it, every bot of the ticket reads.
  const options = (choices ?? []).map((label) => (label === DROP.label ? DROP : { label, means: MEANS[kind]?.[label] ?? '' }));
  const need = String(question ?? '').trim();
  return { question: need, choices, ask: options.length ? { v: CARD, type: 'choose', need, why: '', options, recommended: options[0].label === 'Try again' ? 'Try again' : null, because: '', box: 'note' } : null };
}

// The card of a finished ticket. facts: { of, problems, conflicts, gain, proof, commits, why }. lines: why, one fact each.
// → { kind, question, choices, ask }
const some = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
export function landCard(kind, { of = null, problems = [], conflicts = [], gain = null, proof = null, commits = 0, why = '', doubt = false, retry = false, full = false, solved = null, question = '', bot = null, pr = false } = {}) {
  const back = { ...own(SEND_BACK, 'Write below what has to change. The same bots change it, check it again, and then ask you again.'), words: true };
  const mine = own(MERGE_MINE, ALONE);
  const card = (type, question, lines, options, recommended, because, more = {}) => ({ kind, question, choices: options.map((o) => o.label), ask: { v: CARD, type, need: question, why: lines.join(' '), lines, options, recommended, because, box: 'note', of, ...more } });
  if (kind === 'merge-held' && of?.rest) return card('choose', 'It is in development, but something is left. What happens with it?', [why], [{ label: 'Try again', means: 'The company looks at it once more.' }, own(FINISH, 'The ticket is done as it is.')], null, '', { box: null });
  if (kind === 'merge-held') return card('choose', 'This cannot be merged yet.', [why], [{ label: 'Try again', means: 'The company looks at it once more.' }, mine], 'Try again', '', { box: null });
  if (kind === 'merge-question') return card('choose', question, [bot?.why ?? ''].filter(Boolean), [...(bot?.options ?? []), mine], bot?.recommended ?? null, bot?.because ?? '', { box: 'answer', files: conflicts.slice(0, 50), count: conflicts.length });
  const before = doubt ? ['You approved this before, and the company does not know what came of it. It is not in development now.'] : [];
  const checked = proof?.check === 'clean' ? 'The check found nothing open.' : proof?.check === 'accepted' ? `You took it with ${some(proof.points?.length ?? 0, 'open point')}.` : 'There is no proof of a check for this version.';
  const more = { files: conflicts.slice(0, 50), count: conflicts.length };
  if (kind === 'conflict') {
    const facts = (...say) => [...before, ...problems, ...say.filter(Boolean), checked, 'Nothing was sent.']; const again = (means, o = {}) => ({ label: 'Try again', means, act: 'differently', ...o }); const n = conflicts.length;
    // No room on the disk is no question of who merges: the Development Claude does, and the company starts it by itself.
    if (full) return card('room', 'Your disk is full. The Development Claude cannot start on this merge yet.', facts(`It solves the ${n === 1 ? 'conflict' : `${n} conflicts`} itself, and starts by itself once there is room. You only free the disk.`, why.replace(SMALL, '')),
      [again('The company looks at the disk right away. It also does so by itself, twice a minute.'), mine, back], null, '', { ...more, full: true, ...(SMALL.test(why) ? { run: ROOM, first: FIRST } : {}) });
    if (retry) return card('choose', 'The Development Claude did not get this merge done. How does it go on?', facts(`It conflicts with development in ${some(n, 'file')}.`, why), [again('The Development Claude starts on it once more. You can tell it what to do differently.', { words: 'may' }), mine, back], 'Try again', 'a line from you on what to do differently helps most.', more);
    return card('choose', `This one is yours to merge. It conflicts with development in ${some(n, 'file')}, in a way the bots do not solve.`, facts(why), [mine, back], MERGE_MINE, 'what is right here cannot be read from the files.', more);
  }
  const unseen = proof?.pictures === 'waived'; const clean = proof?.check === 'clean';
  const lines = [...before, ...problems, checked,
    ...(gain ? [`It changes ${some(gain.files.length, 'file')} in development: ${gain.added} lines added, ${gain.removed} removed.${gain.more ? ` It also brings ${some(gain.more, 'commit')} from main that development does not have yet.` : ''}`] : []),
    unseen ? 'There are no screenshots, so nobody has seen it on a screen yet.' : proof?.pictures === 'taken' ? `There ${proof.names.length === 1 ? 'is' : 'are'} ${some(proof.names.length, 'screenshot')}.` : proof ? 'Nothing changes on screen.' : '',
    solved ? '' : 'It merges without conflicts.'].filter(Boolean);
  const merge = own(MERGE, `The branch${commits ? ` (${some(commits, 'commit')})` : ''} and the merge go to GitHub, which then updates the development site. ${pr ? 'Then the company opens the pull request, posts the QA brief and sets ready for qa.' : 'Its bots stay on the ticket until ClickUp shows it as ready for qa.'}`);
  if (solved) {
    // The company's own checks of the very files that would be sent. "ok" is said of nothing else.
    const list = solved.checks?.list ?? []; const good = list.length > 0 && list.every((c) => c.ok === true); const said = list.map((c) => `${c.name}: ${c.ok ? 'ok' : c.ok === false ? 'failed' : 'could not be run'}.`).join(' ');
    return card('approve', `OK to merge this into development? ${some(conflicts.length, 'conflict is', 'conflicts are')} solved.`, [...before, `The Development Claude solved ${some(conflicts.length, 'file')}.`, list.length ? `Checked with the solution in it: ${said}` : 'No check is set up for the solved files, so nothing was run on them.', ...lines.slice(before.length)],
      [merge, { ...own(SOLVE_AGAIN, 'Write below what has to be another way. The Development Claude changes its solution and you are asked again.'), words: true }, back, mine], good && clean ? MERGE : null, good && clean ? 'the checks passed on the merged files.' : '', more);
  }
  return problems.length ? card('choose', 'This cannot be merged from here. What happens with it?', lines, [back, mine], SEND_BACK, 'what stands in the way has to be gone first.')
    : card('approve', 'OK to merge this into development?', lines, [merge, back, mine], clean ? MERGE : null, !clean ? '' : unseen ? 'the check is clean. Look at it on a screen first.' : 'the check is clean.');
}

// The card of a merged ticket that cannot go to QA by itself. of: { id: which hand-over, ... what the answer is about }.
// done: what is out already, a sentence each.
export function qaCard(kind, { of, why = '', done = [], partial = false, lost = null, brief = null, back = null, swap = null, question = '', bot = null } = {}) {
  const opt = (label, means, act, more = {}) => ({ label, means, act, ...more }); const mine = opt(QA.MINE, 'The company sends nothing more for it. Its bots are free once ClickUp shows it as ready for qa.', 'qa-mine'); const again = opt(QA.AGAIN, 'The company looks at everything once more and goes on from there. What you write below goes to its Senior.', 'qa-again', { words: 'may' });
  const card = (type, need, lines, options, recommended, because = '', more = {}) => ({ kind, question: need, choices: options.map((o) => o.label), ask: { v: CARD, type, need, why: lines.filter(Boolean).join(' '), lines: lines.filter(Boolean), options, recommended, because, box: 'note', of, ...more } });
  if (back) return card('approve', `"${back.name}" is back at dev review. Set it to ready for qa again?`, [back.why ?? (back.comment ? `The newest comment there is by ${back.comment.by || 'somebody'}: "${back.comment.text}"` : 'There is no new comment that says why.')], [opt(QA.READY, 'The company moves it once more. The pull request and the brief stay as they are.', 'qa-ready'), opt(QA.LEAVE, 'It stays at dev review, and the company does nothing more for it.', 'qa-leave')], null);
  const off = brief?.names && brief.now && brief.names !== brief.now; // what his yes is about has to be on the card
  if (brief) return card('choose', `Is this the QA brief of "${brief.name}"?`, ['It is a comment of yours, and the company cannot tell whether it belongs to this merge:', `"${brief.text}"`, off ? `It names pull request #${brief.names}, and the one for this commit is #${brief.now}.` : ''], [opt(QA.YES, `It counts as the brief, and the company posts none.${off ? ` It keeps its link to #${brief.names}: change it by hand if QA needs it.` : ''}`, 'qa-brief'), opt(QA.NO, 'Your comment stays as it is, and the company posts its brief beside it.', 'qa-other')], null);
  if (lost) return card('choose', `Is the QA brief of "${lost.name}" on ClickUp?`, ['The company sent it and never heard whether it arrived. It looked for it for more than an hour and did not find it.', ...done], [opt(QA.THERE, 'It counts as posted, and the ticket goes on.', 'qa-there'), opt(QA.RESEND, 'The company looks once more and posts it a second time when it is not there.', 'qa-resend'), mine], null, 'look at the comments of the task first: a second brief there would confuse QA.');
  if (swap) return card('choose', 'The pull request was replaced after the QA brief went out. Go on with the new one?', [...swap.on.map((b) => `The QA brief on "${b.name}" names pull request #${b.pr}.`), `Now #${swap.to} is there for the same commit.`, ...done], [opt(QA.SWAP, `What is still to come names #${swap.to}. A brief that is out keeps the link it has: change it by hand if QA needs it.`, 'qa-swap'), again, mine], QA.SWAP, 'both are about the commit you approved.');
  if (kind === 'qa-question') return card('choose', question, [bot?.why ?? ''], [...(bot?.options ?? []), mine], bot?.recommended ?? null, bot?.because ?? '', { box: 'answer' });
  if (partial) return card('choose', 'Not every subtask could be read. Go on without the others?', [why, ...done], [again, opt(QA.PART, 'The others stay as they are, and the ticket says which.', 'qa-part'), mine], QA.AGAIN, 'nothing was sent yet.');
  return card('choose', 'This cannot go to QA yet. What happens with it?', [why, ...done], [again, mine], QA.AGAIN);
}

// What JB answered, as the words a bot gets: the option he pressed, with what he wrote. An option of the company's
// own is written out, so that the bot is told what to do and not only what the button said.
const TOLD = { [FOLLOW_CHECK]: 'Follow the TA/QA: change the plan to every point it lists.', [FIX_WORK]: 'Fix every issue the double check lists.', [TAKE_PICTURES]: 'Take the screenshots.' };
export const saidOf = (answer) => [answer?.choice ? TOLD[answer.choice] ?? `${answer.choice}${/[.!?]$/.test(answer.choice) ? '' : '.'}` : '', answer?.text ?? ''].filter(Boolean).join(' ');
