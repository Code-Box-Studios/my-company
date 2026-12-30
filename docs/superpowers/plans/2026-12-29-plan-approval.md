# Plan Approval Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Version 8, after Codex's review of v7 (`.superpowers/plan-approval/codex-plan-review.md`): the mark for that commit is on the disk before the commit, and gone from it before the Junior starts. Version 7, after the review of v6: that commit happens once for each approval, so what a failed try of the Junior left is not taken for it. Version 6, after the review of v5: one checked reading of the project's files that also sees what is staged, code counts only for the plan it was let in for, and what lay in the folder at the approval is committed before anything is judged. Version 5, after the review of v4: the company never guesses who changed a file, nothing is committed before the approval on any path, a card and its wait are written together, and an answer counts only for the card the ticket waits on. Version 4 was written anew after the review of v3. Since v3 every card at JB's door has its own talk ("Send" asks, only a button decides), its papers, and a place to go back to after a hold (`waiting.under`). So this plan has no view of its own any more, no `answer-plan` step and no thread of its own: the plan is one more card.

**Goal:** No code is written for a ticket until JB has approved a summary of its plan in "Needs you". He can ask about it, and he can have it changed.

**Architecture:** The Senior writes a short summary of the plan that passed its review (`summarize-plan`). The company keeps the accepted summary in the ticket's state and raises a card of the kind `plan`, bound to the hash of the plan. JB's approval is kept in `ticket.taken`, where his other decisions are, and counts for that very plan. One function, `planGate()`, says where a ticket stands before its code, and every place that could let code through asks it.

**Tech Stack:** Node.js 24 ES modules, `node:test`, no dependency.

**Spec:** `docs/superpowers/specs/2026-12-29-bot-company-design.md`, "JB approves the plan" and the row "Plan approval".

## What JB said

"also let me see the final plan but summarize before it will be implemented so i should be able to approve and add comments and chat with the agent with some changes i would like to add. I should be able to see what are the problem and how you are going to solve it and also see design changes. Whats left to decide also if you dont know what to do."

## Global Constraints

- No new dependency, and no change to what a bot may reach.
- What a bot wrote is data: read through `readCapped`, typed, cut to size, shown as text.
- The gate fails closed: what cannot be read never opens it, and a ticket whose state does not say it is let through is gated.
- One bounded reading of `plan.md`, `planFile()`, stands behind every hash of it. A plan over 200 000 bytes has no hash.
- The approval is of the plan the card was about. Another plan needs another approval.
- The buttons are "Approve the plan", "Change the plan" and "Drop it".

## Review Focus

1. The plan changes behind an approval: edited or removed while the card is open, or after the approval while the code turn waits for room. Expected: no code turn starts, and the ticket goes where the gate says. Tests: Tasks 1 and 3.
2. The plan changes while the Junior writes, or while the last check runs. Expected: that work is not committed and the ticket is not finished before JB approved the new plan; nothing is lost. Tests: Task 3.
3. A summary nobody earned: the turn fails and leaves its file, and the retry writes nothing. Expected: no card. Tests: Tasks 1 and 3.
4. JB asks a question on the card. Expected: it is answered on the card, the plan stays, the card stays open, and no turn of the pipeline runs. Tests: Task 3.
5. Project files changed before the approval, by a bot or by JB, staged or not, also around a restart. Expected: nothing is committed, set aside or lost by itself; JB is asked when a turn ended with other files than it began with. Tests: Task 3.
6. A ticket from before this rule. Expected: one that is past `implement` goes on; one at `implement` or before gets the card. Tests: Task 3.

---

### Task 1: The facts, the steps and the gate

**Files:** Modify `src/handoff.mjs`, `src/stages.mjs`, `src/config.mjs`; tests `test/handoff.test.mjs`, `test/stages.test.mjs`, `test/config.test.mjs`.

