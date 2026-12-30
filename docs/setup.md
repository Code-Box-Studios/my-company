# What JB sets up himself

The company never edits JB's own settings, never copies a login, and never installs a system package. These are
the things only JB can do. Each one says what stops working without it.

## 1. The config file

`~/.config/my-company/config.json` says which repositories the bots work in, with each repository's ClickUp lists,
its Setup and its checks. A repository is a place the bots work only when its `office` key is `browns` or is left
out. Offices added from the office page are for watching only: nothing typed into a page can make a bot run
anything.

The model of a bot is picked from a list in its Settings tab. For Claude the list is the CLI's own names (`fable`,
`opus`, `sonnet`, `haiku`). For Codex it is the list the company's Codex login keeps; until that login exists, a
built-in list stands in. To offer other names, give the lists in the config file, and then only those are offered:

```json
"models": { "claude": ["opus", "sonnet", { "value": "claude-opus-5-6[1m]", "label": "Opus, 1M context" }], "codex": ["gpt-6.2-sol"] }
```

## 2. The company's own Codex login

The TA/QA bots and the limits board use a Codex login that belongs to the company, kept apart from JB's own
`~/.codex`. It is a second login, done once:

```sh
mkdir -p -m 700 ~/.local/state/my-company/codex-home
CODEX_HOME=~/.local/state/my-company/codex-home codex login
```

Without it: no TA/QA turn starts, proofs P2, P5, P6, P11 and P14 are not run, and the ChatGPT row of the limits
board says "no company Codex login yet".

## 3. The Claude row of the limits board

Claude Code gives the plan's two usage windows (5-hour and weekly) to one thing only: a status line command. So
the board can show them only if JB's own Claude Code runs the company's status line command. It keeps the figures
in `~/.local/state/my-company/limits/claude.json` and does nothing else.

Add one key to `~/.claude/settings.json`. With no status line today:

```json
"statusLine": { "type": "command", "command": "node /home/<you>/Documents/cbs/my-company/src/hooks/limits-statusline.mjs" }
```

It prints a line such as `5h 42% · week 17%`. To keep the status line that is there now, put its command after `--`;
it gets the same input and its output is shown unchanged:

```json
"statusLine": { "type": "command", "command": "node /home/<you>/Documents/cbs/my-company/src/hooks/limits-statusline.mjs -- sh -c '<the command that is there now>'" }
```

The limits panel in the office shows the exact line for this copy of the company while it has no reading.

What to know about these figures:

- They are there only for a subscription login, and only after a session's first answer.
- A reading is as fresh as JB's last Claude Code session. The board shows no number from a reading older than an
  hour, and no number for a window that has passed its reset time.
- The company's own bots run headless and have no status line, so they never refresh the reading.

Without it: the Claude row says "no reading yet" and shows the line to add.

## 4. socat, system-wide (optional)

The sandbox needs `socat`. The company uses its own signature-checked copy from the Fedora package under
`~/.local/state/my-company/tools/socat/` when the system has none. To use the system's instead:

```sh
sudo dnf install socat
```

## 5. The programs a repository's install runs

A bot works inside limits: its `PATH` is the folders named under `tools.path` in the config file, then
`/usr/local/bin`, `/usr/bin` and `/bin`, and it does not see your home folder. A program that lives in your home
folder, such as a `pnpm` installed by its own installer, is therefore not there for a bot until the config names it:

```json
"tools": {
  "path": ["~/.local/share/pnpm/bin"],
  "ro": [
    "~/.local/share/pnpm/bin",
    "~/.local/share/pnpm/global",
    "~/.local/share/pnpm/store/v11/links/@/pnpm"
  ]
}
```

- `tools.path`: the folder that holds the program.
- `tools.ro`: every folder the program needs to read, and nothing more. Bots read these folders and cannot write
  in them. Do not name your whole home folder, nor a folder that holds a login or a token.

`pnpm` is a small launcher that starts a file in another folder, which is itself a link into pnpm's store. To find
the folders for your own install:

```sh
tail -1 "$(command -v pnpm)"                          # the file the launcher starts
readlink -f "<that file>"                             # where it really is
```

Name the folder of each of the two. The store's `files` folder, which holds every package of every project, is not
needed and stays hidden.

The company reads the config file when it starts, so start it again after a change. Until the program can be found,
the office lists it under what is missing and holds the tickets of that repository; a ticket that had already failed
waits at your door with "Try again".

