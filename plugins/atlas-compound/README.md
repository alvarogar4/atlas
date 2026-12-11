# atlas-compound

The improvement loop for agent plugins. You save what a skill did wrong as feedback, an agent turns it into a pull request, and an eval tells you whether the plugin got better. It works on any plugin whose source you have cloned; `improve` needs push rights to that repository.

## Skills

| Skill | What it does | Example request |
| --- | --- | --- |
| `setup` | Configures the loop: plugin checkouts, machine tag, data folder, log switch. Changes only what you confirm | "Set up atlas-compound", "Turn the session log on" |
| `feedback` | Saves one observation as a GitHub issue in the plugin's repository plus a private entry with the session's context | "Save this as feedback: the skill skipped the review step" |
| `improve` | Turns open feedback into a branch and a pull request that closes the issue. Never merges | "Apply the pending feedback" |
| `status` | Lists open entries, unsaved drafts, and issues without an entry here | "What feedback is pending?" |
| `evals` | Designs, runs and scores evals for any plugin: versions against each other in Claude Code, Codex, Grok and Antigravity, or one version with `claude plugin eval` | "Did this branch make the skill better?" |
| `analytics` | Answers questions over the log, eval runs and feedback with DuckDB | "Which skills did I never load this month?" |
| `memory-review` | Inventories memory and instruction files and applies only the changes you approve | "Review my memories" |

In Claude Code, call a skill as `/atlas-compound:<skill>`. Five commands go straight to one flow, and run only when you type them:

| Command | Does |
| --- | --- |
| `/atlas-compound:log-on`, `/atlas-compound:log-off` | Turns the session log on or off |
| `/atlas-compound:eval-cases` | Writes or reviews eval cases |
| `/atlas-compound:eval-run` | Launches, watches or resumes an eval run, or cleans up after a stopped one |
| `/atlas-compound:eval-decide` | Reads an eval report and decides whether the result is real |

## Install

```bash
claude plugin install atlas-compound --marketplace alvarogar4/atlas
```

Evals require `atlas-agents`. Claude Code installs it with `atlas-compound`. In other agents, install it yourself.

Then run `/atlas-compound:setup`. In Antigravity, from a clone: `agy plugin install /path/to/atlas/plugins/atlas-compound`, then `agy plugin enable atlas-compound` (from its docs, checked 2026-12-05, not tried here). Antigravity reads `.antigravity-plugin/plugin.json` and `hooks.json`; Claude Code, Codex and Grok read `hooks/claude-code.json`.

