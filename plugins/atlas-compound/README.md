# atlas-compound

The improvement loop for agent plugins. You notice that a skill did something wrong, you save that as feedback, an agent turns the feedback into a pull request, and an eval tells you whether the change made the plugin better. It works on any plugin you have a clone of the source of: an Atlas plugin, your team's, your own. Improvements go to that clone's own repository, so `improve` needs push rights to it.

## Skills

| Skill | What it does | Example request |
| --- | --- | --- |
| `setup` | Configures the loop: the checkouts of your plugin sources, this machine's tag, the data folder, the log switch. Changes only what you confirm | "Set up atlas-compound", "Turn the session log on" |
| `feedback` | Saves one observation about how an agent, a skill or a plugin behaved as a GitHub issue in that plugin's repository plus a private entry with the session's context | "Save this as feedback: the skill skipped the review step" |
| `improve` | Turns open feedback into a change: finds the file to fix, edits it on a branch and opens a pull request that closes the issue. Never merges | "Apply the pending feedback" |
| `status` | Lists what is open: entries by status, drafts that were never saved, issues without an entry on this machine | "What feedback is pending?" |
| `evals` | Designs, runs, scores and decides evals for any plugin: versions against each other in Claude Code, Codex, Grok and Antigravity, or one version with `claude plugin eval` | "Did this branch make the skill better?" |
| `analytics` | Answers questions over the session and tool-call log, the eval runs and the feedback entries with DuckDB | "Which skills did I never load this month?" |
| `memory-review` | Takes a read-only inventory of memory files and instruction files, proposes to keep, fix, promote, merge or delete each item, and applies only what you approve | "Review my memories" |

In Claude Code a skill is called as `/atlas-compound:<skill>`, for example `/atlas-compound:feedback`.

## Install

```bash
claude plugin install atlas-compound --marketplace alvarogar4/atlas
```

Inside a session, once the marketplace is added: `/plugin install atlas-compound@atlas-marketplace`. Then run `/atlas-compound:setup`.

In Antigravity, install the plugin from a clone of this repository, then switch it on:

```bash
agy plugin install /path/to/atlas/plugins/atlas-compound
agy plugin enable atlas-compound
```

The plugin carries its own Antigravity manifest, `.antigravity-plugin/plugin.json`, and hooks file, `hooks.json` at its root. Claude Code's hooks are in `hooks/claude-code.json`, which `.claude-plugin/plugin.json` names in its `hooks` field (Codex and Grok read that field too): Antigravity warns about a `hooks/hooks.json` it never loads, so there is none, and `agy plugin validate --strict` passes. `agy plugin import` also brings over a plugin that Claude Code installed, with its skills and hooks. Then ask the agent to set up atlas-compound. The `install` and `enable` commands are taken from Antigravity's documentation (checked 2026-12-05) and have not been tried here.

