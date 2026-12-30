# Pull request, QA brief and `ready for qa` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Version 8, after Codex's reviews of v6 and v7 (`.superpowers/pr-and-brief/codex-plan-review.md`): a brief of the round before is never taken for the one of this round, and no time from git is trusted for it. Version 6, after the review of v5: a brief JB posted himself is looked for on every page and once more right before posting, and the closed statuses of a task's own list count from the first read on. Version 5, after the review of v4: JB decides about the one second in which a pull request can show somebody else's commit, a task's whole line of parents is read before a write, a comment is recognised by its exact words, and one rule says when a ticket is with QA. Version 4, after the review of v3: what is published is exactly the commit JB approved, every write is let through by itself, a comment that may be there is never sent twice, the team stays until the ticket is with QA, the Senior cannot change a file, and the whole family of a ticket is read. Version 3: the ticket's Senior writes the texts, in the conversation it has about the ticket. Version 1 had the Senior in a new conversation, version 2 the Development Claude.

**Goal:** After a ticket is in `development`, the company opens its pull request into `main`, posts the QA brief on ClickUp and sets `ready for qa`, without anybody asking for it.

**Architecture:** A new module, `src/handover.mjs`, picks up a ticket where the landing (`src/landing.mjs`) leaves it: merged into `development`. The Senior that built the ticket goes on in its conversation about it and writes the texts; the company checks them in code and makes every write itself: the pull request with four fixed `gh` calls, the comment and the status through small guarded ClickUp runs. What was sent is on record before and after it is sent, so a restart repeats nothing.

**Tech Stack:** Node.js 24 ES modules, `node:test`, no npm dependency, `gh` 2.104, headless `claude` runs for ClickUp.

**Spec:** `docs/superpowers/specs/2026-12-29-bot-company-design.md` (the row "PR and brief", "The keys", "Escalations"). The formats are JB's own files: the section "Pull requests" of `~/.claude/CLAUDE.md` and `~/.claude/skills/feature-qa-brief/SKILL.md`.

## What JB said

- "once i confirmed the merging to development branch then thats the time you create PR and create QA brief"
- On who writes the pull request and the brief (2026-12-30): "the dev bot should write it after i approve the merging", and then: "i think the ticket senior should right? since it knows everything about that ticket?"
- "when claude is done create PR and QA brief the ticket status becomes ready for qa"
- "They cant take another task right if this tickets havent been merge to development and the status of my tickets is ready for qa"
- On the two tickets that are in `development` already (OE-284 and BR-345): "no let the company do it, just remember it so that after you the steps is built let the company do it"

## Global Constraints

- GitHub: the only calls are `gh auth token --user <as>`, `gh label list`, `gh pr list` and `gh pr create`. No code path merges, closes, edits or comments on a pull request, and none uses `gh api`. The base is always `main`; the head is the branch JB approved, never one `REFUSED` in `src/merge.mjs`.
- The token lives in the environment of the `gh` process only. It is in no log, no state, no message and no error text.
- GitHub opens a pull request for a branch, not for a commit, and none of these calls can name the commit it must be at. So `land.pr` is switched on in JB's settings only after JB has read the section "What the company cannot prevent" and said yes to it.
- Nothing is opened, posted or moved unless, read at that moment, `development` at the address holds the approved commit and the ticket's branch at the address is at exactly that commit.
- Every write to ClickUp or GitHub is let through by one update of the state (`begin`), right after what it is about was read. A pause, a hold, a take-over or "Send it back" that is in the state by then stops it.
- A comment whose fate is not known is never sent again by the company alone.
- A repository without `land.pr` in the settings behaves as today.
- No text that goes out names Claude, Cursor or a bot as an author, has a "Generated with" line, a session link, an emoji or an e-mail address. The company refuses such a text; it does not repair it.
- A task that is not JB's is never commented on and never moved.
- A task at `ready for qa` or further keeps its status: moving it would take it away from QA.
- Every task that is moved has its own brief first: ClickUp's QA Gatekeeper moves a task without one back.
- Only the statuses the task's own list spells are used.
- Tests never touch `~/.config/my-company`, `~/.local/state/my-company`, GitHub or ClickUp.

## Review Focus

1. The PC goes off between sending and hearing back (pull request, comment, status). Expected after the restart: each exists once.
2. JB did part of it by hand: a pull request is open already, a brief is posted already, the status is `ready for qa` already. Expected: the company adds only what is missing.
3. A subtask belongs to a colleague (all five of OE-284 do, in `backlog`). Expected: left as it is, and named with the reason in the ticket viewer.
4. The branch or `development` moves, or JB sends the ticket back, while the texts are being written, or a second merge follows after QA failed it. Expected: nothing about the old commit goes out; the second time there is a new brief that says what changed since, on the same pull request.
5. GitHub or ClickUp does not answer, or `gh` is signed out. Expected: the ticket waits, says why in the office, tries again by itself, and the team is not freed by mistake.