**Interfaces:**
- `FILES.planBrief = 'plan-brief.json'`.
- `planFile(worktree, code) → { sha, text } | { tooBig: true, text } | null`: at most 200 000 bytes are read, `tooBig` gives the beginning and no hash. `readFacts`, `seenIn()`, `outdated()`, `sameSince()`, the "touched" test of a chat turn, `recover()` and `papersOf` take the hash from here; no other line hashes `plan.md`.
- `planBriefOf(text, planSha) → { attempt, problem, solution: [], design: [], decide: [{ question, pick }] } | null`. `null` unless its `planSha` is the one given, `attempt` and `problem` are words and `solution` has at least one line. `problem` is cut at 1200 characters, a line at 400, `solution` and `design` at 12 lines, `decide` at 8.
- `readFacts` adds `planBrief` (only from the attempt of this call, from a file of at most 64 000 bytes), `planTooBig`, and `planApproved`: `taken.approval` is the hash of the plan that is there.
- `STEPS['summarize-plan'] = { bot: 'senior', stage: 'Plan approval', needs: (f) => Boolean(f.planBrief) }` and `STEPS['approve-plan'] = { bot: null, stage: 'Plan approval', needs: () => false }`.
- `planGate(f, ticket, cfg)`, in this order: no `planSha` → `plan`; the review does not accept it → `revise-plan` or `review-plan`, as today; `cfg.planApproval === false` or `ticket.planFree` → `ok`; `f.planApproved` → `ok`; `ticket.planBrief?.sha === f.planSha` → `approve-plan`; else `summarize-plan`.
- `placeTicket` begins with the gate in place of its first two plan lines; `workTaken` stays before it. `nextMove`: `plan`, `review-plan` with `APPROVED` and `summarize-plan` go where the gate says, and `begin()` where it says `ok`.
- The setting `planApproval` of a repository: `true` unless it is `false`; anything else is refused.

- [ ] **Step 1:** Failing tests: each line of the gate, with and without Codex's review; `planBriefOf` for another hash, no attempt, no JSON, too long and too many; a plan of 1 MB has no hash and is not read whole; a brief of another attempt counts as none, also when `proven` names that attempt; `placeTicket` of a ticket with code and an unapproved plan gives the gate's step; the three forms of the setting. Fixtures of today get `planApproval: false` and keep their results.
- [ ] **Step 2:** `node --test test/handoff.test.mjs test/stages.test.mjs test/config.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement. **Step 4:** the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat: a ticket's steps hold a plan summary and JB's approval of it`.

### Task 2: The brief of the summary, and the card

**Files:** Modify `src/briefs.mjs`, `src/asks.mjs`, `src/papers.mjs`; tests `test/briefs.test.mjs`, `test/asks.test.mjs`, `test/papers.test.mjs` (new, when no file covers `papersOf` by its name).

**Interfaces:**
- `brief('summarize-plan', c)`: write `plan-brief.json` with `planSha` and `attempt` as given; change neither the plan nor a file of the project. `problem`: what is wrong or wanted, for someone who does not open the code. `solution`: the steps, a line each, no list of files. `design`: each screen that changes and what changes on it, empty when nothing people can see changes. `decide`: what the ticket left open and what the plan does about it.
- `brief('plan', c)` for a gated ticket: ask at the door only for what cannot be planned without; settle the rest, and list it under `## Left to decide`.
- `brief('revise-plan', c)` with JB's words and no open point of the TA/QA says that he read the summary and wants the plan changed.
- `askFor({ kind: 'plan', facts })` → need: "OK to build this plan?"; why: the problem; options: `Approve the plan` ("The Junior starts on the code.", act `approve-plan`), `Change the plan` ("Write below what has to change. The Senior changes the plan, the TA/QA checks it, and you get it again.", act `change-plan`, `words: true`), `Drop it`; recommended: `Approve the plan` when `decide` is empty, because "nothing was left open.", else none; box `note`; `of: { plan }`. Both labels join the company's own names, so a bot's option cannot carry them.
- `papersOf` for a `plan` card: "How it is solved", "What changes on screen" (or "Nothing people can see changes."), "Left to decide" (each with what the plan does), "The whole plan". The first three come from `ticket.planBrief`, the last from `planFile()`, and each only when its hash is `ask.of.plan`. Is it another one, the card shows for that part: "The plan has changed since this was asked. You get a new card.", and the text is left out. The papers a bot gets for a question on the card are made by the same function, so it never explains another plan.

- [ ] **Step 1:** Failing tests for each line above; one more that a summary with `<script>` in it stays text; and with a plan that was edited after the card was raised, no word of the new plan is in the papers, for JB and for a question. **Step 2:** run them. Expected: FAIL. **Step 3:** Implement. **Step 4:** run them. Expected: PASS.
- [ ] **Step 5:** Commit `feat: the Senior summarizes its plan, and JB gets it as a card`.

### Task 3: The Dispatcher

