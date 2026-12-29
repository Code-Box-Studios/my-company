# Plan Approval Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Version 3 (after Codex's review of v2: `.superpowers/plan-approval/codex-plan-review.md`). Since v2 the code has cards that are bound to a plan (`ask.of`), `outdated()`, `withdraw()`, `leave()` and `past()` in `src/dispatcher.mjs` (commits `eae7861`, `bcf3e32`). The plan item is such a card, and v2's own way of retiring items is gone.

**Goal:** No code is written for a ticket until JB has approved a summary of its plan in the office. What he writes to the Senior is answered, and the plan then comes back to him for a new decision.

**Architecture:** One function, `planGate()`, says from facts read now where a ticket stands before its code: no plan, plan not reviewed, no summary, not approved, or open. Every place that could let code through asks it: the next move after a step, the placing of a ticket, the offer at the door, the taking of JB's answer, and the start of every code turn. Three steps are new: the Senior writes a summary (`summarize-plan`), the ticket waits at the door (`approve-plan`, a step with no turn), and the Senior answers what JB wrote (`answer-plan`). A summary is accepted only from the attempt that wrote it, and the accepted copy is kept in the ticket's state: that copy, not the file, is what JB is shown and what he approves. Which older tickets are let through is decided once, when the company starts, and written down.

**Tech Stack:** Node.js 24 ES modules, `node:test`, no dependency. Plain DOM in `office/js`.

**Spec:** `docs/superpowers/specs/2026-12-29-bot-company-design.md`, section "JB approves the plan" and the "Plan approval" row of the lifecycle table.

## Global Constraints

- No new dependency. No change to what a bot may reach: sandbox, tools, network, ClickUp and git stay as they are. A bot can therefore still write to the worktree before the approval; the Dispatcher sees that when the turn ends and stops (Task 3, "the tree guard").
- Everything a bot wrote (`plan-brief.json`, `plan-reply.json`, `plan.md`) is data: read through `readCapped` (no link followed, inside the worktree only, never more bytes than its limit), typed, clipped, and shown as text. Nothing of it is used as HTML or as an instruction.
- The page offers the new controls only when `/api/state` lists the feature `plan-approval`.
- JB's words are his: they are fenced in a brief as his own words (`jb-answer`), never mixed with ticket data.
- The gate fails closed: a ticket whose state does not say it is let through is gated, and what cannot be read never opens it.
- One bounded reading of `plan.md` stands behind every use of it: the hash, the gate, the turn's start, the approval and the view.
- The button text is the same everywhere: "Approve the plan". The door item's button is "Review the plan".
- Commits: no attribution trailer. Nothing is pushed.

## Review Focus

1. **The plan changes behind an approval.** `plan.md` is edited or removed while the item is at the door, after the approval while the code turn waits for room, or by JB in a take-over. Expected: the code turn does not start; the ticket goes where `planGate` says (Plan, Plan review, summary, door). Tests: Task 1, Task 3.
2. **A summary nobody earned.** A failed or stopped `summarize-plan` leaves its file; the retry writes nothing and says it is done. Expected: no summary; the step fails. Tests: Task 1 (`readFacts`), Task 3.
3. **A stale tab.** JB approves in a tab that shows an older summary, or sends a choice and a text in one request. Expected: refused, nothing recorded, the view reads again and keeps his draft. Tests: Task 4, Task 5.
4. **Code before the approval.** A chat turn or a plan-phase turn changes project files. Expected: nothing is committed, not by a retry, a chat or a give-back either, until the files are as they were or JB says to keep them. Tests: Task 3.
5. **A ticket of before the rule.** At restart: one at `implement` with no code, one at `review-code` with commits, one built, one that QA sends back. Expected: the first is gated, the next two are let through, the last plans again and is gated. Tests: Task 3.

---

### Task 1: The facts, the steps and the gate

**Files:**
- Modify: `src/handoff.mjs`, `src/stages.mjs`, `src/config.mjs`
- Test: `test/handoff.test.mjs`, `test/stages.test.mjs`, `test/config.test.mjs`

