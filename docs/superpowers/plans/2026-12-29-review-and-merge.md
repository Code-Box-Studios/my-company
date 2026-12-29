# JB reviews a finished ticket, and the company merges it into development (v3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A finished ticket stands in "Needs you" with everything JB needs to judge it, and his one press publishes the branch and merges it into `development`.

**Architecture:** The merge is made with `git merge-tree` and `git commit-tree`, so no folder is checked out. `src/landing.mjs` owns a finished ticket from "look at it" to "it is in development". Every write to GitHub passes one function, and that function asks the state for permission in the same update that records what it is about to write.

**Tech Stack:** Node.js 24, ES modules, `node:test`, no dependencies, git 2.41 or newer (`--attr-source`).

**Spec:** `docs/superpowers/specs/2026-12-29-bot-company-design.md` (stages "CEO review", "Publish branch", "Into development"; "The keys").

JB's words (2026-12-29):
- "Before merging to dev, let me review it first once i confirmed before it proceeds in merging to development branch."
- "i will allow them to merge and push in development and qa but never on main or production branches"
- "i will also allow the push of new branches"
- "where do i approve the merge? i dont see it in the Needs you panel"
- "the ticket that is done implementation. I dont know where to view and review and to approve to be pushed the remote branch and merge to development"

## Global constraints

- Nothing leaves the PC before JB pressed "Merge into development" on that ticket's card. The press counts for one ticket, one repository, one address, one branch and one commit. They are kept with the card, so a restart or a changed setting cannot move it to another place.
- Only `development` and the ticket's own recorded branch can be written. `main`, `master`, `qa`, `HEAD`, `production*` and `release*` are refused in code; no setting widens this.
- Every push names the tip it replaces, and that tip is an ancestor of the new one. So nothing is ever overwritten, and nobody's change in between is passed over. No delete, no tags, no submodules.
- A conflict is never solved by the company in this plan. JB sees it.
- JB's checkouts, his local branches and his worktrees are not changed. Only `refs/remotes/origin/*` moves.
- Merge commits carry JB's git identity and no trailer.
- `dev review` stays the status of a clean double check, by JB's own `clickup-task-status` rules (closes open question 5). A later commit waits for his review again (open question 6).
- Tests and the demo write only to a bare repository in a temporary folder.
- A repository takes part only when its config entry has `land: { url, published: [package] }`. Without it nothing changes.

## Review focus

- `development` moves between JB's look and his press, or between the last check and the push, also to a commit the ticket branch already holds.
- The company stops after the branch was published and before `development` was pushed, or before it heard the answer of a push.
- JB merges by hand while the card is open.
- The ticket comes back, is paused, or is given to somebody else while his press is being carried out.
- A branch whose history holds a secret file that its last commit no longer has, or commits of another branch.
- The settings are changed while an approved job is stopped.

---

### Task 1: Git the company can trust

**Files:** Create `src/merge.mjs`; Modify `src/config.mjs` (`land`); Test `test/merge.test.mjs`, `test/config.test.mjs`

