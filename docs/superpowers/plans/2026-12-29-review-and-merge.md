# JB reviews a finished ticket, and the company merges it into development (v1)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A finished ticket stands in "Needs you" with everything JB needs to judge it, and his one press publishes the branch and merges it into `development`.

**Architecture:** The merge is made with `git merge-tree` and `git commit-tree`, so no folder is checked out and JB's own `development` worktree is never touched. A new module `src/landing.mjs` owns a finished ticket from "look at it" to "it is in development"; the Dispatcher only starts it and is told when the ticket is merged. One function pushes, behind one guard, and nothing else in the company can.

**Tech Stack:** Node.js 24, ES modules, `node:test`, no dependencies, git 2.38 or newer.

**Spec:** `docs/superpowers/specs/2026-12-29-bot-company-design.md` (stages "CEO review", "Publish branch", "Into development"; "The keys").

JB's words (2026-12-29):
- "Before merging to dev, let me review it first once i confirmed before it proceeds in merging to development branch."
- "i will allow them to merge and push in development and qa but never on main or production branches"
- "i will also allow the push of new branches"
- "where do i approve the merge? i dont see it in the Needs you panel"

## Global constraints

- Nothing leaves the PC before JB pressed "Merge into development" on the card of that ticket. His press counts for the commit the card names.
- Only `development` and the ticket's own recorded branch can be pushed. `main`, `master`, `qa` and everything that starts with `production` are refused in code; no setting widens this.
- Never a force push, never a delete, no tags.
- What conflicted is shown to JB before anything goes into `development`. In this plan a conflict is never solved by the company.
- JB's checkouts, his local `development` branch and his worktrees are not changed. Only `refs/remotes/origin/*` moves.
- Merge commits carry JB's git identity and no trailer.
- The ClickUp status stays as it is: `dev review` is set when the double check is clean, by JB's own `clickup-task-status` rules. This closes open question 5. Open question 6 keeps its careful reading: a later commit waits for his review again.
- Tests and the demo push only to a bare repository in a temporary folder.

## Review focus

- `development` moves between JB's look and his press, or between the preview and the push.
- The company stops after the branch was published and before `development` was pushed.
- JB merges the branch by hand while the card is open.
- The ticket comes back (QA, a chat, a new commit) while its card is open or his press is being carried out.
- A branch that carries a secret file, or a package linked to a folder on this PC.

---

### Task 1: The merge and the only push

**Files:** Create `src/merge.mjs`; Test `test/merge.test.mjs`

**Interfaces — produces** (all async, `spawn` not `spawnSync`, hooks off, `GIT_TERMINAL_PROMPT=0`, ssh in batch mode, 120 s limit):
- `fetchTips(repo, branch) → { ok, development, remote }`: fetches `development` and, when it exists on the remote, the ticket branch, into `refs/remotes/origin/*` only. `remote` is the published tip or null. `{ ok: false, why, offline }` when GitHub cannot be reached.
- `preview(repo, { tip, development }) → { ok, clean, tree, conflicts: [file] }`: `git merge-tree --write-tree --name-only --no-messages <development> <tip>`; exit 0 is clean, 1 is a conflict, anything else is an error.
- `isIn(repo, sha, target) → boolean`: `merge-base --is-ancestor`.
- `mergeCommit(repo, { tree, development, tip, branch }) → sha`: `commit-tree` with the parents `[development, tip]` in that order and the message `Merge branch '<branch>' into development`.
- `mayPush({ name, sha, ticket, remote, parents, tip }) → null | why`: pure. For `development`: the parents are exactly `[remote, tip]` and `tip` is the commit JB confirmed. For a ticket branch: `name === ticket.branch`, it holds the ticket's code as a whole word, it is a valid ref name and none of `main`, `master`, `development`, `qa`, `HEAD`, `production*`, `release*`; `remote` is null or an ancestor of `sha`.
- `push(repo, { name, sha, …, dry }) → { ok, rejected, why }`: asks `mayPush` first, with facts it reads itself; then `git push --porcelain --no-verify --no-follow-tags origin <sha>:refs/heads/<name>`, `--dry-run` with `dry`. `rejected` is true when the remote had moved. After a real push it reads the remote with `ls-remote` and is ok only when the tip is `sha`.

