# Plan Approval Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Version 4, written anew after Codex's review of v3 (`.superpowers/plan-approval/codex-plan-review.md`). Since v3 every card at JB's door has its own talk ("Send" asks, only a button decides), its papers, and a place to go back to after a hold (`waiting.under`). So this plan has no view of its own any more, no `answer-plan` step and no thread of its own: the plan is one more card.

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
2. A summary nobody earned: the turn fails and leaves its file, and the retry writes nothing. Expected: no card. Tests: Tasks 1 and 3.
3. JB asks a question on the card. Expected: it is answered on the card, the plan stays, the card stays open, and no turn of the pipeline runs. Tests: Task 3.
4. Project files changed before the approval, also by a turn that was cut off by a restart. Expected: what the turn itself changed is set aside in git's stash, what may be JB's is not touched and he is asked, nothing is lost, nothing is committed. Tests: Task 3.
5. A ticket from before this rule. Expected: one that is past `implement` goes on; one at `implement` or before gets the card. Tests: Task 3.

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
- `papersOf` for a `plan` card: "How it is solved", "What changes on screen" (or "Nothing people can see changes."), "Left to decide" (each with what the plan does), "The whole plan". The first three come from the state, the last from `planFile()`.

- [ ] **Step 1:** Failing tests for each line above; one more that a summary with `<script>` in it stays text. **Step 2:** run them. Expected: FAIL. **Step 3:** Implement. **Step 4:** run them. Expected: PASS.
- [ ] **Step 5:** Commit `feat: the Senior summarizes its plan, and JB gets it as a card`.

### Task 3: The Dispatcher

**Files:** Modify `src/dispatcher.mjs`, `test/helpers/world.mjs`; test `test/dispatcher-plan.test.mjs` (new).

**Interfaces:**
- The ticket's state: `planBrief: { sha, attempt, problem, solution, design, decide } | null`, written only in the update that ends the good `summarize-plan` turn that wrote it; `planFree: true` for a ticket from before. Both are `null` for a new ticket and for a rework, whose `taken` is emptied as today.
- `unit()`: at the step `approve-plan` it asks the gate. `approve-plan` → the card is raised through the way every card of a step is raised, once. Any other answer → that step, `again`.
- `answered()`: `approve-plan` → `taken = { ...t.taken, approval: of.plan }` and the ticket is placed by its facts, in the branch where `keep-plan` is handled today; a card whose plan is not the one in the folder approves nothing (`stale`). `change-plan` → the step `revise-plan`, `rounds.plan` 0, his words as the answer.
- A question ("Send") is the card's own talk (`ask()`, `runTalk()`), unchanged.
- `startStep()` for a gated ticket and a step that writes or judges code: the gate is read inside the admission's start function, before the runner starts. Not `ok` → nothing starts, the step becomes the gate's, no failure is counted.
- **Files changed too early.** `startStep()` keeps with a turn of a plan step, and of a chat before the approval, whether the worktree was clean when it began: `turn.clean`, `false` when git cannot say. When such a turn ends (`finalize()`) or was cut off (`recover()`), `x.tidy = { step, clean: turn.clean }` is set in the update that ends it, before the attempt is thrown away. `unit()` looks at `tidy` before anything else it would start; while it is set no turn starts and no commit is made, also not by a retry, a chat or a give-back.
  - The worktree is clean now → `tidy` is cleared.
  - It was clean when the turn began and is not now → the changes are that turn's. They go into git's stash by the way of `setAside()`, under the name `<CODE>: written before the plan was approved`. Nothing is deleted. The event `early` holds the file names, and the Senior's next brief says it.
  - Anything else (it was not clean before, HEAD moved, git cannot say, the stash failed) → the company cannot tell whose changes they are, and touches nothing. JB gets a card of the kind `early` with the file names: `Set them aside and go on` (what `setAside()` does), `Keep them` (`tidy` is cleared, they stay uncommitted until the code is written), `Drop it`. Recommended: none.
- **Tickets from before.** `recover()` gives each ticket without the key `planFree` its value once: `true` when it is `built` or in `finish`, or its step (of `answer-junior`: the step it returns to) comes after `implement`; else `false`. A ticket at `implement` gets the card, also when code is there already: after the approval it is placed by its facts.
- The deadlock's "Keep the Senior's plan" says for a gated ticket: "The plan is taken as it is. You then get its summary to approve."

- [ ] **Step 1: Failing tests**, with `planApproval: true` in the made-up repository, whose runner plays the new step:
  - Plan, review, summary, then one card and no code turn; "Approve the plan" leads to built, and `taken.approval` is the plan's hash.
  - "Change the plan" with words: they are in the brief, the plan is reviewed again, a new summary makes a new card, and the old one is gone.
  - A question on the card: an answer in its talk, no turn of the pipeline, the same card; then the approval works.
  - The plan is edited, and removed, while the card is open: with and without an answer nothing is approved. The plan is edited after the approval while there is no room: no code turn starts.
  - A `summarize-plan` that fails and leaves its file, then a retry that writes nothing: no card of the kind `plan`.
  - A hold on the open card, let go again: the same card. The plan edited during the hold: the card goes, and the plan is reviewed.
  - A restart at the card: the same card, and it works.
  - A chat turn, a `plan` turn, and a `plan` turn cut off by a restart, each with a changed project file: the file is as before, the stash holds the change, no commit was made. The worktree had a change of JB's before the turn, a turn that made a commit, a stash that fails, and git that cannot say: the card, and every file as the turn left it; a retry, a chat and a give-back commit nothing; each of its three answers.
  - The tickets from before: at `implement` with and without code, at `review-code`, built, and one that is sent back.
  - `planApproval: false` and `codexReview: false`, each as the gate says.
- [ ] **Step 2:** `node --test test/dispatcher-plan.test.mjs`. Expected: FAIL. **Step 3:** Implement. **Step 4:** the same, then the whole suite. Expected: PASS.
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
2. The baseline that recovery threw away: whether the worktree was clean before the turn is kept on the ticket in the update that ends the turn, also for one that was cut off. Not clean, or not known, and JB decides.
3. The legacy ticket at `implement`: it is always gated, so no reading of git decides it.
4. The card a hold left behind: `waiting.under` brings the ticket back to it, and `outdated()` takes it away when the plan changed. A press while the hold is open is refused by the door, as for every card.
Suggestion: `planFile()` is used for the chat's test and for the papers of the deadlock card too.

## Not proven here

Whether a real Senior writes a good summary. One that is not usable fails its step twice and comes to the door, and nothing is built on it.