**Interfaces — produces** (async, `spawn`, 120 s limit each):
- `gitEnv(repo) → { env, args }`: hooks off, `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_TERMINAL_PROMPT=0`, `GIT_SSH_COMMAND=ssh -oBatchMode=yes`, no `GIT_*` of the parent, `GIT_NO_REPLACE_OBJECTS=1`, `core.attributesFile=/dev/null`, author and committer from JB's `user.name` and `user.email`, read once before. Every git command of Tasks 1 to 4 uses it, reading as well as writing: what is reviewed is what is sent.
- `unsafe(repo) → [setting]`: the names in the repository's own config that could change where a push goes or run a program: `url.*`, `include*`, `merge.*.driver`, `core.sshCommand`, `core.gitProxy`, `core.fsmonitor`, `credential.*`, `http.*`, `push.*`, `submodule.*`, and of `remote.origin` everything but `url` and `fetch`; also a line with `merge=` in `.git/info/attributes`, a file `.git/info/grafts`, and a shallow repository. One is there: the ticket is held with "JB merges this repository by hand: its git settings have <names>". The real repository has none (looked at on 2026-12-29).
- `address(repo, land) → { ok, url }`: the one fetch address and the one push address of `origin` are both exactly `land.url`. Every command below gets the address itself, never the name `origin`.
- `fetchTips(repo, url, branch) → { ok, development, remote, there } | { ok: false, why, offline }`: `ls-remote --heads <url>` first; `there` is every tip the address has now, `remote` the one of the branch or null when it is not published. Then the two are fetched, and only `refs/remotes/origin/development` and `refs/remotes/origin/<branch>` move. A tip that moved in between: once more.
- `preview(repo, { development, tip }) → { ok, clean, tree, conflicts }`: `git --attr-source=<development> merge-tree --write-tree -z --name-only --no-messages`. The attributes come from `development`, not from the branch, so a branch cannot choose how it is merged.
- `makeMerge(repo, { development, tip, branch }) → { ok, sha }`: runs `preview` itself and commits exactly that tree with the parents `[development, tip]` and the message `Merge branch '<branch>' into development`. A caller cannot hand in a tree.
- `mayWrite(plan) → null | why`: pure. `plan = { ticket, name, sha, expected, parents, approved: { repo, url, branch, work }, now: { repo, url, branch } }`: `approved` comes from the card, `now` from the config, the repository and the ticket. They must be equal, part by part. Ticket branch: `name === ticket.branch`, it holds the ticket's code as a whole word, valid ref name, none of the refused names in any case, `sha === approved.work`. `development`: `parents` are exactly `[expected, approved.work]`. In both `expected` is the tip that was fetched.
- `write(repo, plan, { dry }) → { ok, moved, refused, why }`: asks `mayWrite` with facts it reads itself, checks that `expected` is an ancestor of `sha`, then `git push --porcelain --no-verify --no-follow-tags --recurse-submodules=no --force-with-lease=refs/heads/<name>:<expected or empty> <url> <sha>:refs/heads/<name>`. The lease makes the server compare the old tip at the moment of the update; with the ancestor check before it, a write that is not a fast-forward cannot happen. `moved`: the tip was another one. `refused`: the server said no (a rule, a right), with its words. After a write the tip is read back from the same address.
- `tipOf(url, name) → { ok: true, tip: sha | null } | { ok: false, why }`: an address that cannot be read is never "there is no such branch".

- [ ] Tests on a scratch repository with a bare origin: a clean merge has the two parents in order, JB's identity, the message and the tree of the preview; the local `development` and its worktree are untouched; a conflict names its files, also one with a line break in its name, and makes no commit; each refused name; another commit than the approved one; swapped, missing and third parents; `development` moved to another commit and to a commit the ticket branch already holds: `moved`, nothing written; the ticket branch published by somebody else in between; a fetch address and a push address that differ; a second push address; each unsafe setting; a merge driver in the global config and one in the branch's `.gitattributes`, both leave no trace; `merge=union` in the branch's attributes still gives the conflict; `dry` writes nothing; a hook does not run; a server hook that refuses gives `refused` with its words; a replacement object (`git replace`) for the tip and for its tree changes nothing in what is previewed, compared and sent; a graft file is unsafe; an approval for another address, path or branch is refused.
- [ ] Implement, run, commit `feat: merge a ticket branch without a checkout, and one guarded way to GitHub`.

### Task 2: What would leave the PC

**Files:** Create `src/work.mjs`; Test `test/work.test.mjs`

**Interfaces — produces** (git objects only, `-z`, `--no-ext-diff --no-textconv`):
- `workOf(repo, { base, tip }) → { commits, files: [{ name, added, removed, binary }], added, removed }`.
- `outgoing(repo, tip, there) → [sha]`: `rev-list <tip> --not <those of there that this repository has>`: every commit the first push would send. No tracking ref is used: a stale one could hide a commit. A tip this repository does not have is left out, which can only make the list longer.
- `problems(repo, { base, tip, tree, published }) → [text]`, looked for in **each** outgoing commit and in the merged tree:
  - a commit that is not on the ticket's own line, `rev-list --first-parent <base>..<tip>`: "It would also publish <n> commits that came in from elsewhere: <subjects>." So a commit that arrived by merging another unpublished branch, or lies before the base, holds the ticket. `main` merged in is no problem: its commits are at the address.
  - All outgoing commits stand on the card, oldest first, so JB sees each one he publishes.
  - a file that looks like a secret or a local setting, in any commit, also when a later one removes it: `.env*` but not `.env.example`, `.npmrc`, `*.pem`, `*.key`, `id_*`, `.claude/settings.local.json`, anything under `.superpowers/`. Named with its commit, its contents never shown.
  - an added line that `redact` (`src/runner/events.mjs`) would mask by one of its fixed key shapes: file and commit, not the line.
  - a changed `package.json`, `pnpm-lock.yaml` or `pnpm-workspace.yaml`: "It changes dependencies. Whether <package> is published cannot be checked here." A package of `published` that is `link:`, `file:` or `workspace:` in the merged tree, whichever side brought it.