**Interfaces:**
- `FILES.planBrief = 'plan-brief.json'`, `FILES.planReply = 'plan-reply.json'`.
- `export const PLAN_LIMITS = { problem: 1200, line: 400, solution: 12, design: 12, decide: 8, reply: 2000, comment: 2000, talk: 20, briefBytes: 64_000, replyBytes: 16_000, planBytes: 200_000 }`.
- `export function readCapped(worktree, file, maxBytes)` → `{ text, clipped } | null`. `null` unless `safeStat` gives a regular file inside the worktree. It opens the file without following a link and reads at most `maxBytes` bytes, whatever the file's size; `clipped` is `size > maxBytes`.
- `export function planFile(worktree, code)` → `{ sha, text, size } | { tooBig: true, size } | null`. It uses `readCapped(…, planBytes)`: a file over the limit is never read whole and has no hash. `readFacts`, `startStep` (`planShaAtStart`), `outdated()` and `sameSince()` in the Dispatcher and the endpoint take the plan from here and from nowhere else. `readFacts` gives `planSha: null, planTooBig: true` for such a file, so the gate says `plan`, and `whyFailed('plan' | 'revise-plan')` says "The plan is larger than 200 KB."
- `export function planBriefOf(text, planSha)` → `{ attempt, problem, solution: string[], design: string[], decide: [{ question, pick }] } | null`. `null` unless the text parses as an object; its `planSha` is a string equal to `planSha` (which is not empty); `attempt` is a non-empty string; `problem` is a non-empty string after trimming; `solution` has at least one non-empty string. Strings are trimmed and cut to their limit (`problem`, else `line`); list entries that are not non-empty strings are left out; lists are cut to their limit. A `decide` entry needs a non-empty `question`; `pick` is a string, `''` when missing. `design` and `decide` may be missing (then `[]`).
- `readFacts` adds:
  - `planBrief`: `plan-brief.json` read with `readCapped(…, briefBytes)`; `null` when clipped; else `planBriefOf(text, planSha)`, kept only when `brief.attempt` equals the `attempt` option of this call, never a recorded one. The gate does not use it: it uses the accepted copy in the ticket's state.
  - `planReply`: `plan-reply.json` read with `readCapped(…, replyBytes)`; the trimmed `reply` cut to `PLAN_LIMITS.reply`, only when not clipped, it parses, `attempt` equals the `attempt` option of this call (never a recorded one), and the reply is not empty; else `null`.