| Needs | For |
| --- | --- |
| [Bun](https://bun.sh) and Git | Every tool and the log hook |
| A clone of the plugin's source, with push rights | `feedback`, `improve` |
| `gh`, logged in | `feedback`, `improve`, `status` |
| The [DuckDB](https://duckdb.org) CLI | `analytics` |
| Each agent's CLI, signed in | A live `evals` run |

## What leaves your computer

Only what you ask for, to the plugin's GitHub repository: the issue `feedback` files, the branch `improve` pushes (with your git name and email, and the repository's own push hooks), and the pull request it opens. `setup`, `status`, `feedback` and `improve` also read from GitHub. Before anything goes out, a tool checks the exact text for credentials, home folders, email addresses and the words of your private list and blocks what it finds; for a repository that is not private, you see it and approve it first, or, with `ATLAS_COMPOUND_PUBLIC_OK=agent`, the agent reviews it against the privacy rules and approves it for you, and still brings you anything it is unsure of.

Nothing else: no telemetry, no upload. The log and eval results stay on disk, and `claude plugin eval` runs with `--no-publish`. An eval starts the agents you name, which talk to their own services; `--judge` sends cases marked `private: false` to the judge models' providers. `analytics` pulls another machine's files with `rsync` over your `ssh` when you ask.

## Configuration

The Atlas config file, `~/.config/atlas/.env` (or an absolute `ATLAS_CONFIG`), one `KEY=value` per line. Setup writes the keys one at a time and touches no instruction file and no agent's settings.

| Key | What it holds |
| --- | --- |
| `ATLAS_COMPOUND_REPO` | A plugin source checkout, one line each (`set ... --add`). A plugin's feedback, improvements and eval results go to the checkout whose catalog lists it |
| `ATLAS_MACHINE` | This machine's tag (`laptop`). Default: a random `machine-` tag kept in the state folder |
| `ATLAS_COMPOUND_LOG` | `1` turns the log on |
| `ATLAS_COMPOUND_DATA` | The log and other data of no single plugin. Default: `~/.local/state/atlas/compound` |
| `ATLAS_COMPOUND_CASES` | Optional. Private eval cases |
| `ATLAS_COMPOUND_SCRUB` | Optional. Words that must never reach an issue or pull request |
| `ATLAS_COMPOUND_PUBLIC_OK` | Optional. `agent` hands the OK to issues, commits and pull requests for a repository that is not private to the agent's own review. Only the config file turns it on. Default: you approve each |

Feedback routes by the catalog alone: never by the current folder or an installed copy. A linked worktree counts as its main checkout.

## Where the data lives

```
<plugin source>/.compound/                    committed, nothing private: README.md, views/*.sql, evals/<case>/
<checkout root>/.compound/.local/             private, Git-ignored by its own one-line .gitignore
  <plugin>/feedback/<machine>/<date>-<title>-<id>.md
  <plugin>/evals/<machine>/<run-id>/           manifest.json, raw/, derived/, report.md
  _repo/feedback/<machine>/                   entries about a whole checkout
${XDG_STATE_HOME:-~/.local/state}/atlas/compound/
  repos/<checkout>-<hash>/                    as .compound/.local/, for a one-plugin repository or an unconfigured checkout
  memory-review/<machine>/                    copies taken before a change
<data folder>/logs/<machine>/<YYYY-MM>/<session>.jsonl   the session log
<data folder>/evals/<plugin>/<machine>/<run-id>/         runs of a plugin no checkout lists
<Atlas config folder>/compound/views/*.sql    your own analytics views
${XDG_CACHE_HOME:-~/.cache}/atlas/compound/eval-work/    a running eval's work area, emptied after
```

Feedback entries and eval transcripts keep text with credentials redacted. The machine tag in every record and path lets two machines' data merge (`skills/analytics/reference/machines.md`).

## The session and tool-call log

Off until `/atlas-compound:setup log on`. On, a hook appends one JSON line per event to a file per session. The hook is a small Bun program (`scripts/log/`, no dependencies, no build step) started by `scripts/log-hook.sh`; with the log off, nothing but the shell starts. `log on` refuses without Bun, then sends a test event through the hook and checks it arrived.

| Recorded | Never recorded |
| --- | --- |
| Session start and end, agent, model, working folder and repository, instruction files loaded (path, size, hash) | Tool output and file content (their size) |
| Each prompt, up to 500 characters | The text of an edit or patch (its size) |
| Each tool call: name, outcome, exit status, duration, and arguments (a command up to 2,000 characters, a path, a pattern, a web query or address, a subagent's description, the start of an error) | A subagent's prompt (its length) |
| Skill loads and subagent runs with their totals; searches and reads in your notes folder | Environment variables and the transcript |

Every credential in a kept text becomes `[redacted]`, by the rules in `skills/setup/tools/redact-rules.txt`. Treat the log like your shell history. `skills/analytics/reference/schema.md` lists every field.

| Agent | What it takes |
| --- | --- |
| Claude Code | Nothing more. The hook runs in the background, the session end in the foreground, for at most 2 seconds |
| Codex | Trust the hooks in `/hooks`; again after an update |
| Grok | The plugin trusted; hooks run in the foreground. Grok also loads Claude Code's install |
| Antigravity | The plugin installed and enabled; hooks run in the foreground |

## Evals for any plugin

```bash
bun --no-env-file --config=/dev/null skills/evals/harness/run.ts \
  --plugin pier-notes --versions base=ref:origin/main new=path:/path/to/pier-notes none \
  --cases /path/to/cases.json --agents claude,codex,grok
```

A version is a Git ref, a folder, the installed copy or `none`. Each agent runs the version under test in place of its installed copy; the plugin's repository is never changed. Results go to `.compound/.local/`. The report ends with Better, Worse or No evidence. `skills/evals/reference/harness.md` has the flags.

## In other agents

The skills load as standard Agent Skills. Install all seven, since they use each other's tools, and check you have no `setup` or `status` skill of your own first:

```bash
bunx skills add alvarogar4/atlas --skill setup --skill feedback --skill improve --skill status --skill evals --skill analytics --skill memory-review -a codex
```

The log hook comes only with the plugin. Another feedback plugin can stay enabled beside this one: the command names do not clash.

## Tests

From this folder: `bun test` runs every check, the hook's and each skill's.

License: https://github.com/alvarogar4/atlas/blob/main/LICENSE.md