- `diffOf(repo, { base, tip, file }) → { text, clipped }`, at most 60 KB.
- A ticket with a problem cannot be merged from its card. JB can merge it by hand or send it back.

- [ ] Tests: counts and names for renamed, deleted and binary files and names with spaces, quotes and line breaks; each problem; a secret file added and removed again before the tip; a commit inherited from another local branch; one that came in by a merge, as second parent; a tracking ref for a branch the address no longer has, whose commit holds a secret: found; a branch with `main` merged into it has no foreign commits; a replacement object that hides a file: found; a link that comes from `development`; a `textconv` runs nothing.
- [ ] Implement, run, commit `feat: read everything a finished branch would publish`.

### Task 3: Proof that belongs to a commit

**Files:** Create `src/proof.mjs`; Modify `src/dispatcher.mjs` (`runFinish`); Test `test/proof.test.mjs`

- `keepProof(ticket, facts) → proof`: copies the verdict, the bot's summary and the pictures newer than the commit to `<stateDir>/proof/<ticket id>/<commit>/`, once, written beside and renamed. `proof = { work, attempt, check: 'clean' | 'accepted' | 'missing', points, summary, pictures: 'taken' | 'waived' | 'not needed', names }`.
  - `clean` only when the verdict file names this commit, the recorded attempt and "clean". `accepted`: JB took the work with open points. Anything else is `missing`.
- `proofOf(ticketId, work)`, `pictureOf(ticketId, work, name)`: only names of the list.
- The newest two commits of a ticket are kept; `release` leaves the last one.

- [ ] Tests: the three kinds of check and of pictures; a later turn that replaces verdict and pictures changes nothing in the copy; a link in the pictures folder is not followed; a stop in the middle leaves no half proof.
- [ ] Implement, run, commit `feat: keep the proof of a finished commit`.

### Task 4: From finished to merged

**Files:** Create `src/landing.mjs`; Modify `src/dispatcher.mjs` (`runFinish`, `unit`, `rework`, `queue`, `tick`, `recover`), `src/listener.mjs`, `src/asks.mjs` (kinds `review`, `conflict`, `held`), `src/words.mjs`; Test `test/landing.test.mjs`, `test/listener.test.mjs`, `test/asks.test.mjs`

**State:** `ticket.land = { gen, state, tip, approved, card, why, tries, nextAt, writing, written } | null`. `approved = { repo, url, branch, work, list }` is made in `look`: the real path of the repository, its address, the branch, the commit and the ClickUp list. It stands on the card as `of` with `gen`, and JB's press takes it from there. `gen` is new each time the state goes back to `look`. States: `look`, `ask`, `go`, `mine`, `done`. `writing = { name, sha, expected }` is there exactly while a write may be on its way. `written` keeps each write that was read back, until `done` has used it.

**One way to `built`.** `built(st, x)` is used by `runFinish`, by the return of a talk that changed nothing, and by `unqueue`. The branch's tip is `land.tip` and the card is open: both stay. Otherwise `land` becomes a new `look` and an old card goes. So a talk without changes never loses the card.

**One gate for each write.** `begin(id, gen, plan)` is one state update that says yes only when: the company is not paused; the ticket is `built`, no hold and no wait on it; `land.gen` and `land.tip` are those of the job; the state is `go`; JB's answer on that card is "merge" for that `approved`; repository, address and branch are still those of `approved`; and ClickUp was read for this very write, after the one before it had ended. That reading must say: JB is an assignee, the list is the one of `approved` or one of that repository's own lists, and the status is `dev review` or `ready for qa`. Any other status, also `in progress` and `qa failed`, says no. It sets `land.writing` in the same update. `rework`, `queue` and a chat for that ticket wait while `writing` is set. `end(id, gen, result)` moves it to `written` when the tip was read back, else takes it away, in one update.
- A no that JB has to know about (settings, address, list, status) raises the card `held` with the reason in plain words. A pause or a talk only waits.
- A start with `writing` set asks the address of `approved` for the tip first. It cannot be read: wait and ask again, nothing is concluded. It is `sha`, or holds `sha`: the write happened. It is `expected`, also when both say "no such branch": it did not. Anything else: `look`. Knowing that a write happened never permits the next one: that passes `begin` again.