- [ ] Tests on a scratch repository with a bare origin: a clean merge has the two parents in order, JB's identity and the message; the local `development` branch and its checked-out worktree are untouched; a conflict names its files and makes no commit; each refused name (`main`, `Main`, `master`, `production`, `production_uk`, `qa`, `refs/heads/main`, a branch of another ticket, `OE-10/x` for `OE-1`, an empty sha, a leading `+` or `-`); a development commit with a third parent, swapped parents or another tip is refused; a remote that moved gives `rejected` and changes nothing; a diverged ticket branch is refused; `dry` leaves the remote as it was; a repository hook that would run does not.
- [ ] Implement, run, commit `feat: merge a ticket branch without a checkout, and one guarded push`.

### Task 2: What JB is shown

**Files:** Create `src/work.mjs`; Test `test/work.test.mjs`

**Interfaces — produces:**
- `workOf(repo, { base, tip }) → { commits: [subject], files: [{ name, added, removed, binary }], added, removed, problems: [text] }`, from git objects only. `--no-ext-diff --no-textconv`: an attribute in the branch runs nothing.
- `diffOf(repo, { base, tip, file }) → { text, clipped }`, at most 60 KB a file.
- `problems`: a file that looks like a secret or a local setting (`.env*` but not `.env.example`, `.npmrc`, `*.pem`, `*.key`, `id_*`, `.claude/settings.local.json`, anything under `.superpowers/`), and a dependency in `package.json` that starts with `link:` or `file:`. A branch with a problem cannot be merged from the card.
- `notes`: a changed version of an `@o2healthtech/` package: "It changes the version of <name>. Whether that version is published was not checked."

- [ ] Tests: counts and names, also for a renamed, a deleted and a binary file and a name with spaces and quotes; each problem; a clipped diff; a `.gitattributes` with a textconv runs nothing.
- [ ] Implement, run, commit `feat: read what a finished branch changes`.

### Task 3: From finished to merged

**Files:** Create `src/landing.mjs`; Modify `src/dispatcher.mjs` (`runFinish`, `rework`, `bringBack`, `queue`, `tick`, `recover`), `src/asks.mjs` (`askFor` kinds `review` and `conflict`), `src/words.mjs`; Test `test/landing.test.mjs`, `test/asks.test.mjs`

**Interfaces:**
- `ticket.land = { state, tip, why, door, tries, nextAt } | null`, only for `stage: 'built'`. States: `look`, `ask`, `go`, `mine`, `done`.
- `createLanding({ cfg, store, door, git, merge, work, say, release, record, emit, now }) → { tick(), stop() }`. One ticket at a time in a repository. It does nothing while the company is paused, and nothing for a repository with `land: false`.
- `look`: the worktree is clean; `fetchTips`; already in `development` → `done`; else `preview`, `workOf`, a dry run of both pushes; then the card is raised and the state becomes `ask` in one update. A repository without `origin/development` → `land` stays null and the ticket is as today.
- The card `review` (type `approve`, `of: { work: tip }`): "OK to merge <CODE> into development?" Why: what was checked, "<n> files, +<a> −<b>", "It merges without conflicts", whether there are screenshots, the notes of Task 2, and that the development site is updated by GitHub after the push. Options, the company's own, each with its `act`:
  - `Merge into development` (`merge`), recommended when the check is clean for this commit. Because: "the check found nothing open", and with no screenshots of a visible change: "look at it on a screen first: there are no pictures of it". Not offered when there is a problem.
  - `Send it back` (`back`, `words: true`): what JB writes goes to the Senior as a message on the ticket; its own team takes it, and it comes to him again when it is done. Recommended when there is a problem, with the problem as the reason.
  - `I merge it myself` (`mine`): the company pushes nothing and watches for it.
