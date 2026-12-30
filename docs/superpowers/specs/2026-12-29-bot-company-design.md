# Bot company: design

Status: taken as approved on 2026-12-29, when JB answered the request for approval with "go write the implementation". That reading is Claude's; JB did not say the word "approved". The four open questions at the end are still open and block phases 2 and 3, not phase 1. Nothing described here is built except the throwaway office spike in `spike/live-office/`. Plan for phase 1: `docs/superpowers/plans/2026-12-29-bot-company-phase-1.md`.

## Intent

JB (the user, shown in the office as "CEO JB") runs the same routine by hand for every ClickUp ticket: pick the ticket, create a worktree, start Claude and Codex, hand over the brief, wait, push, merge into `development`, ask for the PR and QA brief, wait for QA, merge into `qa`, then clear PR issues. Each step is already automated inside a session by a skill. What is manual is the glue between the steps.

The company removes the glue. JB reads a ticket in the office and decides to put a bot on it. From there the ticket moves through the pipeline without him, and he is called only when a bot cannot decide. A 3D office shows what every bot is doing, and JB can talk to any bot from it.

## What exists today

Found on the machine, not proposed:

- **Skills that do each step.** `clickup-task-status` (in progress, dev review), `codex-plan-review` (Codex approves the plan before Claude builds), `double-check-and-show` (Codex double checks, screenshots, preview page), `feature-qa-brief` (QA brief, ready for qa), plus the PR rules in the global `CLAUDE.md`. The two Codex skills pass messages between herdr panes.
- **Repo notes that carry the rules.** New ticket means a new branch from `origin/main` named `<CODE>/<kebab-title>`. `main` is PR-only. The ClickUp tag `qa-deploy-approved` marks tickets QA has approved for the qa branch. A ClickUp "QA Gatekeeper" bounces any task moved to `ready for qa` without its own comment. `oxygenrx-scheduling` has had no Codex review since 2026-12-22.
- **The qa hook.** `~/.claude/hooks/qa-merge-clickup.sh` runs each time a prompt is submitted in a repo. When one of JB's merges has reached `origin/qa`, it tells that Claude session to move the ticket and its subtasks to `deployed on qa`, and records the merge as handled.
- **Worktrees.** `oxygenrx-frontend` has 20 ticket worktrees under `~/.herdr/worktrees/oxygenrx-frontend/`, and `development` and `qa` worktrees under the repo's `.claude/worktrees/`.
- **Status order on the Development lists.** backlog, selected for development, paused, in progress, dev review, ready for qa, deployed on qa, qa in progress, qa failed, ready for release, done.
- **Protected branch names.** `main` everywhere, `master` in one repo, `production` in most repos and `production-o2ht` for the frontend.
- **Machine limits.** 31 GB of memory. One Claude session costs about 580 MB and one Codex session about 650 MB, for as long as it is open. On 2026-12-23 the kernel killed the terminal twice for lack of memory. On 2026-12-29, 16 sessions were open.
- **Both bots run without a terminal.** Claude Code 2.1.358: `claude -p` with `--output-format stream-json`, `--input-format stream-json` (messages can be sent in while it works), `--session-id`, `--resume`, `--allowedTools`, `--disallowedTools`, `--permission-prompts none` (anything that would ask is refused) and `--max-budget-usd`. Codex 0.180.0: `codex exec` with `--json`, `--sandbox`, `--cd`, and `codex exec resume <session id> <prompt>`. Both take `--model` and `--effort` on each run (Claude's effort levels: low, medium, high, xhigh, max).
- **ClickUp can be read without a session, proved on 2026-12-29.** A short `claude -p` run restricted to the ClickUp read tools returns the connector's raw answer. One ticket with its comments: about 9 seconds and half a cent. JB's whole ticket list: 14 seconds and $0.006.
- **Two memories.** Claude keeps 213 notes for `oxygenrx-frontend` in one folder that all its worktrees share. Codex keeps its own memory and a global `AGENTS.md`, and sees none of Claude's notes. Codex is connected to GitHub but not to ClickUp.
- **The office spike.** `spike/live-office/` serves a 3D office on `127.0.0.1:4517`. It reads herdr, session transcripts and ClickUp. It starts no bot and writes nothing to ClickUp, git or GitHub.

## Decided by JB

- Everything in the pipeline is automated. JB sees a ticket again only when a bot cannot decide, and once to review it before it goes into `development` (next line).
- **JB reviews a ticket before it is merged into `development`** (2026-12-29): "Before merging to dev, let me review it first once i confirmed before it proceeds in merging to development branch. QA merging is automatic since its flag by the QA (person) form the ticket", and "once i confirmed the merging to development branch then thats the time you create PR and create QA brief". A ticket whose Double check is clean waits at the CEO door. Nothing of it is merged, no pull request is opened and no QA brief is posted until JB confirms. His confirmation is his ask for that merge into `development` and for the PR and the QA brief that follow it. The merge into `qa` needs no word of his: QA's approval on the ticket is the ask.
- Bots may push new branches, and push and merge into `development` and `qa`. Never `main` or a production branch.
- JB chooses which tickets get a bot. He reads the ticket in the office, in full, and decides (2026-12-29).
- **Bots run headless. The company does not use herdr** (2026-12-29).
- **JB can chat with his bots** (2026-12-29).
- **The staff is fixed at thirteen** (2026-12-29): nine Claude and four Codex. Three Claude bots take tickets. Three more Claude bots write the code for them. Three Codex bots double check. One more Codex bot is always checking the pull requests for issues, and passes what it finds to the TA/QA. One Claude bot listens to the tickets: new tickets, status changes, failed tickets, approvals. It queues each to the bot that handles it, for example a ticket approved for qa to the QA branch engineer for the merge into `qa`. One Claude bot is kept for the `development` branch and one for the `qa` branch, and those two are never given ticket work. This staff is for Browns Office only. Where JB says "session" he means a bot.
- **Titles** (2026-12-29): the five Claude bots that own tickets and branches are Senior Software Engineers. The three that write code are Junior Software Engineers, "who will be just writing codes that is from the seniors". The Codex bots are TA/QA: technical analyst and QA in one.
- **JB can change each bot's model and effort** (2026-12-29).
- **Claude and Codex share one memory**, "so that they know what is and whats not" (2026-12-29).
- **JB connects Claude and Codex to whatever a bot needs** (2026-12-29).
- The office has a separate building for Browns Office and for Code Box Studios, JB in his own room as "CEO JB", and a passage the bots walk when they need him.
- The left side of the office lists the tickets assigned to JB. The right side lists what needs his attention from the bots.
- The ticket list updates by itself.
- Idle bots relax in a game room. CodeRabbit and a bot that handles its findings appear in the office.
- The company must respect what the PC can handle.
- **Clicking a bot, or JB himself, shows the office through that one's eyes** (2026-12-28): "When i click a bot or myself. The views becomes the bots POV."
- **JB can add offices** (2026-12-28): "allow me to add new office like specific for one repo or for a company office like the browns office and code box studios". A repo office is inside a company: "for specific repo office it will be under a company. For example oxygen-frontend is a repo so its under browns office".
- **The left side follows the office JB is looking at** (2026-12-28): "if im on the browns office, this office has the clickup so only show the click up task in there", "i mean the sidebar when im viewing in the browns office".
- **JB sees the limits of his AI subscriptions in the CEO room** (2026-12-28): "i should be able to see the info limits of my ai subscription in my office in the CEO".
- **JB can give each bot a nickname** (2026-12-28): "allow also to add nicknames to this agents".
- **The point of view comes with a panel of what the bot is thinking, doing and coding** (2026-12-28): "it will be a pov like im directly have the eyes of the bot and show a panel where i see what its thinking, doing and coding".
- **JB's own point of view shows his screen** (2026-12-28): "when i click my pov i would see whats on my screen in the office like what i need to approve and what my agents are asking me".
- **JB approves the plan before it is built** (2026-12-29): "let me see the final plan but summarize before it will be implemented so i should be able to approve and add comments and chat with the agent with some changes i would like to add. I should be able to see what are the problem and how you are going to solve it and also see design changes. Whats left to decide also if you dont know what to do."
- **Every bot name shows its role** (2026-12-29): "in the bot name everywhere in anything always add a badge on what is there role", "for example Kevien (QA)". Built: a badge beside the name, and "Kevin (TA/QA)" where only plain words fit.
- **A bot's terminal shows what it runs** (2026-12-29): "i only see the commands, show me whats running also". Built: the command line itself, in the terminal on the bot's screen and in its panel.
- **JB answers where he is needed, with the details** (2026-12-29): "why is this try again? and also when im needed it should be to the to my POV in my screen with the details where i can reply". Built: an item the bots could not agree on, and a step that failed, have a box for his words; "Details" brings him to his desk and opens the ticket, the TA/QA's points, the plan and the bots' last words; a bot that newly needs him brings him to his desk.
- **A chat does not wait for the PC** (2026-12-29): "it always waits before sending im just asking". Built: the load holds back steps and Setup, never a chat or a read. Memory still does.
- **A ticket keeps its bots until it is merged to development** (2026-12-29): "the bots that would be assing on it should be that bot until the ticket gets merge to development branch so that we keep the context and we know which bot is working on it", and "It doesnt know because his task keeps switching". Built: see "A ticket keeps its bots" under the calls below.
- **A team has one ticket** (2026-12-29): "They cant take another task right if this tickets havent been merge to development and the status of my tickets is ready for qa". A team takes the next ticket once its own is merged into `development` and ClickUp shows it as `ready for qa` or later. With three teams that is three tickets at a time; the rest wait in the queue. Dropping a ticket, or "Free its bots" in the ticket viewer, frees the team earlier.
- **The bots say which office a ticket belongs to** (2026-12-29): "I can set it but mostly the bot decides because the bot is the one who sees that code and where it could be solve". An office JB picks himself is kept until he agrees to another.
- **The head card, the list's head and the bot's screen take less room** (2026-12-29): "can you reduce the height this takes. Be creative and still very informative", "the info here is taking height. Redesign it same informariotn", "you can collapse this explorer side bar for more space of the codes". Built: ring gauges and a one-line Hubstaff row; the list's head on one line with the count to the next read inside Refresh; the side bar of the bot's screen shut.
- **JB has an assistant he can ask anything** (2026-12-29): "also add mi a floating assistant where i can ask anything like anything".
- **The bots must not all look the same, and the office must look better** (2026-12-28): "improve the looks of our bots. They have the same look. Be more creative and also the office improve it more".
- **What a bot needs is said on the card (2026-12-29).** "It should be clear and precise what he needs from and tell me whats recommeneded or the is just asking for approval or confirmation." Every item at the door is a card: Approve, Choose or Answer; what is needed in one sentence; why; each way to answer with what it does; and the recommended one with its reason. A bot writes the card for its own question, the company for everything else (`src/asks.mjs`).
- **A bot that waits says for what (2026-12-29).** "can you also tell me what its waiting for so i would know." Its panel names who works on the ticket now and since when, or who comes next with what, and what holds that back: a pause (with its reason, when it was not JB who paused), memory, or JB himself. The ticket list says the same in short (`office/js/waits.js`).

## Changed at the plan review (2026-12-29)

Codex reviewed the phase 1 plan and these parts of the design changed. Each is Claude's call, made to close a gap Codex found, and not something JB said:

- The Dispatcher makes every write outside a worktree: commits, ClickUp status moves, shared notes. Bots only write files in their worktree.
- A working bot's shell is sandboxed: no network, no writes outside the worktree. Company runs load none of JB's plugins or hooks.
- A rule reaches the shared memory only after JB approves it at the CEO door, and what is filed is JB's own text.
- The preview page is not published in phase 1. Pictures are shown in the office. Publishing moves to phase 2. JB is asked to agree before the first real ticket.
- The product is built on `main` in this repository, as JB's branch rule for projects outside `~/Documents/Github` says.
- Project code never runs with the Dispatcher's rights. Company commits run no git hooks. Install runs in a sandbox with the one credential it needs, and only when the branch has not changed the dependency files.
- No secret is written into a worktree. Its local settings file holds only the keys the app needs in the browser.
- A write to ClickUp is checked before it is sent, not after.
- One Dispatcher per state folder is kept by a lock the kernel holds, so there is no stale lock file. Every process the company starts, seat chats included, is recorded before it starts and cleaned up after a restart.
- A bot's shell cannot read JB's home folder beyond its worktree, the memory and skills folders, the repo's `.git` and the programs it runs. The TA/QA's whole run lives in such a view.
- Dependencies are installed from the base branch's files in a folder no bot can reach, and each worktree gets a copy. A branch that changes its dependencies goes to JB.
- A verdict counts only when the turn that wrote it ended ok. A turn cut off by a restart is run again.
- Taking a ticket away stops everything running for it, an install or a status write included.
- The company has its own Codex home and its own Codex login, which JB makes once. JB's own `~/.codex` is never shown to a company run, and a TA/QA's commands cannot read the company's Codex home.
- An install or a copy of the packages is used only after it finished and was published by a rename. One that was cut off is thrown away and done again.

## Goals

1. A ticket JB hands to the bots goes from ClickUp to "PR clean, on qa" with no further action from him when nothing is ambiguous.
2. JB can read any of his tickets in full inside the office and hand it to a bot with one click.
3. JB is asked only for decisions a bot cannot make, in one place: the passage to the CEO room.
4. The office shows every bot, what it is doing and what it is saying, live. JB can write to any bot and read its answer there.
5. The company never starts more work than the PC can hold.
6. No bot can push to or merge into `main` or a production branch. This is enforced by code and configuration at four points (see "The keys"), not by instructions alone.
7. The company runs with herdr closed.
8. Every bot, Claude or Codex, works from the same rules and the same knowledge.

## Non-goals

- Hubstaff. Its timer reports hours to an employer, so starting and stopping it stays in JB's hand. ClickUp status changes already carry per-task timing.
- Merging pull requests into `main`. That stays JB's.
- Backend repos. JB is frontend only.
- A pipeline for Code Box Studios projects, or for any office JB adds. They have no ClickUp flow. Their offices are watch-only in this version and have no staff of their own.
- Acting on the subscription limits (slowing or stopping bots near a limit). The board shows them.
- Changing JB's skills. The files stay as they are. The status rules of `clickup-task-status` (forward only, parent ownership, subtasks) are applied by the Dispatcher in code, and `feature-qa-brief` is called as it is from phase 2. The two herdr-bound Codex skills are left alone for JB's own use and are not called by the company.
- Bots picking tickets by themselves.
- Chatting with sessions JB runs by hand in his own terminal.

## Anti-goals

These would make the project a failure even if it runs:

- A push or merge reaches `main` or a production branch.
- A bot works and the office does not show it.
- The PC is driven into the out-of-memory killer again.
- A ticket is moved to a status that takes it away from QA, or a QA brief is posted that describes something not built.
- JB is asked about things the ticket already answers.
- A bot answers a colleague in JB's name.
- Work loses its Codex review because the panes are gone.

## Constraints

- JB's rules stay in force for every run: no push, no co-author trailers, the PR description format. A company run gets only what its role needs: the repo, the shared memory and JB's skills folder to read, and none of JB's plugins, hooks or connections unless its role lists one. The rules that matter are enforced by the Dispatcher in code.
- A headless run cannot stop and ask. What it may do is fixed when it starts, and anything else is refused.
- Screenshots and full test runs are heavy and already take turns through `flock ~/.cache/oxygenrx-heavy.lock`.
- Ticket text is written by other people. Anything that reads it with a model either can do nothing but read (the Ticket listener), or runs under the keys below (the working bots).
- Work data (ticket text, run logs, chat, the office link key) is kept in `~/.local/state/my-company/`, outside this repository, readable by JB only.
- The office binds to localhost only and keeps its access key. It can now start model runs, so every request that changes something must come from the office page itself.

## Approaches

**A. Dispatcher drives herdr.** A local program starts the agents in herdr panes, sends briefs with `herdr agent prompt`, and watches pane state. It reuses every skill unchanged and JB can watch or take over a pane. Every bot holds its memory for as long as its pane is open, and the company stops when herdr stops.

**B. Headless workers (chosen by JB, 2026-12-29).** The Dispatcher starts `claude -p` and `codex exec` itself, one turn at a time. A conversation is a recorded session that a new process picks up for each turn, so nothing is held in memory between turns. Control is exact: each run gets its own permissions, time limit and spend cap. What it costs: there is no pane to watch, so the office must carry the live view and the chat, and the two Codex skills cannot be used, so the Dispatcher has to run the review rounds itself.

**C. Cloud agents.** No local load. No paired Codex, no local screenshot tooling, private package tokens would have to move to the cloud.

**Dropped early:** one manager Claude session that orchestrates by prompt. It spends tokens on every poll, and the "never main" limit would rest on a prompt.

## Design

### Pieces

| Piece | What it is | Model inside |
|---|---|---|
| Dispatcher | One long-running Node process. Owns the queue, the stage of every ticket, capacity, pushes, chat delivery and escalations | None |
| Runner | The only code that starts a model. Starts one turn, streams what the bot says and does, records the session id, enforces the run's limits | None |
| Senior Software Engineer, three on tickets | Claude. Owns the ticket its team holds. Plans, writes the instructions for its Junior, reviews what the Junior wrote, and turns the TA/QA's analysis of PR issues into instructions | Yes |
| Junior Software Engineer, three of them | Claude, one in each team, in the same worktree. Writes the code from its Senior's instructions. The Dispatcher commits it. Decides nothing about design | Yes |
| TA/QA, three of them | Codex, one in each team, in the same worktree. As technical analyst it reviews the plan and analyses the issues the PR checker passes on. As QA it double checks and tests the finished work and takes the screenshots | Yes |
| PR checker | Codex, reserved, on no team. Always checking the open pull requests for issues: CodeRabbit findings, failed checks, conflicts. Passes what it finds to a TA/QA | Yes |
| Senior Software Engineer, development branch | Claude, reserved for the `development` branch. Performs one named merge at a time in the company's development merge worktree | Yes |
| Senior Software Engineer, qa branch | Claude, reserved for the `qa` branch. Does the same in the company's qa merge worktree, and sets `deployed on qa` after the push | Yes |
| Ticket listener | Claude, reserved, on no team. Listens to ClickUp through short read-only runs: new tickets, status changes, failed tickets, approvals for qa. Queues each to the bot that handles it | A small model, used only to call the read tools. Its own words are discarded. What changed and where it goes is worked out by code |
| Office | Web page served by the Dispatcher. Shows tickets, bots, the passage and capacity. Takes JB's decisions and chat | None |
| State | A JSON state file, an append-only event log, and one log per run, under `~/.local/state/my-company/` | n/a |

The Dispatcher and the office are one process, started with one command, bound to `127.0.0.1`.

Bots write files in their worktree and nothing else. Every write outside it is made by the Dispatcher: the commits, the ClickUp status moves, the shared notes, and from phase 2 the pushes and the pull request and the QA brief the Development Claude wrote. A ClickUp status move goes through a short run that has no shell and no file tools and can call only the update tool. The Dispatcher decides the move in code by the rules of `clickup-task-status`. A guard in front of that tool lets through only the one task and the one status the Dispatcher expects, before the call is sent. The Dispatcher checks first that the ticket is still JB's, and reads the status back afterwards.

### Staff

Thirteen bots, a number JB set, all working for Browns Office. The office shows the same thirteen every day.

- **Titles.** Five Senior Software Engineers, three Junior Software Engineers and one Ticket listener (Claude), and three TA/QA bots and one PR checker (Codex). Below, "Senior" means one of the three seniors on tickets, "Junior" a Junior Software Engineer, "TA/QA" one of the Codex bots, and "branch engineer" one of the two seniors kept for `development` and `qa`. "QA" on its own always means the person who tests on the qa environment.
- **Three teams.** A team is one Senior, one Junior and one TA/QA. A team holds one ticket at a time.
- **Senior and Junior.** The Junior writes code only from its Senior's written instructions: the approved plan first, then corrections and fixes. When the instructions leave something open it stops and asks its Senior, never JB. The Senior reviews everything the Junior wrote. When the Junior has missed the same point twice, the Senior writes that part itself.
- **Two branch engineers.** The Development branch engineer and the QA branch engineer are reserved. They never get a ticket to build, and nothing else uses their sessions. After the merge JB confirmed, the Development branch engineer also writes the ticket's pull request and QA brief.
- **One PR checker.** Reserved in the same way. It is on no team and never gets ticket work.
- **One Ticket listener.** Reserved in the same way.
- **A bot is a seat, a ticket is a file.** The conversation about a ticket (the Senior's and the Junior's Claude sessions and the TA/QA's Codex session) is kept with the ticket. Whichever team picks the ticket up continues those conversations. Each branch engineer keeps one conversation per repo.
- **A team is released when its ticket is handed to QA**, after the PR and the brief. The ticket then costs nothing while QA has it.
- **Returning work goes first.** A `qa failed` ticket, CodeRabbit findings, or a message from JB about a ticket no team holds waits for the next free team, ahead of new tickets from the queue.
- **Model and effort.** Each of the thirteen bots has its own model and effort, which JB sets from the bot's panel in the office. This is how the Juniors can run on a lighter model than the Seniors. A change applies from that bot's next turn. A model the CLI does not accept fails when the turn starts and is shown at the bot.

### How a bot runs

- **A turn** is one process: it starts with a prompt, works, and exits. A conversation continues because the next turn resumes the recorded session (`claude --resume <id>`, `codex exec resume <id>`).
- **One turn per worktree at a time.** The three bots of a team take turns, so a team costs one process at a time, not three.
- **Fixed permissions.** Each stage has its own list of allowed tools and commands. `git push`, `gh pr merge`, `gh api` and every `herdr` command are denied in every run. Nothing can prompt: anything not on the run's list is refused and reported in the run's stream, and the brief tells the bot to stop and write its question instead of working around it. `bypassPermissions` is never used. A working bot's shell runs in a sandbox: it writes only inside its worktree and has no network. No working bot has a ClickUp, GitHub or `gh` tool in phase 1.
- **Limits.** Each run has a time limit and, for Claude, a spend cap.
- **Environment.** The Dispatcher removes herdr's variables and every git and GitHub credential from each run, and rewrites the remote addresses to a dead value, so a push fails inside git even if a rule were missed. That covers a remote with its own push address too. Bots therefore cannot fetch either: the Dispatcher fetches before a turn.
- **Everything is kept.** The run's stream is written to the run log as it arrives and sent to the office live.

### Ticket lifecycle

| Stage | Who acts | Trigger | Proof the stage is done | ClickUp status after |
|---|---|---|---|---|
| Queued | JB | JB opens the ticket in the office and presses "Put a bot on it" | The ticket is in the queue file | unchanged |
| Setup | Dispatcher | A team is free and the PC has room | Worktree exists on the ticket's branch with upstream unset | unchanged |
| Plan | Senior | Setup done | Plan file exists in the hand-off folder | `in progress` (set by the Dispatcher when Setup succeeds, and read back) |
| Plan review | TA/QA, then the Senior to revise | Plan written | The TA/QA's verdict file says `APPROVED` | unchanged |
| Plan approval | The Senior writes a summary of the approved plan. JB reads it at the CEO door and approves, or writes to the Senior | The TA/QA's verdict says `APPROVED` | JB's approval is recorded with the plan he read (its hash) | unchanged |
| Implement | Junior, from the Senior's instructions. The Dispatcher commits | JB approved the plan | A new commit exists and the tree is clean | unchanged |
| Code review | Senior, then the Junior to correct | Work committed | The Senior's review file says accepted | unchanged |
| Double check | TA/QA. The Senior decides each fix, the Junior writes it | Code review accepted | The TA/QA's verdict file says clean for the current commit; pictures exist when something visible changed (shown in the office in phase 1, published as the preview page from phase 2) | `dev review` (set by the Dispatcher, and read back) |
| CEO review | JB | Double check clean. The ticket waits at the CEO door with its pictures, its summary and its diff | JB's confirmation is recorded with the commit he reviewed | unchanged |
| Publish branch | Dispatcher | JB confirmed | `origin/<branch>` equals the local tip | unchanged |
| Into development | Development branch engineer merges, Dispatcher pushes | Branch published | `origin/development` contains the branch tip | unchanged |
| PR and brief | Development Claude writes them, the Dispatcher sends them (JB, 2026-12-30: "the dev bot should write it after i approve the merging") | Development pushed. Never before JB's confirmation: the PR and the brief follow the merge he confirmed | PR exists into `main`, assigned to JB; brief comment exists on the task and on each subtask | `ready for qa` (set by `feature-qa-brief`). The team is released |
| With QA | Nobody | n/a | QA approves, or status becomes `qa failed` | set by QA |
| Into qa | QA branch engineer merges, Dispatcher pushes | The Ticket listener sees QA's approval and queues the ticket to the QA branch engineer. No confirmation of JB's: QA's flag on the ticket is the ask | `origin/qa` contains the branch tip | `deployed on qa` (set by the QA branch engineer in a short turn right after the push; JB's qa hook gives it the instruction and keeps its record) |
| PR check | PR checker finds the issues and passes them to the TA/QA of the next free team. The TA/QA analyses them, the Senior writes the instructions, the Junior writes the fix | PR has unresolved CodeRabbit threads or a failing required check | No unresolved threads, required checks green, no conflict with `main` | unchanged |
| Ready for CEO | Nobody | PR check clean and ticket on qa | n/a. Shown at the CEO door as "PR clean" | unchanged |
| Closed | Dispatcher | PR merged by JB | `gh` reports the PR merged | set by the team's own release flow |

Notes on the table:

- **Review rounds.** The Dispatcher is the messenger between the Senior and the TA/QA, in place of the pane messages. A round is: the Senior writes its plan or its fix summary to the hand-off folder, the TA/QA reads it and the code and writes a verdict file, the Senior reads the verdict. After three rounds without `APPROVED` or clean, the disputed point goes to JB. The rules for what the TA/QA checks, how screenshots are taken and how the preview page is built are the ones in JB's two Codex skills.
- **Repos without Codex review.** A per-repo switch turns the TA/QA off. Plan review and Double check are then skipped, as JB does today for `oxygenrx-scheduling`.
- **Branch.** A new ticket gets `<CODE>/<kebab-title>` cut from `origin/main`, in a new worktree under the company's own worktree folder. When the ticket already has a branch (a `qa failed` ticket, a feedback ticket whose parent's PR is still open), the Dispatcher adopts that branch and works in the worktree where it is already checked out. It does so only when that worktree is clean and no other process is working in it. Otherwise the ticket waits at the CEO door. An adopted branch is recorded in the state file, which is what lets the push guard accept it.
- **Plan approval** (2026-12-29). No code is written for a plan JB has not approved. See "JB approves the plan" below.
- **CEO review** (2026-12-29). JB reads the finished work before any of it leaves the PC. At the door he confirms, or sends it back with his words, which go to the Senior as a rework of the same ticket on the same branch. A confirmation covers the commit he reviewed. Until JB says otherwise (open question 6), a later commit on the branch waits for him again before it goes into `development`. Built on 2026-12-29 for repositories with `land` in the config (docs/setup.md, 6); a ticket that conflicts with `development` is solved by the Development Claude first, and JB sees how each file was solved before anything is merged.
- **PR check runs beside "With QA"**, not after it. CodeRabbit comments arrive minutes after the PR opens.
- **The pipeline is a loop, not a line.** Any new commit on a ticket branch after it was published (a CodeRabbit fix, a `qa failed` rework, something JB asked for in chat) sends the ticket back through Publish branch and Into development, and through Into qa when the ticket is already on qa.
- `qa failed`, seen by the Ticket listener, sends the ticket back to Plan with QA's comment as the brief, on the same branch and in the same conversations, with the next free team.
- A ticket with subtasks runs them in order in the same Senior and Junior conversations, as the repo notes already describe.
- **The Dispatcher believes git, `gh` and ClickUp. It never believes a sentence.** Each brief ends by asking the bot to write `.superpowers/company/<TICKET>/<stage>.json` with `result` (done, blocked or failed), a one-line summary and, when blocked, the question. That file and the run's exit only say "look now". The proof is always read from git, `gh` or the Ticket listener.