**Steps** (`createLanding({...}) → { tick(), stop() }`; one ticket at a time in a repository):
- `look`: clean worktree, `unsafe`, `address`, `fetchTips`; in `development` already: `done`; else `preview`, `workOf`, `problems`, `proofOf`. Then the card and `ask` in one update.
- The card `review`, `of: { work: tip, gen }`: "OK to merge <CODE> into development?" Why, one line each: the check ("clean", "you took it with <n> open points", "there is no proof of a check for this commit"), "<n> files, +<a> −<b>", screenshots taken, left out by you, or not needed, "It merges without conflicts", and "GitHub updates the development site after this". Options:
  - `Merge into development` (`merge`): recommended with a clean check. With a visible change and no pictures the reason says: "look at it on a screen first". Not there when there is a problem.
  - `Send it back` (`back`, needs words): `rework(id, words)`: the ticket returns to its own team with his words, goes through plan, code and check, and comes to him as a new card. Recommended with a problem.
  - `I merge it myself` (`mine`).
- The card `conflict`: "<CODE> conflicts with development in <n> files. Who merges it?" with the names; `I merge it myself` recommended, `Send it back`. The card `held`: a problem of the repository's settings or address, or the server's refusal in its own words; `Try again`, `I merge it myself`.
- `go`: fetch; in already: `done`; another tip: `look`; `preview`: a conflict: the conflict card; `problems` again; publish: the branch at the address must be exactly the approved commit before the next step. Not there, or at an ancestor: it is written. Already the commit: nothing to do. Newer or on another line: `held`, "The branch on GitHub has commits this PC does not know". Then `makeMerge`; write `development`; fetch; `in`: `done`. `moved` starts over, at most three times in a row, then `held`. GitHub out of reach: `why`, and again after 1, 2, 5, then every 15 minutes.
- `done` is one update: `state: 'done'`, `kept: null`, `releasedAt`, and the record `merged` with tip and, from `written`, the merge commit when the company made it. `written` goes in that update and not before. There is no moment in which one is true without the other.
- `ask`, `mine`, `held` and `conflict` are looked at again after each read of the ticket list.
- **Release:** for a repository with `land`, only the ancestry in `origin/development` ends a ticket. `listener.mjs` keeps its rule by ClickUp status for the others.
- A start gives a built ticket that keeps a team and has no `land` a `look`. So BR-345 is asked about. A released one is left alone.
- `wordsFor` leaves out answers to these three cards.

- [ ] Tests through the real Dispatcher and a bare origin: finish, card, press, both refs, the team free; nothing on the origin before the press; the press counts for its commit; `development` moved and still clean: no second question; moved into a conflict; a stop at each of: after the press, `writing` set and not sent, sent and not heard, between the two writes, after `end` and before `done`: one merge commit each time, one release, and the record names the merge commit; the same with the address out of reach at the start; the branch on the address one commit behind, after a rework and after a stopped landing with a new approval: it is brought up to the approved commit before the merge; the branch there on another line or ahead: held; `land.url`, the origin or the path changed while an approved job was stopped between the two writes: nothing is written, also not to the new place; merged by hand during `ask`, `mine` and `go`; between the two writes each of: a pause, a hold, a reassignment, `qa failed`, `in progress`, a move to a list of another repository, a rework, a new card: the second write does not happen; a talk that changes nothing keeps the card, also after a restart; a talk that changes the code brings a check and a new card; `Send it back` with words; a status "ready for qa" without a merge frees nobody; offline, then online; a refusal of the server; two tickets, two merges one after the other; no `land` in the config: all as today; the same answer read twice writes once.
- [ ] Implement, run, commit `feat: a finished ticket waits for JB's review and is merged into development on his word`.

### Task 5: The server

**Files:** Modify `src/server.mjs`; Test `test/server.test.mjs`