## 6. Merging a finished ticket into `development`

Without this nothing leaves the PC: a finished ticket stays built. To be asked about each finished ticket, and to
have it merged on your word, give the repository a `land` part in the config file:

```json
"land": { "url": "git@github.com:your-org/your-repo.git", "published": ["@your-org/a-package"] }
```

- `url`: the address of `origin`, written exactly as `git remote get-url origin` prints it. The company sends to this
  address only, and to nothing when the repository's own `origin` is another one.
- `published`: packages that must come from the registry. A ticket that takes one of them from a folder on this PC,
  or that changes any dependency, is never merged by the company. Every `package.json` of the repository counts, also
  one of a package in its workspace.
- `checks` (may be left out): commands that must pass on a merge whose conflicts a bot solved, before you are asked
  about it. Each has a `name` for the card and `run`, the program and its arguments as a list. They run in a folder of
  the company's own that holds exactly the merged files, with the packages of `development`. The argument `{files}`
  becomes the files that were in conflict, one argument for each. No shell reads the command.

  ```json
  "checks": [
    { "name": "Types", "run": ["node_modules/.bin/tsc", "-b"] },
    { "name": "Tests", "run": ["node_modules/.bin/vitest", "related", "--run", "{files}"] }
  ]
  ```

A finished ticket then waits in "Needs you" with its screenshots, its files and what the check said. "Merge into
development" sends its branch and one merge commit, and nothing else. It is used once, for the commit you saw.

A ticket that conflicts with `development` goes to the Development Claude first. It solves the files in a folder of
the company's own, without network and without git. The company reads the result back, looks through it, and runs the
`checks` on exactly the files that would be sent. Then you are asked, and the card says how each file was solved:

- "Merge into development" merges what you were shown. It is recommended only when every check passed. Without
  `checks` nothing is run on the solved files, and nothing is recommended.
- "Solve it differently" sends your words to the Development Claude. "Send it back" sends them to the ticket's bots.
- "I merge it myself" ends the solving.

Some conflicts stay with you, and the card says why: a file that was renamed or deleted on one side, a link, a
picture, and the files that say which packages are installed. So does one that the bot could not solve in three tries.

Solving makes two folders with the packages in them. On a btrfs disk that needs about 200 MB of the room for small
files, which `df` does not show, and up to 340 MB when the packages of `development` were not installed yet. When there is less, the Development Claude does
not begin: a card says "Your disk is full" with the command to run, and it starts by itself once there is room. This shows the room
(`Metadata`: `total` less `used`, less the `GlobalReserve`). The second command makes more of it out of the room that
deleted files left behind, so delete at least 10 GB first when the disk is full:

```sh
btrfs filesystem df /home
sudo btrfs balance start -dusage=75,limit=10 /home
```

A ticket is also held when its branch has a commit that came in from another branch, or a file that looks private
(`.env*`, `id_*`, keys). When there is a newer commit by the time of the merge, you are asked again about that one.

### And on to QA

With `pr` in `land` the company goes on after the merge, without a further question:

```json
"land": { "url": "git@github.com:your-org/your-repo.git", "pr": { "as": "your-github-name", "cc": [{ "name": "Their Name", "id": "12345678" }] } }
```

- `as`: the account the pull request is opened with. `gh auth login` must have signed it in on this PC. The company
  reads its token from `gh` for each call and keeps it nowhere.
- `cc` (may be left out): who a QA brief names at its end, with the name and the number of the ClickUp user.

The Senior of the ticket writes the pull request and the QA brief, in the conversation it built the ticket in. It
follows "Pull requests" in your `CLAUDE.md` and your skill `feature-qa-brief`. The company looks through the texts and
sends them itself: one pull request into `main`, assigned to you, with labels the repository has; one comment on the
ticket and on each of its subtasks that is yours; then `ready for qa` for the same tasks. A subtask of somebody else is
left alone, and the ticket in the office says so. The team is free after that.

What you did by hand counts: an open pull request is used, a brief of yours is not posted a second time, and a status
that is further on is never moved back. You are asked in "Needs you" when something is in the way: another commit on
the branch than the one you approved, a pull request that was closed or replaced by another one after the brief went out, a brief whose arrival nobody can confirm, texts
that were not right after three tries, or a task that came back to `dev review`.

GitHub opens a pull request for a branch and not for a commit. When somebody pushes to the ticket's branch in the
second between the company's look and the opening, the pull request shows that commit. The company sees it, posts and
moves nothing, and asks you.