**Files:** Modify `src/git.mjs` (`treeOf`), `src/dispatcher.mjs`, `src/door.mjs`, `src/server.mjs`, `src/asks.mjs` (the kind `early`), `test/helpers/world.mjs`; tests `test/dispatcher-plan.test.mjs` (new), `test/git.test.mjs`, `test/door.test.mjs`, `test/server.test.mjs`.

**Interfaces:**
- The ticket's state: `planBrief: { sha, attempt, problem, solution, design, decide } | null`, written only in the update that ends the good `summarize-plan` turn that wrote it; `planFree: true` for a ticket from before; `carry`, see below. All are `null` for a new ticket and for a rework, whose `taken` is emptied as today.
- `treeOf(worktree) → { head, print, names } | null` in `src/git.mjs`, the one reading of what is in the project's folder. It takes the place of `treePrint()` everywhere. `print` is a hash of three things: HEAD; what is staged against HEAD (`git diff --cached --raw -z --no-renames HEAD`, with modes and whole blob ids); and each name that differs from HEAD or is new, with what is in the file, or where a link points. `names` are those of `uncommitted()` without the company's own, which are the very ones `setAside()` takes. HEAD is read once more at the end. One git call that fails, or another HEAD, gives `null`: not known. Not known is never the same as anything, also not as another not known.
  - A turn does not start when its first reading is `null`. A step that must leave the code alone and whose second reading is `null` counts as one that changed something, so the ticket is placed anew by its facts.
- `unit()`: at the step `approve-plan` it asks the gate. `approve-plan` → the card is raised with `raiseFor()`, once. Any other answer → that step, `again`.
- `raiseFor(t, card, still)`: the card and the ticket's wait in one update, with `raiseIn()`. In that update `still(x)` looks at the ticket as it is then: its stage, step and candidate are the ones the card was made from, it has a team, no turn and no `waiting` of any kind. If not, no card is made and the ticket is looked at again. `toDoor()` stays as it is for the other kinds.
- **What JB presses** on a card of the kinds `plan` and `early` counts only for the card the ticket waits on. `answer()` in `src/door.mjs` gets `guard(state, item)`, which runs in the update that saves the answer, and what it throws is the refusal. For these kinds `POST /api/door/answer` gives one that asks: `waiting.door` is this item and there is no hold and no take-over (409 "The ticket is on hold. Answer that card first."), `outdated()` says no (409 "What this was about has changed. The company asks you again in a moment."), and an option with `words` has words (400 "Write what has to change"). A refused press leaves the card open. The Dispatcher looks once more when it takes the answer, for what changed after it.
- `answered()`: `approve-plan` → `taken = { ...t.taken, approval: of.plan }` and `carry`, in one update and in the branch where `keep-plan` is handled today; a card whose plan is not the one in the folder approves nothing (`stale`). `change-plan` → the step `revise-plan`, `rounds.plan` 0, his words as the answer.
- A question ("Send") is the card's own talk (`ask()`, `runTalk()`), unchanged.
- `startStep()` for a gated ticket and a step that writes or judges code: the gate is read inside the admission's start function, before the runner starts. Not `ok` → nothing starts, the step becomes the gate's, no failure is counted. `ok` → `turn.plan` is the hash it was let in for, in that same update.
- **Code counts only for the plan it was let in for.** When a turn with `turn.plan` ends, `stands(t)` reads the gate again: it says `ok` and `planSha` is `turn.plan`. If not, its result is not taken: no commit, no verdict, no count of a failure. Its files stay as they are, and the ticket goes where the gate says, so the changed plan is reviewed, summarized and put before JB. `runFinish()` asks the gate before it moves the status, and once more in the update that makes the ticket `built`; not `ok` there → the ticket is placed by the gate. A status that was moved by then stays, and the next finish leaves it as it is.
- **Nothing is committed before the approval.** `mayCommit(t, turn)`: for a gated ticket, a code step's own turn may when `stands(t)`; everything else may only when the gate, read then, says `ok` and `early` is not set. The five places that commit ask it: `commitStray()`, the end of a chat that was cut off, the end of a step or a chat, the change during a step that must not make one, and `replace()`, so also a give-back and a withdrawn card. Without leave they place the ticket and leave the files as they are.
- **What lies there at the approval is committed first, once.** It is what JB changed by hand, what he kept, or the work of a turn whose plan changed. The update that takes the approval sets `x.carry`, the hash of the approved plan; nothing else sets it. A power cut can bring an older state back, so both updates about it are made with `sure: true` (`src/state.mjs`), which returns when the state is on the disk: the approval with `carry` before the commit is made, and the cleared `carry` with the next step before a turn is let in. So a state that still has `carry` is one in which no code turn has begun since the approval. `unit()` looks at it before it starts a turn, and `early` comes before it:
  - The gate does not say `ok`, or the plan is another one → `carry` is cleared and the ticket goes where the gate says. The next approval sets it anew.
  - The folder has changes → `commitStray()` with `changes from before the plan was approved for <CODE>`. A commit that fails is asked about as every failed commit is today; `carry` stays, and nothing goes on.
  - The folder has none, or they are committed → `carry` is cleared in the update that sets the step: the one of `begin()`, so `review-code` when `ticket.standing` is this plan, else `implement`. A plan whose code nobody wrote is not sent to its review because of a small change by JB. When the PC went off between the commit and that update, the folder has no changes any more and this line follows.
  - Without `carry` nothing of this happens: what a failed try of the Junior left lies there for its next try, and is committed only by a turn that succeeds, as today.
  - The commit is newer than every verdict, so the review, the check and the proof are of a HEAD that has it. `runFinish()` for a gated ticket also wants a folder without changes; with changes the ticket is placed anew.
