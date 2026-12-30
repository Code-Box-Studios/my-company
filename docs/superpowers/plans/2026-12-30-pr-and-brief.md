# Pull request, QA brief and `ready for qa` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Version 4, after Codex's review of v3 (`.superpowers/pr-and-brief/codex-plan-review.md`): what is published is exactly the commit JB approved, every write is let through by itself, a comment that may be there is never sent twice, the team stays until the ticket is with QA, the Senior cannot change a file, and the whole family of a ticket is read. Version 3: the ticket's Senior writes the texts, in the conversation it has about the ticket. Version 1 had the Senior in a new conversation, version 2 the Development Claude.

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
- The repository on GitHub is read from `land.url` (`git@<host>:<owner>/<name>.git`); another form is refused at the start.

## The state

`ticket.qa`, made when the landing has ended the ticket:

```
qa = { id, tip, follow, state, tries, attempt, session, said: [], wrong: [], why, nextAt, card,
       at: { url, repo, slug, branch },           // where it is published, as the settings said when `qa` was made. Later settings do not change it
       tasks: [{ id, name, status, own, parent }], // the ticket first, then its subtasks at every level
       labels: [], pr: { number, url } | null,
       draft: { title, labels, body, briefs: { [taskId]: text } } | null,
       writing: { what: 'pr' | 'brief' | 'status', task, at, text } | null,   // text: the comment as it was sent
       posted: { [taskId]: { comment, at } }, moved: [{ id, name, from, to }], left: [{ id, name, status, why }],
       doneAt }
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
  - `isSame(text, comment) → boolean` in `src/draft.mjs`: is this comment the one that was sent? ClickUp gives a comment back as plain text: a link is only its words, headings, stars and list numbers are gone. So both are brought to the same bare lines (links to their words, marks and numbers off, white space to one space), and at least nine of ten lines of what was sent have to be in the comment, the first line among them.
  - `findComment(taskId, { text, since, by }, forTicket) → { ok, id | null, whole }`: looks through the comments page by page back to `since` (`moreComments`); `whole: false` when a page did not come.
  - `family(ticketId, clickup, me) → { ok, tasks: [{ id, name, status, own, parent }], whole }` in `src/status.mjs`: the ticket and its subtasks at every level, whatever status each has. It reads level by level with `clickup.tasks()`, six a run, each id once. `whole: false` with 60 tasks read and more to read, or with one that could not be read.
  - `mayWrite(task, { root, parent, me, cfg }) → { ok } | { ok: false, why }`: read just now, the task is JB's, on a list of the settings, and still under the parent it had; the ticket itself is JB's and not at `qa failed`.
  - `toQa(task, clickup, forTicket) → { ok, moved: {from,to} | null, left: why | null } | { ok: false, busy?, why }`: one task as it was read just before, and read again after.
  - `needsQa(task) → boolean`: `own`, and not at `ready for qa` or further.

- [ ] **Step 1: Failing tests.**
  - The run of `comment()` is held to a list with one call: `clickup_create_comment` with exactly `{ entity_type: 'task', entity_id, comment_text }`. The guard is `src/hooks/read-guard.mjs`, which lets each listed call through once and nothing else. A test asks it with another task, a changed letter, `notify_all`, `assignee`, `reply_to_id`, `workspace_id` and a second time: all refused.
  - `comment()`: the text goes to the run in its prompt as the JSON of that call; the id comes from the tool's answer; `sent: true` when the guard's mark `used-0` is there and no answer is. White space at the end of the text is taken off first. A text of more than 20 000 characters is refused before a run.
  - `reached('dev review', 'ready for qa')` is `false`, `reached('qa failed', 'ready for qa')` is `false`, `reached('deployed on qa', 'ready for qa')` is `true`. The two moves of today keep every test they have.
  - `toQa` moves `backlog`, `selected for development`, `paused`, `in progress`, `dev review` and `qa failed`; it leaves `ready for qa`, `deployed on qa`, `qa in progress`, `ready for release`, `done` and the list's own closed statuses, whatever their letter case; a list without the status says so and nothing is sent.
  - `family` finds JB's grandchild in `backlog` below a subtask that is at `ready for qa`; a task that comes twice or that names its parent as its child is read once; after 60 it says `whole: false`, and so it does when one could not be read; `own: false` for a task JB is not assigned to.
  - `mayWrite` says no for a task that went to a colleague, to another parent or to another list, and for any task once the ticket is at `qa failed` or no longer JB's.
  - `isSame` with a brief as ClickUp gives it back, one with a changed step, one of another task and one that is cut off; `findComment` with a comment on the second page, one that is older than `since`, one by somebody else, and a page that does not come.
- [ ] **Step 2:** Run `node --test test/clickup.test.mjs test/status.test.mjs test/runner-profiles.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** The kind `clickup-comment` is the held read of `clickupRead` with this one tool in place of the reading ones. `guardedRun` takes the kind, and gives back which calls went through. The read right before a write is `clickup.ticket()`, because only that gives the statuses of a task's list. In `status.mjs` the statuses become one ordered list; `FURTHER` of a target is what stands behind it.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Proof on the real ClickUp, without a write.** A run of the new kind whose prompt asks for another text than the list of the guard holds: the call is refused, and reading the task afterwards shows no new comment. The task is one of JB's own; the result is written into this plan.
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
- [ ] **Step 7:** Commit `feat: the Senior writes the pull request and the QA brief, and the company checks both`.