- `papersOf` for the three cards, all from the proof and the objects of `of.work`: what was done (commits), what the check says, pictures (names) or why there are none, what changed (files with counts).
- `GET /api/ticket/diff?card=&file=` and `GET /api/ticket/proof-picture?card=&name=`: the card must be open, and the commit is the card's; a file or a name outside its list is 404. The answer repeats the card's id and commit.
- `POST /api/door/answer`: `back` without words is 400 "Write what has to change". A card that is no longer the ticket's `land.card` is 409, and the landing looks again. `merge` while the bots talk about the ticket is 409 "The bots are working on it now."
- The state gives `land: { state, why, nextAt }` for each ticket.

- [ ] Tests for each line, and an old tab: its card was replaced, a later turn wrote other pictures; it gets 404 and never the new ones.
- [ ] Implement, run, commit `feat: the office reads what a finished ticket changes`.

### Task 6: The office

**Files:** Modify `office/js/door.js`, `office/js/tickets.js`, `office/js/ticket-detail.js`, `office/office.css`; Test `test/office-panels.test.mjs`

- The card opens at JB's desk with its details: the points, the pictures small and large, each changed file as a fold with its counts. A diff is read when its fold opens, scrolls inside its own box, and is dropped when it arrives for a card that is gone. Everything a bot or git gave is set as text.
- `Send it back` without words: the caret goes to the box and the card says "Write what has to change".
- The ticket says "Waits for your review" and a click goes to its card; then "Merging into development", "In development", or "GitHub cannot be reached. Tried again at 14:20."
- The panel uses the height it has before it scrolls.

- [ ] Tests for the words of each state and a late diff; the light test page at 1280 and 390 wide with a long file name, 60 files, no pictures and a cut diff.
- [ ] Implement, run, commit `feat: review a finished ticket and merge it from the office`.

### Task 7: Check

- [ ] Whole suite; the spec's lines (stages, open questions 5 and 6, this plan's calls); double check by Codex with made-up data and a bare origin.
- [ ] `land` in JB's config for `oxygenrx-frontend`; restart. A dry run against GitHub says early whether the address and the key work. It does not prove that GitHub's rules allow the write: the first real press is JB's, and the report says so.

## Left out, on purpose

- The Development Claude solving conflicts, its result shown to JB before the merge. It is the next plan: BR-345, the first ticket, conflicts with `development` in one file. Until then JB merges a conflict himself or asks for it in a normal session.
- The PR into `main` and the QA brief after the merge: the plan after it. JB: "once i confirmed the merging to development branch then thats the time you create PR and create QA brief".
- Reading a package registry. A ticket that changes dependencies is merged by hand.
- Checks on the merged result (types, tests). The card says that the ticket's own branch was checked, not the two together.
- The merge into `qa`.

## Changed after Codex's review of v1

1. One approved plan for each write: ticket, repository, address, commit; no use of the name `origin`; submodules and tags off; the merge's tree comes from the preview inside `makeMerge` (Task 1).
2. The old tip is compared by the server (lease) and is an ancestor (Task 1).
3. No global or system config, unsafe repository settings hold the ticket, attributes from `development` (Task 1).
4. `gen`, `begin`/`end` around each write, a fresh read of ClickUp after the press (Task 4).
5. Every outgoing commit is looked at, foreign ones are named (Task 2).
6. A dependency change is never merged from the card, and links are looked for in the merged tree (Task 2). No registry is read; unverified means blocked.
7. A copy of the proof for each commit, with its own names for clean, accepted and missing (Tasks 3 and 5).
8. One way to `built`, and `Send it back` is a rework (Task 4).
9. Ancestry alone ends a ticket, in one update with the release (Task 4).
Suggestions: `ticket-detail.js`, late diffs, names with line breaks, and the limits of a dry run are in.

## Changed after Codex's review of v2

1. `approved` with repository, address, branch, commit and list is kept with the card and compared before each write and each reading back (Tasks 1 and 4).
2. What is already published is asked at the address, not taken from tracking refs. Commits off the ticket's own first-parent line hold it, and the card lists every commit that goes out (Task 2).
3. Replacement objects are off for reading and writing; grafts and shallow repositories are refused (Task 1).
4. The published branch must be the approved commit before the merge (Task 4).
5. A reading of ClickUp for each write, with its own list of statuses and the list of the ticket's repository (Task 4).
6. `written` lives until `done` has used it, and an address that cannot be read is no answer (Tasks 1 and 4).