- **Files changed too early.** A turn of a plan step, and of a chat before the approval, keeps the reading it began with, as every turn does. When it ends (`finalize()`) or was cut off (`recover()`, before the attempt is thrown away), `treeOf()` reads again. The same → nothing. Else, also when it is not known, `x.early = { step, head, print }`, what it began with, is set in the update that ends the turn. The company cannot tell whether the bot or JB made the change, so it touches nothing and asks.
  - `unit()` looks at `early` before anything else it would start; no turn of a step starts while it is set. It reads the folder: not known → it waits, says so, and reads again later, without a card; the same as in `early` → it is cleared.
  - Else JB gets a card of the kind `early`, bound to what he sees: `of: { early: { head, print } }`, as they are now; `outdated()` knows this form, so another change makes a new card. It says that files changed while the plan was not approved yet, during which step, and up to ten file names, or that a commit was made.
  - `Set them aside and go on`: only when HEAD is where it was. The changed files go into git's stash (`setAside()`), under the name `<CODE>: changed before the plan was approved`. They are read once more right before: other than on the card, or not known, and it is asked again. A stash that fails is asked again with the reason.
  - `Keep them`: `early` is cleared. The files, or the commit, stay and are reviewed with the rest of the code. The next turn begins with them, so it is not asked again about the same change.
  - `Drop it`. Recommended: none. A chat about it is the card's own talk.
- **Tickets from before.** `recover()` gives each ticket without the key `planFree` its value once: `true` when it is `built` or in `finish`, or its step (of `answer-junior`: the step it returns to) comes after `implement`; else `false`. A ticket at `implement` gets the card, also when code is there already: after the approval it is where it was, at `implement`, and the Junior goes on with the code that is there.
- The deadlock's "Keep the Senior's plan" says for a gated ticket: "The plan is taken as it is. You then get its summary to approve."