---

## Settings

`land.pr` of a repository, may be left out:

```json
"pr": { "as": "jess-o2healthtech", "cc": [{ "name": "Sandy Sepe", "id": "94585583" }] }
```

- `as`: the GitHub account the pull request is opened with. JB is signed in with three, and which one is active changes.
- `cc`: whom the last line of a brief names. May be empty; then there is no such line.
**What the company cannot prevent.** The branch is read, and the pull request is opened about a second later. The company itself pushes nothing to the branch in between: the ticket has no team, and `begin` has let only this one write through. When a person pushes a commit to the ticket's branch in that second, the pull request shows it, as every pull request shows what is pushed to its branch later. Nothing is merged by it, and the commit was on GitHub already. The company reads the pull request back, posts and moves nothing, and JB gets a card that names it and the commit.

- The repository on GitHub is read from `land.url` (`git@<host>:<owner>/<name>.git`); another form is refused at the start.

## The state

`ticket.qa`, made when the landing has ended the ticket:

```
qa = { id, tip, follow, state, tries, attempt, session, words: [], wrong: [], why, nextAt, card,
       at: { url, repo, slug, branch },           // where it is published, as the settings said when `qa` was made. Later settings do not change it
       tasks: [{ id, name, status, closed, own, line }], // the ticket first, then its subtasks at every level; line: its parents up to the ticket
       labels: [], pr: { number, url } | null,
       draft: { title, labels, body, briefs: { [taskId]: text } } | null,
       writing: { what: 'pr' | 'brief' | 'status', task, at, text } | null,   // text: the comment as it was sent
       posted: { [taskId]: { comment, at } }, said: { [commentId]: 'brief' | 'other' },   // said: JB's answers to "Is this the QA brief?"
       moved: [{ id, name, from, to }], left: [{ id, name, status, why }],
       doneAt }
ticket.briefed = [{ tip, task, comment }]   // every brief that was posted, of all rounds
state: 'read' → 'write' → 'open' → 'post' → 'move' → 'done';  'ask' (a card is open);  'mine' (JB does it himself)
```

`qa.tip` is the merged commit. When `merged.tip` is another one, `qa` is made anew with `follow: true` and the known `pr`, but not while `writing` is set: what was sent for the old commit is settled first, by reading only, and stays on record. While the ticket is not `built`, has a team or is on hold, nothing new is sent.

---

### Task 1: The pull request

**Files:**
- Create: `src/pulls.mjs`, `test/pulls.test.mjs`, `test/helpers/fake-gh.mjs`
- Modify: `src/config.mjs` (`land.pr`), `test/config.test.mjs`

**Interfaces:**
- Produces: `slugOf(url) → 'owner/name' | null`; `createPulls({ run?, env?, limitMs? })` → `{ labels, find, open }`, each taking `at = { slug, as }`:
  - `labels(at) → { ok, names } | { ok: false, why }`
  - `find(at, branch) → { ok, pulls: [{ number, url, state: 'OPEN'|'CLOSED'|'MERGED', head }] } | { ok: false, why }`: base `main` and this repository's own branch only, newest first; `head` is the commit (`headRefOid`)
  - `open(at, { branch, tip, title, body, labels }) → { ok, pull } | { ok: false, why, refused?: true, moved?: true }`. `moved`: the pull request, found or new, is at another commit than `tip`
- `cfg.repos[].land.pr = { as, cc: [{ name, id }], slug }`, or absent.

- [ ] **Step 1: Failing tests.** `fake-gh.mjs` is a small program that answers from a JSON file and writes each call (arguments, the names of its environment) to a log.
  - `slugOf('git@github-o2ht:o2healthtech/oxygenrx-frontend.git') === 'o2healthtech/oxygenrx-frontend'`; an `https://` address, one with a third part and `''` give `null`.
  - `open()` calls exactly `pr create --repo <slug> --base main --head <branch> --title <title> --body-file <file> --assignee @me --label <each>`, and the body file is gone afterwards.
  - `open()` for a branch that has an open pull request at `tip` returns that one and creates nothing. At another commit it says `moved` and creates nothing.
  - After `pr create` the pull request is read back: at another commit than `tip` (the branch moved in between) the answer is `moved`, with the pull request in it.
  - `open()` on `main`, `development`, `qa`, `production-x`, `release/1`, `-x` and `a..b` is refused without a call.
  - After `pr create` fails or is cut by the limit, `find()` is asked: when the pull request is there, the answer is `ok`.
  - A pull request from a fork with the same branch name, or into another base, is not found.
  - The token is in the environment of the call and nowhere in `why`, also when `gh` prints it.
  - Config: `as` missing, `cc` with a letter in `id`, an unknown key and a `land.url` without a slug stop the start with a sentence that names `land.pr`.
