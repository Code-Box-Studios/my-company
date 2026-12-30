# The Development Claude Solves Conflicts: Implementation Plan (v3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A finished ticket that conflicts with `development` goes to the Development Claude by itself; JB sees how each conflict was solved in "Needs you" and only has to approve it.

**Architecture:** The company lays the automatic merge, conflict markers included, into a folder of its own that has no link to JB's repository. The bot edits files there. The company reads the files back, builds the merge tree itself in its bare repository, and binds JB's approval to that solution. Writing to GitHub stays the one path that exists (`merge.write`).

**Tech Stack:** Node.js 24 ES modules, `node:test`, git 2.98, no npm dependency.

**Spec:** `docs/superpowers/specs/2026-12-29-bot-company-design.md` (its section on merges and its rollout, where `development` comes before `qa`: "Merges are done by the two branch engineers"; "A merge where the bot had to resolve conflicts always waits at the CEO door with the conflict summary"). Builds on `2026-12-29-review-and-merge.md`, as built.

JB, 2026-12-29: "We have bot right that is assigned in the Development branch and QA branch right? They are task for the merging even for conflicts".

## Global Constraints

- Bots never push and never commit in JB's repository. `main`, `master`, `production*` and `release*` are never written.
- Nothing is sent to GitHub before JB presses "Merge into development" on a card that shows the solution.
- JB's own `development` and `qa` worktrees, and his checkout, are never touched: the merge folder is `<stateDir>/merges/<CODE>/`.
- One merge at a time for this bot. Everything heavy, the folder and the checks included, happens inside a slot that `admission` gave (PC limit, pause, holds).
- The company builds the tree, runs the checks and writes. What a bot says about its own work is shown as its words, never as a result.
- No attribution line in any commit. The merge commit carries JB's name and `Merge branch '<branch>' into development`, as now.
- Words on a card: plain, short, what is wanted first.

## Facts this rests on

- The two real tickets that wait conflict in 1 and in 5 files. All six are text files that both sides changed or both added. Neither branch changes a dependency file.
- `git merge-tree --write-tree` gives a tree whose conflicted files hold the markers, and lists `<mode> <blob> <stage> <path>` for each conflicted path.
- The dependency files of `development` differ from those of `main`, so its packages are a different install from the one a ticket's folder has.
- `/home` is btrfs, so the copy of `node_modules` shares its blocks. The disk has 9 GB left.

## What it takes, and what it leaves to JB

`preview()` reads git's typed records (`merge-tree --write-tree -z --messages`). A merge is clean only when git's exit status says so, never because a list is empty. The bot takes a conflict only when every record of the merge is `Auto-merging` or `CONFLICT (contents)`, and every conflicted path has a regular file (mode 100644 or 100755) on both sides. Every other type (rename, delete, mode, binary, link, submodule, directory) leaves today's card, with the reason in it. So do: a conflicted dependency file or manifest (`DEPS`, `MANIFESTS` of `work.mjs`), a private file (`isPrivate`), a merged tree whose `setup.depFiles` differ from `development`'s, a ticket with other problems (`work.problems`), too little disk, and a bot that gave up or failed three times.

## The solution, and what JB's approval binds

```js
entry    = { mode, blob } | null            // null: not there
solution = { files: { [path]: { from: [entry, entry, entry], to: entry } },   // base, development, ticket
             extra: { [path]: { from: entry, to: entry } } }                   // from: in the automatic merge
solutionId(solution) → sha256 of its JSON with sorted paths | null for a clean merge
```

One identity, used in four places: on the card (`ask.of.solution`, `ask.of.sid`), in what the press records (`approvedOf`), in the comparison `begin()` makes with the live card (`same()` compares `sid`), and in `impure()`, which rebuilds the tree from `approved.solution` and demands that very tree. `print`, by which an open card is found out of date, holds `sid` and the `from` entries.

A solution **applies** to (development, ticket) when the conflicted paths and all their `from` entries are the same, modes included, and each `extra` path has its `from` entry in the automatic merge. When `development` moves elsewhere, the solution still applies, but the merged tree is another one: the checks are run again on it before anything is written.

## The checks

