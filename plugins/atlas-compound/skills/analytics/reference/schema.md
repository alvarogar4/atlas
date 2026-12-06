# What the log holds and what you can query

`{SKILL_DIR}` is the `analytics` skill's folder.

## The log record

The hook (`scripts/log-hook.sh` at the plugin's root, which runs `scripts/log/hook.ts` on Bun) is off unless the Atlas config has `ATLAS_COMPOUND_LOG=1`. On, it appends one JSON line per event to `<data dir>/logs/<machine>/<YYYY-MM>/<session>.jsonl`, where the data folder is `ATLAS_COMPOUND_DATA`, else `${XDG_STATE_HOME:-~/.local/state}/atlas/compound`. `--paths` prints the folders in use. Files are mode 600 in folders of mode 700; a line is at most 16,384 bytes with its newline, appended under an exclusive lock. Without Bun nothing is logged. A cut line is skipped by the query.

### Fields every record has

| Field | What |
| --- | --- |
| `v` | Schema version: 1 |
| `ts` | When the hook ran, UTC with milliseconds. A tool call is written when it ends |
| `machine` | This machine's tag, also in the path |
| `agent` | `claude`, `codex`, `grok` or `antigravity` |
| `session` | The agent's session id (`unknown` when none; an Antigravity subagent's root conversation), at most 120 characters like `agent_id`, `sub_id` and `tool_use_id`. The file name is the id, with a short hash when it is over 64 characters or holds characters other than letters, digits and `_ . -` |
| `event` | `session_start`, `session_end`, `turn_end`, `prompt`, `tool`, `subagent_start`, `subagent_stop` |
| `cwd` | The working folder, written as a path is (below) |
| `repo` | The git checkout's name (a worktree gets its main checkout's), empty outside one |

### Fields by event

| Event | Fields |
| --- | --- |
| `session_start` | `source`, `model` when sent, `instructions` (below) |
| `session_end` | `reason`, and from the transcript's end: `model`, `tokens_in` (cached included), `tokens_cached`, `tokens_out`, `cost_usd`. A count that is not a whole number of zero or more is empty, never 0 |
| `turn_end` | Antigravity's `Stop`, one per turn: the fields of `session_end` |
| `prompt` | `prompt` (at most 500 characters), `prompt_chars`, `command` (the name of a leading `/name`) |
| `tool` | The next table |
| `subagent_start`, `subagent_stop` | `agent_id`, `agent_type`; at the stop, `model` when the subagent's transcript names it |

An event from inside a subagent also has `in_subagent`, `agent_id` and `agent_type`. A record too long loses `lookup`, then `args`, then `instructions`, then `cwd`, and gets `cut: true`; one still too long keeps only `v`, `ts`, `machine`, `agent`, `session`, `event` and `cut`. A name the agent made (tool, model, agent type, skill, `source`, `reason`) is kept as sent, at most 120 characters. A number of 2^53 or more, or not finite, is empty.

Every kept text (prompt, command, pattern, address, description, error, path, lookup phrase) has its credentials replaced with `[redacted]` by the rules in `skills/setup/tools/redact-rules.txt`, then is cut to its cap, the `…` of a cut included. A path in the home folder is written from `~`.

### A tool call

| Field | What |
| --- | --- |
| `tool`, `tool_use_id` | The tool's name and the call's id |
| `tool_class` | `shell`, `read`, `write`, `edit`, `search`, `list`, `skill`, `agent`, `web`, `mcp`, `other` |
| `ok` | True or false, empty when the agent does not say |
| `exit` | A command's exit status, when reported |
| `error`, `error_chars` | A failed call's error, at most 500 characters, and its length |
| `interrupted` | True when the user stopped the call |
| `duration_ms` | When reported |
| `skill` | The skill a skill call loaded |
| `subagent_type`, `sub_id`, `sub_model`, `sub_tokens`, `sub_tool_calls`, `sub_duration_ms` | For a call that started a subagent |
| `args` | By class, below |
| `lookup` | Searches and reads of the brain |
| `model` | When sent with the event |

