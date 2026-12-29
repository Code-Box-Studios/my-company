# JB reviews a finished ticket, and the company merges it into development (v5)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A finished ticket stands in "Needs you" with everything JB needs to judge it, and his one press publishes the branch and merges it into `development`.

**Architecture:** The company fetches, compares, merges and pushes in a small bare repository of its own that borrows the objects of JB's. JB's repository is only read. The merge is made with `git merge-tree` and `git commit-tree`, so no folder is checked out. `src/landing.mjs` owns a finished ticket from "look at it" to "it is in development". Every write to GitHub passes one function, and that function asks the state for permission in the same update that records what it is about to write.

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
- JB's repository is only read: no ref of it moves, also not `refs/remotes/origin/*`, and nothing is written into its `.git`. Its settings, hooks, attributes and replacement objects have no say in what is reviewed, merged or sent.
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

### Task 1: A repository of the company's own, and one way to GitHub

**Files:** Create `src/merge.mjs`; Modify `src/config.mjs` (`land`); Test `test/merge.test.mjs`, `test/config.test.mjs`

**The company's repository:** `<stateDir>/land/<sha256 of real path and address, 16 characters>.git`, made with `init --bare` from an empty template, with `objects/info/alternates` naming the object folder of JB's repository. Settings, hooks, `info/attributes`, grafts and `refs/replace` of JB's repository are not in it, and nobody but this module writes to it. Its config is written again before each use, with `gc.auto=0`. An object that cannot be read (JB cleaned up his repository): it is made anew, once. That brings back what JB's repository or the address still has, and nothing else: an object that is gone from both stays gone, and what depended on it is `unknown` or `held`, never a guess.