A brief has no link to the screenshots yet: the page for them is not built.

Take `land` out of the config file to switch this off, or only `pr` to keep the merge. Nothing new is sent then. A merge that was on its way is still
looked up, so the ticket does not stay stuck.

The company uses the key your own `git fetch` uses, without asking for a passphrase. Your own `origin/development`
moves at your next fetch. Start the company again after a change of the config file.

## 7. When the PC goes off

Tickets, cards, answers and chats are in `~/.local/state/my-company/`, and the work is in git. Start the company again
with `npm start`: a bot that was at work goes on with its step in the same conversation. The company does not start by
itself when you log in.

- `state.json` is what the company knows. `state.json.bak` is a copy of it, at most a minute behind.
- When the PC went off in the middle of a save and `state.json` is damaged, the company goes on from the copy. A card
  says so, with the time of the copy: what you pressed after it has to be pressed again. The damaged file is kept as
  `state.damaged-….json`.
- A merge you approved before is then asked again, unless the commit is in `development` already: the copy cannot tell
  whether your approval was used. Before anything goes to GitHub the company writes it down and waits until the disk has
  it, so one approval never makes two merges.

## 8. A second repository

Each entry of `repos` in the config file is one repository the bots work in. Give each its own `path` and `worktreeDir`,
the `clickupLists` its tickets come from, and `about`, one line that says what is in it:

```json
"about": "the booking service, and in packages/ui the booking screens that the web app shows"
```

- Two repositories may take tickets of the same list. The ticket then shows an "Office" choice beside "Put a bot on it".
  "Bots decide" is what it starts with: the ticket begins where a branch of it already is, else in the first repository
  of the config file. Its Senior looks for the code before anything is written and sends the ticket to the right
  repository itself, once. After that it asks you. `about` is what it reads to know where to look.
- When you pick an office yourself, the ticket stays there. A Senior who finds that the code is elsewhere asks for a move:
  you get a card with "Move it to …" and "Keep it in …", and only that button moves it. The same card comes when ClickUp
  has the ticket on a list that the office does not take.
- A folder in which a program of yours runs (an editor, `claude`, a dev server) is not used until you close it. The card
  names the program. A terminal that only stands there does not count.
- "Set them aside" puts what nobody committed into git's stash. Your settings file (`.env.local`), the `node_modules`
  folders and the company's own papers never go into it, whatever a `.gitignore` says.
- You can move a ticket at any time: open it and press "Move to …". The bot that works on it stops, and the same bots
  begin in the other repository with your instructions, your answers and the plan they had. The branch they made stays
  on this PC.
- An office that you added on the page for the same folder becomes the office of this repository and keeps its name.

In a workspace, where packages have a `node_modules` of their own, name those folders in `setup`, and add each
package's `package.json` to `depFiles`:

```json
"setup": { "modules": ["packages/ui/node_modules"], "depFiles": ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", "packages/ui/package.json"] }
```

## 9. Screenshots of a finished change

A TA/QA has no browser that works inside its limits. So the company takes the screenshots itself, with the tool of your
`double-check-and-show` skill. Name its folder in the config file, for each repository with pages to look at:

```json
"pictures": { "tool": "~/.claude/skills/double-check-and-show" }
```

The box has no settings file of the app. When a page logs an error without one of its `VITE_` settings, every picture of
it would count as faulty. Give the app a made-up value then, never a real key:

```json
"pictures": { "tool": "~/.claude/skills/double-check-and-show", "env": { "VITE_BOT_API_URL": "http://localhost:9", "VITE_BOT_API_KEY": "made-up" } }
```

The TA/QA writes the scenes with made-up data and asks. The company then starts the app of exactly that commit in a
closed box: no network, none of your files, at most 6 GB of memory, and nothing is left on the disk but the pictures.
They are on the card of the finished ticket. A picture a bot drew or copied itself does not count.

It needs: `bubblewrap`, a systemd user session (every desktop login has one), the browser that Playwright keeps in
`~/.cache/ms-playwright`, Node.js as `/usr/bin/node`, and the packages of the commit in the company's own cache. It
installs nothing for a picture. When something is missing, or the PC has no room for it, the TA/QA says so and you are
asked whether the ticket finishes without screenshots. Up to 8 runs are taken in one check, a few minutes each.

A repository without a page that can be opened, such as a package of components, gets no `pictures`. Then the check
works as before. Start the company again after a change of the config file.