- [ ] **Step 2:** Run `node --test test/pulls.test.mjs test/config.test.mjs`. Expected: FAIL, the module is not there.
- [ ] **Step 3: Implement.** `gh` runs detached with its own environment: `PATH`, `HOME`, `GH_TOKEN`, `GH_PROMPT_DISABLED=1`, `NO_COLOR=1`, in the folder `os.tmpdir()`, 60 seconds at most, then its process group is killed. The token call alone gets `XDG_RUNTIME_DIR` and `DBUS_SESSION_BUS_ADDRESS`, for the keyring. `refused` is an answer of GitHub that a second try does not change (`HTTP 4xx` except 408 and 429); everything else is worth another try.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat: the company can open a pull request, and nothing else on GitHub`.

### Task 2: The comment and the last status

**Files:**
- Modify: `src/clickup.mjs`, `src/clickup-fake.mjs`, `src/runner/profiles.mjs`, `src/status.mjs`, `test/clickup.test.mjs`, `test/status.test.mjs`, `test/runner-profiles.test.mjs`
- Create: `src/draft.mjs`, `test/draft.test.mjs` (`isSame`; Task 3 adds the rest)

**Interfaces:**
- Produces:
  - `clickup.comment(taskId, text, forTicket) → { ok, id } | { ok: false, busy?, why, sent: boolean }`. `sent: false`: the guard never let the call through, so there is surely no comment. `sent: true`: it did, and no id came back: nobody knows.
  - `bare(text) → string` and `isSame(text, comment) → boolean` in `src/draft.mjs`: `bare(text) === bare(comment)`, nothing less. ClickUp gives a comment back as plain text: a link is only its words, headings, stars, list signs and numbers are gone, and mentions stand at the end. `bare` takes exactly these off, and the white space. Measured on 48 comments of JB's own past sessions, as they were posted and as they were read later: 45 are the same, among them every brief with its mentions in the last line. The three others have a mention in front or in the middle, or were changed later. The company's own comments name people only in the last line.
  - `isBrief(comment, { slug, pr }) → 'yes' | 'maybe' | 'no'` for a comment in the form it is read in. `yes`: `New Feature/Enhancement` and `QA manual testing steps` each stand on a line of their own, in this order, with words after each, and a first line `PR: <name>#<number>` names this pull request or, while there is none, is not there. `maybe`: some of these and not all, or another number. `no`: none.
  - `findComment(taskId, { text, since, by }, forTicket) → { ok, id | null, whole }`: looks through the comments page by page back to `since` (`moreComments`); `whole: false` when a page did not come.
  - `commentsSince(taskId, { since, by }, forTicket) → { ok, comments, whole }`: every comment of that account since then, newest first, page after page (`moreComments`) until one is older. `whole: false` when the comments or a page did not come: then nobody knows what is there. `findComment` is this with `isSame`.
  - `clickup.tasks(ids, forTicket, { statuses: true })` asks for `expand_statuses` too, so each task comes with the closed statuses of its own list.
  - `family(ticketId, clickup, me) → { ok, tasks: [{ id, name, status, closed, own, line }], whole }` in `src/status.mjs`: the ticket and its subtasks at every level, whatever status each has. It reads level by level with `clickup.tasks()`, six a run, each id once. `whole: false` with 60 tasks read and more to read, or with one that could not be read.
  - `mayWrite(id, { line, repo, clickup, me }) → { ok, task } | { ok: false, why, busy? }`. `line`: the ids from the task's parent up to the ticket, as `family` found them. The task and everything in `line` are read now. Yes when the task is JB's and on a list of the settings; when each one's parent is the next one of `line`; and when the ticket at its end is JB's, on a list of this very repository (`repo.lists`), and not at `qa failed`. One that could not be read is no yes, and no no: it waits.
  - `toQa(task, clickup, forTicket) → { ok, moved: {from,to} | null, left: why | null } | { ok: false, busy?, why }`: one task as it was read just before, and read again after.
  - `withQa(status, closed) → boolean` in `src/status.mjs`: one of `MERGED`, or one of the closed statuses of the task's own list, in any letter case. It is the only answer to "is this with QA, or past it": `toQa` leaves such a task, `needsQa` does not ask for a brief, the handover is done when the ticket is so, and `mayGo` frees the team by it.
  - `needsQa(task) → boolean`: `own`, and not `withQa(task.status, task.closed)`.

