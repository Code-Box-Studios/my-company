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