**Interfaces — produces** (async, `spawn`, 120 s limit each; every command runs there with `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_ATTR_NOSYSTEM=1`, `GIT_NO_REPLACE_OBJECTS=1`, `GIT_TERMINAL_PROMPT=0`, `GIT_SSH_COMMAND=ssh -oBatchMode=yes`, `core.hooksPath=/dev/null`, `core.attributesFile=/dev/null`, no `GIT_*` of the parent; author and committer are JB's `user.name` and `user.email`):
- `place(repo, land) → { ok, at: { repo, url }, git } | { ok: false, why }`: `repo` is the real path. The one fetch address and the one push address of `origin` in JB's repository are both exactly `land.url`; a shallow repository is refused. Every command gets the address itself, never a name.
- `fetchTips(at, branch) → { ok, development, remote, there } | { ok: false, why, offline }`: `ls-remote --heads <url>` first: `there` is every tip the address has now, `remote` the one of the branch or null when it is not published. Then the two are fetched into the company's repository. A tip that moved in between: once more.
- `tipOf(at, name) → { ok: true, tip: sha | null } | { ok: false, why }`: an address that cannot be read is never "there is no such branch".
- `preview(at, { development, tip }) → { ok, clean, tree, conflicts }`: `git --attr-source=<development> merge-tree --write-tree -z --name-only --no-messages`. The attributes come from the tree of `development` alone, so neither the branch nor a local file chooses how it is merged.
- `makeMerge(at, { development, tip, branch }) → { ok, sha }`: runs `preview` itself and commits exactly that tree with the parents `[development, tip]` and the message `Merge branch '<branch>' into development`. A caller cannot hand in a tree.
- `mayWrite(plan) → null | why`: pure. `plan = { ticket, name, sha, expected, parents, approved: { repo, url, branch, work, commits }, now: { repo, url, branch } }`: `approved` comes from the card, `now` from the config, the repository and the ticket. They must be equal, part by part. Ticket branch: `name === ticket.branch`, it holds the ticket's code as a whole word, valid ref name, none of the refused names in any case, `sha === approved.work`. `development`: `parents` are exactly `[expected, approved.work]`.
- `write(at, plan, { dry }) → { outcome, why, tip }`: asks `mayWrite` with facts it reads itself, checks that `expected` is an ancestor of `sha`, then `git push --porcelain --no-verify --no-follow-tags --recurse-submodules=no --force-with-lease=refs/heads/<name>:<expected or empty> <url> <sha>:refs/heads/<name>`, then reads the tip back. The lease makes the server compare the old tip at the moment of the update; with the ancestor check before it, a write that is not a fast-forward cannot happen. `outcome` comes from the reading back and not from the push:
  - `written`: the tip is `sha`, or holds it. `not written`: the tip is another one that does not hold it; `why` says `moved`, or the server's refusal in its own words.
  - `unknown`: the tip could not be read, whatever the push said, or it is a commit that is not here and cannot be fetched, so nobody can say whether it holds `sha`. Nothing may be concluded.
- `settle(at, { name, sha, expected }) → { outcome, tip }`: the same three answers without a push. A tip that is not here is fetched from the approved address before the ancestry is asked.

- [ ] Tests on a scratch repository with a bare origin: a clean merge has the two parents in order, JB's identity, the message and the tree of the preview; every ref, file and setting of JB's repository is the same before and after, also `FETCH_HEAD` and the tracking refs; a conflict names its files, also one with a line break in its name, and makes no commit; each refused name; another commit than the approved one; swapped, missing and third parents; `development` moved to another commit and to a commit the ticket branch already holds: `not written`; the ticket branch published by somebody else in between; a fetch and a push address that differ; a second push address; `url.insteadOf`, a merge driver, `merge=union` in `.git/info/attributes`, a hook, a graft and a replacement object, each in JB's repository or in the global config: no effect on preview, tree and target; `merge=union` in the branch's own `.gitattributes`: still the conflict; `dry` writes nothing; a server hook that refuses: `not written` with its words; the push takes effect and the reading back fails: `unknown`; somebody pushed on top of it before the reading back: the new tip is fetched and the answer is `written`; that tip cannot be fetched: `unknown`; objects gone from JB's repository: made anew.
- [ ] Implement, run, commit `feat: merge a ticket branch in a repository of the company's own, and one guarded way to GitHub`.

### Task 2: What would leave the PC

**Files:** Create `src/work.mjs`; Test `test/work.test.mjs`

**Interfaces — produces** (in the company's repository, git objects only, `-z`, `--no-ext-diff --no-textconv`; two bases, each for one question):
- `base` is the ticket's recorded one (`ticket.base`, set in Setup: where the branch left `main`). It answers whose commits these are. No base, or one that is not an ancestor of the tip: a problem, "The branch no longer starts where the ticket began".
- `against` is the tip of `development` when the card was made. It answers what `development` gets. It stays on the card for the card's life, so what JB opens later is what he was shown.
- `gainOf(at, { base, against, tip }) → { files: [{ name, added, removed, binary, own }], added, removed, more }`: the difference between `against` and the tree of the merge, made again by `preview`. `own`: a commit of `ownLine` that is no merge touches the file. `more`: how many commits besides the ticket's own come into `development` with it, for example when `main` is ahead. The card says so: "It also brings <n> commits from main that development does not have yet."
- `ownLine(at, { base, tip }) → [sha]`: `rev-list --first-parent <base>..<tip>`: every commit of the ticket, whether it is at the address already or not. This is what the card shows, what is looked at, and what JB's press covers (`approved.commits`).
- `outgoing(at, tip, there) → [sha]`: `rev-list <tip> --not <those of there that can be read here>`: every commit the push would send. No tracking ref is used: a stale one could hide a commit. A tip that cannot be read here is left out, which can only make the list longer.
- `problems(at, { base, against, tip, there, tree, published }) → [text]`. Secrets are looked for in **each** commit of `ownLine` and of `outgoing`, dependencies in the difference between `against` and the merged tree:
  - an outgoing commit that is not in `ownLine`: "It would also publish <n> commits that came in from elsewhere: <subjects>." So a commit that arrived by merging another unpublished branch, or lies before the base, holds the ticket. `main` merged in is no problem: its commits are at the address.
  - a file that looks like a secret or a local setting, in any commit, also when a later one removes it: `.env*` but not `.env.example`, `.npmrc`, `*.pem`, `*.key`, `id_*`, `.claude/settings.local.json`, anything under `.superpowers/`. Named with its commit, its contents never shown.
  - an added line that `redact` (`src/runner/events.mjs`) would mask by one of its fixed key shapes: file and commit, not the line.
  - `package.json`, `pnpm-lock.yaml` or `pnpm-workspace.yaml` differ between `against` and the merged tree: "It changes dependencies. Whether <package> is published cannot be checked here." A package of `published` that is `link:`, `file:` or `workspace:` in the merged tree, whichever side brought it.
- `diffOf(at, { against, tip, file }) → { text, clipped }`, at most 60 KB.
- A ticket with a problem cannot be merged from its card. JB can merge it by hand or send it back.

- [ ] Tests: counts and names for renamed, deleted and binary files and names with spaces, quotes and line breaks; each problem; a secret file added and removed again before the tip; a commit inherited from another local branch; one that came in by a merge, as second parent; a tracking ref for a branch the address no longer has, whose commit holds a secret: found; a branch with `main` merged into it has no foreign commits; a commit of the ticket that is at the address only through somebody's temporary branch: it is on the card and looked at all the same; a ticket that left a `main` which is ahead of `development`, whose last commit changed the lockfile, while `development` has the same lockfile through another commit: no dependency problem, and `main`'s commits are not the ticket's; the same with a lockfile `development` does not have: the problem is there, since the merge brings it; a ticket of which `development` has some commits already: all are on the card, only the rest is in the files; no recorded base; a link that comes from `development`; a `textconv` runs nothing.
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

**State:** `ticket.land = { gen, state, tip, approved, card, why, tries, nextAt, writing, written } | null`. `approved = { repo, url, branch, work, commits }` is made in `look`: the real path of the repository, its address, the branch, the commit, and every commit the card shows. The card's `of` is `{ ...approved, gen, base, against }`, and JB's press takes it from there. `base` and `against` only say what he was shown: `development` may move and still merge cleanly. `gen` is new each time the state goes back to `look`. States: `look`, `ask`, `go`, `mine`, `done`. `writing = { name, sha, expected }` is there from before a write until its outcome is known. `written` keeps each write that was read back, until `done` has used it.

**One way to `built`.** `built(st, x)` is used by `runFinish`, by the return of a talk that changed nothing, and by `unqueue`. The branch's tip is `land.tip` and the card is open: both stay. Otherwise `land` becomes a new `look` and an old card goes. So a talk without changes never loses the card.

**One gate for each write.** `begin(id, gen, plan)` is one state update that says yes only when: the company is not paused; the ticket is `built`, no hold and no wait on it; `land.gen` and `land.tip` are those of the job; the state is `go`; JB's answer on that card is "merge" for that `approved`; repository, address and branch are still those of `approved`; every commit the write sends is one of `approved.commits`, **except** the merge commit itself when the write is `development`; and ClickUp was read for this very write, after the one before it had ended. That reading must say: JB is an assignee, the ticket's list is one of the lists the config gives **that** repository now, and the status is `dev review` or `ready for qa`. Any other status, also `in progress` and `qa failed`, says no. It sets `land.writing` in the same update. `rework`, `queue` and a chat for that ticket wait while `writing` is set. `end(id, gen, outcome)` is one update: `written` moves it to `land.written`, `not written` takes it away, `unknown` leaves it where it is.
- The merge commit is the one exception, and it is earned: `sha` is the commit `makeMerge` made in this step, its parents are exactly `[expected, approved.work]`, and its tree is the tree of a `preview` of those two, made again in the gate's check. `extraOf(at, plan, there) → [sha]` gives what the write would send besides `approved.commits` and that commit; it must be empty for both writes.
- A no that JB has to know about (settings, address, list, status) raises the card `held` with the reason in plain words. A pause or a talk only waits.
- **Whenever `writing` is set**, in the same process as well as after a start, the job does nothing else before it is settled: `settle` asks the address of `approved` for the tip. `unknown`: wait and ask again, `writing` stays. It is `sha`, or holds `sha`: written. It is `expected`, also when both say "no such branch", or another one without `sha`: not written. Knowing that a write happened never permits the next one: that passes `begin` again.

**Steps** (`createLanding({...}) → { tick(), stop() }`; one ticket at a time in a repository):
- `look`: clean worktree, `place`, `fetchTips`; in `development` already: `done`; else `preview`, `ownLine`, `gainOf`, `problems`, `proofOf`. Then the card and `ask` in one update.
- The card `review`: "OK to merge <CODE> into development?" Why, one line each: the check ("clean", "you took it with <n> open points", "there is no proof of a check for this commit"), "<n> files, +<a> −<b>", screenshots taken, left out by you, or not needed, "It merges without conflicts", and "GitHub updates the development site after this". Options:
  - `Merge into development` (`merge`): recommended with a clean check. With a visible change and no pictures the reason says: "look at it on a screen first". Not there when there is a problem.
  - `Send it back` (`back`, needs words): `rework(id, words)`: the ticket returns to its own team with his words, goes through plan, code and check, and comes to him as a new card. Recommended with a problem.
  - `I merge it myself` (`mine`).
- The card `conflict`: "<CODE> conflicts with development in <n> files. Who merges it?" with the names; `I merge it myself` recommended, `Send it back`. The card `held`: an address or a repository that is not the approved one, a ClickUp status or list that does not allow it, or the server's refusal in its own words; `Try again`, `I merge it myself`.
- `go`, in this order: settle `writing`; `place`, and compare repository, address and branch with `approved` **before anything is fetched**: not equal: `held`, and nothing is fetched, previewed or completed there; fetch; in already: `done`; another tip: `look`; `preview`: a conflict: the conflict card; `problems` again, and an outgoing commit that is not in `approved.commits`: `look`, a new card; publish: the branch at the address must be exactly the approved commit before the next step. Not there, or at an ancestor: it is written. Already the commit: nothing to do. Newer or on another line: `held`, "The branch on GitHub has commits this PC does not know". Then `makeMerge`; write `development`; fetch; `in`: `done`. `moved` starts over, at most three times in a row, then `held`. GitHub out of reach: `why`, and again after 1, 2, 5, then every 15 minutes.
- `done` is one update: `state: 'done'`, `kept: null`, `releasedAt`, and the record `merged` with tip and, from `written`, the merge commit when the company made it. `written` goes in that update and not before. An approved job is done only by the ancestry at the address of `approved`. In `ask` and `mine` the address of the config counts. There is no moment in which one is true without the other.
- `ask`, `mine`, `held` and `conflict` are looked at again after each read of the ticket list.
- **Release:** for a repository with `land`, only the ancestry in `development` at the address ends a ticket. `listener.mjs` keeps its rule by ClickUp status for the others.
- A start gives a built ticket that keeps a team and has no `land` a `look`. So BR-345 is asked about. A released one is left alone.
- `wordsFor` leaves out answers to these three cards.

- [ ] Tests through the real Dispatcher and a bare origin: finish, card, press, both refs, the team free; nothing on the origin before the press; the press counts for its commit; `development` moved and still clean: no second question; moved into a conflict; a stop at each of: after the press, `writing` set and not sent, sent and not heard, between the two writes, after `end` and before `done`: one merge commit each time, one release, and the record names the merge commit; both writes pass the same gate, with the ticket branch published before and not, and a merge commit with another tree, with other parents, or with one more commit below it does not; the same with the address out of reach at the start; the push of `development` takes effect, its reading back fails, and the **same process** goes on: the record names that merge commit and there is no second one; the branch on the address one commit behind, after a rework and after a stopped landing with a new approval: it is brought up to the approved commit before the merge; the branch there on another line or ahead: held; `land.url`, the origin or the path changed while an approved job was stopped between the two writes: nothing is fetched from or written to the new place, the card `held` says why, and the team stays, also when the new place's `development` holds the commit already; `merge=union` put into `.git/info/attributes` between the card and the press: the same tree as the preview; a temporary branch at the address that held a commit of the ticket goes away between the card and the press: the commit was on the card, so the press covers it; a commit that was not on it: a new card; merged by hand during `ask`, `mine` and `go`; between the two writes each of: a pause, a hold, a reassignment, `qa failed`, `in progress`, a move to a list of another repository, the ticket's list given to another repository in the config, a rework, a new card: the second write does not happen; a talk that changes nothing keeps the card, also after a restart; a talk that changes the code brings a check and a new card; `Send it back` with words; a status "ready for qa" without a merge frees nobody; offline, then online; a refusal of the server; two tickets, two merges one after the other; no `land` in the config: all as today; the same answer read twice writes once.
- [ ] Implement, run, commit `feat: a finished ticket waits for JB's review and is merged into development on his word`.

### Task 5: The server

**Files:** Modify `src/server.mjs`; Test `test/server.test.mjs`

- `papersOf` for the three cards, all from the proof and the commits named in `of`: what was done (the ticket's commits), what the check says, pictures (names) or why there are none, what changes in `development` (`gainOf`: the ticket's own files first, then what else comes with it).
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
- [ ] `land` in JB's config for `oxygenrx-frontend`; restart. JB's own `origin/development` moves at his next fetch: the report says so. A dry run against GitHub says early whether the address and the key work. It does not prove that GitHub's rules allow the write: the first real press is JB's, and the report says so.

## Left out, on purpose

- The Development Claude solving conflicts, its result shown to JB before the merge. It is the next plan: BR-345, the first ticket, conflicts with `development` in one file. Until then JB merges a conflict himself or asks for it in a normal session.
- The PR into `main` and the QA brief after the merge: the plan after it. JB: "once i confirmed the merging to development branch then thats the time you create PR and create QA brief".
- Reading a package registry. A ticket that changes dependencies is merged by hand.
- Checks on the merged result (types, tests). The card says that the ticket's own branch was checked, not the two together.
- The merge into `qa`.

## Changed after Codex's review of v1

1. One approved plan for each write: ticket, repository, address, commit; no use of the name `origin`; submodules and tags off; the merge's tree comes from the preview inside `makeMerge` (Task 1).
2. The old tip is compared by the server (lease) and is an ancestor (Task 1).
3. No global or system config, attributes from `development` (Task 1; since v4 by a repository of the company's own).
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
3. Replacement objects are off for reading and writing (Task 1; since v4 they and grafts are not in the repository used).
4. The published branch must be the approved commit before the merge (Task 4).
5. A reading of ClickUp for each write, with its own list of statuses and the list of the ticket's repository (Task 4).
6. `written` lives until `done` has used it, and an address that cannot be read is no answer (Tasks 1 and 4).

## Changed after Codex's review of v3

1. The outcome of a write is `written`, `not written` or `unknown`, and only the reading back decides. `unknown` keeps `writing`, and nothing else happens before it is settled, with or without a restart (Tasks 1 and 4).
2. The approved repository, address and branch are compared before anything is fetched, and completion counts only there. Everything runs in a repository of the company's own, so a setting or an attribute that changes in JB's repository after the card has no effect. The list is looked up in the config as it is at the write (Tasks 1 and 4).
3. The card shows, and JB approves, all commits of the ticket's own line, published or not. A commit outside that set needs a new card (Tasks 2 and 4).
Note: `of` has one shape, `approved` with `gen`.

## Changed after Codex's review of v4

1. The gate lets exactly one commit through that is not on the card: the merge commit made in this step, checked by its parents and its tree. Everything else a write sends must be on the card, for both writes (Task 4).
2. Two bases. The ticket's recorded base says whose commits these are; `development` at the time of the card says what it gets, and dependencies are judged there. Both stay on the card (Tasks 2 and 4).
Note: a tip that moved on is fetched before the ancestry is asked, and an object that is gone everywhere gives `unknown` (Task 1).

## As built, where it differs from the words above

- Task 1 and 2 are factories (`createMerge`, `createWork`), and `write()` reads origin and checks the merge's parents and tree itself.
- The third card's kind is `merge-held`: `held` is the default kind of `dispatcher.hold()`. After "Try again" JB is asked once more before anything is sent. That card has no box.
- `merge.reach()` gives a place that can only be read: for settling a write, and for the papers of a card.
- `src/review.mjs` (new) reads what the page shows: `papers`, `diff`, `picture`. One git reading at a time, kept for each card. So a GET can start git, and only for the card that is open now.
- Any answer to one of the three cards is refused while the bots of the ticket work, not only "Merge": the other two would be lost. An answer that nobody had read when a talk began is kept, and what JB wrote with "Send it back" holds for a later commit too.
- "Merge" and "I merge it myself" are not taken while there are words in the box: they go only with "Send it back". Enter in the box presses "Send it back".
- On these cards the ways to answer stand above the papers. Pictures and a file's changes also open large.
- main.mjs and the demo are wired in Task 5. The demo's repositories have a `development` branch, and one demo ticket conflicts with it.
- No dry run against GitHub was made: JB's rule is that `git push` is his. Reading from GitHub works.

After the double check of `1a84242` (seven findings, all right):

- What the address has on other branches is never taken as known. Known are the `main` and the `development` that the card was about, and both are part of what JB approves. So a commit from another branch always holds the ticket.
- `.env*` and `id_*` are read as the plan has them: also `.envrc` and `id_ed25519_work`. `id_card.tsx` stays allowed: a name with another ending is source code.
- Manifests and lockfiles are looked at in every folder, not only at the top; `node_modules` is left out.
- The merge is sent only while the ticket's branch at the address is the approved commit and its folder is at that commit. When a newer commit comes after that, the merge is on record (`merged`), the bots stay, and JB is asked about the rest.
- Without `land` in the config a write that is on its way is still settled at the address it was sent to. Open cards of that repository are taken away.
- What the TA/QA wrote, its points and its reason for no pictures belong to the commit it checked. A commit without a check that is checked later gets its proof then.
- The papers of a card and a file's changes are looked at once more after git has read: a card that was replaced meanwhile gives nothing.

After the re-check of `300e3e6` (four findings, all right):

- A key keeps being private under any ending (`id_ed25519.backup`, `x.pem.old`). Only the endings of source files and pictures are let through (`id_card.tsx`).
- A merge that GitHub confirmed is not lost when `land` is taken out before the ticket ended: the ticket ends, or the merge is on record when there is newer work.
- When the branch the company sent is gone from GitHub after the merge, JB is told before the ticket ends, because the pull request needs it. That card, and the one for a branch with more commits, has "Try again" and "Finish the ticket". A branch JB merged himself and took away is no question.
- The words of the TA/QA are kept in the state with the turn whose verdict was taken (`checked`), and the proof reads them there. A ticket that was checked before this change has a proof without those words.

After the re-check of `f7c3cf5` (one finding, right):

- "Finish the ticket" reads development at the address first. The ticket ends only when the commit is still in it; while the address does not answer, the press is remembered (`land.state` is `end`).
- When development was put back after a merge, the record of that merge goes and the ticket is up for review again. One press is one merge: a merge that was undone is never sent a second time without a new press.

After the re-check of `d87e7aa` (two findings, right). Both checks now stand in one place for every way a ticket can end:

- `done()` is the only update that ends a ticket, and it reads the folder in that same update. A commit made while the address was being read is newer work: the merge is on record and the ticket is up for review again.
- A landing remembers the repository and address it was first read at (`land.at`). When the settings name another one, nothing is fetched there: JB gets a card, and "Try again" goes on with the new address (`land.may`). What was merged at the old address counts no longer then. When the old address is back, the question goes. The address is kept over rework too.