- [ ] **Step 1: Failing tests.**
  - The run of `comment()` is held to a list with one call: `clickup_create_comment` with exactly `{ entity_type: 'task', entity_id, comment_text }`. The guard is `src/hooks/read-guard.mjs`, which lets each listed call through once and nothing else. A test asks it with another task, a changed letter, `notify_all`, `assignee`, `reply_to_id`, `workspace_id` and a second time: all refused.
  - `comment()`: the text goes to the run in its prompt as the JSON of that call; the id comes from the tool's answer; `sent: true` when the guard's mark `used-0` is there and no answer is. White space at the end of the text is taken off first. A text of more than 20 000 characters is refused before a run.
  - `reached('dev review', 'ready for qa')` is `false`, `reached('qa failed', 'ready for qa')` is `false`, `reached('deployed on qa', 'ready for qa')` is `true`. The two moves of today keep every test they have.
  - `toQa` moves `backlog`, `selected for development`, `paused`, `in progress`, `dev review` and `qa failed`; it leaves `ready for qa`, `deployed on qa`, `qa in progress`, `ready for release`, `done` and the list's own closed statuses, whatever their letter case; a list without the status says so and nothing is sent.
  - `family` finds JB's grandchild in `backlog` below a subtask that is at `ready for qa`; a task that comes twice or that names its parent as its child is read once; after 60 it says `whole: false`, and so it does when one could not be read; `own: false` for a task JB is not assigned to.
  - `mayWrite` says no for a task that went to a colleague, to another parent or to another list; for a grandchild whose own parent is the same and was itself moved under another ticket; and for any task once the ticket is at `qa failed`, no longer JB's, or on the list of another repository of the settings.
  - `isSame` with a brief of ten lines as ClickUp gives it back; the same with one word changed in one step, by the same author on the same task: not the same; one of another task, and one that is cut off: not the same. The examples have the form of real ones, with made-up words.
  - `isBrief` with a brief that was written by hand, in the plain form it is read in; one for another pull request; one with only the steps; a chat comment.
  - `findComment` with a comment on the second page, one that is older than `since`, one by somebody else, and a page that does not come.
