---
name: analytics
description: Answers questions about how agents work on this computer by running DuckDB SQL over the session log, the eval runs and the feedback entries. Use for "which skills do I use", "which skills are never loaded", "which tools fail most", "what are the slowest tools", "how many sessions this week", "what do my subagents cost", "how do agents search my notes", "show the eval runs", "query the session log". Not for running an eval (the evals skill), saving feedback (the feedback skill) or turning the log on or off (the setup skill).
---

# Analytics

Every query starts DuckDB in memory over the files as they are at that moment: there is no database to keep or rebuild.

**Brain level: none.** Do not load `second-brain` for it.

| For | Read |
| --- | --- |
| Any question | `reference/queries.md`: tested queries, each under the question it answers |
| A table or column, what the log never holds, the views of plugins and your own | `reference/schema.md` |
| Another machine's log, runs or feedback | `reference/machines.md` |

## The tool

```bash
"${CLAUDE_SKILL_DIR}/tools/query.sh" --paths
"${CLAUDE_SKILL_DIR}/tools/query.sh" "SELECT agent, count(*) AS sessions FROM sessions GROUP BY ALL ORDER BY sessions DESC"
```

`{SKILL_DIR}` in this skill's files, and `${CLAUDE_SKILL_DIR}` where an agent leaves it unfilled, is the folder this SKILL.md was loaded from. The tool needs uv and the DuckDB CLI (`brew install duckdb` on macOS, the installer from duckdb.org elsewhere). When DuckDB is missing the tool says so: give the user the install line, do not install it.

| Form | Does |
| --- | --- |
| `query.sh "<SQL>"` | Prints a Markdown table. `--json` or `--csv` for other formats, `-` reads the SQL from stdin |
| `query.sh --since 2030-01 "<SQL>"` | Reads the log from that month on, for a large log |
| `query.sh --paths` | Prints as JSON what is read: the config, this machine's tag, the log's machines and months, the eval run and feedback folders, the view files, the files left out and why, and whether DuckDB is installed |
| `query.sh --no-views "<SQL>"` | Skips the views of plugins and of the user (`<schema>.<view>` from `.compound/views/*.sql`) |
| `sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/tools/newer.py" [--days 7]` | Missed newer notes: reruns this machine's logged brain searches through QMD (read-only, at most `--max-queries`, default 20, `--delay` seconds apart) and lists newer notes on the same topic that the session never read. Needs `ATLAS_QMD_CMD` and `ATLAS_BRAIN_PATH` |

## How to answer

### 1. See what there is

Run `--paths`. Eval questions need runs and feedback questions need entries. Sessions, tools, skills, subagents and note searches need log files: with none, the log is off (opt-in: `ATLAS_COMPOUND_LOG=1`, which `/atlas-compound:setup` writes) or nothing has been logged since. Say so and stop. A session already running is logged from its next event. Tell the user about any files under `skipped`.

### 2. Start from the cookbook

Change the closest query. Every log table has `machine`, `agent`, `session`, `repo` and the time `ts` (`started` and `ended` in `sessions`). For other columns run `DESCRIBE <table>` or read `reference/schema.md`: never guess one.

### 3. Answer with the figure

Give the number, its period and the count behind it ("3 of 41 Bash calls failed in the last 14 days"). Name the machines when there are several. Show the SQL when asked.

## Rules

- **Nothing leaves this computer.** The one copy is a pull the user asks for (`reference/machines.md`), from another of their machines over their own `ssh`. `newer.py` sends the logged search phrases to QMD again. Put rows into an issue, a pull request or a message only when the user asks, and never a machine tag.
- **Read-only.** The tool changes no data file, and the SQL cannot read or write files, load extensions, run commands or reach the network. To keep a result, print it with `--csv` or `--json` and let the user choose where it goes.
- **The log holds what happened and the start of what was typed, never what came back**: a prompt's first 500 characters, a shell command's first 2,000, an error's first 500, credentials as `[redacted]`. No tool output, no file content.
- **Say what a number cannot say.** An empty `ok` is an outcome the agent did not report (every Codex shell command, Grok tools other than its shell): leave those out of a failure rate and give their count. Codex reports no durations and Grok no model. Tokens and cost exist only for sessions that ended, or per turn in Antigravity. Only Claude Code reports a skill load as such: elsewhere a load is a successful read of the skill's `SKILL.md`, so say "never loaded" of Claude Code sessions only and "no read seen" of the others.
- **Never start the DuckDB UI** (`duckdb -ui`): it downloads its pages from a server.
- **Never open the Atlas config yourself**: `--paths` shows what the tool resolved.

Outside Claude Code, `/atlas-compound:<skill>` is the sibling skill `../<skill>/`. Ask with your question tool if you have one, otherwise in plain text, one question at a time.