`land.checks` in the settings is a list of `{ name, run: [argument, …] }`. For `oxygenrx-frontend`: Types `["node_modules/.bin/tsc", "-b"]`, Tests `["node_modules/.bin/vitest", "related", "--run", "{files}"]`. The argument `{files}` stands for the solved and the extra files that are in the tree, one argument each; nothing goes through a shell. `loadConfig()` checks the list (a name, at least one argument, text only) and hands it on; it refuses a wrong one with a sentence that names the field. No list, or an empty one, means "no check is set up": the card says so and recommends nothing.

The company never checks the folder the bot worked in, because generated or ignored files there could make a check pass that the merge itself would fail. For every check, the first and each later one, it lays the tree that would be sent into a new folder of its own (`<stateDir>/merges/<solve>/check`), with packages from the company's cache and the safe settings keys, and nothing else. Laying and running happen inside one slot of `admission`, with `sandboxed()`, no network, under `cfg.heavyLock`; the folder goes afterwards. The record is `{ tree, list: [{ name, ok: true | false | null, said }] }`; `null` is "could not be run", and it counts as not passed. Only a record whose `tree` is the merge's tree is shown as a result.

- Red or `null`: the bot gets the last lines and one more turn, within its three. Still red: the card says so, and no way is recommended.
- On the press, when the merged tree is not the checked one: laid again, checked again, then written. If a check is not as good as on the card JB pressed, nothing is written and he is asked again.

## Review Focus

- `development` moves in a solved file between the card and the press: nothing is sent, and JB is asked again.
- The bot changes a file it does not name, or leaves a marker: it is told so, and JB sees no card yet.
- The company restarts while the bot solves, or between the end of its turn and the card: the first starts again with its conversation and counts no try, the second is collected.
- A result file of an earlier attempt lies in the folder, or a turn ends after JB sent the ticket back: neither becomes a card.
- JB sends the ticket back, or merges by hand, while the bot solves: the turn is stopped and its folder goes.
- The PC is busy or the company is paused: the ticket waits and says so in the list.

---

### Task 1: The solution as git sees it

**Files:** modify `src/merge.mjs`, `src/work.mjs`, `src/landing.mjs` (`same`, `approvedOf`); test `test/merge-solution.test.mjs`.

**Produces:**
- `preview(at, { development, tip }) → { ok, clean, tree, conflicts: [path], stages: { [path]: [entry, entry, entry] }, types: [{ type, paths }] }`
- `unsolvable(at, { preview, development, depFiles }) → null | why`
- `applied(at, { development, tip, solution }) → { ok, tree } | { ok: false, stale: true, why }`; `solutionId(solution)`
- `makeMerge(at, { development, tip, branch, solution })`; `impure()` uses `applied()` with `approved.solution`
- `work.candidate(at, { development, tree, solution, published }) → [problem]`: private paths, lines that look like a secret key and stand in neither side's version, and the dependency and manifest rules of `problems()`, all on the tree that would be sent