- The card `conflict`: "<CODE> conflicts with development. How do we go on?" with the files; `I merge it myself` recommended, `Send it back`.
- JB's answer is taken once, in the update that changes the state: `merge` → `go` with `tip = of.work`; `mine` → `mine`; `back` → a chat message to the Senior, then as any message on a built ticket.
- `go`, every step read from git again, so it can start over after a stop: fetch; already in → `done`; the branch's tip is not `land.tip` → `look`; `preview` again: a conflict → the conflict card; publish the branch; `mergeCommit`; push `development`; fetch and `isIn` → `done`. A push that was `rejected` starts over, at most three times in a row, then the card "failed" with the reason. GitHub out of reach: `why` is kept, tried again after 1, 2, 5, then each 15 minutes, and shown on the ticket.
- `done`: `record('merged', { ticket, tip, merge, before })`, `release(id)`.
- `ask` and `mine` are looked at again after each read of the ticket list: in `development` by now → the card goes and the state is `done`; another tip → the card goes and the state is `look`.
- `rework`, `bringBack` and `queue` set `land: null` and take an open card away, in their own update. While a push of that ticket is running they wait for its end.
- `runFinish` sets `land: { state: 'look' }`. `recover`: a built ticket that keeps a team and has no `land` gets it too, so BR-345 is asked about after the restart. A ticket whose team was already released is left alone.
- `wordsFor` leaves out answers to `review` and `conflict`: what he wrote travels as the message.

- [ ] Tests, each through the real Dispatcher and a bare origin: finish → card → press → both refs on the origin, `kept` null; nothing is on the origin before the press; the press counts for the commit of the card and a later commit gives a new card; `development` moved and still merges: no second question; moved and conflicts: the conflict card and nothing pushed; stopped between the two pushes, then a restart: done with one merge commit; merged by hand while the card is open: the card goes and the team is free; `Send it back` with words: the Senior gets them once, the work is checked again, a new card; a chat while the card is open; a pause between the press and the push; offline three times, then online; `land: false`; two tickets at once: two merges one after the other; an old built ticket at a restart; the same answer read twice pushes once.
- [ ] Implement, run, commit `feat: a finished ticket waits for JB's review and is merged into development on his word`.

### Task 4: The server

**Files:** Modify `src/server.mjs`; Test `test/server.test.mjs`

- `papersOf` for `review` and `conflict`: `{ title: 'What was done', points: commits }`, `{ title: 'What the check says', text }`, `{ title: 'Pictures', pictures: [name] }` or a line that there are none and why, `{ title: 'What changed', files: [{ name, added, removed }] }`. All for `of.work`, not for what the folder holds now.
- `GET /api/ticket/diff?id=&file=&work=` → `{ text, clipped }`: only for the commit of the open card and a file of its list.
- `POST /api/door/answer`: an option with `words: true` and no text is refused with 400 "Write what has to change". A `merge` whose `of.work` is no longer the tip is refused with 409 and wakes the landing, which asks again.
- The state gives `land: { state, why }` for each ticket.

- [ ] Tests for each line, and that a file outside the list, a path with `..` and another commit give 404.
- [ ] Implement, run, commit `feat: the office reads what a finished ticket changes`.

### Task 5: The office

**Files:** Modify `office/js/door.js`, `office/js/tickets.js` (the list's words), `office/js/ticket.js` (the viewer), `office/office.css`; Test `test/office-panels.test.mjs`

- The card uses the look of the others. Its details open at JB's desk: the points, the pictures as small images that open large, and each changed file as a fold with its counts; the diff is read when a fold opens and stands in a box that scrolls by itself, lines out and in in the colours of the code view. Everything a bot or git gave is set as text.
- `Send it back` without words: the box gets the focus and the card says "Write what has to change".
- While the press is carried out the card is gone and the ticket says "Merging into development". Then "In development". With `why`: "GitHub cannot be reached. Tried again at 14:20."
- A finished ticket that waits says "Waits for your review", and a click on it goes to its card.

- [ ] Tests for the words of each state and for the refusal without words; the light test page at 1280 and 390 wide with a long file name, 60 files, no pictures and a clipped diff.
- [ ] Implement, run, commit `feat: review a finished ticket and merge it from the office`.

### Task 6: Check

- [ ] Whole suite; the lines of the spec (stages, open questions 5 and 6, this plan's calls); double check by Codex with made-up data and a bare origin.
- [ ] Restart the company. The first real press is JB's. The report says that a push to GitHub by the company was tried only as a dry run.

## Left out, on purpose

- The Development Claude solving conflicts, with its result shown to JB before the merge: the next plan. Until then a conflict is JB's or goes back to the Senior.
- The PR into `main` and the QA brief after the merge: the plan after it. JB: "once i confirmed the merging to development branch then thats the time you create PR and create QA brief".
- Checks on the merged result (types, tests). A merge without conflicts can still be wrong together. The card says that only the ticket's own branch was checked.
- The merge into `qa`.