### Task 4: From merged to with QA

**Files:**
- Create: `src/handover.mjs`, `test/handover.test.mjs`, `test/handover-late.test.mjs`
- Modify: `src/main.mjs`, `src/asks.mjs` (`qaCard`, the text of "Merge into development"), `src/landing.mjs` (`done`), `src/listener.mjs`, `src/server.mjs` (answers of the new kinds are kept, not acted on, as for `LANDING`), `test/helpers/landing-rig.mjs`

**Interfaces:**
- Consumes: Tasks 1 to 3; `merge.place`, `merge.fetchTips`, `merge.git` (`src/merge.mjs`).
- Produces: `createHandover({ cfg, store, dispatcher, clickup, pulls, merge, proof, now, log, poke, emit }) → { tick, idle, stop }`; cards `qa-held`, `qa-question`, `qa-back`; `mayGo(t, cfg, status) → boolean`, the one place that says whether the team of a merged ticket is free.

What each state does, one step a round:

| State | Does | Goes on when |
|---|---|---|
| read | `standing`, `family`, `labels`, `find`. The ticket must be JB's and on a list of its repository. A brief JB posted himself counts: his own comment on that very task, newer than the merge, with both headings of a brief in it | the family is whole. Nothing to open, post or move → done |
| write | gives the Senior the job; reads and checks what it left. Three tries, then `qa-held` with what was wrong | the draft is good |
| open | the pull request, unless one is open at `tip`. One that was closed without a merge: `qa-held`, because JB or a colleague closed it | `pr` is on record and at `tip` |
| post | one comment at a time: the subtasks first, the ticket last | each task of `needsQa` has its brief |
| move | `toQa`, one task at a time: the subtasks first, the ticket last. A subtask that is not JB's any more, or whose list has no such status, goes to `left`. The ticket itself never does: `qa-held` with the reason | the ticket shows `ready for qa` or further |
| done | frees the team in the same update (`kept = null`, `releasedAt`), so the next ticket starts | the end |

**`standing(t)`**: the tips are fetched from `qa.at.url` (`merge.fetchTips`). `development` holds `tip`, the branch is at exactly `tip`, and `main` does not have it yet. The landing keeps no address once a ticket is done, so for OE-284 and BR-345 as for every ticket the proof is the commit itself: `tip` is what JB approved (`merged.tip`), and this address has it on `development` and as the branch. The settings must still name the address and folder in `qa.at`. Not so → `qa-held`, which says what moved: a newer commit on the branch has not been approved, `development` was put back, the branch is gone, or the address is another one. No answer → it waits.

**Every write** goes the same way, one after the other:
1. `standing(t)`. For ClickUp also the target, the ticket and nothing older than this read: `mayWrite`. A subtask that fails it goes to `left`, and its brief is not sent.
2. `begin`: one update, on the disk before it returns (`sure`). It says no when the company is paused or stopping, when the ticket is not `built`, has a team, waits on anything, or when `qa.id`, `qa.tip`, `merged.tip` or the state is another one; else it sets `writing`. The gate of `src/admission.mjs` lets a ClickUp run through a pause, so the pause is looked at here.
3. The write.
4. `end`: what came of it, and `writing` is taken away. A comment with `sent: false` was not sent and may be tried again.