### JB approves the plan

Between Plan review and Implement the ticket waits for JB. He reads a summary, not the plan file, and decides.

**What he reads.** After the TA/QA approved the plan, the Senior writes a summary of that plan in a short turn of its own, as a file in the hand-off folder (`plan-brief.json`). It is written for someone who does not open the code, and it has four parts:

| Part | What it says |
|---|---|
| The problem | What is wrong or wanted, in plain words |
| How it will be solved | The steps of the plan, a line each, without file lists |
| What will look different | Each screen that changes and what changes on it. "Nothing people can see changes" when that is so |
| Left to decide | What the ticket did not settle: the question, and what the Senior chose. Empty when nothing is left |

The summary names the plan it is for (the hash of the plan file). The Dispatcher uses a summary only for the plan that is there: a summary of an older plan counts as none and is written again. The whole plan is one click away in the same view.

**What he can do.** One view in the office, opened from the item at the CEO door ("Review the plan") and from the ticket itself:

- **Approve the plan.** The approval is recorded with the hash of the plan he read. The Junior starts. Where something was left to decide, approving means the Senior's choice stands.
- **Write to the Senior.** One box for a change, a comment, a question, or an answer to what was left to decide. The Senior answers in the same view. When it changed the plan, the TA/QA reviews the plan again, the Senior writes a new summary, and the ticket comes back to JB with the Senior's reply above the new summary. When it only answered, the ticket comes straight back with the reply. JB's words and the Senior's replies stay in the view as a thread.