- [ ] **Step 1: Failing tests**, with `planApproval: true` in the made-up repository, whose runner plays the new step:
  - Plan, review, summary, then one card and no code turn; "Approve the plan" leads to built, and `taken.approval` is the plan's hash.
  - "Change the plan" with words: they are in the brief, the plan is reviewed again, a new summary makes a new card, and the old one is gone.
  - A question on the card: an answer in its talk, no turn of the pipeline, the same card; then the approval works.
  - The plan is edited, and removed, while the card is open: with and without an answer nothing is approved. The plan is edited after the approval while there is no room: no code turn starts.
  - A `summarize-plan` that fails and leaves its file, then a retry that writes nothing: no card of the kind `plan`.
  - A hold on the open card, let go again: the same card. The plan edited during the hold: the card goes, and the plan is reviewed.
  - A restart at the card: the same card, and it works.
  - A chat turn, a `plan` turn, and a `plan` turn cut off by a restart, each with a changed project file, and one that made a commit and left a clean tree: the card, no commit, no stash, every file as it was left. The same when JB changed the file during the turn. A turn that changed only `plan.md`: no card.
  - `treeOf`: a file changed and staged, staged and then put back in the folder only, a mode, a link, a new file, a deleted one: each gives another print; the same twice gives the same one. A git that fails gives `null`.
  - A `plan` turn that ends with one more staged change and nothing else: the card. A change staged after the card was raised: the press is refused, and the new card names the file. Git fails when the turn ends: no card, the ticket waits, and goes on when git answers and nothing changed.
  - The plan is edited while the Junior writes, and while the last check runs: no commit, no `dev review`, the files as they were; the plan is reviewed, summarized and asked about; after the approval the files are committed and the code is written, reviewed and checked anew. The plan is edited between the status and `built`: not built.
  - After the approval the Junior changes two files and fails, once with a restart before the next try and once without: HEAD does not move, the files are there for the next try, and the first try that succeeds commits them. The same with files JB had kept: those are in a commit of their own from before the first try.
  - A power cut, played by a store whose last updates without `sure` are lost: after `carry` is cleared, and after the Junior started and changed files. The state that comes back has no `carry`, HEAD does not move, and the files are there for the next try. When the clearing cannot be written, no turn starts.
  - The PC goes off after the approval and before that commit, and after the commit and before the step is set: one commit each time, and the Junior's turn comes next.
  - Each answer of that card: the stash holds the files and the tree is as before; "Keep them" goes on to the summary with the files there and no commit; a file changed again after the card was raised: the press is refused and a new card names it; a stash that fails; no "Set them aside" when a commit was made.
  - JB takes over before the approval, edits a file and gives back; and the plan card is withdrawn after "Keep them": no commit on either path. After the approval the files are committed before the Junior's turn, the review and the check are of a HEAD that has them, and the commit the ticket is built with has them too.
  - A hold and "Drop it" that land between the reading of the gate and the card: no card, and the hold or the drop stands.
  - Over HTTP: a press on the plan card during a hold, on a card whose plan was edited, and "Change the plan" without words: each is refused, and the card is still open. After the hold is let go the press works.
  - The tickets from before: at `implement` with and without code, at `review-code`, built, and one that is sent back.
  - `planApproval: false` and `codexReview: false`, each as the gate says.
- [ ] **Step 2:** `node --test test/dispatcher-plan.test.mjs test/door.test.mjs test/server.test.mjs`. Expected: FAIL. **Step 3:** Implement. **Step 4:** the same, then the whole suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat: a plan waits for JB before any code is written`.

### Task 4: The office, the demo, the documents

**Files:** Modify `office/js/door.js` (the name of the kind: "Plan"), `office/js/waits.js`, `office/js/placement.js` (`summarize-plan` is desk work; at `approve-plan` the Senior stands in JB's office), `src/demo.mjs`, `docs/setup.md`, the spec (its decisions of 2026-12-29 about the plan's own view, about the button "Review the plan", and about files changed too early are replaced by what this plan says); tests `test/office-waits.test.mjs`, `test/office-placement.test.mjs`, `test/e2e.test.mjs`.

- [ ] **Step 1:** Failing tests: the wait of the ticket says "Your OK for the plan"; the placement; through the HTTP API of the demo a ticket stops at the card, its papers hold the four parts, a question is answered on it, "Change the plan" brings a new card, and after the approval the ticket is built. The older tests approve every plan card with a helper.
- [ ] **Step 2:** Run them. Expected: FAIL. **Step 3:** Implement. **Step 4:** the whole suite and the page checks at 1280 and 390 wide. Expected: PASS.
- [ ] **Step 5:** Commit `feat: the office shows a plan that waits for JB`.

### Task 5: Double check and live

- [ ] Codex's double check; its valid findings are fixed.
- [ ] Restart. The first real plan is watched to its card; nothing is pressed for JB.

## What became of the review of v3

1. The question that repeats: there is no answer step any more. A question is the card's talk, and each message is answered once there.
2. The baseline that recovery threw away: the HEAD and the tree print from before the turn are kept in `early`, in the update that ends the turn, also for one that was cut off.
3. The legacy ticket at `implement`: it is always gated, so no reading of git decides it.
4. The card a hold left behind: `waiting.under` brings the ticket back to it, and `outdated()` takes it away when the plan changed. A press while the hold is open is refused by the guard of the answer.
Suggestion: `planFile()` is used for the chat's test and for the papers of the deadlock card too.

## Not proven here

Whether a real Senior writes a good summary. One that is not usable fails its step twice and comes to the door, and nothing is built on it.
