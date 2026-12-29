# Plan Approval Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** No code is written for a ticket until JB has read a summary of its plan in the office and approved it, or has written to the Senior and got an answer.

**Architecture:** Three new steps between Plan review and Implement in the stage machine: the Senior writes a summary file (`summarize-plan`), the ticket waits at the CEO door (`approve-plan`, a step with no turn), and the Senior answers what JB wrote (`answer-plan`). JB's approval is kept in the ticket's state with the hash of the plan he read, the same way the TA/QA's verdict is bound to a plan. The office gets one view for it, fed by one read-only endpoint.

**Tech Stack:** Node.js 24 ES modules, `node:test`, no dependency. Plain DOM in `office/js`.

**Spec:** `docs/superpowers/specs/2026-12-29-bot-company-design.md`, section "JB approves the plan" and the "Plan approval" row of the lifecycle table.

## Global Constraints

- No new dependency. No change to what a bot may reach: sandbox, tools, network, ClickUp and git stay as they are.
- Everything a bot wrote (`plan-brief.json`, `plan-reply.json`, `plan.md`) is data: read through `safeRead` (no link followed, inside the worktree only), typed, clipped, and shown as text. Nothing of it is used as HTML or as an instruction.
- The page offers the new controls only when `/api/state` lists the feature `plan-approval`: the page files are served from the working tree and can be newer than the company that runs.
- JB's words are his: the texts he writes are fenced in a brief as his own words (`jb-answer`), never mixed with ticket data.
- A ticket that was past its plan when this lands (it has code and no `planOk` key) is never sent back to plan approval.
- The button text is the same everywhere: "Approve the plan". The door item's button is "Review the plan".
- Commits: no attribution trailer. Nothing is pushed.

## Review Focus