| Needs | For |
| --- | --- |
| [uv](https://docs.astral.sh/uv/) and Git | Every tool of the plugin. The tools and the log hook run on Python 3.13, which `uv python install 3.13` gets you; setup records its path |
| A clone of the plugin's source repository, and push rights to it | `feedback` needs the clone; `improve` pushes its branch there |
| The GitHub CLI, `gh`, logged in | `feedback`, `improve`, `status` |
| The [DuckDB](https://duckdb.org) command line (`brew install duckdb` on macOS) | `analytics` |
| The CLI of each agent you want to measure, signed in | A live run of `evals` |
| Rust's `cargo` (optional) | The native build of the log hook, about a tenth of Python's time on every tool call |

## What leaves your computer

Three things, and only when you run the skill that makes them, all to the GitHub repository of the plugin they are about: the issue that `feedback` creates through `gh`; the branch that `improve` pushes with git, whose commits carry the author and committer name and email your git configuration gives them, like any commit you push; and the pull request that `improve` then opens through `gh`. A push also runs the repository's own pre-push hook, as any push you make does, and a Git LFS hook can upload files of its own; the `feedback` skill's `reference/privacy.md` lists what the check does not cover. `setup`, `status`, `feedback` and `improve` also read from GitHub (your login, the repository's visibility, its issues and pull requests) and `improve` fetches the repository, before anything is written.

Nothing else is sent anywhere. The plugin has no telemetry and no upload, the log and the eval results stay on your disk, and `evals` runs `claude plugin eval` with `--no-publish`. An eval starts the agents you name (Claude Code, Codex, Grok, Antigravity), which talk to their own services as they do in any session, with OpenTelemetry export to any collector switched off (a run stops when a managed settings file turns it on; a device-management policy is not read; Antigravity runs on your own settings, and only the `OTEL_*` variables are kept from it), and `--judge` sends each task, its expected answer, both answers and excerpts of the tool calls to the judge models' providers (Anthropic and OpenAI), so it runs only on cases whose file says `private: false`. `memory-review` can promote an item into your notes, which the notes skill may commit and push to your own remote; it says so before you approve. When you ask `analytics` to pull another of your machines' files, it copies them to this one with `rsync`, over your own `ssh`.

The issue, the commits and the pull request carry nothing private. A tool checks every text exactly as it is sent (the issue; each commit's message, its headers, its file names and each file it adds or changes, read whole, merges and root commits included; the branch name; the pull request) and blocks on home folders, email addresses, tokens and credential fields, ids, addresses and the words of your own private list; a file it cannot read as text stops the push, and a push goes only to GitHub itself (an ssh alias that leads to another server is refused). A blocked item is reported by its place and its rule, never by its text. A repository can list in a committed `.compound/allow` the hosts and literal strings that are not private there (a documentation site, an example path such as `~/brain`): `push` lists every entry before your OK, applies only the entries the default branch already holds, and never lets a credential, a private word, a name or a home path with a user name through. Then the agent checks the text against a written list. When the repository is not private, what would go out is shown to you first, and nothing is sent until you say yes to exactly that.

## Configuration

Everything is in the Atlas config file, `~/.config/atlas/.env` (or the file an `ATLAS_CONFIG` path starting with `/` names; any other, a `~` path included, is refused): one `KEY=value` per line, no comment after a value. `/atlas-compound:setup` writes these keys, one at a time, and no instruction file or agent settings file is read or changed, apart from the one `statusLine` key when you ask for the status line.

| Key | What it holds |
| --- | --- |
| `ATLAS_COMPOUND_REPO` | A checkout of a plugin source repository: a marketplace, or a repository that is one plugin. Repeat the line, one per checkout (`set ATLAS_COMPOUND_REPO <path> --add`; `set` without `--add` is refused for this key). Feedback, improvements and eval results for a plugin belong to the checkout whose catalog lists it: its issues go to that checkout's GitHub remote, its private entries and eval runs to the checkout's `.compound/.local/`, which Git ignores (see below) |
| `ATLAS_MACHINE` | The tag of this machine (`laptop`, `server`) in every record and path. Default: a random tag (`machine-` and 8 hex digits) made once and kept in the state folder, in `machine-id`. It never appears in an issue, a pull request or an eval summary |
| `ATLAS_COMPOUND_LOG` | `1` turns the session and tool-call log on. Anything else, or no line, is off |
| `ATLAS_COMPOUND_DATA` | Where the session log and other data that belongs to no single plugin live. Setup pins it when it turns the log on, after checking, links followed, that Git would not commit it and that it is in no plugin folder (unsetting the key is checked the same way); the log hook never starts Git. Unset: `~/.local/state/atlas/compound` |
| `ATLAS_COMPOUND_CASES` | Optional. A folder of private eval case files |
| `ATLAS_COMPOUND_SCRUB` | Optional. A private file of words that must never reach an issue or a pull request, one per line |
| `ATLAS_COMPOUND_PYTHON` | The Python 3.13 interpreter the tools and the log hook run with, as an absolute path. Setup finds it with uv and records it. Unset, the tools ask uv for its own Python 3.13 each time, and the log hook writes only through its native build |

With two marketplaces checked out, the routing is two lines:

```
ATLAS_COMPOUND_REPO=/path/to/marketplace-one
ATLAS_COMPOUND_REPO=/path/to/marketplace-two
```

Feedback about a plugin of the first goes to the first checkout and its GitHub repository, feedback about a plugin of the second to the second. Nothing else decides where it goes: not the folder you are in, and never an installed copy of a plugin, which an update replaces. A linked worktree counts as its main checkout.

## Where the data lives

```
<plugin source>/.compound/                   committed with the plugin, nothing private
  README.md                                  what the folder is, for anyone who reads the repository
  views/*.sql                                the plugin's own analytics views, loaded by `analytics`
  evals/<case>/                              the plugin's eval suites and cases, for `claude plugin eval`
  evals/results/<run-id>.json                the summary of an eval run, no personal data; you commit it with the change
<checkout root>/.compound/
  .local/.gitignore                          one line, `*`: keeps the private folder out of Git, written with it, nothing to commit
  .local/<plugin>/                           per plugin, private, never committed
    feedback/<machine>/<date>-<title>-<id>.md  the private half of one feedback item (the id keeps two entries apart)
    evals/<machine>/<run-id>/                manifest.json (with `complete`), raw/, derived/, report.md
  .local/_repo/feedback/<machine>/           entries about a whole checkout rather than one plugin
${XDG_STATE_HOME:-~/.local/state}/atlas/compound/
  repos/<checkout>-<hash>/                   the same as .compound/.local/, for a checkout that is one plugin or that is not configured
  memory-review/<machine>/                   the copies memory-review takes before a change
  eval-runs/                                 the register of eval runs in progress, for cleanup after a crash
<data folder>/                               ATLAS_COMPOUND_DATA, else the state folder above
  logs/<machine>/<YYYY-MM>/<session>.jsonl   the session and tool-call log
  evals/<plugin>/<machine>/<run-id>/         eval runs of a plugin none of your checkouts lists
~/.config/atlas/compound/views/*.sql         your own analytics views, for every plugin
${XDG_CACHE_HOME:-~/.cache}/atlas/compound/eval-work/   the work area of a running eval, with the copied sign-ins; emptied when it ends. An eval refuses to start when this folder is inside a Git checkout or a plugin folder
```

The private folder is the one of the plugin's main checkout, so its worktrees share it, and two checkouts never share one. It sits at the checkout root, never in a plugin folder: installing a plugin from a local-folder marketplace copies its untracked and Git-ignored files into the plugin cache (`~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`, checked with Claude Code 2.1.337; how Codex, Grok and Antigravity install from a folder was not checked), so anything kept there would travel with every install. Two cases use the state folder instead, `repos/<checkout folder name>-<8 hex digits of its path>/`: a repository that is one plugin (its root is the plugin folder an install copies), and a checkout no `ATLAS_COMPOUND_REPO` line names. The private folder carries its own `.gitignore` (one line, `*`), written with it: nothing to commit, and no stash or branch switch lets Git see it. The tools refuse to write into a `.compound/.local/` that Git could commit, a state or data folder you placed inside a checkout, and any folder inside a plugin folder, ignored or not, since an install copies it; every check follows links. The log hook never starts Git: it writes to the data folder setup pinned and checked, or to the state folder when none is pinned.

Every record carries the machine's tag and every path has it as a folder, so the data of two machines can be copied into one place without one file replacing another. `skills/analytics/reference/machines.md` has the commands.

## The session and tool-call log

Off until you turn it on: `/atlas-compound:setup log on` writes `ATLAS_COMPOUND_LOG=1`, and `log off` removes it. On, a hook appends one line per event to a file per session.

The hook is Python, run with the interpreter setup recorded (`ATLAS_COMPOUND_PYTHON`), never with a `uv` or a `python` found on the agent's `PATH`. When `cargo` is there, `log on` also offers to build its native twin from the plugin's `hook/` folder (`scripts/build-hook.sh`), which writes the same lines in about a tenth of the time Python takes on every tool call. It is installed in `${XDG_CACHE_HOME:-~/.cache}/atlas/compound/hook/<plugin version>/`, never in the plugin, and runs only while it was built from the plugin folder's own sources: after an update the events go to Python until setup builds it again (`build-hook.sh --check` says so). `hook/selftest.py` checks that both write the same bytes. After `log on`, setup sends one test event through the hook and checks that a line arrived.

The log keeps no free text: no argument of a command, no message, no pattern, no query, no description. The one exception is a search of your notes folder, whose phrase is kept, redacted and capped, because the retrieval evals measure it.

| Recorded | Never recorded |
| --- | --- |
| Session start and end, the agent, the model when the agent names it, the working folder and its repository. A path inside a checkout or your notes is written from its root, one under your home as `~/...`, and another user's home loses its name | What you typed: a prompt is its length and the command it starts with |
| Each tool call: its name, whether it worked, its exit status, how long it took, and a summary per tool: a file's path and size; for a shell command, the programs it runs with their subcommand from a fixed list (`git commit`, `docker compose up`), its word count and its length; for a web fetch, the host; the path of a skill's `SKILL.md` that a shell command prints | Tool output, file content, the text of an edit or a patch, the arguments of a shell command and any text written in it, a search pattern, a web search, the path and query of a fetched address, a subagent's prompt and description, and the message of any error: each of those is its length at most |
| Skill loads and subagent runs, with their type and totals. A name (a tool, a skill, a model, a program) is kept when it reads as a name and no secret rule matches it, else as its length | Environment variables. The search phrase of a notes search goes through the redaction rules first; a secret passed as a plain word is not recognized there |
| Searches and reads in your notes folder, when you have one configured: the search phrase, redacted and capped at 300 characters, and the paths of notes inside that folder | The transcript |

`skills/analytics/reference/schema.md` lists every field. The log is plain JSON lines that DuckDB reads in place, so there is no database to keep and nothing to load. A query keeps its working files in a private temporary folder and removes them.

| Agent | What it takes |
| --- | --- |
| Claude Code | Nothing more: the hook runs in the background of each event, except the session end, which runs in the foreground; its work stops 2 seconds after Python or the native hook starts |
| Codex | Codex runs a plugin's hooks only after you trust them in `/hooks`, and asks again after the plugin updates |
| Grok | Grok runs them once the plugin is trusted, in the foreground of each event. Grok also loads a plugin that Claude Code installed, hook included, with no Grok install of its own |
| Antigravity | Nothing more once the plugin is installed and enabled. Antigravity runs a plugin's hooks in the foreground: each tool call waits for the hook before it runs. The plugin ships its own Antigravity manifest and hooks file |

## Status line

Optional, in Claude Code and Antigravity: `/atlas-compound:setup` offers a status line that shows how full the context window is (orange from 40%, red from 70%) and the session's short id, the id the log files are named by. It reads what the agent sends it, and the Atlas config for the Python it runs on, and talks to no server. Setup writes one key, `statusLine`, in Claude Code's user settings or in Antigravity's (`~/.gemini/antigravity-cli/settings.json`), and only when you say yes; it never replaces a status line you already have. The line points at the installed copy of the plugin, so after an update run setup again to point it at the new one. It comes with the plugin only: skills installed alone have no status line.

## Evals for any plugin

The harness takes the plugin, its versions and the cases as inputs, so a new plugin needs a cases file and at most a scorer:

```bash
sh skills/setup/tools/python.sh skills/evals/harness/run.py \
  --plugin pier-notes --versions base=ref:origin/main new=path:/path/to/pier-notes none \
  --cases /path/to/cases.json --agents claude,codex,grok
```

A version is a Git ref, a folder, the installed copy or `none` (no plugin at all). For each agent the installed copy of the plugin under test is switched off and the version under test is loaded in its place (in Antigravity the installed copy is only checked, not switched off); the plugin's repository is never changed: the results go to the plugin's private folder, `.compound/.local/`, which Git ignores. A complete run also leaves a summary with no personal data in the plugin's `.compound/evals/results/<run-id>.json`, for you to commit with the change; nothing commits it for you. The report ends with Better, Worse or No evidence. `skills/evals/reference/harness.md` has every flag, how each agent is isolated and where that stops.

## In other agents

The seven skills load as standard Agent Skills in Codex, Grok and others. Install the whole set, since the skills use each other's tools:

```bash
bunx skills add alvarogar4/atlas --skill setup --skill feedback --skill improve --skill status --skill evals --skill analytics --skill memory-review -a codex
```

The names are short: check first that you have no `setup` or `status` skill of your own, because the skills CLI replaces a skill of the same name. The log hook comes only with the plugin itself, not with skills installed this way. In Antigravity, install the plugin instead (see Install).

## Next to another feedback plugin

If your agent already has a feedback plugin with its own `feedback`, `improve`, `status` and `setup` commands, both can stay enabled: the plugin names differ, so `/atlas-compound:feedback` and the other plugin's command do not clash. To switch over, disable the other one in your agent's plugin settings when you are ready. atlas-compound never disables or uninstalls anything.

License and commercial terms: https://github.com/alvarogar4/atlas/blob/main/LICENSE.md

Configuration: https://github.com/alvarogar4/atlas#configuration
