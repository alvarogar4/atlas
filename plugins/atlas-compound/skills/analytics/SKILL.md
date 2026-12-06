---
name: analytics
description: Answers questions about how agents work on this computer with DuckDB SQL over the session log, the eval runs and the feedback entries. Use for "which skills do I use", "which skills are never loaded", "which tools fail most", "how many sessions this week", "what do my subagents cost", "how do agents search my notes", "show the eval runs", "query the session log". Not for running an eval (the evals skill), saving feedback (the feedback skill) or turning the log on or off (the setup skill).
---

# Analytics

**Brain level: none.** Do not load `second-brain` for it.

| For | Read |
| --- | --- |
| Any question | `reference/queries.md`: tested queries, each under its question |
| A table or column, what the log never holds, views | `reference/schema.md` |
| Another machine's log, runs or feedback | `reference/machines.md` |

## The tool

```bash
"${CLAUDE_SKILL_DIR}/tools/query.sh" --paths
"${CLAUDE_SKILL_DIR}/tools/query.sh" "SELECT agent, count(*) AS sessions FROM sessions GROUP BY ALL ORDER BY sessions DESC"
```

`{SKILL_DIR}` in this skill's files, and `${CLAUDE_SKILL_DIR}` where an agent leaves it unfilled, is the folder this SKILL.md was loaded from. The tool needs uv and the DuckDB CLI. When DuckDB is missing, give the user the install line (`brew install duckdb` on macOS, the installer from duckdb.org elsewhere): do not install it.

| Form | Does |
| --- | --- |
| `query.sh "<SQL>"` | A Markdown table. `--json` or `--csv` for other formats, `-` reads the SQL from stdin |
| `query.sh --since 2030-01 "<SQL>"` | Reads the log from that month on, for a large log |
| `query.sh --paths` | JSON of what is read (config, machine tag, log machines and months, run and feedback folders, view files, files left out and why) and whether DuckDB is installed |
| `query.sh --no-views "<SQL>"` | Without the views of plugins and of the user (`<schema>.<view>` from `.compound/views/*.sql`) |
| `sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/tools/newer.py" [--days 7]` | Reruns this machine's logged brain searches through QMD (read-only, at most `--max-queries`, default 20, `--delay` seconds apart) and lists newer notes on the same topic that the session never read. Needs `ATLAS_QMD_CMD` and `ATLAS_BRAIN_PATH` |

## How to answer

1. **See what there is.** Run `--paths`. Session, tool, skill, subagent and note-search questions need log files. With none, the log is off (opt-in: `ATLAS_COMPOUND_LOG=1`, which `/atlas-compound:setup` writes) or nothing was logged since: say so and stop. A running session is logged from its next event. Mention files under `skipped`.
2. **Change the closest cookbook query.** Every log table has `machine`, `agent`, `session`, `repo` and the time `ts` (`started` and `ended` in `sessions`). For other columns run `DESCRIBE <table>` or read `reference/schema.md`: never guess one.
3. **Answer with the figure**, its period and the count behind it ("3 of 41 Bash calls failed in the last 14 days"). Name the machines when there are several.

## Rules

- **Nothing leaves this computer.** The one copy is a pull the user asks for (`reference/machines.md`), between their own machines over their own `ssh`. `newer.py` sends logged search phrases to QMD again. Put rows in an issue, a pull request or a message only when the user asks, and never a machine tag.
- **Read-only.** The SQL cannot write files, load extensions, run commands or reach the network. To keep a result, print it with `--csv` or `--json` and let the user choose where it goes.
- **The log holds what happened and the start of what was typed, never what came back**: a prompt's first 500 characters, a shell command's first 2,000, an error's first 500, credentials as `[redacted]`. No tool output, no file content.
- **Say what a number cannot say.** An empty `ok` is an outcome the agent did not report (every Codex shell command, Grok tools other than its shell): leave those out of a failure rate and give their count. Codex reports no durations and Grok no model. Tokens and cost exist only for sessions that ended, or per turn in Antigravity. Only Claude Code reports a skill load as such. Elsewhere a load is a successful read of `SKILL.md`, so say "never loaded" of Claude Code sessions only and "no read seen" of the others.
- **Never start the DuckDB UI** (`duckdb -ui`): it downloads its pages from a server.
- **Never open the Atlas config yourself**: `--paths` shows what the tool resolved.

Outside Claude Code, `/atlas-compound:<skill>` is the sibling skill `../<skill>/`. Ask with your question tool if you have one, otherwise in plain text, one question at a time.
