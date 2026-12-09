---
name: analytics
description: Answers questions about how agents work on this computer with DuckDB SQL over the session log, the eval runs and the feedback entries. Use for "which skills do I use", "which skills are never loaded", "which tools fail most", "how many sessions this week", "what do my subagents cost", "how do agents search my notes", "show the eval runs", "query the session log". Not for running an eval (the evals skill), saving feedback (the feedback skill) or turning the log on or off (the setup skill).
---

# Analytics

**Brain level: none.** Do not load `second-brain`.

`{SKILL_DIR}` in this skill's files, and an unfilled `${CLAUDE_SKILL_DIR}`, is the folder this SKILL.md was loaded from.

| For | Read |
| --- | --- |
| Any question | `reference/queries.md`: tested queries, each under its question |
| A table or column, what the log never holds, views | `reference/schema.md` |
| Another machine's log, runs or feedback | `reference/machines.md` |

## The tool

```bash
bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/tools/query.ts"   # {QUERY}
bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/tools/newer.ts"   # {NEWER}
```

The tools need Bun and the DuckDB CLI. When DuckDB is missing, give the user the install line (`brew install duckdb` on macOS, the installer from duckdb.org elsewhere): do not install it.

| Form | Does |
| --- | --- |
| `{QUERY} "<SQL>"` | A Markdown table, as `{QUERY} "SELECT agent, count(*) AS sessions FROM sessions GROUP BY ALL"`. `--json` or `--csv` for other formats, `-` reads the SQL from stdin. A query stops after `--timeout` seconds (300 by default) with status 124 |
| `{QUERY} --since 2030-01 "<SQL>"` | Reads the log from that month on, for a large log |
| `{QUERY} --paths` | JSON of what is read (config, machine tag, log machines and months, run and feedback folders, view files, files left out and why) and whether DuckDB is installed |
| `{QUERY} --no-views "<SQL>"` | Without the views of plugins and of the user (`<schema>.<view>` from `.compound/views/*.sql`) |
| `{NEWER} [--days 7]` | Reruns this machine's logged brain searches through QMD (read-only, at most `--max-queries`, default 20, `--delay` seconds apart) and lists newer notes on the same topic that the session never read. Needs `ATLAS_QMD_CMD` and `ATLAS_BRAIN_PATH` |

## How to answer

Answer with the figure, its period and the count behind it ("3 of 41 Bash calls failed in the last 14 days"), and name the machines when there are several.

- Run `--paths` first. Session, tool, skill, subagent and note-search questions need log files. With none, the log is off (`/atlas-compound:setup` turns it on) or nothing was logged since: say so and stop. A running session is logged from its next event. Mention files under `skipped`.
- Start from the closest cookbook query. Every log table has `machine`, `agent`, `session`, `repo` and the time `ts` (`started` and `ended` in `sessions`). For other tables and columns run `SHOW TABLES` and `DESCRIBE <table>`, or read `reference/schema.md`: never guess one.

## Rules

- **Nothing leaves this computer.** The one copy is a pull the user asks for (`reference/machines.md`), between their own machines over their own `ssh`. `{NEWER}` sends logged search phrases to QMD again. Put rows in an issue, a pull request or a message only when the user asks, and never a machine tag.
- **Read-only.** The SQL cannot write files, load extensions, run commands or reach the network. To keep a result, print it with `--csv` or `--json` and let the user choose where it goes.
- The log holds what happened and the start of what was typed, never what came back (`reference/schema.md` gives what is kept and its caps).
- Say what a number cannot say. Leave an empty `ok`, an outcome the agent did not report, out of a failure rate and give its count, and say a skill was "never loaded" of Claude Code sessions only and "no read seen" of the others: what each agent reports is in `reference/schema.md`.
- **Never start the DuckDB UI** (`duckdb -ui`): it downloads its pages from a server.
- **Never open the Atlas config yourself**: `--paths` shows what the tool resolved.

Outside Claude Code, `/atlas-compound:<skill>` is the sibling skill `../<skill>/`. Ask one question at a time, with your question tool if you have one.
