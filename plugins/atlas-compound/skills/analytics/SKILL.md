---
name: analytics
description: Answers questions about how the agents work on this computer by running SQL with DuckDB over the session and tool-call log, the eval runs and the feedback entries. Use for "which skills do I use", "which skills are never loaded", "which tools fail most", "what are the slowest tools", "how many sessions this week", "what do my subagents cost", "how do agents search my notes", "show the eval runs", "query the session log". Not for running an eval (the evals skill), saving feedback (the feedback skill) or turning the log on or off (the setup skill).
---

# Analytics

The session log, the eval runs and the feedback entries are plain files on this computer. This skill asks them questions in SQL. Every query starts DuckDB in memory, reads the files that are there at that moment and throws the database away: there is no database file to keep. So nothing is locked when two sessions ask at once, nothing has to be rebuilt, and another machine's files show up in the next query without a load step.

**Brain level: none.** This skill needs no brain and no project context: do not load `second-brain` for it. It reads the folders the Atlas config names and writes only temporary files, in a private folder that it removes.

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| An answer from the log, the eval runs or the feedback | `reference/queries.md`: a cookbook of tested queries, each under the question it answers |
| What a table or a column means, and what the log never holds | `reference/schema.md` |
| The log, runs or feedback of another machine | `reference/machines.md` |
| A view a plugin ships or the user keeps, or adding one | `reference/schema.md`, "Views of plugins and your own" |

## The tool

```bash
"${CLAUDE_SKILL_DIR}/tools/query.sh" --paths
"${CLAUDE_SKILL_DIR}/tools/query.sh" "SELECT agent, count(*) AS sessions FROM sessions GROUP BY ALL ORDER BY sessions DESC"
```

If the command still starts with a `${...}` placeholder (agents other than Claude Code do not fill it in), put the folder this SKILL.md was loaded from in its place. It needs [uv](https://docs.astral.sh/uv/) and the DuckDB command line: `brew install duckdb` on macOS, the installer from [duckdb.org](https://duckdb.org) elsewhere. When DuckDB is missing the tool says so and stops: give the user the install line, do not install it yourself.

| Form | What it does |
| --- | --- |
| `query.sh "<SQL>"` | Runs the SQL and prints a Markdown table. `--json` prints the rows as JSON, `--csv` as CSV. `-` in place of the SQL reads it from standard input |
| `query.sh --since 2030-01 "<SQL>"` | Reads the log from that month on. Use it when a large log makes queries slow |
| `query.sh --paths` | Prints what is read, as JSON: the config, this machine's tag, the log's folder with its machines and months, every folder of eval runs and of feedback, the view files of each plugin and the user's own, the input files left out and why, and whether DuckDB is installed |
| `query.sh --no-views "<SQL>"` | Runs the SQL without the views of plugins and of the user (`<schema>.<view>`, from `.compound/views/*.sql`). Use it when a view file gets in the way |
| `sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/tools/newer.py" [--days 7]` | Missed newer notes: reruns this machine's logged brain searches through QMD (read-only, at most `--max-queries`, default 20, `--delay` seconds apart) and lists each newer note on the same topic that the session never read. Needs `ATLAS_QMD_CMD` and `ATLAS_BRAIN_PATH` in the Atlas config |

## How to answer a question

### 1. See what there is

Run `--paths` and check the data the question needs. A question about eval runs needs runs, one about feedback needs entries: neither needs the log. A question about sessions, tools, skills, subagents or note searches needs log files. None: the log is off, or nothing has been logged since it was turned on. Say so and stop there: the log is opt-in (`ATLAS_COMPOUND_LOG=1` in the Atlas config, which `/atlas-compound:setup` writes when the user asks). The hook reads that switch on every event, so a session that was already running is logged from its next event on. When `--paths` lists files under `skipped`, tell the user they were left out and why.

### 2. Start from the cookbook

Find the closest question in `reference/queries.md` and change its query. Every table of the log has `machine`, `agent`, `session` and `repo`, and its time is `ts` (`started` and `ended` in `sessions`). For any other column, run `DESCRIBE <table>` or read `reference/schema.md`. Do not guess a column.

### 3. Answer with the figure and what it rests on

Give the number, the period it covers and the count behind it ("3 of 41 Bash calls failed in the last 14 days"). Name the machines when the log holds more than one. Show the SQL when the user asks how you got there.

## Rules

- **Nothing leaves this computer.** The tool reads local files and prints rows. The one exception is a pull the user asks for (`reference/machines.md`): it copies another machine's files here with `rsync`, over the user's own `ssh`. `newer.py` hands the logged search phrases to QMD again, which answers them as it does for the agent. Do not paste rows into an issue, a pull request or a message unless the user asks for that, and never put a machine's tag in any of them.
- **Read-only.** The tool changes no file of the data. Once the tables are loaded, DuckDB is locked: the SQL cannot read or write a file, load an extension, run a shell command or reach the network. What a query writes is a private work folder in the temp folder, removed when it ends. To keep a result, print it with `--csv` or `--json` and let the user decide where it goes.
- **The log holds what happened, never what was said.** There is no prompt text, no tool output and no file content to search: a prompt is a length and the command it starts with, a tool call is its name, its outcome and a short summary of its arguments (a shell command is the programs it runs, an error its length). Say that when the user asks for something the log cannot know.
- **Say what a number cannot say.** An empty `ok` means the agent did not report how the call ended (every Codex shell command, Grok tools other than its shell): leave those out of a failure rate and say how many there were. Codex reports no durations, Grok no model, and tokens and cost exist only for sessions that ended, or in Antigravity at each turn's end. Only Claude Code reports a skill load as such: in Codex, Grok and Antigravity a load shows when the agent read the skill's `SKILL.md` and the read did not fail, so say "never loaded" about Claude Code sessions only, and "no read seen" about the others. `reference/schema.md` has the list per agent.
- **Never start the DuckDB UI** (`duckdb -ui`): it downloads its web pages from a server when it starts.
- **The tool reads the config.** Never open the Atlas config file yourself: `--paths` tells you what it resolved.

## Outside Claude Code

Names such as `/atlas-compound:setup` are Claude Code names: elsewhere, use the skill after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). The tool runs from any agent that has a shell. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