- [ ] Tests, each with a made-up repository: `a solution applies while its entries are the same, wherever development moved`; `it is void when one of its files moved, also when only the mode did`; `it is void when another file conflicts too`; `begin() refuses a plan whose solution identity is not the one on the live card`; `write() refuses another solution under the approved identity, and a commit with another tree` (it computes the identity from the solution it is given, and does not take the caller's word for it); `a press from an old tab is refused`; `a merge whose tree is not the automatic merge plus the approved solution is not written` (one byte more in a solved file: `refused: true`, the remote unchanged); `a rename, a deletion, a binary file, a link, a mode change, a private and a dependency file are left to JB, each with its reason`; `a made-up secret line in an ordinary source file, and a nested package.json that takes a published package from a folder, are problems of the candidate`.
- [ ] Run, see them fail. Implement with a temporary index: `read-tree <auto tree>`, `update-index -z --index-info`, `write-tree`. A blob that is missing makes the solution stale.
- [ ] Run, see them pass; run `test/merge*.test.mjs`, `test/landing*.test.mjs`. Commit `feat: a merge can carry an approved solution of its conflicts`.

### Task 2: The merge folder

**Files:** create `src/mergedir.mjs`; modify `src/config.mjs` (`land.checks`), `docs/setup.md` section 6, `src/git.mjs` (split `dependencies()` into `installed({ repoCfg, repo, git, base, deps })`, which fills the cache, and `copyModules(...)`; `git` is the directory whose objects hold `base`); test `test/mergedir.test.mjs`, `test/config.test.mjs`.

**Produces:** `createMergeDir({ cfg, merge, setup })` →
- `room() → null | why`: free space where the folder and the package cache lie: 3 GB when a copy there shares its blocks (tried with one small file, `cp --reflink=always`), else twice the size of the packages and 1 GB
- `lay(at, { solve, code, development, tip, repoCfg }) → { ok, dir } | { ok: false, why, retry }`: the bot's folder, `<stateDir>/merges/<solve>/work`; one that was laid for the same inputs is used again
- `check(at, { solve, tree, files, repoCfg }) → { tree, list: [{ name, ok, said }] }`: a new folder with exactly that tree, the commands of `land.checks` in it, and the folder removed
- `collect(at, { dir, development, tip, named: [path] }) → { ok, solution, tree } | { ok: false, wrong: [sentence] }`
- `sweep(live: Set<solve>)`: removes every other folder

- [ ] Tests: `the folder holds the automatic merge, one commit of its own, and no way to JB's repository` (no `.git` file, no alternates, no remote); `packages come from development's own lockfile`; `only the safe keys of the settings file are in it`; `an unnamed change, a link, a repository inside, a dependency file, a path that leads out: each is named in the answer`; `a marker left behind is found, also with another label` (a line that starts with seven `<`, `|` or `>`, or is seven `=`, and stands in neither side's version); `a tracked file that an ignore rule matches is kept, and what the bot's tools generated is not taken`; `a hook, a filter or a setting the bot wrote into the folder's own .git does not run when the company reads it back`; `sweep follows no link out of the folder`; `a module the bot generated, ignored by git and missing from the tree, does not make the check pass` (a solved file imports it: the check is red); `the commands come from loadConfig: with a list, with an older config that has none, with an empty list, with a wrong one`; `{files} becomes one argument for each file, also with a space or a leading dash in its name` (after `--` or as `./name`).
- [ ] Implement `lay`: `checkout-index` from a temporary index of the automatic tree, then `git init` and one commit there, before any bot has been in it. Under `.superpowers/<CODE>/`: `ticket.diff` and `development.diff` (each side against the merge base, only the conflicted files) and `log.txt` (the commits of both sides that touched them).
- [ ] Implement `collect`: the temporary index starts as the exact automatic tree, so tracked files stay whatever an ignore rule says; `add -A` with the company's bare repository as git directory and the folder as work tree; an excludes file with `.superpowers/` and `node_modules`; `write-tree`; `diff-tree` against the automatic tree. The folder's own `.git` is never read.
- [ ] Run, pass, commit `feat: a folder of the company's own where a merge is solved`.

### Task 3: A job for a bot at its seat

**Files:** modify `src/dispatcher.mjs`, `src/admission.mjs`, `src/briefs.mjs`, `src/staff.mjs` (`dev-branch` works from phase 1; it still has no team, so it is never given a ticket); test `test/dispatcher-job.test.mjs`, `test/briefs.test.mjs`.

**Produces:**
- `dispatcher.job(botId, { ticket, solve, step, prepare, prompt, session, onSession }) → { ok, attempt } | { ok: false, busy, why }`: admits first (`kind: 'job'`, one process for the bot), then calls `prepare(attempt)` inside that slot, then `runner.startTurn` and `wire`, so its feed, its cost and "Interrupt" work as for every bot. A `prepare` that fails gives the slot back.
- `dispatcher.slot(botId, { ticket, solve }, fn)`: the same slot without a turn, for the checks.
- The attempt record is `{ kind: 'job', bot, ticket, solve, receipt }`. The end of a turn writes `receipt: { ok, error }` in one update. The landing deletes the record in the same update that changes `land.solve` because of it, so a receipt counts once, and a stop of the company in between only makes it be read again. `recover()` keeps a job's record that has a receipt and drops one that has none.
- `dispatcher.stopJob(solve)`: stops its attempts and returns when their processes are gone.
- `solveBrief({ code, title, ticketText, conflicts, development, run, preamble, said, wrong, result, nickname }) → string`

The brief says: both sides are right until shown otherwise; keep what each side was for; never drop a side's change without naming it; change nothing else unless the merge needs it, and name it; read the two `.diff` files first, not the whole repository; the company runs the type check and the tests afterwards, so run only what you need to be sure; when both cannot be kept, ask. The result goes to `.superpowers/<CODE>/solve-<attempt>.json`, whose name the brief gives, so an earlier attempt's file is never read:

```json
{ "outcome": "solved", "summary": "…", "files": [{ "file": "…", "how": "…" }], "extra": [{ "file": "…", "why": "…" }] }
```

or `{ "outcome": "question", … }` in the form `botAsk` reads already.

- [ ] Tests: `a job is one admitted turn, and a second one for that bot is refused`; `nothing is prepared while the company is paused, the ticket held, the PC busy or another merge in work` (the checkout and the install count their calls: zero); `what JB writes to the bot goes into the running job`; `a stop ends it`; `a restart in the middle drops the attempt, a restart after its end keeps the receipt, and no message is lost`; `stopJob returns after the process is gone`; `the bot is never given a ticket`.
- [ ] Implement, run, commit `feat: the Development Claude can be given a job`.

### Task 4: Landing gives the conflict to the bot

**Files:** create `src/solver.mjs`; modify `src/landing.mjs`, `src/main.mjs`; test `test/landing-solve.test.mjs` on `test/helpers/landing-rig.mjs`.

**State:** `land.state = 'solve'`, `land.solve = { id, round, development, tip, tries, attempt, session, said: [], wrong: [], report, checks }`, `land.solution`. `id` is new whenever the inputs are; the conversation belongs to one ticket's solve and goes with it to a new `id`.

- `look()`: a conflict without problems that is not `unsolvable`: when `land.solution` applies and its checks are of that tree, the `solved` card; else `solve`.
- `solve`, no attempt: `job()` with `lay` as its `prepare`. The attempt is written into `land.solve` in the same update that admits it.
- `solve`, an attempt with a receipt. First, `land.gen`, `solve.id` and `solve.attempt` have to be the ones of the receipt; anything else is dropped unread. Then:
  - `ok: false` with `stopped` or `busy` (JB interrupted it, a hold, the PC): the result file is not read, no try is counted, the bot starts again when it may.
  - `ok: false` with anything else: the result file is not read, a try is counted, the next turn is told what went wrong.
  - `ok: true`: the result file is read, at most 64 KB, only as an ordinary file inside the bot's folder with no link on the way (`readCapped`). None, or one that is not in the form asked for, is a wrong result.
- A read result goes through `collect`, `work.candidate`, `check` in a `slot`, and the `solved` card in one update that compares `gen`, `id` and `attempt` once more. What is wrong goes back to the same conversation, at most three turns in a round. A question: the card `merge-question`.
- `solve`, an attempt without a receipt that no process holds: started again, no try counted.
- A round never waits for the bot: `solve` returns `'wait'`, and the end of the turn pokes the landing.
- Leaving `solve`, whatever the reason ("Send it back", `unland`, `withdrawn`, `done`, a merge by hand, new inputs): the state changes first; then the loop calls `stopJob` for every solve no ticket names any more, waits for it, and only then `sweep`.
- `go()`: `applied()` replaces the demand for a clean merge; stale means `anew`. The candidate is looked through again, and a tree that was not checked is checked first (see "The checks").
- A `conflict` card from before this change (`ask.of.solver` is not set) is looked at anew once, so the two that wait now go to the bot.

**What JB's answers do** (`answered()`; both kinds are in `LANDING`, so the answer and paper routes of the server treat them as landing cards):

| Card | Answer | What happens |
|---|---|---|
| `solved` | Merge into development | `go`, bound to `sid` and to the checks shown |
| `solved` | Solve it differently, with words | the words go into `said`; `round` + 1, `tries` 0, `land.solution` null; same folder and conversation, to the Development Claude |
| `solved` | Send it back, with words | `dispatcher.rework`, to the ticket's own bots |
| `solved`, `merge-question` | I merge it myself | `mine`, as now |
| `merge-question` | an option of the bot, or words | into `said`; `solve` goes on, no try counted |

An option of the bot carries no `act`, whatever its label is ("Send it back" of a bot stays the bot's); `recover()` treats `merge-question` as a question when it upgrades cards.

- [ ] Tests, one for each line above and for each line of Review Focus, with the played bot of `test/helpers/world.mjs`; the five rows of the table through real HTTP requests; `a file development changed, which a solved file imports, turns the tests red after the press: nothing is written`; `a check that cannot be run is not a pass`; `a leftover result makes no card`; `a good result of the current attempt, and then a stop: no card, also after a restart`; `a receipt is consumed once, with the change it causes`; `a result file that is a link is not read`; `a late end after "Send it back", and after a merge by hand, makes no card`; plus `one press after a solved conflict: the branch and the merge are at the address, and the merge holds the solution`; `a second ticket of the repository goes on while the bot solves the first`.
- [ ] Implement, run, commit `feat: conflicts with development go to the Development Claude`.

### Task 5: What JB sees

**Files:** modify `src/asks.mjs`, `src/review.mjs`, `src/work.mjs` (`gainOf` and `diffOf` take the solved tree), `office/js/{ceo-screen,door,review,land,main}.js`; test `test/asks.test.mjs`, `test/office-panels.test.mjs`, `test/review.test.mjs`; page check with made-up data.

The card (`kind: 'solved'`):
- Need: "OK to merge this into development? 5 conflicts are solved."
- Lines: the ticket's check as now; "The Development Claude solved 5 files."; each check of the company in one line ("Types: ok", "Tests: 2 failed", "Tests: could not be run"); what it changes in development.
- Ways: **Merge into development** (recommended only when every check of this very tree is ok), **Solve it differently** (words, to the Development Claude), **Send it back** (words, to the ticket's bots), **I merge it myself**.
- Papers, first: "How the conflicts were solved", each file with the bot's sentence and its difference against `development`; files it changed besides are marked "not in conflict".

- [ ] Tests: the card's texts; two ways that take words, each with its own box under it, where Enter sends that choice only; the list says "solving 5 conflicts" and names the bot; following the ticket goes to that bot; its panel says what it merged before.
- [ ] Implement, look at the pictures at 1280 and 390 wide, commit `feat: JB sees how each conflict was solved`.

### Task 6: Docs, demo, and the real office

- [ ] The demo ticket that conflicts is solved by the played bot. `docs/setup.md` section 6 and the spec's lines on conflicts say what is built. Commit.
- [ ] `land.checks` goes into JB's settings for `oxygenrx-frontend`, after a copy of the file; both commands are run once by hand in a check folder of `development` itself, and their time is written down here. Measured on 2026-12-30 on the content of `development` at `dc665355c`, with the PC at a load of 20: `tsc -b` 78 s, `eslint` on the six solved files 3 s, `vitest related` on the same files about 15 minutes in all (1360 test files hang on them), which is the limit for one check. One of those files, `src/components/require-profile.billing-failure.test.tsx`, fails on `development` from before both merges too (29 of 30), so a check over the related tests would be red whatever the solution is. In the settings are therefore `Types` and `Lint`; the tests nearest to a ticket stay with its TA/QA.
- [ ] The whole suite, the page checks, then Codex's double check. Then the restart; watch the two real tickets reach their cards. Nothing is pressed for JB.

## Not in this plan

The pull request and the QA brief after the merge; the QA Claude's merge into `qa` (it will use Tasks 1 to 4 with `qa` as the target); a TA/QA check of the solution, because JB sees every solved file and the company has run the checks; solving dependency files, deletions and renames.

## After the review of v1

All seven blocking points are taken over: one solution identity in every place (1); git's typed records and whole entries (2); the landing's safety rules on the tree that is sent (3); checks run by the company and tied to a tree (4); the slot before the folder (5); receipts, attempts and generations for a job (6); a table of what each answer does (7). Both suggestions too: the design document is named, and a tracked file under an ignore rule has its test.

## After the review of v2

All three blocking points are taken over: the check commands come through `loadConfig()`, and no list means no recommendation (1); every check runs in a new folder that holds exactly the tree that would be sent (2); a result is read only behind a receipt with `ok: true`, as an ordinary file, and the receipt is consumed with the change it causes (3). The suggestion too: `begin()` and `write()` have their own tests.