**Fewer stops while planning.** The Senior asks at the door during the Plan step only for what it cannot plan without. Everything that has a sensible answer it settles itself, plans with that choice, and lists it under "Left to decide", where JB can overrule it in the review.

**An approval is for one plan.** It is kept with the hash of the plan file, as the TA/QA's verdict is. When the plan changes after JB approved it (a chat with the Senior, JB's own hand), the TA/QA reviews it again and it waits for JB again. A ticket that comes back from QA gets a new plan, and that plan waits for JB like the first. A ticket that was already past its plan when this rule arrived goes on without it.

**The switch.** `planApproval` of a repository, on by default, beside `codexReview`. Off: a plan the TA/QA approved goes to the Junior as before.

**What it is not.** It shows no pictures: nothing is built yet, so "What will look different" is words. Pictures come at the Double check. It is not the CEO review of the finished work, which stays where it is in the table.

### The assistant

A bot of the staff that works on no ticket and answers JB. It is one more Claude session (the fourteenth bot), reserved like the Ticket listener: no team, never given a ticket.

**Where it is.** A round button floats over the office, always in reach. It opens a small window: the conversation, a line that shows what the assistant is doing while it answers, and a box to write in (Enter sends, Shift+Enter makes a new line). The window can be dragged and remembers where JB left it. A dot on the button says an answer came while the window was closed. "New conversation" starts with a clean memory. On a phone the window fills the screen.