1. **A summary of another plan.** The plan changes after the summary was written (TA/QA round, JB's hand). Expected: the summary counts as none, is written again, and JB never approves a plan he did not read. Tests: Task 1 (`planBriefOf`), Task 3 (approval with a key of another hash).
2. **Hostile or broken summary.** `plan-brief.json` is not JSON, is a link, is 5 MB, has wrong types, or holds `<script>`. Expected: no summary, the step fails as "no proof"; markup is shown as text. Tests: Task 1, Task 5.
3. **Two answers to one item.** JB presses "Approve the plan" twice, or approves in one tab and writes in another. Expected: one answer; the second is refused with the door's own words. Tests: Task 4.
4. **A restart while the ticket waits, or while the Senior answers.** Expected: the ticket is where it was, the item is still at the door, JB's words and the thread are kept. Tests: Task 3.
5. **Tickets of before, and repositories with the switch off.** Expected: a ticket with code and no `planOk` key goes on without approval; `planApproval: false` gives today's flow; `codexReview: false` with approval on goes Plan, summary, door. Tests: Task 1 (stages), Task 3.

---

### Task 1: The facts and the steps

**Files:**
- Modify: `src/handoff.mjs`, `src/stages.mjs`, `src/config.mjs`
- Test: `test/handoff.test.mjs`, `test/stages.test.mjs`, `test/config.test.mjs`

**Interfaces:**
- `FILES.planBrief = 'plan-brief.json'`, `FILES.planReply = 'plan-reply.json'`.
- `export const PLAN_LIMITS = { problem: 1200, line: 400, solution: 12, design: 12, decide: 8, reply: 4000, file: 200_000 }`.
- `export function planBriefOf(text, planSha)` → `{ problem, solution: string[], design: string[], decide: [{ question, pick }] } | null`. `null` unless: the text is at most `PLAN_LIMITS.file` characters and parses as an object; its `planSha` is a string equal to `planSha` (which is not empty); `problem` is a non-empty string after trimming; `solution` is an array with at least one non-empty string. Strings are trimmed and cut to their limit (`problem`, else `line`); list entries that are not non-empty strings are left out; lists are cut to their limit. A `decide` entry needs a non-empty `question`; `pick` is a string, `''` when missing. `design` and `decide` may be empty or missing (then `[]`).
- `readFacts` adds `planBrief: planBriefOf(read(FILES.planBrief), planSha)` and `planReply`: the trimmed `reply` of `plan-reply.json` cut to `PLAN_LIMITS.reply`, when the file parses, `attempt` equals the `attempt` option of this call, and the reply is not empty; else `null`.
- `STEPS` gains `'summarize-plan': { bot: 'senior', stage: 'Plan approval', needs: (f) => Boolean(f.planBrief) }`, `'approve-plan': { bot: null, stage: 'Plan approval', needs: () => false }`, `'answer-plan': { bot: 'senior', stage: 'Plan approval', needs: (f) => Boolean(f.planReply) }`.
- `export const jbPlanOk = (f, ticket, cfg) => cfg.planApproval === false || (Boolean(f.planSha) && ticket.planOk?.sha === f.planSha)`.
- `nextMove`: with `const toJb = () => (jbPlanOk(f, ticket, cfg) ? go('implement') : go(f.planBrief ? 'approve-plan' : 'summarize-plan'))`:
  - `plan`: `cfg.codexReview ? go('review-plan') : toJb()`.
  - `review-plan` with `APPROVED`: `toJb()`.
  - `summarize-plan`: `go('approve-plan')`.
  - `answer-plan`: `f.planChanged ? (cfg.codexReview ? go('review-plan', { rounds: { plan: 0 } }) : go('summarize-plan')) : go('approve-plan')`.
  - `approve-plan`: `{ escalate: { kind: 'failed', question: 'The ticket waits for your plan approval and a turn ran for it.' } }` (it has no turn; reaching it is a fault).
- `placeTicket`: after the `planOk` line, `if (!jbPlanOk(f, ticket, cfg) && (ticket.planOk !== undefined || (!f.headMoved && !f.changed))) return f.planBrief ? 'approve-plan' : 'summarize-plan';`.
- `REPO_DEFAULTS.planApproval = true`; a value that is not a boolean is refused with `config: repo <n> planApproval must be true or false`.

- [ ] **Step 1: Write the failing tests.**
  - `test/handoff.test.mjs`: `planBriefOf` returns the four parts for a good file; `null` for another `planSha`, for an empty `planSha`, for text that is not JSON, for an array, for a missing `problem`, for an empty `solution`, for a file over the limit; a `problem` of 5000 characters comes back with 1200; 30 `solution` lines come back as 12; a `decide` entry without a question is left out; `<script>` in a string comes back unchanged (it is text). `readFacts` gives `planBrief` only while the plan file has the hash the file names, `null` when `plan-brief.json` is a symbolic link, and `planReply` only for the attempt of the call.
  - `test/stages.test.mjs`: with `{ codexReview: true, planApproval: true }`: `review-plan` APPROVED without a summary → `summarize-plan`; with a summary → `approve-plan`; with `ticket.planOk.sha` equal to `f.planSha` → `implement`; with another hash → `summarize-plan` or `approve-plan`. `summarize-plan` done → `approve-plan`. `answer-plan` with `planChanged` → `review-plan` with `rounds.plan` 0; without → `approve-plan`; with `codexReview: false` and `planChanged` → `summarize-plan`. `plan` with `codexReview: false` → `summarize-plan`. With `planApproval: false` every case above gives today's move. A turn without its proof (`summarize-plan` with no `planBrief`, `answer-plan` with no `planReply`) is a failed attempt. `placeTicket`: no code, plan approved by the TA/QA, no `planOk` → `summarize-plan`; the same with a summary → `approve-plan`; with code and `planOk` undefined → as today (`review-code`); with code and `planOk: null` → `approve-plan` or `summarize-plan`.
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
- `brief('plan', c)` gains, when `c.planApproval` is true, one paragraph after the plan sentence: the Senior asks at the door only for what it cannot plan without; anything with a sensible answer it settles, plans with its choice, and lists under a heading `## Left to decide` in the plan (the question, and what it chose); JB reads a summary before anything is built and can change a choice.
- `brief('summarize-plan', c)`: the body tells the Senior to write `<dir>/plan-brief.json` and to change neither `plan.md` nor any file of the project. It shows the keys as JSON, with `planSha` copied from `c.planSha`: `problem` (what is wrong or wanted, plain words, for someone who does not open the code), `solution` (the steps, a line each, no file list), `design` (each screen that changes and what changes on it; an empty list when nothing people can see changes), `decide` (what the ticket did not settle: `question`, and `pick`, what the plan already does; an empty list when nothing is left). It says the summary is of the plan as it is.
- `brief('answer-plan', c)`: the body says JB read the summary of the plan and wrote to the Senior (the words come in the existing `jb-answer` block, from `c.answer`); when he asks for a change or settles something, rewrite `plan.md` to it, and the plan is reviewed again; when he only asks, leave the plan as it is; then write `<dir>/plan-reply.json` with `{ "attempt": c.attempt, "reply": "…" }`: two to six plain sentences that answer him and say whether the plan changed.
- Neither new step is in `RUNS_CODE`.

- [ ] **Step 1: Write the failing tests** in `test/briefs.test.mjs`: the `summarize-plan` brief names `plan-brief.json`, holds the `planSha` given, the four keys, and "Change no file of the project"; the `answer-plan` brief names `plan-reply.json`, holds the attempt, and holds JB's words inside the `jb-answer` fence and nowhere else; the `plan` brief holds `## Left to decide` with `planApproval: true` and not without; no brief of the two steps holds the "Programs are started from" paragraph.
- [ ] **Step 2: Run** `node --test test/briefs.test.mjs`. Expected: the new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** it again. Expected: 0 fail.
- [ ] **Step 5: Commit:** `feat: the Senior summarizes its plan for JB and answers what he writes about it`

### Task 3: The Dispatcher

**Files:**
- Modify: `src/dispatcher.mjs`, `test/helpers/world.mjs`
- Test: `test/dispatcher.test.mjs`

**Interfaces:**
- Consumes: Task 1 (`jbPlanOk`, the three steps, `planBrief`, `planReply`), Task 2 (the briefs).
- `test/helpers/world.mjs`: the made-up repository gets `planApproval: false` unless the test gives `repo: { planApproval: true }`, so the tests that exist keep their flow.
- Ticket state: `planOk: null | { sha, at }` and `planTalk: [{ from: 'jb' | 'bot', bot?, text, at }]` (the last 30 entries are kept). `planOk` is set to `null` and `planTalk` to `[]` where a ticket enters the `plan` step in `runSetup` (a new ticket, and a rework). `queue()` gives a new ticket neither key a value other than these.
- `export const APPROVE = 'Approve the plan'`.
- `toDoor(t, kind, question, { choices, bot, key })`: `key` goes to `raise`.
- `askPlan(t)`, called from `unit()` when `t.step === 'approve-plan'`, before `startStep`: reads the facts. `jbPlanOk` → the step becomes `implement`, `'again'`. No `planBrief` → the step becomes `summarize-plan`, `'again'`. Else `toDoor(t, 'plan', 'The plan is ready for your review. ' + <problem, one line, 300 characters>, { bot: <the team's Senior>, choices: [APPROVE], key: 'plan:' + planSha.slice(0, 16) })`.
- `startStep` passes to the brief `planApproval: repo.planApproval !== false`.
- `answered(t, item)` for `item.kind === 'plan'`, with `sha` the plan hash read now:
  - The item's key is not `'plan:' + sha.slice(0, 16)` (the plan is not the one the item was raised for): nothing is approved; the step becomes `summarize-plan`; `record('plan-stale', { ticket })`. JB's text, when he wrote one, is kept in `planTalk` and given to the Senior as below instead.
  - Choice `APPROVE`: `planOk = { sha, at: now() }`, the step becomes `implement`, `rounds.plan = 0`, `failures = 0`; `record('plan-approved', { ticket, sha })`.
  - Text: `planTalk` gets `{ from: 'jb', text, at }`; `answer = { question: 'JB read the summary of your plan and wrote to you.', text }`; the step becomes `answer-plan`; `contextDue = item.id` (he may have added to the ticket in ClickUp).
- `finalize` after a good `answer-plan` turn whose facts hold `planReply`: `planTalk` gets `{ from: 'bot', bot: <the turn's bot>, text: planReply, at }` in the same state update that moves the step.
- `instruct()`, `hold()`, `takeOver()`, `giveBack()`, `unqueue()` and the drop answers treat a ticket at `approve-plan` like any ticket that waits at the door.

- [ ] **Step 1: Write the failing tests** in `test/dispatcher.test.mjs`, each with `repo: { planApproval: true }`:
  - a ticket goes Plan, Plan review, `summarize-plan`, and stops at `approve-plan` with one open door item of kind `plan`, key `plan:<16 hex>`, choice `Approve the plan`, bot the Senior; no `implement` turn has run;
  - approving it records `planOk.sha` equal to the hash of `plan.md` and the ticket goes on to built;
  - writing to it runs `answer-plan` with JB's words in the brief; a reply that leaves the plan alone brings the ticket back to the door with a new item and `planTalk` holding JB's line and the Senior's;
  - a reply that changes the plan runs Plan review again, then `summarize-plan` again (the old summary names the old hash), then a new item with another key;
  - an approval of an item whose key names another hash than the plan file's (the test rewrites `plan.md` while the item waits) approves nothing and runs `summarize-plan`;
  - a `summarize-plan` turn that leaves no file, or one for another hash, fails twice and comes to the door as `failed`;
  - the Dispatcher is made again over the same state while the ticket waits at `approve-plan` (`recover()`): the item, `planTalk` and the step are as before, and approving then works;
  - a rework (`returning: 'rework'`) clears `planOk`, and its new plan stops at the door again;
  - `codexReview: false` with `planApproval: true`: Plan, `summarize-plan`, door;
  - a ticket whose state has no `planOk` key and whose branch has a commit is placed by `giveBack()` at `review-code`, not at the door;
  - dropping the ticket at the plan item ("Drop it" is not offered there: the test drops it through `unqueue` or a hold's answer, whichever the Dispatcher offers for a waiting ticket) leaves no open `plan` item.
- [ ] **Step 2: Run** each new test alone with `node --test --test-name-pattern`. Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `timeout 560 node --test test/dispatcher.test.mjs`. Expected: 0 fail.
- [ ] **Step 5: Commit:** `feat: a plan waits at JB's door until he approves it or writes to the Senior`

### Task 4: The server

**Files:**
- Modify: `src/server.mjs`
- Test: `test/server.test.mjs`

**Interfaces:**
- `stateOf().features` gains `'plan-approval'`.
- `ticketView` gains `planOk` (`null` or `{ sha, at }`) and `planTalk` (the array, `[]` when missing).
- `GET /api/ticket/plan?id=<ticket id>` → `{ id, code, title, step, senior, item, sha, approved, verdict, brief, plan, clipped, talk }`:
  - `senior`: the id of the team's Senior, `null` when the ticket has no team; `item`: the id of the open door item of kind `plan` for the ticket, else `null`;
  - `sha`: the plan hash or `null`; `approved`: `true` when `planOk.sha` equals it; `verdict`: the facts' `planVerdict`;
  - `brief`: the facts' `planBrief`; `plan`: the text of `plan.md` cut to 200 000 characters, `null` when there is none; `clipped`: whether it was cut; `talk`: `planTalk`.
  - 404 `the bots do not have that ticket` for an unknown ticket or one without a worktree. The files are read with the same `readFacts` and `safeRead` the Dispatcher uses.
- `POST /api/door/answer` is unchanged: a `plan` item takes the choice or a text of at most the door's limit.

- [ ] **Step 1: Write the failing tests** in `test/server.test.mjs`: the state lists the feature; the endpoint gives the parts for a ticket whose worktree holds a plan, a summary for that plan and a `plan` item; `brief` is `null` when the summary names another hash; `plan.md` as a symbolic link gives `plan: null`; an unknown id gives 404; a second answer to the same `plan` item is refused with 400.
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
- `planView(data, names)` in `plan-view.js` → `{ title, by, mode, note, problem, solution, design, decide, talk, whole, can }`:
  - `mode`: `'review'` (an open item: JB can act), `'answering'` (the step is `answer-plan`, or `review-plan`, `revise-plan`, `summarize-plan` after JB wrote), `'approved'`, `'none'` (no summary: the whole plan is shown when there is one);
  - `note`: one line for the mode ("Kevin is answering you. The plan comes back here." and the like), `''` in `review`;
  - `design`: the lines, or the one line "Nothing people can see changes." when the list is empty; `decide`: `[{ question, pick }]`, or `[]` with `nothingLeft: true`;
  - `talk`: `[{ who, mine, text, time }]`; `can: { approve, write }`, both true only in `review`.
- `plan-review.js`: `createPlanReview({ el, app })` → `{ open(ticketId), close(), render() }`. The view is the `<dialog id="plan">` of `index.html`, opened with `showModal()`. It loads `GET /api/ticket/plan`, draws the head (ticket code and title, who planned it), the four parts as headed sections in the order of the spec, the thread when there is one, the whole plan inside a closed `<details>` drawn with `md()`, and a foot with one textarea ("Write to <Senior>: a change, a question, or your answer to what is left to decide") and two buttons, "Send to <Senior>" and "Approve the plan". Both post to `/api/door/answer` with the item's id. After a send it shows the `answering` note and reads again on every state event; when a new item comes it shows the reply and the new summary. Ctrl+Enter sends; Enter makes a new line (the text can be long). Every string of a bot is set with `textContent` or through `md()`/`esc()`. The Senior's name wears its role badge (`roleBadge()` of `office/js/badge.js`) in the head and in the thread, and reads "JC (Senior)" in the box's label and on the buttons (`nameWithRole()`).
- `door.js`: an item of kind `plan` shows the chip "Plan", the question, and one button "Review the plan" (`data-plan=<ticket id>`), no choice button and no textarea. Without the feature in the state it is drawn as any item with a choice.
- `ticket-detail.js`: a ticket the bots have and whose view holds a plan step or `planOk` gets a button "See the plan" that opens the same view.
- `placement.js`: `summarize-plan` and `answer-plan` are `plan` work; `approve-plan` is no work at a desk.
- CSS: the view is at most 760 px wide and 86vh high, scrolls inside, and its foot stays in sight; at 390 px it fills the screen.

- [ ] **Step 1: Write the failing tests.** `test/office-plan.test.mjs`: `planView` gives each mode from made-up data; the empty `design` line; `nothingLeft`; the thread's names from `names`; `can` false in every mode but `review`; a summary with `<b>` keeps it as text. `test/office-panels.test.mjs`: the door row of a `plan` item has the one button and no textarea.
- [ ] **Step 2: Run** `node --test test/office-plan.test.mjs test/office-panels.test.mjs`. Expected: fail.
- [ ] **Step 3: Implement.** Use the `frontend-design` and the office's own look: the classes and tokens of `#tdetail` and `#offices`, no new colour.
- [ ] **Step 4: Run** the tests and `node --check` on each changed page file. Expected: 0 fail.
- [ ] **Step 5: Look at it** in a small page over made-up data (one browser page, never port 4517) at 1280 and 390 wide: a long summary, an empty design list, three open decisions, a thread of six lines, a plan of 2000 lines. Keyboard only: open from the door, Tab to the box, write, Ctrl+Enter, Escape closes and focus returns to the button that opened it.
- [ ] **Step 6: Commit:** `feat: JB reads a summary of the plan in the office, approves it or writes to the Senior`

### Task 6: The demo and the whole flow

**Files:**
- Modify: `src/demo.mjs`
- Test: `test/e2e.test.mjs`

**Interfaces:**
- The demo's bots play the two new steps: `summarize-plan` writes a `plan-brief.json` for the hash of the plan that is there (a problem, three steps, one design line for a ticket with a visible change, one thing left to decide for `demo-ask`); `answer-plan` writes `plan-reply.json` for its attempt and, when JB's text holds the word "change", adds a line to `plan.md`.
- The demo's repositories keep `planApproval: true`: the demo shows the feature.
- `test/e2e.test.mjs`: a helper approves every `plan` item of the tickets the older tests queue, so they still reach `built`; the new test leaves its own ticket to itself.

- [ ] **Step 1: Write the failing test** in `test/e2e.test.mjs`, through the office's HTTP API: a ticket is queued; a `plan` item comes to the door and no code step has run; `GET /api/ticket/plan` gives the summary; a text "Please change the order of the steps." is answered through `/api/door/answer`; a new `plan` item comes with another key; the endpoint's `talk` holds JB's line and the Senior's reply; the choice "Approve the plan" is sent; the ticket reaches `built`; the state's ticket has `planOk.sha` equal to the endpoint's last `sha`.
- [ ] **Step 2: Run it.** Expected: fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the whole suite:** `timeout 590 npm test`. Expected: 0 fail.
- [ ] **Step 5: Commit:** `test: the demo plays a plan that JB sends back once and then approves`

### Task 7: Double check

- [ ] `timeout 590 npm test`: 0 fail.
- [ ] `double-check-and-show`: Codex double checks; fix until clean.
- [ ] Not proven by this plan, and said so in the report: a real Senior writing a real summary. The first real ticket after the company is restarted shows whether the model writes the file as asked; a summary that is not usable fails the step twice and comes to the door, so nothing is built on it.