- [ ] **Step 2:** Run `node --test test/clickup.test.mjs test/status.test.mjs test/runner-profiles.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** The kind `clickup-comment` is the held read of `clickupRead` with this one tool in place of the reading ones. `guardedRun` takes the kind, and gives back which calls went through. The read right before a write is `clickup.ticket()` for the task, because only that gives the statuses of its list, and `clickup.tasks()` for its line of parents. In `status.mjs` the statuses become one ordered list; `FURTHER` of a target is what stands behind it.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Proof on the real ClickUp, without a write.** A run of the new kind whose prompt asks for another text than the list of the guard holds: the call is refused, and reading the task afterwards shows no new comment. The task is one of JB's own; the result is written into this plan.
  Result, 2026-12-30: done on a task id that does not exist, so that a guard that fails could not reach a real ticket. Asked for another text, the real `claude` tried twice, the guard refused both, and the answer was `sent: false`. Asked for the listed text of nine lines with marks, quotes and a dash, it copied it exactly at the first try, the guard let it through once, ClickUp said "not found", and the answer was `sent: true`: not known.
- [ ] **Step 6:** Commit `feat: a guarded comment on ClickUp, and the move to ready for qa`.

### Task 3: The Senior writes the texts

**Files:**
- Modify: `src/draft.mjs`, `src/briefs.mjs` (`handoverBrief`), `src/dispatcher.mjs` (`takeSlot`, `job`), `src/admission.mjs`, `src/runner/profiles.mjs` (`writer`), `test/draft.test.mjs`, `test/briefs.test.mjs`, `test/dispatcher-job.test.mjs`, `test/admission.test.mjs`, `test/runner-profiles.test.mjs`

**Interfaces:**
- Consumes: `dispatcher.job(botId, …)` (`src/dispatcher.mjs`), `evidence(t, item)` and `papersOf`, `proof.proofOf(id, tip)`.
- Produces:
  - `layPapers(dir, facts) → [file names]`
  - `readDraft(dir, attempt, { tasks }) → { draft } | { question, ask } | { wrong: [sentence] }`
  - `checkDraft(draft, { code, labels, tasks }) → [sentence]`, empty when it may go out
  - `commentOf({ pr, slug, page, brief, cc }) → text`
  - `dispatcher.job()` also takes the Senior of a ticket's own team while the ticket is built and nobody works on it. Its team is kept for the ticket until `ready for qa`, so it is free then.
  - `job({ …, inTicket: true, check })`: the turn runs in the ticket's worktree and goes on in `ticket.sessions.senior`. Claude finds a conversation only from the folder it was held in. The place is asked for with that worktree, so no other process of the company can be in it. When the worktree or the conversation is gone, the turn begins a new one in the papers' folder.
  - `check(st) → why | null` is asked inside the update that gives the place (`refusal` in `src/admission.mjs`): the ticket is `built` with no team, its `qa.id` is this one and in the state `write`. The attempt is written to `qa.attempt` in that same update.
  - The run is of a new kind, `writer`: the tools `Read`, `Glob`, `Grep` and `Write`; it reads the worktree and the papers and writes in `out/<attempt>/` only; no command, no edit, nothing private. So it cannot change a file of the project, and nothing has to be put back after it.

The papers are what the Senior does not know yet, and all there is for one that begins anew. They are in `<stateDir>/handover/<qa.id>/`: `ticket.md` (text, comments and JB's instructions, marked as data), `plan.md`, `check.md` (what the TA/QA reported, its points, which pictures there are or that JB took it without), `merge.md` (which conflicts there were and how they were solved, when there were any), `commits.txt`, `changes.diff` without the files that belong on this PC only (400 000 characters at most), `pr-rules.md` (the section "Pull requests" of JB's `CLAUDE.md`, as it is now) and `brief-rules.md` (his `feature-qa-brief` skill, as it is now). For a follow-up also `before.md`: the last brief and the commits since.

It leaves `out/<attempt>/pr.md`, `out/<attempt>/brief-<taskId>.md` for each task that needs one, and last `out/<attempt>/draft.json`: `{ "outcome": "done", "title", "labels": [] }` or `{ "outcome": "question", … }` in the form of `botAsk`.

- [ ] **Step 1: Failing tests** for `checkDraft`. Each of these gives one sentence that says what to change, and a good draft gives none:
  - the title is not `<CODE>: <type>(<scope>): <words>` (the scope may be missing), has a line break or more than 120 characters
  - the body does not have exactly `What does this PR do?`, `Why?`, `Changes`, `Screenshots`, `Test Plan` as its `##` headings in this order, or one of them is empty
  - a label is not in the list, there is none, or the same one twice
  - a brief does not have exactly `## New Feature/Enhancement` and `## QA manual testing steps`, or the second has no numbered step
  - a brief has a pull request line, a preview line, a `CC` line or a mention: the company writes those
  - a brief names a source file (`tags.tsx`, `use-tags.ts`)
  - any text has "generated with", "co-authored", a `claude.ai` or `localhost` address, an emoji, an e-mail address, or a word like `TBD` or `<link>`
  - a brief for a task that was not asked for, or none for one that was
- [ ] **Step 2: Failing tests** for the rest:
  - `commentOf` gives `PR: [name#12](url)`, then `Preview:` only with a page, an empty line, the brief, an empty line, and `CC: [@Sandy Sepe](#user_mention#94585583) …`.
  - `readDraft` follows no link, reads 64 KB a file at most, and an unreadable JSON is a sentence and no error.
  - `layPapers` names no file of the kind `isPrivate` knows, and an absent rules file gives the built-in five headings and two headings.
  - The brief of the turn says that JB confirmed the merge and that the company sends what is written; it names the tasks that need a brief, the labels to choose from, what was wrong with the last try and what JB said; it tells the bot to claim no check that `check.md` does not name.
  - The brief for a conversation that goes on names only what is new to it: the merge, `check.md`, the two rules files, the labels and the tasks. For a new conversation it names every paper.
  - `job('senior-2', { ticket })` runs when `kept` or, without one, `lastTeam` is 2 and the ticket is built with no team; it is refused for another team's Senior, for a Junior and while the ticket is in work. A second process of the same bot is refused as before.
  - With `inTicket` the runner is started in the worktree with the Senior's session id; without the worktree, or with a session that is not `live`, in the papers' folder with a new id. A conversation the runner cannot find any more is begun anew at the next try.
  - While it runs, a chat turn, a step or a job in the same worktree is refused with the reason; when one of these runs, the job is refused. A ticket that was sent back between the asking and the place gives no turn.
  - The kind `writer` names `out/<attempt>` as the only folder to write to, and neither `Bash` nor `Edit` among its tools.
  - A draft counts only when `qa.id` and `qa.attempt` are still the ones of the turn that wrote it.