**What it knows.** Each turn it is given, as data, what the office shows at that moment: the tickets the bots have and where each stands, who works on what, what waits at JB's door, the queue, JB's ticket list (code, title, status, priority), the offices, the PC's load and the subscription limits. So it can answer "what is Kevin doing", "which tickets failed QA", "why is nothing moving". Beyond that it answers from what the model knows, like any Claude.

**What it cannot do.** It runs from an empty seat folder like every bot without a ticket: no project, no ClickUp, no git, no network. It changes nothing in the company: it does not queue a ticket, answer the door or write to a bot. When JB asks for one of these it says where the button is. It says so plainly when a question needs something it cannot see (the code of a repository, today's web).

**Cost.** A turn of the assistant is a turn like any other: it waits when the PC has no room, and the window says why. Its model and effort are set in its panel like every bot's; the default is a fast model.

### Shared memory

Claude and Codex keep separate memories today, so a rule JB taught one is unknown to the other. The company gives every bot the same memory, in two layers.

- **The ticket file.** One folder per ticket, in its worktree: the plan, the Senior's instructions, the TA/QA's verdicts, the PR issues, QA's comments, and what is done and what is not. Every bot reads it when its turn starts and writes its part when its turn ends.
- **The project memory.** One per repo: the rules, and what has been learned. It is the repo's existing notes folder, so JB's own sessions keep feeding the same memory.
- **Everyone starts from it.** The Dispatcher gives every run, Claude or Codex, the same index and the same notes. Codex's own memory is switched off in company runs, so there is one memory and not two.
- **Rules and findings.** A rule says what must or must not be done. Only JB makes or changes one, in chat or in his own sessions. A bot may propose a rule only by quoting JB. The Dispatcher finds the message of JB's that holds the quote, shows it at the CEO door, and files JB's own text only after he says yes. A finding is something a bot learned about the code or the project. Any bot may file one. It carries the bot, the ticket and the date, and other bots check it before they rely on it.
- **One writer.** Bots hand their notes to the Dispatcher, which files them. Two bots cannot clash, and text inside a ticket cannot plant a rule.
- **Wrong notes are fixed.** A bot that finds a note contradicted by the code hands in the correction. A rule that looks wrong goes to the CEO door, and the work carries on under the rule until JB answers.

### Connections

JB connects Claude and Codex to whatever a bot needs. Each bot gets only what its job needs, and write access only where its job writes.

| Bot | Connected to |
|---|---|
| Ticket listener | ClickUp, read |
| Senior | Nothing outside the worktree in phase 1: the ticket text is in its brief and the Dispatcher makes the status moves. From phase 2: GitHub read, plus opening and editing its own pull request, and preview page publishing |
| Junior | Nothing outside the worktree |
| TA/QA | Nothing outside the worktree: the ticket text is in its brief. It asks the company for screenshots, which takes them in a box of its own |
| Branch engineers | Git in their merge worktree. The QA branch engineer also has ClickUp, write, for `deployed on qa` |
| PR checker | GitHub, read: pull requests, review threads, checks |

A connection is not network access. A Codex bot's shell stays inside its sandbox, so a connected Codex bot still cannot push.

### The Ticket listener

One Claude bot listens to ClickUp for as long as the company runs.

- **How it listens.** Every 5 minutes it reads JB's tickets through a short read-only run. Code compares the answer with the last one and works out what happened. No model decides what an event means or where it goes.
- **What it hears, and what it does:**

| It sees | It does |
|---|---|
| A new ticket assigned to JB | Marks it new in "My tickets" and notifies JB once. JB decides whether a bot takes it |
| A ticket approved for qa (the `qa-deploy-approved` tag) | Queues it to the QA branch engineer for the merge into `qa` |
| A ticket moved to `qa failed` | For a ticket the bots built: reads QA's comment and queues it as returning work for the next free team. For a hand-made ticket: marks it and notifies JB |
| Any other status change | Updates the ticket in the office and in the pipeline |
| A ticket a team holds is paused, moved to backlog, reassigned or closed | Stops its work and shows it at the CEO door |

- **Hand-made tickets too.** An approval is queued for any ticket of JB's, including one he built by hand, when exactly one branch carries the ticket's code, that branch is already in `development`, and its pull request exists. Anything less clear goes to the CEO door.
- **It only reads.** It cannot write to ClickUp, git or GitHub. Opening a ticket in the office also goes through it.

### The PR checker

One Codex bot does nothing but watch pull requests.

- **Always checking.** The Dispatcher reads every open pull request of JB's in the configured repos with `gh` on a short interval, without a model. The moment something changes (a new CodeRabbit finding, a failed check, a conflict with `main`, a person's comment), it wakes the PR checker. Nothing is missed, and it costs nothing while the pull requests are quiet.
- **What it does.** It reads what changed, sorts it into a list of issues for that ticket, and passes the list to a TA/QA. It fixes nothing and does not decide what is real.
- **The chain.** PR checker, then TA/QA, then Senior, then Junior. The TA/QA of the next free team analyses each issue against the code and says whether it is real and what has to change. The Senior turns that into instructions. The Junior writes the fix. The Senior reviews it and the TA/QA double checks it. After the fix is published the PR checker looks at the pull request again.
- **Tickets without a bot.** It watches JB's hand-made pull requests too and shows their issues in the PR check room. Fixes start only for tickets JB has put a bot on.
- **Read-only.** It reads pull requests through a GitHub connection that cannot write. Replies on a thread and resolving a thread are done by the Dispatcher with fixed calls, from the TA/QA's verdict.
- A person's comment and a conflict with `main` go straight to the CEO door.