- `STEPS` gains `'summarize-plan': { bot: 'senior', stage: 'Plan approval', needs: (f) => Boolean(f.planBrief) }`, `'approve-plan': { bot: null, stage: 'Plan approval', needs: () => false }`, `'answer-plan': { bot: 'senior', stage: 'Plan approval', needs: (f) => Boolean(f.planReply) }`.
- `export const PLAN_STEPS = new Set(['plan', 'review-plan', 'revise-plan', 'summarize-plan', 'approve-plan', 'answer-plan'])`.
- `export const gated = (ticket, cfg) => cfg.planApproval !== false && !ticket.planOk?.legacy`.
- `export function planGate(f, ticket, cfg)` → `'plan' | 'review-plan' | 'revise-plan' | 'summarize-plan' | 'approve-plan' | 'ok'`, in this order:
  1. no `f.planSha` → `'plan'`;
  2. not `planOk(f, cfg)` (the TA/QA's verdict for this plan, as today) → `'revise-plan'` when the verdict is `CHANGES`, else `'review-plan'`;
  3. not `gated(ticket, cfg)` → `'ok'`;
  4. `ticket.planOk?.sha === f.planSha` → `'ok'`;
  5. `ticket.planBrief?.sha === f.planSha` → `'approve-plan'`; else `'summarize-plan'`.
- `placeTicket` starts with `const g = planGate(f, ticket, cfg); if (g !== 'ok') return g;` in place of its first two lines. The rest is unchanged.
- `nextMove`, with `const past = () => { const g = planGate(f, ticket, cfg); return g === 'ok' ? 'implement' : g; }`:
  - `plan`: `go(past())`. `review-plan` with `APPROVED`: `go(past())`. Its other verdict, and `revise-plan`: as today.
  - `summarize-plan`: `go('approve-plan')`.
  - `answer-plan`: `go(past(), { rounds: { plan: 0 } })`. Whether the plan changed is not asked: the gate reads the plan that is there.
  - `approve-plan`: `{ escalate: { kind: 'failed', question: 'The ticket waits for your plan approval and a turn ran for it.' } }`.
- `REPO_DEFAULTS.planApproval = true`; a value that is not a boolean is refused with `config: repo <n> planApproval must be true or false`.

- [ ] **Step 1: Write the failing tests.**
  - `test/handoff.test.mjs`: `readCapped` returns the first `maxBytes` bytes and `clipped: true` for a larger file (the test writes 1 MB and asserts `text.length <= maxBytes`), `null` for a link and for a path outside the worktree. `planBriefOf`: the parts for a good file; `null` for another `planSha`, an empty `planSha`, no `attempt`, text that is not JSON, an array, a missing `problem`, an empty `solution`; a `problem` of 5000 characters comes back with 1200; 30 `solution` lines come back as 12; a `decide` entry without a question is left out; `<script>` in a string comes back unchanged. `readFacts`: `planBrief` for the attempt of the call, `null` for any other attempt also when `proven` names it, for another plan hash, for a link, for a file over `briefBytes`; `planReply` the same. `planFile`: a plan of 1 MB gives `tooBig` and no hash, and at most `planBytes + 1` bytes are read; a link and a missing file give `null`.
  - `test/stages.test.mjs`: the list of step names is updated. Every fixture that exists names `planApproval: false` and keeps its result. `planGate`: each of its five lines, with `codexReview` on and off; a ticket with `planOk: { legacy: true }` → `'ok'`; a ticket with no `planOk` key → gated; `planApproval: false` → `'ok'` after line 2. `nextMove` with `planApproval: true`: `plan` → `review-plan` (or `summarize-plan` with `codexReview: false`); `review-plan` APPROVED → `summarize-plan`, → `approve-plan` when the ticket's `planBrief.sha` is the plan's, → `implement` when `planOk.sha` is; `summarize-plan` → `approve-plan`; `answer-plan` → `approve-plan` when nothing changed, → `review-plan` with `rounds.plan` 0 when the verdict no longer fits the plan; a turn without its proof fails. `placeTicket`: a gated ticket with code and an approved plan of another hash → the gate's step, not `review-code`; a legacy ticket → as today.
  - `test/config.test.mjs`: a repo has `planApproval: true` by default, keeps `false`, and `"yes"` is refused.
- [ ] **Step 2: Run** `node --test test/handoff.test.mjs test/stages.test.mjs test/config.test.mjs`. Expected: the new tests fail.
- [ ] **Step 3: Implement** the three files as the interfaces say.
- [ ] **Step 4: Run** the same command. Expected: 0 fail.
- [ ] **Step 5: Commit:** `feat: a ticket's steps hold a plan summary and JB's approval of it`

### Task 2: The briefs

**Files:**
- Modify: `src/briefs.mjs`
- Test: `test/briefs.test.mjs`

**Interfaces:**
- `brief('plan', c)` gains, when `c.planApproval` is true, one paragraph after the plan sentence: the Senior asks at the door only for what it cannot plan without; anything with a sensible answer it settles, plans with its choice, and lists under a heading `## Left to decide` in the plan (the question, and what it chose); JB reads a summary before anything is built and can change a choice; no file of the project is changed before he approved.
- `brief('summarize-plan', c)`: write `<dir>/plan-brief.json`; change neither `plan.md` nor any file of the project. The keys are shown as JSON with `planSha` copied from `c.planSha` and `attempt` from `c.attempt`: `problem` (what is wrong or wanted, plain words, for someone who does not open the code), `solution` (the steps, a line each, no file list), `design` (each screen that changes and what changes on it; an empty list when nothing people can see changes), `decide` (what the ticket did not settle: `question`, and `pick`, what the plan already does; an empty list when nothing is left).
- `brief('answer-plan', c)`: JB read the summary of the plan and wrote to the Senior (his words come in the existing `jb-answer` block, from `c.answer`); when he asks for a change or settles something, rewrite `plan.md` to it, and the plan is reviewed again; when he only asks, leave the plan as it is; change no file of the project; then write `<dir>/plan-reply.json` with `{ "attempt": c.attempt, "reply": "…" }`: two to six plain sentences that answer him and say whether the plan changed.
- Neither new step is in `RUNS_CODE`.

- [ ] **Step 1: Write the failing tests** in `test/briefs.test.mjs`: the `summarize-plan` brief names `plan-brief.json`, holds the `planSha` and the attempt given, the four keys, and "Change no file of the project"; the `answer-plan` brief names `plan-reply.json`, holds the attempt, and holds JB's words inside the `jb-answer` fence and nowhere else; the `plan` brief holds `## Left to decide` with `planApproval: true` and not without; no brief of the two steps holds the "Programs are started from" paragraph.
- [ ] **Step 2: Run** `node --test test/briefs.test.mjs`. Expected: the new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it again. Expected: 0 fail.
- [ ] **Step 5: Commit:** `feat: the Senior summarizes its plan for JB and answers what he writes about it`

### Task 3: The Dispatcher and the door

**Files:**
- Modify: `src/dispatcher.mjs`, `src/door.mjs`, `test/helpers/world.mjs`
- Test: `test/dispatcher.test.mjs`, `test/door.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`planGate`, `gated`, `PLAN_STEPS`, the three steps, `planBrief`, `planReply`), Task 2.
- `test/helpers/world.mjs`: the made-up repository gets `planApproval: false` unless the test gives `repo: { planApproval: true }`. Its made-up runner writes, with the step's result file, `plan-brief.json` (for the hash of the plan that is there and its own attempt) in a `summarize-plan` turn and `plan-reply.json` in an `answer-plan` turn, unless the test's script says otherwise.

**The ticket's state**
- `planOk`: `null` (gated, not approved), `{ sha, at }` (JB approved the plan with that hash), or `{ legacy: true, at }` (let through, see "Tickets of before").
- `planBrief`: `null` or `{ sha, attempt, problem, solution, design, decide }`: the accepted summary. Only the finalizing of the `summarize-plan` turn that wrote it sets it.
- `early`: `null`, or `{ step, files, head, tree, at }`: project files changed before the approval, with HEAD and the tree print from before that turn ("the tree guard").
- `planTalk`: `[{ from: 'jb' | 'bot', bot?, text, at }]`, the last `PLAN_LIMITS.talk` entries.
- `queue()` gives a new ticket `planOk: null, planBrief: null, planTalk: [], early: null`. Where a ticket enters the `plan` step in `runSetup` (a new ticket, and a rework) the four are set to those values and the ticket's open plan item leaves (`leave()`), in that same update.
- The candidate JB is shown: `{ rev, sha, brief }` with `rev = planBrief.attempt`. `planCandidate(ticketId)` is exported and gives it, or `null` when `planGate` read now is not `'approve-plan'`.

**Tickets of before.** In `recover()`, before the Dispatcher is ready, each ticket whose state has no `planOk` key gets one, once: `{ legacy: true, at }` when its stage is `built` or `finish`, or its stage is `steps` and its step (for `answer-junior`, its `returnTo`) is none (it came back to be talked about) or is not in `PLAN_STEPS` and, for `implement`, the branch has code: `git.head()` gave a commit, the ticket has a `base`, and either that commit is not the base or a `git status` that succeeded names a changed file; else `null`. A worktree that is missing or cannot be read, and a ticket with no base, are gated. `planBrief` and `planTalk` get `null` and `[]`. A ticket is never looked at twice: the key is there afterwards.

**The door** (`src/door.mjs`)
- `raiseIn(state, item, now)` → id: the body of `raise`, on a state that is being updated; `raise` calls it.
- `answer(store, id, { text, choice, rev }, now, guard)`: `guard(state, item)` runs inside the same update before the answer is written, and what it throws refuses the answer; `rev` is kept in `item.answer.rev`.
- An item that went by itself is one with `answer.gone`, as today.

**The Dispatcher**
- `export const APPROVE = 'Approve the plan'`.
- `unit()`: where it would start the ticket's step, `if (t.step === 'approve-plan') return askPlan(t)`. While it waits, the existing check does the rest: the card's `of.plan` is not the plan in the folder any more, edited or deleted, so `withdraw()` takes the card away and places the ticket by its facts, which asks the gate.
- `askPlan(t)`: reads the gate. `'ok'` → the step becomes `implement`, `'again'`. Any other step than `'approve-plan'` → the step becomes that one (`rounds.plan` 0 for `review-plan`), `'again'`. `'approve-plan'` → one state update:
  - It first looks at the ticket as it is in that update: a team, stage `steps`, step `approve-plan`, no turn, no `waiting` of any kind, `early` not set, and `planBrief.attempt` the one the gate was read with. If one of these is not so, nothing is raised and nothing is changed.
  - It then takes the item with the key `'plan:' + rev`, open or answered (one that JB answered while the ticket was on hold), or raises it: `{ kind: 'plan', key, bot: <the team's Senior>, question: '<code>: The plan is ready for your review. ' + <problem, one line, 300 characters>, choices: [APPROVE], blocking: true, ask }`, and sets `waiting.door` to it.
  - `ask`: `{ v: CARD, type: 'approve', need, why: <problem>, options: [{ label: APPROVE, means: 'The Junior starts on the code.', act: 'approve-plan' }], recommended: null, because: '', box: 'answer', of: { plan: sha } }`.
  - then `'wait'`; `'again'` when nothing was raised because the ticket changed.
- `startStep`: passes `planApproval: gated(t, repo)` to the brief. For a step that is not in `PLAN_STEPS` and not a chat, of a gated ticket, the gate is read inside the admission's start function, before the result file is cleared and before the runner is started. Not `'ok'`: nothing is started (the function throws, so the admission gives its room back), and `startStep` sets the step to what the gate said, records `plan-gate` with `{ ticket, from, to }`, counts no failure, and returns `'again'`.
- **The tree guard**, for a gated ticket. In `finalize`, when the turn's step is in `PLAN_STEPS`, or is a chat and the gate read now is not `'ok'`: if HEAD is not the turn's `headAtStart`, or the tree print is not its `treeAtStart`, then `early = { step, files, head: headAtStart, tree: treeAtStart, at }` is set in the update that settles the turn. When `early` is set already, its `head` and `tree` stay: a later turn never makes the changed tree the new start. Nothing is committed and the ticket is not placed or moved. The turn's cost and messages are settled as for any ended turn.
  - While `early` is set: `mayCommit(t)` is false, and `replace()`, the chat's commit and `commitStray()` make no commit; no step's turn starts; a chat may, because it is how JB asks about it.
  - `unit()` looks at it before anything else it would start: HEAD and the tree print equal to `early.head` and `early.tree` → `early = null`, and the ticket goes on. Else the ticket waits on one item of kind `early` (key `early`): "The bot changed files of the project before you approved the plan. Keep them?", why: the step, up to five file names, or "it made a commit", and "The company made no commit since and stopped the ticket."; options `Keep them` ("They stay, and are reviewed with the rest of the code later. The plan still waits for your approval."), `I removed them` ("The company looks again and goes on when the files are as they were."), `Drop it`; recommended none; box `note`.
  - `Keep them` → `early = null`. `I removed them` → looked at again: not as before → the item comes back and says so.
  - `giveBack()` with `early` set looks the same way: as before → cleared, then placed; not as before → given back without a commit, and the item is at the door.
  - The ticket's folder under `.superpowers/` is not part of the tree print, so a plan, a verdict or a summary does not trip it. A tree print or a HEAD that cannot be read counts as changed.
- `finalize` of a good `summarize-plan` whose facts hold `planBrief`: `planBrief = { sha: facts.planSha, attempt, ...facts.planBrief }` is written in the state update that moves the step.
- `finalize` of a good `answer-plan` whose facts hold `planReply`: `planTalk` gets `{ from: 'bot', bot, text, at }` in the state update that moves the step.
- `answered(t, item)` for `item.kind === 'plan'`. `live` is: the gate read now is `'approve-plan'`, the item's key is `'plan:' + planBrief.attempt`, and `item.answer.rev` is that attempt.
  - Not live, with the choice: nothing is approved; the step becomes what the gate says (`implement` for `'ok'`); `record('plan-stale', { ticket })`.
  - Live, with the choice `APPROVE`: `planOk = { sha: planBrief.sha, at }`, the step becomes `implement`, `rounds.plan = 0`, `failures = 0`; `record('plan-approved', { ticket, sha })`. The approval is of `ask.of.plan`, the plan the card was about.
  - With a text, live or not: `planTalk` gets `{ from: 'jb', text, at }`; `answer = { question: 'JB read the summary of your plan and wrote to you.', text }`; the step becomes `answer-plan`; `contextDue = item.id`. The Senior answers on the plan that is there, and the gate routes what follows.
- A hold and a take-over leave the plan item as they leave every card: `past()` keeps them in force. After a hold is let go, `askPlan` finds the item again by its key. After a give-back the ticket is placed by its facts, and an item whose plan has changed is withdrawn. "Drop it", on any item, takes the ticket's open plan item away with `leave()`.
- The deadlock card's option "Keep the Senior's plan" says for a gated ticket: "The plan is taken as it is. You then get its summary to approve."

- [ ] **Step 1: Write the failing tests.** `test/door.test.mjs`: `answer` with a guard that throws writes nothing; `rev` is kept. `test/dispatcher.test.mjs`, each with `repo: { planApproval: true }`:
  - a ticket goes Plan, Plan review, `summarize-plan`, and stops at `approve-plan` with one open `plan` item (key `plan:<attempt>`, choice `Approve the plan`, bot the Senior), `planBrief` in its state, and no `implement` turn;
  - approving it with its `rev` records `planOk.sha` equal to the hash of `plan.md`, and the ticket goes on to built;
  - writing to it runs `answer-plan` with JB's words in the brief; a reply that leaves the plan alone brings a new item, and `planTalk` holds both lines;
  - a reply that changes the plan runs Plan review again, then `summarize-plan`, then an item with another key; the old item is gone;
  - **the plan changes behind the approval:** `plan.md` is rewritten while the item waits, then the item is approved with its `rev` → nothing is approved, the ticket is at `review-plan`; `plan.md` is removed while the item waits → the ticket is at `plan`; each of the two also without any answer: the item goes by itself at the next tick and a new summary can be approved; `plan.md` is rewritten after the approval while the made-up admission refuses for want of room → when room comes, no `implement` turn runs and the ticket is at `review-plan`;
  - **a summary nobody earned:** a `summarize-plan` turn writes its file and ends not ok; the retry writes nothing and says done → the step fails, and after the second failure the ticket is at the door as `failed`, with `planBrief` still `null`; the same with an older accepted summary in the state and its file still there → no new candidate;
  - **an oversized plan:** `plan.md` of 1 MB before the approval, and after it while the turn waits for room → nothing is approved, no code turn starts, and the Senior is told why;
  - **a hold or a take-over between the reading of the gate and the raising of the item** (the test lands it in the store's update) → no item is raised, the hold or the take-over stands, and after it is let go one item is at the door; an approval given on the open item during a hold counts after it;
  - a restart (`recover()` on a new Dispatcher over the same state) while the ticket waits at `approve-plan`: the item, `planBrief`, `planTalk` and the step are as before, and approving then works; a restart after an `answer-plan` turn was cut off: the step runs again with JB's words, and when that first turn had already rewritten the plan, the ticket goes to `review-plan`;
  - a state written by hand with an open `plan` item and no `waiting` on its ticket (a stop between the two) → after `recover()` and one tick there is one open item and the ticket waits on it;
  - **the tree guard:** a chat turn for a ticket at `summarize-plan` that edits a project file → HEAD is unchanged, the file is still changed in the tree, no `commit` is recorded, an `early` item is at the door, the step is as it was; then, each from there: a second chat turn → still no commit and `early.tree` as before; take over and give back with nothing changed → HEAD unchanged, the item is there; take over, restore the file, give back → `early` is null and the ticket goes on; `I removed them` with the file still changed → the item comes back; `Keep them` → the ticket goes on to the summary and no code turn runs; a restart with `early` set → the same item; an `answer-plan` turn that edits a project file → the same, and `planTalk` has no bot line; a `plan` turn that writes only `plan.md` → no item;
  - **tickets of before**, each as a state written by hand without the `planOk` key, then `recover()`: at `implement` with no code → `planOk: null`, no `implement` turn starts, the ticket goes to the gate's step; at `implement` with a commit → legacy, `implement` runs; at `implement` with a worktree that is gone, with one git cannot read, and with no `base` → `planOk: null` and no code turn; at `review-code` with commits → legacy and goes on; `built` → legacy, and a chat that changes its code places it at `review-code`; a rework of it (`returning: 'rework'`) → `planOk: null` and its new plan stops at the door;
  - `hold()` on a ticket at the plan item: "Drop it" on the hold leaves no open item for the ticket; letting the hold go puts the ticket back on the same plan item;
  - `takeOver()` then an edit of `plan.md` by hand then `giveBack()`: the old item is gone and the ticket is at `review-plan`;
  - `codexReview: false`: Plan, `summarize-plan`, door.
- [ ] **Step 2: Run** each new test alone with `node --test --test-name-pattern`. Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `timeout 560 node --test test/dispatcher.test.mjs test/door.test.mjs`. Expected: 0 fail.
- [ ] **Step 5: Commit:** `feat: a plan waits at JB's door until he approves it or writes to the Senior`

### Task 4: The server

**Files:**
- Modify: `src/server.mjs`
- Test: `test/server.test.mjs`

**Interfaces:**
- `stateOf().features` gains `'plan-approval'`.
- `ticketView` (in every state read) gains only `plan: { rev, approved, talk }`: `rev` is `planBrief?.attempt ?? null`, `approved` is whether `planOk.sha` is the summary's `sha`, `talk` is the number of entries. Neither the summary nor the thread is in the state read.
- `GET /api/ticket/plan?id=<ticket id>` → `{ id, code, title, step, senior, item, rev, approved, brief, plan, clipped, talk }`, from the ticket's state and one capped file read; it runs no git command and does not call `readFacts`:
  - `senior`: the id of the team's Senior, `null` without a team; `item`: the id of the open `plan` item the ticket waits on, else `null`;
  - `brief`: the state's accepted summary without `sha` and `attempt`, or `null`; `talk`: `planTalk`;
  - `plan`, `clipped`: from `planFile()`; `plan: null` when there is none, `clipped: true` with the first `planBytes` bytes for one that is too big;
  - `same`: whether the plan in the folder has the hash the summary is of. When it is false the view does not offer the whole plan next to that summary, and says that the plan has changed.
  - 404 `the bots do not have that ticket` for an unknown ticket or one without a worktree.
- `POST /api/door/answer` for an item of kind `plan`:
  - exactly one of `choice` and `text`, else 400 `approve the plan, or write to the Senior: not both`; a `text` over `PLAN_LIMITS.comment` characters → 400 with the limit in the words;
  - `rev` must be given and be `dispatcher.planCandidate(item.ticket)?.rev` (this reads the ticket's facts once, for an action of JB's, never for a poll), and inside the answer's own update (the `guard`) the item must be the ticket's `waiting.door` and `planBrief.attempt` must be `rev`. Else 409 `{ why: 'the plan changed since you opened it', reload: true }`, nothing is written, and the Dispatcher is woken (`poke`), so the stale item is withdrawn at once and not at the next look.
  - Other kinds are answered as today.

- [ ] **Step 1: Write the failing tests** in `test/server.test.mjs`: the state lists the feature and a ticket's `plan` has the three small values and no summary text; the endpoint gives the parts; `plan.md` of 1 MB comes back cut with `clipped: true`; `plan.md` as a link gives `plan: null`; an unknown id gives 404; an answer with a choice and a text → 400 and the item is still open; a text of 2001 characters → 400; an answer with an old `rev` (a stale tab) → 409 and no answer is written; an answer after `plan-brief.json` was removed while `plan.md` is unchanged → accepted (the accepted copy is what was shown); an answer after `plan.md` changed → 409, and after it, over HTTP only and with nothing marked by hand: the old item goes, the ticket is reviewed and summarized again, and an approval of the new item with its `rev` is accepted; the same after `plan.md` was deleted; a second answer to the same item → refused.
- [ ] **Step 2: Run** `node --test test/server.test.mjs`. Expected: the new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it again. Expected: 0 fail.
- [ ] **Step 5: Commit:** `feat: the office can read a ticket's plan, its summary and the talk about it`

### Task 5: The view in the office

**Files:**
- Create: `office/js/plan-view.js` (no DOM), `office/js/plan-review.js` (the view)
- Modify: `office/js/door.js`, `office/js/ticket-detail.js`, `office/js/main.js`, `office/js/placement.js`, `office/index.html`, `office/office.css`
- Test: `test/office-plan.test.mjs`, `test/office-panels.test.mjs`

**Interfaces:**
- `planView(data, names)` in `plan-view.js` → `{ title, by, mode, note, problem, solution, design, decide, nothingLeft, talk, whole, can }`:
  - `mode`: `'review'` (an open item: JB can act), `'answering'` (the step is `answer-plan`, or `review-plan`, `revise-plan`, `summarize-plan` with a thread), `'approved'`, `'none'` (no summary: the whole plan is shown when there is one);
  - `note`: one line for the mode, `''` in `review`; `design`: the lines, or the one line "Nothing people can see changes."; `decide`: `[{ question, pick }]`, with `nothingLeft: true` when empty;
  - `talk`: `[{ who, bot, mine, text, time }]`; `can: { approve, write }`, both true only in `review`.
- `planSig(view)` → string: `step`, `rev`, `approved`, the talk count and the open plan item's id of one ticket, from a state read. The view reads the endpoint again only when this string changed, never for a state event that left it as it was, and never while a read of its own is under way (one more read follows it when the string changed meanwhile).
- `plan-review.js`: `createPlanReview({ el, app })` → `{ open(ticketId), close(), onState() }`. The view is the `<dialog id="plan">` of `index.html`, opened with `showModal()`. Order, top to bottom: the head (ticket code and title, who planned it, with the role badge), the thread with the newest reply last and above the summary it led to, the four parts as headed sections in the order of the spec, the whole plan inside a closed `<details>` drawn with `md()`, and a foot with one textarea ("Write to <Senior>: a change, a question, or your answer to what is left to decide") and two buttons, "Send to <Senior>" and "Approve the plan". Ctrl+Enter sends; Enter makes a new line.
  - **Whose answer it is.** A counter is raised by every `open()` and `close()`. Each read and each post remembers the counter and the ticket id it started with, and its answer is used only when both are still the same.
  - **The draft.** The textarea is made once for an open view and is never drawn again by a refresh; only the sections above it are. What JB wrote is kept per ticket for the life of the page, also when he closes the view, and leaves the box only when that same text was sent and accepted.
  - **While a post is under way** both buttons are disabled and Ctrl+Enter does nothing (a held key too). A refusal leaves the draft in the box and shows the reason.
  - **A changed candidate.** When a read brings another `rev` than the one on the screen, the sections show the new one and a line says "The plan changed while this was open. Read it again before you answer." Nothing is sent by itself: both buttons use the `rev` that is on the screen when JB presses. A 409 from the server does the same and reads again.
  - Both buttons post `{ id: item, rev, choice }` or `{ id: item, rev, text }` to `/api/door/answer`. Every string of a bot is set with `textContent` or through `md()`/`esc()`. The Senior reads "JC (Senior)" in the label and on the buttons (`nameWithRole()`).
- `door.js`: an item of kind `plan` shows the chip "Plan", the question, and one button "Review the plan" (`data-plan=<ticket id>`), no choice button and no textarea. Without the feature it is drawn as any item with a choice.
- `ticket-detail.js`: a ticket whose view has `plan.rev`, or stands at a step of the plan phase, gets a button "See the plan" that opens the same view.
- `placement.js`: `summarize-plan` and `answer-plan` are `plan` work; `approve-plan` is no work at a desk.
- CSS: the view is at most 760 px wide and 86vh high, scrolls inside, and its foot stays in sight; at 390 px it fills the screen.

- [ ] **Step 1: Write the failing tests.** `test/office-plan.test.mjs`: `planView` gives each mode from made-up data; the empty `design` line; `nothingLeft`; the thread's names from `names`; `can` false in every mode but `review`; a summary with `<b>` keeps it as text; `planSig` is the same for two state reads that differ only in other tickets and in this ticket's `did` line, and differs when `rev`, `step`, `approved`, the talk count or the item changes. `test/office-panels.test.mjs`: the door row of a `plan` item has the one button and no textarea.
- [ ] **Step 2: Run** `node --test test/office-plan.test.mjs test/office-panels.test.mjs`. Expected: fail.
- [ ] **Step 3: Implement.** Use the `frontend-design` skill and the office's own look: the classes and tokens of `#tdetail` and `#offices`, no new colour.
- [ ] **Step 4: Run** the tests and `node --check` on each changed page file. Expected: 0 fail.
- [ ] **Step 5: Try it** in a small page over made-up data with a made-up `fetch` (one browser page, never port 4517), at 1280 and 390 wide:
  - a long summary, an empty design list, three open decisions, a thread of six lines, a plan of 2000 lines;
  - twenty state events that do not concern the ticket → no read of the endpoint;
  - a read that answers late, after the view was closed and opened for another ticket → the second ticket's plan stays on the screen;
  - a draft is written, a state event brings a new `rev` → the draft and the caret stay, the line about the changed plan shows, nothing was posted;
  - "Send" with a post that answers late: both buttons are disabled meanwhile; the server refuses with 409 → the draft stays and the view reads again; the server refuses with 400 → the draft stays and the reason shows;
  - keyboard only: open from the door, Tab to the box, write, Ctrl+Enter, Escape closes and focus returns to the button that opened it; opened again, the draft of an unsent text is back.
- [ ] **Step 6: Commit:** `feat: JB reads a summary of the plan in the office, approves it or writes to the Senior`

### Task 6: The demo and the whole flow

**Files:**
- Modify: `src/demo.mjs`
- Test: `test/e2e.test.mjs`

**Interfaces:**
- The demo's bots play the two new steps: `summarize-plan` writes a `plan-brief.json` for the hash of the plan that is there and its own attempt (a problem, three steps, one design line for a ticket with a visible change, one thing left to decide for `demo-ask`); `answer-plan` writes `plan-reply.json` for its attempt and, when JB's text holds the word "change", adds a line to `plan.md`.
- The demo's repositories keep `planApproval: true`.
- `test/e2e.test.mjs`: a helper approves every `plan` item of the tickets the older tests queue (it reads `rev` from the state), so they still reach `built`; the new test leaves its own ticket to itself.

- [ ] **Step 1: Write the failing test** in `test/e2e.test.mjs`, through the office's HTTP API: a ticket is queued; a `plan` item comes to the door and no code step has run; `GET /api/ticket/plan` gives the summary and a `rev`; a text "Please change the order of the steps." is answered with that `rev`; a new `plan` item comes with another `rev`, and an approval sent with the first `rev` is refused with 409; the endpoint's `talk` holds JB's line and the Senior's reply; the choice "Approve the plan" is sent with the new `rev`; the ticket reaches `built`; the state's ticket has `plan.approved` true.
- [ ] **Step 2: Run it.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the whole suite.** Expected: 0 fail.
- [ ] **Step 5: Commit:** `test: the demo plays a plan that JB sends back once and then approves`

### Task 7: Double check

- [ ] The whole suite: 0 fail.
- [ ] `double-check-and-show`: Codex double checks; fix until clean.
- [ ] Not proven by this plan, and said so in the report: a real Senior writing a real summary. The first real ticket after the company is restarted shows whether the model writes the file as asked; a summary that is not usable fails the step twice and comes to the door, so nothing is built on it. The tree guard tells JB of code written before the approval; it does not undo it.