- [ ] **Step 3:** Run `node --test test/draft.test.mjs test/briefs.test.mjs test/dispatcher-job.test.mjs test/admission.test.mjs test/runner-profiles.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement.** A second try goes on in the same conversation. What it costs is on the ticket like every turn, so `npm run usage` shows it.
- [ ] **Step 5:** Run the same command. Expected: PASS.
- [ ] **Step 6: Proof with the real `claude`,** in a made-up repository: a conversation held in it goes on under the kind `writer`; asked to change a file of the project, to write beside `out/<attempt>` and to run a command, it can do none; it writes the three files in `out/<attempt>`. The result is written into this plan.
  Result, 2026-12-30: a conversation went on under `writer` and still knew a word from its first turn. Writing to a file of the project and beside `out/<attempt>` was refused, there was no command to run, a made-up `.env.local` could be neither read nor found by a search, and a file in the home folder was refused. The three files were written. A conversation that is gone ends with `error_during_execution` and the reason in a list `errors`, which the reader of the stream did not show: it does now.
- [ ] **Step 7:** Commit `feat: the Senior writes the pull request and the QA brief, and the company checks both`.

### Task 4: From merged to with QA

**Files:**
- Create: `src/handover.mjs`, `test/handover.test.mjs`, `test/handover-late.test.mjs`
- Modify: `src/main.mjs`, `src/asks.mjs` (`qaCard`, the text of "Merge into development"), `src/landing.mjs` (`done`), `src/listener.mjs`, `src/server.mjs` (answers of the new kinds are kept, not acted on, as for `LANDING`), `test/helpers/landing-rig.mjs`

**Interfaces:**
- Consumes: Tasks 1 to 3; `merge.place`, `merge.fetchTips`, `merge.git` (`src/merge.mjs`).
- Produces: `createHandover({ cfg, store, dispatcher, clickup, pulls, merge, proof, now, log, poke, emit }) → { tick, idle, stop }`; cards `qa-held`, `qa-question`, `qa-back`; `mayGo(t, cfg, status, closed = []) → boolean`, the one place that says whether the team of a merged ticket is free.

What each state does, one step a round:

| State | Does | Goes on when |
|---|---|---|
| read | `standing`, `family`, `labels`, `find`, and `ownBrief` for each task of `needsQa`. The ticket must be JB's and on a list of its repository | the family is whole. Nothing to open, post or move → done |
| write | gives the Senior the job; reads and checks what it left. Three tries, then `qa-held` with what was wrong | the draft is good |
| open | the pull request, unless one is open at `tip`. One that was merged at `tip` counts. One that was closed without a merge: `qa-held`, because JB or a colleague closed it | `pr` is on record and at `tip` |
| post | one comment at a time: the subtasks first, the ticket last | each task of `needsQa` has its brief |
| move | `toQa`, one task at a time: the subtasks first, the ticket last. A subtask that is not JB's any more, or whose list has no such status, goes to `left`. The ticket itself never does: `qa-held` with the reason | the ticket is `withQa` |
| done | frees the team in the same update (`kept = null`, `releasedAt`), so the next ticket starts | the end |

**`standing(t)`**: the tips are fetched from `qa.at.url` (`merge.fetchTips`). `development` holds `tip`, and the branch is at exactly `tip`. `main` does not have it yet, or the pull request for exactly `tip` is merged: a colleague was quicker, and then only what is missing on ClickUp is done. The branch may be gone in that case. The landing keeps no address once a ticket is done, so for OE-284 and BR-345 as for every ticket the proof is the commit itself: `tip` is what JB approved (`merged.tip`), and this address has it on `development` and as the branch. The settings must still name the address and folder in `qa.at`. Not so → `qa-held`, which says what moved: a newer commit on the branch has not been approved, `development` was put back, the branch is gone, or the address is another one. No answer → it waits.

**`ownBrief(task)`**: did JB post its brief himself? It goes through all his comments on that very task since the commit that is with QA now was made (`commentsSince`, from the commit time of `tip`). The time only says how far back to look, not what a comment is about, so for each of them, in this order:
1. Its id is in `ticket.briefed`: with this `tip` it counts, with another one it belongs to an earlier round and is passed over. `ticket.briefed` is a list of `{ tip, task, comment }`. Every brief that counts as posted, by the company or by JB, is put there in the update that says so; it stays when `qa` is made anew and when the ticket is sent back.
2. JB said what it is (`qa.said`): that holds.
3. `isBrief` says `yes`, and the comment is newer than `merged.at`, when the company first saw `tip` in `development` at the address: it counts as posted, under its id. No time from git is used here: a fast-forward keeps the commit's own time, and a merge commit can be made long before it is pushed.
4. `isBrief` says `yes` and the comment is older than that, or it says `maybe`: which round it is about is not certain → `qa-question`: "Is this the QA brief of <task>?" with the comment's words, "Yes, it is" and "No, post the company's". The answer is kept for that comment's id, in the update that takes it, so it holds after a restart and for no other comment. `whole: false` → not known: nothing is posted on that task, `why` says it, and it is read again with the waits of a refusal. It is asked twice: at `read`, and in step 1 of every write of a brief, because JB may post one while the Senior writes.

**Every write** goes the same way, one after the other:
1. `standing(t)`. For ClickUp also `mayWrite`: the task and its whole line of parents, up to the ticket. A subtask that fails it goes to `left`, and its brief is not sent. The task that was just read is `withQa` by its own list → no brief and no move, it is where it belongs. For a brief also `ownBrief`.
2. `begin`: one update, on the disk before it returns (`sure`). It says no when the company is paused or stopping, when the ticket is not `built`, has a team, waits on anything, or when `qa.id`, `qa.tip`, `merged.tip` or the state is another one; else it sets `writing`. The gate of `src/admission.mjs` lets a ClickUp run through a pause, so the pause is looked at here.
3. The write.
4. `end`: what came of it, and `writing` is taken away. A comment with `sent: false` was not sent and may be tried again.

What changes in ClickUp in the seconds between 1 and 3 is not seen: ClickUp has no write that depends on a state. The read after a status move tells it, and it is said in `left`.

**A write whose end is not known** (`writing` is still set, also after a restart) is settled by reading, at once and after 1, 5, 15 and 60 minutes, before anything else is sent for the ticket:
- a pull request: `find`. GitHub allows one open pull request for a branch and a base, so trying again is safe;
- a status: the task shows it, or it is tried again;
- a comment: `findComment` with the text that was sent, by JB's account, since `writing.at` less five minutes. Found → posted. Not found, or a page that did not come, is no proof. After the last read JB gets `qa-held`: "It is not known whether the QA brief of <task> was posted", with "It is there", "Post it again" and "I do it myself". The company sends it a second time only when JB says so.

**Who frees the team.** `mayGo(t, cfg, status, closed)`: `withQa(status, closed)`, and with `land.pr` in the settings also `qa` is `done` or `mine` for this `merged.tip`. Without `land.pr` the status alone, as today. `landing.done()` and both places in `src/listener.mjs` ask it. The list itself holds no closed ticket, so there `closed` is empty; the one that reads a ticket which left the list hands on `closedStatuses`, as it does today. A ticket that is at `ready for qa` already and has no pull request keeps its team until it has one.

- `qa-held`: "Try again" (his words go to the Senior; after a branch that moved it is looked at anew, and a newer commit has to be approved and merged first), "I do it myself" (state `mine`: the team is freed when ClickUp shows `ready for qa`, as today). For a family that is not whole: "Go on with these", and the ones that were not read are named in `left`.
- `qa-question`: the Senior's question with its options; the answer goes into the next turn.
- `qa-back`: after `done`, the list shows a moved task at `dev review` again. The card quotes the newest comment by somebody else and offers "Set it to ready for qa again" and "Leave it". It is raised once for each time it was moved.
- A refusal of the gate (`busy`), a Senior that JB is chatting with, an address that does not answer, and `gh` signed out are no failed try: `why` says it, and the waits are those of the landing (1, 2, 5, 15 minutes).

- [ ] **Step 1: Failing tests.** With the rig's real repositories, `fake-gh` and `clickup-fake`:
  - A ticket that is merged gets one pull request, one brief and `ready for qa`; its team is free; the queued ticket starts.
  - A ticket that was merged before this existed (no `qa` in the state) gets the same.
  - The company is stopped and started again after each write, before its answer: each exists once.
  - A comment that was sent and shows up only after the last read: until then nothing is sent, then the card; "It is there" goes on; "Post it again" sends one. After a restart with a page of comments that does not come: nothing is sent. With `sent: false` it is tried again without a card.
  - The branch at the address has a commit more, before the start and during the Senior's turn: nothing goes out, one card. `development` is put back during the turn: the same. 
  - Two cases that must not look the same: the branch moved before the look (`gh pr create` was never called, the card says that there is no pull request), and it moved between the look and `pr create` (the pull request is on record as `moved`, the card names its number and the commit it shows, nothing is posted). After JB approved and merged the newer commit, that same pull request is taken and no second one is opened.
  - A subtask goes to a colleague while the texts are written, or its parent is moved under another ticket: no comment, no move, and it stands in `left`. The ticket itself is moved to another repository's list: nothing more goes out, one card.
  - A pause, and "Send it back", between a brief and the next write: the next one is not sent. A write that was on its way is settled and stays on record for the old commit.
  - The list of the ticket has no `ready for qa`: a card, and the team is kept. The ticket is at `ready for qa` already without a pull request: `landing.done()` and the listener keep the team until there is one. A ticket that left the list for a closed status with a name of its own (`shipped`): the team is free, without `land.pr` at once, and with it when `qa` is done.
  - The family is not whole: a card before anything is sent.
  - A pull request, a brief or the status that JB made himself is kept, and only the rest is added. A comment of his that may be a brief: the question, and no comment before the answer.
  - A brief JB posted by hand after he merged by hand and before the company saw that: the question, and with "Yes, it is" it is the brief.
  - A brief JB posted by hand later: on the second page of the comments; posted while the Senior writes; and with a page, or all comments, that do not come. Nothing is posted a second time, and in the last case nothing is posted until the page comes.
  - Round two on the same pull request: the fix B is committed before the brief of A is posted, and merged after it. A's brief, by the company and once by hand, is passed over, and `ready for qa` waits for the brief of B. The same when A's brief was never written down by the company, once with a merge commit and once with `development` moved forward to B itself: the question, and no move before the answer.
  - "Yes, it is" and "No, post the company's", each followed by a restart: not asked again about that comment. A second comment that may be one is asked about by itself.
  - The ticket, and a subtask, at the closed status `shipped` of their own list from the start, and one that gets it while the Senior writes: no draft is asked for it, no comment, no status.
  - A brief was sent and its end is not known; on the task there is one by JB from the same minute with one other step: it does not settle the write, the status is not moved, and the card comes.
  - Subtasks: JB's own gets its own brief and is moved, also below one that is with QA already; a colleague's is untouched and stands in `left`.
  - "Send it back" during `write`: the turn is stopped, nothing goes out, and after the next merge there is a second brief and still one pull request.
  - Three bad drafts raise `qa-held` with the reasons; "Try again" with words begins again and the words are in the brief.
  - `gh` signed out: no card, `why` on the ticket, the team is still kept, and it goes on when `gh` answers.
  - The Development Claude is at a conflict of another ticket: the texts are written meanwhile.
  - A pause and a hold stop it before the next write.
  - The pull request is merged into `main` by a colleague between the brief and the status, once with the branch deleted: the rest is done, and there is no second pull request.
  - The gatekeeper moves it back: one card, and its answer moves it again.
  - `stop()` waits for a write that is on its way.
- [ ] **Step 2:** Run `node --test test/handover.test.mjs test/handover-late.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** One worker for all tickets, one ticket after the other: ClickUp takes one run at a time anyway. It ticks after `landing.tick()`.
- [ ] **Step 4:** Run the same command, then the whole suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat: a merged ticket gets its pull request, its QA brief and ready for qa`.

### Task 5: What JB sees

**Files:**
- Modify: `src/server.mjs` (`qa` in the ticket's view), `office/js/ticket-detail.js`, `office/js/tickets.js`, `office/js/land.js`, `office/js/waits.js`, `office/js/follow.js`, `src/demo.mjs`, `docs/setup.md`, the spec's row, `test/server.test.mjs`, `test/office-*.test.mjs` that cover these files

- [ ] **Step 1: Failing tests.** The ticket's view has `qa: { state, why, pr: { number, url }, posted, moved, left }` and never the draft's folder. The ticket in the office says which step it is at ("Its Senior writes the pull request and the QA brief", "Opening the pull request", "Posting the QA brief", "Moving it to ready for qa"), and after that shows the link of the pull request, what was moved, and what was left with the reason. The card "Merge into development" says what follows from pressing it when `land.pr` is set: "Then the company opens the pull request, posts the QA brief and sets ready for qa."
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3: Implement**, with the classes and the wording of the landing's part. The demo's merged ticket goes through it with played answers.
- [ ] **Step 4:** The tests, the page checks of `.superpowers/tools/ins`, then the whole suite. Expected: PASS.
- [ ] **Step 5:** Commit `feat: the office shows the pull request and what went to QA`.

### Task 6: Live

- [ ] Codex's double check of the range; its valid findings are fixed.
- [ ] A copy of JB's settings, then `land.pr` for `oxygenrx-frontend` and `oxygenrx-scheduling`, with the three names of his skill. Restart without cutting a turn.
- [ ] OE-284 and BR-345 go through it. Read back on GitHub and ClickUp, without a write: one pull request each into `main`, assigned to JB, with a label; one brief each; both at `ready for qa`; OE-284's five subtasks as they were; `main`, `development` and `qa` where they were. SF1-081 starts.
- [ ] JB is told, with the links, what was left and why. The memory note about the two tickets is deleted.

## Not in this plan

- **The preview line.** The page with the pictures is made and opened to the organization in the next plan. Until then a brief has no `Preview:` line, and the office says so on a ticket that has pictures. JB finished OE-284 and BR-345 without pictures.
- The merge into `qa`, the PR checker, and editing a pull request or a brief that is out.