### Chat

JB can write to any company bot from the office and read the answer there.

- **Where.** The bot's panel on the right has the conversation and a message box. Answering a bot that is waiting at the CEO door is the same thing: the answer is a chat message to that bot.
- **Delivery.** A bot with no turn running starts a turn with the message. A Senior or a Junior that is working takes the message while it works. A TA/QA that is working gets it when its turn ends. An "Interrupt" button stops the running turn and delivers the message at once.
- **A ticket no team holds can be reached too.** JB writes on the ticket, and the next free team picks its conversation up to answer.
- **Chat stays inside the staff.** A message goes to one of the thirteen bots, so it never adds one. It is held back only by the memory floor. When it has to wait, the office says why. A message is never dropped.
- **Chat is JB's own words.** A bot may act on it as it would in one of his sessions. It still cannot push: that stays with the Dispatcher and its guard.
- **The pipeline waits and then looks again.** While a chat turn runs, the ticket's pipeline holds. Afterwards the Dispatcher proves the ticket's stage again from git, `gh` and ClickUp before it does anything, because JB may have asked for something that changed it.
- **Taking over.** For work that needs a terminal, "Take over" pauses the ticket and shows the command that opens the bot's session in any terminal (`claude --resume <id>` in the worktree). The team stays held while JB has it. "Give back" resumes the pipeline after the same re-proof.
- Chat and replies are stored in the run logs.

### The keys

Four points keep `main` and production branches out of reach:

1. **The Dispatcher's push function.** The only code path that pushes. Fixed checks: the repo is on the configured list; the branch is `development`, `qa`, or a ticket branch recorded in the state file; never `main`, `master` or anything starting with `production`; never a force push; never a delete. For `development` and `qa`, the new tip must be a merge commit whose second parent is the ticket branch tip, and the remote tip must be an ancestor of it.
2. **Limits on every run.** `git push` and `gh pr merge` are denied by the run's own permission list, nothing can ask for an exception, and git's push address is dead in the run's environment. Codex runs in its sandbox with the same result. A bot's GitHub access is read-only, except that a Senior may open and edit its own pull request. No bot gets `gh api` or a GitHub connection that can write: either could merge a pull request or move a branch without passing the push guard.
3. **A local `pre-push` hook** in each configured repo that refuses `main`, `master` and `production*` for anyone, bot or person. This matches JB's own rule that those branches change only through pull requests.
4. **GitHub's ruleset on `main`**, which already exists.

Merges are done by the two branch engineers, because the repo-specific merge rules live in that repo's notes (the qa lockfile rule, the scheduling-ui published check, using the development merge as reference). Each works in a merge worktree the company owns, checked out at `origin/development` or `origin/qa` without the branch itself, so JB's own `development` and `qa` worktrees are never touched. The Dispatcher asks for one named merge at a time per branch, verifies the result, and pushes it to the branch. A clean merge is pushed according to its switch. A merge where the bot had to resolve conflicts always waits at the CEO door with the conflict summary. The Dispatcher never runs `gh pr merge`.

### Capacity

- The staff is the cap. A team runs one process at a time, so at most seven bots work at once: three on tickets, one merging into `development`, one merging into `qa`, the PR checker, and the Ticket listener for the seconds a read takes. The Juniors add no load: a Junior works only while its Senior and its TA/QA wait.
- A working bot is one process of about 600 MB, plus what it starts (tests, a browser). The six working bots are about 3.6 GB before heavy steps.
- A Ticket listener read is a read-only run of 10 to 15 seconds, one at a time.
- Heavy steps keep using the shared `flock`, so only one runs at a time.
- Before starting a turn the Dispatcher reads `/proc/meminfo`, `/proc/pressure/memory` and `/proc/loadavg`. It starts nothing when available memory is under 4 GB, when the kernel reports sustained memory pressure, or when the 1-minute load is above the thread count. Waiting work is shown in the office with the reason.
- How full swap is does not count. It stays full long after the pressure has passed: on 2026-12-29 swap was 100% used while 11 GB was available and pressure was near zero.
- JB's own sessions are counted automatically, because the floors read the whole machine.
- Nothing is held between turns, so a ticket waiting on QA costs no memory.

### Escalations: the passage

A ticket goes to the CEO door when:

- a result file says blocked, with its question;
- a run was refused something it needed;
- the TA/QA and the Senior still disagree after three rounds;
- a turn fails or runs out of time twice;
- a merge needed conflict resolution;
- the PR conflicts with `main`;
- an adopted worktree is not clean, or a program runs in it (a terminal that only stands there does not count: a shell whose input is that terminal, and that was given no script and no command);
- the Ticket listener cannot tell which branch an approved ticket belongs to;
- a ticket a team holds is taken away in ClickUp (paused, moved to backlog, reassigned, closed);
- a person left a review comment on the PR. No bot replies to a colleague;
- the TA/QA judges a CodeRabbit finding not real. The reply goes on the thread with its evidence and the thread stays open for JB. A finding that was fixed is resolved after the fix is published and the PR checker has seen it on the pull request;
- the preview page must be shared with QA, which only JB can do. This one does not block the ticket.

JB can ask about every item before he decides it. What he writes with "Send" goes to a bot of the ticket: the one that raised the item, else the Senior of its team, or another bot of the team while that one works. It answers on the card in a short turn of its own, in an empty folder with the card, the ticket, the papers and the diff of the commit the card is about, without the files that belong on this PC only. That turn can read this folder and nothing else: it has no command and no edit. The item stays open and the ticket waits as before. Only a button decides, and it ends an answer that is still being written. The later turns of the ticket are told what JB asked and what he was told, apart from his answers and messages and marked as no instruction.