| Class | Tools | `args` |
| --- | --- | --- |
| `shell` | `Bash`, `run_terminal_command`, `shell`, `exec_command`, `run_command` | `command` (at most 2,000 characters; Codex's word list joined as a shell reads it), `command_chars`, `background` |
| `read` | `Read`, `read_file`, `hashline_read`, `view_file` | `path`, `lines` |
| `write` | `Write`, `write_file`, `write_to_file` | `path`, `bytes`, `lines` |
| `edit` | `Edit`, `MultiEdit`, `NotebookEdit`, `search_replace`, `hashline_edit`, `apply_patch`, `replace_file_content`, `multi_replace_file_content`, `notebook_edit` | `path`, `old_bytes`, `new_bytes`, `edits`, `replace_all`. A Codex patch (also as `["apply_patch", "<patch>"]`): `paths` (at most 8), `files`, `bytes` |
| `search` | `Grep`, `Glob`, `hashline_grep`, `grep_search`, `find_by_name` | `pattern`, `path`, `glob` |
| `list` | `LS`, `list_dir` | `path` |
| `skill` | `Skill` | `args` |
| `agent` | `Agent`, `Task`, `spawn_subagent`, `invoke_subagent` | `description`, `prompt_chars`, `background` |
| `web` | `WebFetch`, `WebSearch`, `web_fetch`, `web_search`, `search_web`, `read_url_content` | `url`, `query` |
| `mcp`, `other` | An MCP tool (Antigravity's `call_mcp_tool` too) or any other | `keys`: up to 20 argument names, each with its string length |

A `lookup` item has `kind` (`qmd_query`, `qmd_search`, `grep`, `obsidian`, `read`), `tool`, `query` (at most 300 characters), `paths` (relative to the brain), and for a command with one lookup, `hits` (output lines) and `exit`. A search counts only when it names the brain: a QMD collection named like the brain folder (`-c`), or a folder inside the brain, as written or after a `cd`. A `qmd://<collection>/<path>` counts when `<path>` is a file of the brain. Paths outside the brain are dropped. A command with a heredoc or here-string, or Codex's `bash -lc '<script>'`, gives no lookup.

### The instruction files of a session

`instructions` on `session_start` lists up to 16 files the agent loads by itself at start, in load order: `kind` (`managed`, `user`, `user-rule`, `project`, `project-local`, `rule`, `memory`), `path` (from the checkout's root, else as any path), `bytes` and `sha` (first 16 hex digits of its SHA-256; none over 1 MiB). Never a word of it. Links are followed, only regular files read, a file reached twice listed once. From each agent's docs (checked 2026-12-05):

- Claude Code: the managed `CLAUDE.md`, `~/.claude/CLAUDE.md`, `~/.claude/rules/`; `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md` from `/` down to the session's folder (else `AGENTS.md`, `.claude/AGENTS.md`); the project's `.claude/rules/` less rules with `paths:`; the project's `MEMORY.md`.
- Codex: `AGENTS.override.md`, else `AGENTS.md`, in `${CODEX_HOME:-~/.codex}` and in each folder from the checkout's root down.
- Grok: `AGENTS.md`, `Agents.md`, `AGENT.md`, `CLAUDE.md`, `Claude.md`, `CLAUDE.local.md`, `.grok/rules/` from the root down; the root's `.claude/rules/` and `.cursor/rules/`.
- Antigravity: `AGENTS.md`, `GEMINI.md` in `~/.gemini/` and `~/.gemini/config/`, `~/.gemini/config/rules/`; `AGENTS.md`, `GEMINI.md`, `.agents/AGENTS.md`, `.agents/GEMINI.md`, `.agents/rules/`, `.agent/rules/` from the session's folder up to the root.

Outside a checkout, Codex, Grok and Antigravity look in the session's folder only. A file the agent skips at run time is still listed.

### What each agent reports

| | Claude Code | Codex | Grok | Antigravity |
| --- | --- | --- | --- | --- |
| `ok` | Always | Only for a patch | Shell commands only | Always; a command's exit status from its result |
| `duration_ms` | Yes | No | Yes | No |
| `model` | At session end | Every event but session end | No | Every event |
| Tokens and cost | Both, at session end | Tokens, at session end | No | Session totals so far at each turn's end, none once the transcript passes 8 MiB; no cost |
| Subagents | In the parent's session, `in_subagent` | Not seen | A session of their own, folded into the parent's by the views | Logged in the root's session, `in_subagent`, the conversation id as `agent_id` (not checked live) |
| Skill loads | The `Skill` tool or a typed `/plugin:skill` | A read of the skill's `SKILL.md` | A read of `SKILL.md` | A read of `SKILL.md` |

## What is never recorded

Tool output, file content, the text of an edit or patch, a subagent's prompt and reply (their size at most); the value of an MCP or unknown tool's argument (its length); environment variables; anything from a transcript but the model, token counts and cost; an instruction file's content (size and hash only); a credential the rules find (`[redacted]` instead). The rules catch what a name, flag or shape marks as secret; keep other secrets out of prompts and commands.

## Tables and views

`query.sh` loads these for each query. `SHOW TABLES` lists them, `DESCRIBE <name>` gives the columns. Times show in this computer's time zone.

| Name | One row per | Notes |
| --- | --- | --- |
| `events` | Log record | Every field as a column, plus `filename`. `args` is JSON (`args->>'path'`). `machine` is the folder's |
| `events_rooted` | Log record | Plus `root`: the session it belongs to, which differs only for a Grok subagent (up to 16 levels) |
| `sessions` | Session (machine, agent, session) | `started`, `ended`, `seconds`, `repo`, `cwd`, `model`, `source`, `reason`, `closed` (never for Antigravity), `turns`, `prompts`, `tool_calls`, `failed_calls`, `subagent_calls`, `skill_calls`, `subagents`, `tokens_in`, `tokens_cached`, `tokens_out`, `cost_usd` (from the last end) |
| `tool_calls` | Tool call | The tool fields, `in_subagent`, `agent_id`, `agent_type`, and from `args`: `command`, `program` (the first word, after `bash -c '`, `NAME=value` words and a folder), `command_chars`, `path` |
| `skill_loads` | Skill load | `skill`, `plugin` when known, `name` (group by it across agents), `how`: `tool`, `command` (typed; counts when it names a plugin or a skill of `plugin_skills`) or `read` (Codex, Grok and Antigravity: a read of `.../skills/<name>/SKILL.md` that worked, by the read tool or `cat`, `bat`, `head`, `tail`, `nl`, `less`, `more`, `sed`) |
| `agent_runs` | Subagent | Launch joined to start, stop and own calls: `subagent_type`, `description`, `prompt_chars`, `background`, `launched`, `started`, `stopped`, `ok`, `duration_ms`, `model`, `tokens`, `reported_tool_calls`, `reported_ms`, `tool_calls`, `failed_calls` |
| `prompts` | Prompt | `prompt`, `prompt_chars`, `command`, `in_subagent` |
| `lookups` | Brain search or read | `kind`, `tool`, `query`, `paths`, `hits`, `exit`, `via`, `n` |
| `instruction_files` | Instruction file at a session's start | `session`, `repo`, `cwd`, `in_subagent`, `n`, `kind`, `path`, `bytes`, `sha` |
| `plugin_skills` | Skill of a configured plugin | `plugin`, `skill` |
| `eval_runs` | Eval run | From `manifest.json`: `run_id`, `machine`, `plugin`, `suite`, `scorer`, `status`, `complete`, `loaded`, `started`, `ended`, `versions`, `agents`, other keys as columns, `place` (`plugin` or `data`), `folder` |
| `eval_trials`, `eval_trials_all` | Trial | From `derived/trials.jsonl`: `run_id`, `machine`, `plugin`, `suite`, `agent`, `model`, `version`, `case_id`, `kind`, `split`, `rep`, `status`, `secs`, `passed`, `complete`, `loaded`, `folder`, and each metric as a column. `eval_trials` holds complete, loaded runs only |
| `eval_pairs`, `eval_pairs_all` | Compared pair | From `derived/pairs.jsonl`: `level`, `agent`, `case_id`, `rep`, `a`, `b`, `winner`, the rest by name. `eval_pairs`: complete, loaded runs only |
| `feedback` | Feedback entry | `id`, `date`, `created`, `machine`, `agent`, `plugin`, `repo`, `category`, `status`, `title`, `issue`, `issue_url`, `pr`, `applied`, `dismissed`, `reason`, `session`, `filename` |

Eval runs come from `<private folder>/<plugin>/evals/<machine>/<run-id>/` of each configured checkout that lists the plugin (`<checkout>/.compound/.local`, or `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/<folder>-<8 hex>` for a one-plugin repository), from `.../atlas/compound/repos/*/<plugin>/evals/...` for a `--repo` checkout no line names, and from `<data dir>/evals/<plugin>/<machine>/<run-id>/`. `machine` and `run_id` are the folder's. A run with a derived file missing or broken, or marked complete but short of planned rows, has `loaded` false and stays out of `eval_trials` and `eval_pairs`; `query.sh` says why on stderr. `case` is an SQL word: use `case_id`.

Feedback entries come from `<private folder>/<plugin>/feedback/<machine>/*.md` and `<private folder>/_repo/feedback/<machine>/*.md`, from their front matter. Old categories read under their new names (`wrong-approach` as `wrong-pattern`, `skipped-step` as `missing-check`). Missing fields come from the place and file name. `session` comes from the entry's `Session id:` line, `agent` from its `Agent:` line. The issue's state on GitHub is not here.

A file that cannot be read or parsed is left out, with a count and an example on stderr (`--paths` lists them under `skipped`). A value its column cannot hold is empty. Records written by an earlier version are read as they are.

## Views of plugins and your own

| Files | Schema | Query as |
| --- | --- | --- |
| `<plugin source>/.compound/views/*.sql` of every configured plugin (the first checkout that lists it wins) | The plugin's name, `-` as `_` | `atlas_core.<view>` |
| `compound/views/*.sql` beside the Atlas config (`~/.config/atlas/compound/views/` by default) | `personal` | `personal.<view>` |

Plugins load in name order and yours last, so a view can use the built-in relations and any view loaded before it. Write only `CREATE VIEW <name> AS SELECT ...;` statements:

```sql
CREATE VIEW per_agent AS
SELECT agent, count(*) AS n FROM sessions GROUP BY ALL;
```

Views are made after DuckDB is locked (`enable_external_access=false`, then `.safe_mode`), so a view reads only the loaded tables: one that reads a file fails. A file with a dot command is skipped. When a view file fails, the query runs again without view files and says why on stderr. `--no-views` skips them. A query stops after `--timeout` seconds (300 by default) with status 124.

## What a query writes

Nothing in the data folders: each query works in a private temp folder (`atlas-analytics-...`), removed with DuckDB when it ends, also on an error or a signal. `pull.sh` copies another machine's files with `rsync` (over `ssh` for a host) only when the user asks.

## Notes

- Two enabled copies of the plugin in Codex or Antigravity log each event twice.
- Keep the data folder out of every Git checkout. The hook asks git nothing; setup's `set ATLAS_COMPOUND_DATA` checks the folder. After a manual change or a new ignore rule, run that `set` again.
- A QMD search with no `-c`, or a collection not named like the brain folder, is no lookup.
- Once `curl` is in a line, the word after a later `-E` or `-U` is replaced, a later program's too (`grep -E 'a:b'` loses its pattern).