What changes in ClickUp in the seconds between 1 and 3 is not seen: ClickUp has no write that depends on a state. The read after a status move tells it, and it is said in `left`.

**A write whose end is not known** (`writing` is still set, also after a restart) is settled by reading, at once and after 1, 5, 15 and 60 minutes, before anything else is sent for the ticket:
- a pull request: `find`. GitHub allows one open pull request for a branch and a base, so trying again is safe;
- a status: the task shows it, or it is tried again;
- a comment: `findComment` with the text that was sent, by JB's account, since `writing.at` less five minutes. Found → posted. Not found, or a page that did not come, is no proof. After the last read JB gets `qa-held`: "It is not known whether the QA brief of <task> was posted", with "It is there", "Post it again" and "I do it myself". The company sends it a second time only when JB says so.

**Who frees the team.** `mayGo(t, cfg, status)`: with `land.pr` in the settings, the status is one of `MERGED` and `qa` is `done` or `mine` for this `merged.tip`. Without `land.pr`: the status alone, as today. `landing.done()` and both places in `src/listener.mjs` ask it. A ticket that is at `ready for qa` already and has no pull request keeps its team until it has one.

- `qa-held`: "Try again" (his words go to the Senior; after a branch that moved it is looked at anew, and a newer commit has to be approved and merged first), "I do it myself" (state `mine`: the team is freed when ClickUp shows `ready for qa`, as today). For a family that is not whole: "Go on with these", and the ones that were not read are named in `left`.
- `qa-question`: the Senior's question with its options; the answer goes into the next turn.
- `qa-back`: after `done`, the list shows a moved task at `dev review` again. The card quotes the newest comment by somebody else and offers "Set it to ready for qa again" and "Leave it". It is raised once for each time it was moved.
- A refusal of the gate (`busy`), a Senior that JB is chatting with, an address that does not answer, and `gh` signed out are no failed try: `why` says it, and the waits are those of the landing (1, 2, 5, 15 minutes).

- [ ] **Step 1: Failing tests.** With the rig's real repositories, `fake-gh` and `clickup-fake`:
  - A ticket that is merged gets one pull request, one brief and `ready for qa`; its team is free; the queued ticket starts.
  - A ticket that was merged before this existed (no `qa` in the state) gets the same.
  - The company is stopped and started again after each write, before its answer: each exists once.
  - A comment that was sent and shows up only after the last read: until then nothing is sent, then the card; "It is there" goes on; "Post it again" sends one. After a restart with a page of comments that does not come: nothing is sent. With `sent: false` it is tried again without a card.
  - The branch at the address has a commit more, before the start and during the Senior's turn: nothing goes out, one card. `development` is put back during the turn: the same. The branch moves between the look and `pr create`: the card names the pull request.
  - A subtask goes to a colleague while the texts are written: no comment, no move, and it stands in `left`.
  - A pause, and "Send it back", between a brief and the next write: the next one is not sent. A write that was on its way is settled and stays on record for the old commit.
  - The list of the ticket has no `ready for qa`: a card, and the team is kept. The ticket is at `ready for qa` already without a pull request: `landing.done()` and the listener keep the team until there is one.
  - The family is not whole: a card before anything is sent.
  - A pull request, a brief or the status that JB made himself is kept, and only the rest is added.
  - Subtasks: JB's own gets its own brief and is moved, also below one that is with QA already; a colleague's is untouched and stands in `left`.
  - "Send it back" during `write`: the turn is stopped, nothing goes out, and after the next merge there is a second brief and still one pull request.
  - Three bad drafts raise `qa-held` with the reasons; "Try again" with words begins again and the words are in the brief.
  - `gh` signed out: no card, `why` on the ticket, the team is still kept, and it goes on when `gh` answers.
  - The Development Claude is at a conflict of another ticket: the texts are written meanwhile.
  - A pause and a hold stop it before the next write.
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