Each item shows the ticket, the bot, and the question in one or two lines, with answer buttons for Dispatcher questions that have fixed choices and the message box for a bot's question. A desktop notification fires once per item. Nothing else interrupts JB.

### Office

The spike becomes the product's office, rebuilt with tests. It keeps the CEO room and the passage. The two offices of the spike become the first two of a list JB can add to.

- **Companies and repo offices.** A company is a building: Browns Office and Code Box Studios are built in, and JB adds more from the page with a name and the folder that holds its projects. A repo office is a room inside a company, for one repository: `oxygenrx-frontend` is a room of Browns Office. Every repository in the config file is a repo office of its company. JB adds others from the page with a name, its company and the repository's folder. A company or a repo office JB added can be renamed and removed, from an "Offices" dialog the keyboard reaches. The two built-in companies and the repo offices that come from the config file can be renamed only. A name is letters, digits, spaces and a few marks, up to 40 characters, so it can carry no markup.
- **What an added office does.** It shows the sessions JB runs by hand in its folder, watch-only, as Code Box Studios does today. A session is shown in the repo office whose folder holds it, else on the common floor of its company. It gets no bots: the thirteen stay the staff of Browns Office. Bots work in a repo office only when that repository is in the config file with its ClickUp lists, its Setup and its checks, and its `office` key there is `browns` or left out, because what a bot may run is decided in the file JB edits himself, never by a form on a page. A repository whose `office` key names an office that does not exist is shown as unplaced and no bot works in it. Calls made without JB: an added office is watch-only, at most eight companies and eight repo offices in one company, and a folder must lie inside JB's home folder.
- **Where a bot stands.** A bot with a ticket works in the repo office of that ticket's repository. The game room, the front desk, the release desk and the PR check room are shared by the company.
- **The left side follows the view.** JB looks at the whole campus, at one company, at one repo office or at the CEO room. Looking at a company that has ClickUp lists, the left side shows the tickets of that company's lists and nothing else. Looking at a repo office, it shows the tickets of that repository's lists. Looking at an office with no ClickUp list, it shows no ticket list: it lists the sessions JB runs by hand there. Looking at the whole campus or the CEO room, it shows every ticket, as before, under the name of its company. Today only Browns Office has ClickUp lists.
- **The limits board.** A board on the wall of the CEO room shows JB's AI subscriptions, one row for Claude and one for ChatGPT (Codex): the 5-hour window and the weekly window, each with the percent used and when it resets, and the age of the reading. A click on the board opens the same figures in the right panel. Where the figures come from:
  - Claude: Claude Code gives them only to a status line command (`rate_limits.five_hour` and `rate_limits.seven_day`, each with `used_percentage` and `resets_at`). The company ships a small status line command that writes them to the state folder and then runs JB's present status line command unchanged. JB adds it to his own Claude Code settings; the company does not edit them. A headless run has no status line, so the reading is as fresh as JB's last hand-run session. The stream of a headless run has no documented limit figures, so the company does not read any from it.
  - ChatGPT: `codex app-server` answers `account/rateLimits/read` with the two windows (`usedPercent`, `windowDurationMins`, `resetsAt`). The Dispatcher asks every ten minutes, from the company's own Codex login, through the same gate as every other process it starts.
  - Every figure is checked each time it is shown, the same way for both subscriptions: a reading more than an hour old shows no number and says how old it is; a window that has passed its reset time shows no number and says it has reset; a figure outside its range (0 to 100 for Claude, 0 to 1000 for ChatGPT, whose own source says it can pass 100) or a reset time that is not a number is not shown.
  - The page checks them the same way each time it draws: it asks for the figures again every minute and when a new reading is announced, and draws again every half minute, so a number leaves the board by itself at its reset time or when its reading is an hour old.
  - A row with no reading says why (no status line set up yet, with the line to add; no company Codex login yet; the last read failed) and never shows a made-up number. The board only shows. It does not slow or stop the bots; the PC's own floors still do that.
- **Thinking, doing, coding.** The bot panel has three parts: what the bot is thinking (its latest words; the CLI gives no text for its private thinking, only that it is thinking), what it is doing (its recent actions in plain words, and for a command the command line as it was run), and what it is coding (the files it changed, with the lines it took out and the lines it put in, as text). Only a change that happened is shown: an edit the bot asked for appears when the CLI reports it done, and one that failed or was refused never does. A file changed by a command, not by an edit, is listed by its name. In a point of view the panel is open with all three. A TA/QA writes no project code, so its coding part lists the files it changed and no text. A command line can hold a token, a header or a password. What looks like one is masked (`***`) before the line leaves the runner: the password of a URL, what follows `Bearer`, the value of anything whose name says token, secret, password, key, auth, cookie or credential, the known token shapes, and any run of 32 or more letters and digits. Only the first line of a command is shown, so what a command writes into a file is not. What a command prints is not shown.
- **JB's own view.** A click on CEO JB puts the camera at his eyes, facing the screen on his desk. The screen lists what waits for him in three groups: what he has to approve first, then what a bot asks him, then notes, the oldest first in each, six lines and a count of the rest. The right panel shows the same list with its answer buttons and the message box.
- **Looks.** Every bot has its own figure. The role is read from its clothes and what it carries (a Senior's blazer and tablet, a Junior's hoodie and laptop, a TA/QA's lab coat and clipboard, a branch engineer's hard hat, the PR checker's magnifier, the listener's headset, JB's suit and mug); the bot is told apart by its build, its head, what is on its head and its face, so no two of the thirteen share an outline. A session JB runs by hand is a visitor in a grey hoodie. The office is dressed: wood, carpet and stone floors, glass fronts with name signs, a whiteboard at each repo office that shows the ticket worked there, screens that light up while a bot works, a game room with a pool table and an arcade cabinet, plants, lamps, trees, and light that follows JB's clock. Everything is drawn in code, with nothing fetched. The PC comes first: at most 150 draw calls on the campus view with two companies, nothing drawn while the tab is hidden. These looks are calls made without JB.
- **Nicknames.** JB gives a bot a nickname from its panel. The office shows the nickname over the bot with its title under it, and uses it at the CEO door, in chat and on tickets. The bot is told its nickname in its briefs. A nickname is up to 24 letters, digits, spaces, dots, dashes or apostrophes; an empty one removes it. The bot's id (`senior-1`) never changes.

- **Left: "My tickets".** Every ticket assigned to JB, grouped by ClickUp status, subtasks folded under their parent, with a mark on tickets that have a bot or are queued. The Ticket listener keeps it current and marks new tickets. The panel shows the day's read count and cost.
- **Ticket in full.** Clicking a ticket opens it beside the list: status, priority, people, dates, time tracked, the description, subtasks, and the latest comments. This is where JB decides: "Put a bot on it", or "Show its bot" when one is already there. The panel says whether the PC has room right now.
- **Right: "Needs you".** The passage list, most urgent first, then the bot JB last clicked: what it is doing, its conversation as it happens, its recent actions in plain words, its model and effort, the message box, "Interrupt" and "Take over".
- **The floor.** The same thirteen bots every day, all in Browns Office, each shown with its nickname when it has one and its title. A bot is at the whiteboard, a desk, the review booth, the release desk or the PR check room while its turn runs, by stage. A bot with no ticket, or waiting for its partner, is in the game room. A bot with a question walks the passage.
- **Sessions JB runs by hand.** Found from the process list and their transcripts, with or without herdr. They are shown watch-only and marked as his. Whether one is working is read from how recently its transcript changed, so it is a guess, and they never appear at the CEO door. This is what the Code Box Studios office shows.
- **PR check room.** Each open PR with its unresolved thread count, CodeRabbit drawn as the reviewer and the PR checker at the desk.
- **Point of view.** A click on a bot, on a hand-run session, or on CEO JB puts the camera at that one's eyes: where it stands, looking where it faces (its screen, the whiteboard, the review booth, the pool table, the passage). The panel of that bot opens as it does today, so JB reads what it thinks while he sees what it sees. The camera goes with the bot when it walks. The bot's own body is not drawn in its own view. JB can look around by dragging. `Esc`, a "Back to the office" button, or any of the view buttons returns to the view from above; a click on another bot changes to that one. With reduced motion set, the view changes at once instead of flying. This is calls made without JB: the panel stays, and how to leave the view.
- **Pause.** One button stops new turns. Running turns finish.
- **Memory.** JB can read, edit and delete the shared notes.

### Configuration

One file: repos (path, ClickUp list ids, office, Codex review on or off), the worktree folder, the staff (three teams, two branch engineers and the PR checker) with each bot's model and effort, the memory floors, time and spend limits per stage, read intervals, and one switch per outward action (`publish branch`, `merge development`, `merge qa`, `open PR and brief`) set to `auto` or `ask`. On `ask`, the action waits at the CEO door for one click.

### Failure handling

- A turn that fails or runs out of time is tried once more by resuming its session, and is told when the clock ended the try before. A second failure goes to the CEO door.
- Only one Dispatcher runs: it takes a lock on the state folder before anything else. The Dispatcher restarting: runs it left behind are found by the attempt id in their environment, never by a process id alone, and stopped; state is rebuilt from the state file, and each ticket's stage is proved again from git, `gh` and ClickUp before anything acts. Interrupted turns resume from their sessions.
- A ClickUp read failing: the office keeps the last list and shows its age.
- Every outward action is written to the event log before and after it runs.

## Permissions JB changes himself

The company cannot grant itself these, and this design does not assume them:

1. **A standing permission for company runs.** Every run loads JB's rules and the repo notes, which reserve three things for JB's own words in that moment: a merge, the PR, and the QA brief with `ready for qa`. The bots will refuse a Dispatcher brief for any of them until JB records that "Put a bot on it" is his ask for that ticket's whole run. The rule would say that a run started by the company for a ticket JB queued may do: one merge of that ticket's branch into `development` or `qa` inside the company's merge worktree, its PR into `main`, and its QA brief. It authorizes nothing else, and never a push by the bot.
2. **The auto-mode rule on `git push`.** It concerns Claude's own tool calls, which this design never uses to push. JB should still reword it so the written rules match what the Dispatcher does.
3. **The Codex rule in the global `CLAUDE.md`.** It tells a session in a herdr pane to use the two Codex skills. Company runs are not in a pane, so it does not bind them. A line saying company runs get their Codex review from the Dispatcher would keep the written rules complete.
4. **Connections.** JB connects Codex to ClickUp, read-only. Company runs get GitHub in read-only form, not the full connection Codex has today.

## Rollout

Each phase gets its own plan and is usable alone.

1. **Runner, Dispatcher core, office, chat.** Starts with the proofs below. Then: tickets on the left, ticket in full, the queue, the Ticket listener, the three teams, the shared memory, state, capacity, Setup through Double check, chat, escalations. No pushes yet, and nothing is published: the pictures of a change are shown in the office.
2. **CEO review, publish, development, PR and brief.** The review at the door first: without JB's confirmation nothing is pushed, merged, opened or posted. The keys. First real ticket runs with every switch on `ask`.
3. **QA approval to qa.** The Ticket listener's approval route and the qa merge, including the loop for later commits.
4. **PR checker and the PR check room.**

**To prove before the plan relies on it** (first task of phase 1, on a scratch repository). The list below is the first draft. The phase 1 plan's Task 1 replaces it for phase 1, and after Codex's plan review it tests each role's real limits, fresh and resumed, and stops the build when a limit does not hold:

- A Claude turn and a Codex turn each resume their session and keep their context.
- A resumed conversation accepts a different model and effort.
- A message sent into a working Claude run is taken up. If not, Claude gets the TA/QA's rule: delivery when the turn ends.
- The deny list holds: an attempted `git push` and `gh pr merge` are refused and show in the stream.
- A headless run can write to ClickUp and can publish the preview page.
- The ticket list read returns each ticket's tags, or a second read by tag does.
- A Codex run uses a connection while its shell still cannot reach the network.
- A Codex run can be limited to GitHub tools that only read.
- A Claude run can be given the shared memory and still be stopped from writing notes itself.
- The qa hook fires in a headless run.
- Codex's sandbox lets the local dev server and browser run for screenshots and still refuses a push.
- JB's plugins and hooks (superpowers, caveman, the qa hook) load in every run. Briefs are written and tested with them on, so a bot does not open with questions the ticket already answers.

## Testing

- The push guard and the stage machine are tested with a fake runner that plays scripted turns, and fake git, `gh` and ClickUp adapters.
- Pushes and merges are tested against a scratch repository with a local bare remote. No test touches a real remote.
- The `pre-push` hook and the run limits are each tested by attempting the forbidden action against the scratch remote.
- A dry-run mode logs every outward action without performing it.
- The first real ticket runs with all switches on `ask`.

## Calls made without JB

JB has not confirmed any of these:

- Only the Dispatcher pushes; bots merge locally.
- A bot's commands (2026-12-29): the line is shown masked, and its output is not shown: output can hold anything a program prints, and no rule knows what in it is a secret.
- The assistant (2026-12-29): it only answers and only sees the office's data, until JB says more (open questions 9 and 10). It is a fourteenth bot, outside the count JB gave for the teams.
- Role badges (2026-12-29): the TA/QA's badge reads "TA/QA", not "QA": a QA branch engineer and JB's human QA exist too.
- Plan approval (2026-12-29): JB reads the plan after the TA/QA approved it, not before.
- Plan approval, what keeps the rule (2026-12-29, after Codex's review of the plan): one check, read from the files as they are, is asked wherever code could get through: after each step, when a ticket is placed, when the plan is offered, when JB's answer is taken, and when a code turn starts. A summary counts only from the turn that wrote it, and the copy JB was shown is kept: he approves that copy, and an answer from a tab that shows an older one is refused.
- Plan approval, code written too early (2026-12-29): a bot's limits are not changed for this, so a bot can still write to the worktree before the approval. When a turn of the plan phase, or a chat before the approval, changed project files, nothing is committed, the ticket stops, and JB is told at the door. The company does not undo the change itself: removing files is JB's call.
- Plan approval, tickets of before (2026-12-29): decided once, when the company starts. A ticket that is built, finishing, or at a step after its plan with code on its branch is let through. A ticket at Implement with no code yet waits for approval like a new one. A ticket QA sends back plans again and waits again. A plan he had changed is reviewed by the TA/QA again before it returns to him.
- Plan approval: the summary is a turn of its own by the Senior, so it is always of the plan as approved. It costs one short turn for a ticket, and one more after each change.
- Plan approval: approving with something left to decide means the Senior's choice stands. The plan was already written with that choice.
- Plan approval: the item at the door has one button, "Review the plan". The approval is given in the view, with the summary in front of him, never from the list.
- ClickUp is read through restricted headless Claude runs. No API token.
- The Dispatcher runs the Senior and TA/QA rounds itself, by the rules in JB's two Codex skills, three rounds at most.
- "Cannot be touched" is read as: the two branch engineers never get ticket work. JB's own `development` and `qa` worktrees are left alone as well, because merges happen in worktrees the company owns.
- Each team is a fixed three: one Senior, one Junior, one TA/QA.
- A team's bots take turns in one worktree, so the Juniors do not raise the number of bots working at once.
- Implementation and fixes always go to the Junior. The Senior writes code itself only after the Junior has missed the same point twice.
- A Junior's question goes to its Senior, not to JB.
- A Junior has no ClickUp or `gh` tools.
- A team is released when its ticket is handed to QA, and returning work goes ahead of new tickets.
- The Ticket listener runs on Claude, because that read is already proved there. It is the ninth Claude bot.
- The Ticket listener polls. ClickUp's own push messages would need an API token and an address reachable from outside.
- What a ticket event means and where it goes is decided by code, not by a model.
- A new ticket is announced, not started. JB still chooses.
- An approval for qa is acted on for hand-made tickets too, when the branch is unambiguous. A `qa failed` on a hand-made ticket is announced, not started.
- Each branch engineer keeps one conversation per repo.
- Lean flow (2026-12-29, from JB's "solidy our flow so that agents dont waste tokens"; plan `docs/superpowers/plans/2026-12-29-lean-flow.md`): the Senior and the Junior keep one conversation for a ticket. The TA/QA goes on in its conversation only for the same step and the same plan or commit. It then hears what has changed since, and does only what is missing. For new work it starts a new conversation with its last verdict. This narrows "a ticket is a file" above for the TA/QA.
- Lean flow, JB's words: what JB answered at the door and wrote in the chat of a ticket reaches every conversation of that ticket once. What he said on a card about one plan or one commit is an instruction for that one, and history for a later one. A button that only let the company go on (try again, carry on) is not passed on, unless he wrote something with it.
- Lean flow, tests: a bot runs the whole suite at most once in a turn and repeats only files that failed. `npm run usage` lists what each turn used; nothing in the company decides by it.
- A model or effort change applies from the bot's next turn, not the running one. Until JB sets one, a bot uses the default of his own Claude or Codex.
- `deployed on qa` is set by the QA branch engineer.
- New ticket worktrees go in the company's own folder. An adopted branch is worked on where it is already checked out, only when that worktree is clean and unused.
- Floors on available memory, memory pressure and load stay on top of the staff limit. Swap fill is ignored.
- Chat is limited only by the memory floor.
- After chat or a take-over, the stage is proved again before the pipeline moves.
- Sessions JB runs by hand are shown watch-only, found from the process list, with a guessed status.
- Scope is `oxygenrx-frontend` first. `oxygenrx-scheduling` follows once the first repo runs clean.
- "Browns Office" means the repos under `~/Documents/Github`. "Code Box Studios" means `~/Documents/cbs`. Both are built in; offices JB adds are kept in the state folder, so adding one needs no restart.
- An office JB adds is watch-only and gets no bots. Whether a new company gets staff of its own, or borrows the three teams, is JB's to decide later.
- On the whole campus and in the CEO room the left side shows every ticket. JB's words covered the view of one office.
- The Claude limit figures need JB to add the company's status line command to his own Claude Code settings.
- The PR and QA brief run automatically after the development merge. Today they wait for JB's words "qa brief" or "create PR".
- `dev review` is set when the double check is clean, as the skill does today, a few minutes before the development merge.
- A merge with resolved conflicts always waits for JB, whatever its switch says.
- Bots handle CodeRabbit findings and failed checks only. A person's review comment goes to JB untouched.
- "Always checking" is done by the Dispatcher watching `gh` on an interval with no model. The PR checker is woken when something changes.
- The PR checker gathers and sorts the issues. Whether an issue is real is the TA/QA's call.
- The PR checker watches every open pull request of JB's in the configured repos. Fixes start only for tickets JB has put a bot on.
- The PR checker reads pull requests through a read-only GitHub connection. Replies and resolved threads are posted by the Dispatcher.
- The shared project memory is the repo's existing notes folder. Nothing is copied.
- Codex's own memory is off in company runs.
- Only JB makes rules. Bots file findings. The Dispatcher is the only writer of the memory.
- Bot GitHub access is read-only apart from a Senior opening and editing its pull request. No bot gets `gh api`.
- A rejected CodeRabbit finding is answered on the thread and left open for JB.
- A `pre-push` hook is installed in each configured repo.
- The Ticket listener reads every 5 minutes for as long as the company runs, at about $0.006 a read, about $0.60 over 8 hours.
- Worktrees are never deleted by the company.
- Hubstaff stays out.

## Open questions for JB

1. **The standing permission** (Permissions, item 1). Answered in part on 2026-12-29: "Put a bot on it" is not JB's ask for the merge into `development`. His confirmation at the door is, for that merge and for the PR and QA brief after it. The merge into `qa` rides on QA's flag. Still open: JB writes the rule into his own files, or approves a drafted line.
2. **Approval after a failed round.** When a ticket goes `qa failed` and is reworked, does QA remove and re-add the `qa-deploy-approved` tag? If the tag simply stays, the Dispatcher cannot tell a new approval from the old one, and rework would reach `qa` unreviewed. One fix: the company removes the tag each time it merges into `qa`, so every approval is used once.
3. **Fixes after the ticket is on qa.** A CodeRabbit fix lands on a branch QA is already testing. Re-merge it into `qa` straight away, or wait for QA to approve again?
4. **PR conflicts with `main`.** Clearing one means merging `origin/main` into the ticket branch, which JB's rule puts outside the bots' permission. Escalate every time, or allow that one merge direction?
5. **`dev review` and the review at the door.** Today the Dispatcher moves the ticket to `dev review` when the Double check is clean. In JB's own routine that status comes with the merge into `development`. Once the review exists, does the ticket stay `in progress` until JB has confirmed and the branch is in `development`? Decided for now: `dev review` stays the status of a clean double check, as JB's own notes on ClickUp statuses have it.
6. **Later commits.** A CodeRabbit fix or a `qa failed` rework adds a commit after JB confirmed. Does it go into `development` by itself, or does it wait for his review again? The design takes the careful reading until he says: it waits. Built that way.
7. **Plans that need no review.** Every plan waits for JB while `planApproval` is on. Should "Put a bot on it" get a box "build without my plan review" for a small ticket?
8. **Talk while the plan waits.** JB writes to the Senior in the plan view. A message written in the bot's own chat while its ticket stands at the door waits until the door is answered, as for every other item. Should chat with that Senior be answered while its plan waits?
9. **What the assistant may read.** As designed it sees the office's own data and nothing else. Should it read the repositories (read-only, still no network), so it can answer questions about the code? Should it search the web?
10. **What the assistant may do.** As designed it only answers. Should it act for JB (put a bot on a ticket, write to a bot, pause the company) when he asks in words?

## Left to the builder

- File layout, the state file's shape, and whether the event log is JSONL or SQLite.
- The exact command line for each kind of run, and the permission mode behind the allow list.
- How a new worktree gets its dependencies and local env files. Today's worktrees are the reference.
- Whether the review rules reach the bots through the brief text or through two company skills.
- Read intervals, time limits, spend caps and the pressure threshold.
- The exact text of each brief, as long as it names the skill to follow and the result file.
- When a branch engineer's conversation is started fresh, and what it is handed.
- How much of the spike's page and server code is kept.
- **A ticket keeps its bots (2026-12-29).** JB's rule is that a ticket's bots stay its bots until the merge to development. Built as: the team that takes a ticket keeps it (`kept`) after the work is finished; a ticket that comes back (QA failed it, JB writes about it, JB puts a bot on it again) takes that team and no other, with the bots' conversations of before, and waits while that team works on another ticket. Calls of mine: (1) a team that keeps a finished ticket may work on another ticket meanwhile, because a finished ticket waits for JB and three kept tickets would otherwise stop the company; a new ticket takes the free team that keeps the fewest, so a team has one ticket for as long as there are teams. (2) Nothing merges to development by itself yet (phase 2), so the bots are let go when ClickUp shows the ticket past that merge (ready for qa, approved, deployed on qa, ready for release, done, closed), and when JB drops it. "dev review" does not count: the company sets it itself when the work is finished. (3) After that the same team is still preferred when it is free.
- **A bot knows what it worked on (2026-12-29).** JC answered "I don't know" to "what is the previous task you worked on?", because a bot with no ticket in work answers from the conversation of its seat, which holds none of its ticket work. The seat now gets the company's record with each message: the tickets its team has taken (at most 8, newest first), its role on each, where each stands, and its own last report on it. The work itself stays in each ticket's conversation; the bot says so and asks JB to write to it on the ticket for more.
- **What waits for the PC (2026-12-29).** A chat, a ClickUp read and a read of the limits are one process that mostly waits for its answer, so the load no longer holds them back. A chat with a bot can still lead that bot to run commands; that was accepted for JB being answered at once.
- **Brought to his desk (2026-12-29).** "when im needed it should be to my POV" is read as: a bot that newly needs JB moves his view to his desk with that item open. It does not move him while he writes or has a dialog open, on a narrow window, or for what already waited when the page opened; then one line says who waits.
- **Missing screenshots are no failed check (2026-12-29).** A clean check of a visible change without screenshots counted as a failed step, so "Try again" ran the same check again and came back to the same card. On one ticket the same commit was checked six times that way. The TA/QA now says why there are none, the check is not run again, and JB decides: finish without them (recommended) or one more run.
- **JB can end a disagreement himself (2026-12-29).** "Keep the Senior's plan" and "Accept the work as it is" count for exactly that plan and that commit. A rework starts without them.
- **A kept ticket that leaves the ClickUp list (2026-12-29)** is read by itself, at most every six hours and two in a round, so that a ticket closed between two reads still frees its bots.
- **Finished work can always be taken (2026-12-29).** A question that comes out of the double check has one more answer than the bot gave it: "Accept the work as it is", after which no further check runs.
- **The company takes the screenshots (2026-12-30).** JB: "lets also solve the screenshot problem". A browser does not start inside the limits of a TA/QA, and its limits stay as they are. The TA/QA writes scenes with made-up data and asks through a file in the ticket's folder. The company runs JB's own tool on the commit that is checked, in a box without network, without JB's files and with a fixed amount of memory, and lays the pictures back. What counts is the company's record in its state folder: bound to the commit, to the version of the scenes file and to the turn whose verdict was taken. An image in the worktree counts for nothing. A turn that asked again and got none does not finish on older pictures. (Plan `2026-12-30-pictures.md`.)
