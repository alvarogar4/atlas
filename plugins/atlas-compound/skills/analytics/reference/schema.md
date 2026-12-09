# What the log holds and what you can query

`{SKILL_DIR}` is the `analytics` skill's folder. This file says what a record and a table mean, so a query reads the right column and a number says no more than the log holds. `DESCRIBE <table>` gives the exact columns.

## The log record

The hook (`scripts/log-hook.sh` at the plugin's root, running `scripts/log/hook.ts` on Bun) writes only while the Atlas config has `ATLAS_COMPOUND_LOG=1`. It appends one JSON line per event to `<data dir>/logs/<machine>/<YYYY-MM>/<session>.jsonl` (`--paths` prints the folders). Files are private (600, folders 700), a line is at most 16,384 bytes, and the query skips a broken line.

### Fields every record has

| Field | What |
| --- | --- |
| `v` | Schema version: 1 |
| `ts` | When the hook ran, UTC. A tool call is written when it ends |
| `machine` | This machine's tag, also in the path |
| `agent` | `claude`, `codex`, `grok` or `antigravity` |
| `session` | The agent's session id (`unknown` when none; an Antigravity subagent's root conversation) |
| `event` | `session_start`, `session_end`, `turn_end`, `prompt`, `tool`, `subagent_start`, `subagent_stop` |
| `cwd`, `repo` | The working folder, and the git checkout's name (a worktree gets its main checkout's), empty outside one |

### Fields by event

| Event | Fields |
| --- | --- |
| `session_start` | `source`, `model` when sent, `instructions`: up to 16 instruction files the agent loads by itself at start, with `kind`, `path`, `bytes` and `sha`, never a word of them (`scripts/log/instructions.ts` lists which files each agent loads) |
| `session_end` | `reason`, and from the transcript's end `model`, `tokens_in` (cached included), `tokens_cached`, `tokens_out`, `cost_usd`. A count that cannot be read is empty, never 0 |
| `turn_end` | Antigravity's end of a turn: the fields of `session_end` |
| `prompt` | `prompt` (at most 500 characters), `prompt_chars`, `command` (the name of a leading `/name`) |
| `tool` | The next table |
| `subagent_start`, `subagent_stop` | `agent_id`, `agent_type`; at the stop, `model` when the subagent's transcript names it |

An event from inside a subagent also has `in_subagent`, `agent_id` and `agent_type`. A record too long loses `lookup`, then `args`, then `instructions`, then `cwd`, and gets `cut: true`. Every kept text has its credentials replaced with `[redacted]` (the rules in `skills/setup/tools/redact-rules.txt`), then is cut to its cap. A path in the home folder is written from `~`.

### A tool call

| Field | What |
| --- | --- |
| `tool`, `tool_use_id`, `tool_class` | The tool's name, the call's id, and its class (below) |
| `ok` | True or false, empty when the agent does not say |
| `exit`, `error`, `error_chars`, `interrupted`, `duration_ms` | When reported. `error` is at most 500 characters |
| `skill` | The skill a skill call loaded |
| `subagent_type`, `sub_id`, `sub_model`, `sub_tokens`, `sub_tool_calls`, `sub_duration_ms` | For a call that started a subagent |
| `args` | By class, below |
| `lookup` | Searches and reads of the brain |

| Class | `args` |
| --- | --- |
| `shell` | `command` (at most 2,000 characters), `command_chars`, `background` |
| `read`, `list` | `path`, and `lines` for a read |
| `write` | `path`, `bytes`, `lines` |
| `edit` | `path`, `old_bytes`, `new_bytes`, `edits`, `replace_all`; a Codex patch: `paths` (at most 8), `files`, `bytes` |
| `search` | `pattern`, `path`, `glob` |
| `skill` | `args` |
| `agent` | `description`, `prompt_chars`, `background` |
| `web` | `url`, `query` |
| `mcp`, `other` | `keys`: up to 20 argument names, each with its string length |

`scripts/log/record.ts` maps every tool name to its class.

A `lookup` item has `kind` (`qmd_query`, `qmd_search`, `grep`, `obsidian`, `read`), `tool`, `query` (at most 300 characters), `paths` (relative to the brain), and for a command with one lookup, `hits` (output lines) and `exit`. It counts only a search that names the brain: a QMD collection named like the brain folder (`-c`), a folder inside the brain, or a `qmd://<collection>/<path>` that is a file of the brain. A command with a heredoc or a here-string, or Codex's `bash -lc '<script>'`, gives no lookup.

### What each agent reports

| | Claude Code | Codex | Grok | Antigravity |
| --- | --- | --- | --- | --- |
| `ok` | Always | Only for a patch | Shell commands only | Always |
| `duration_ms` | Yes | No | Yes | No |
| `model` | At session end | Every event but session end | No | Every event |
| Tokens and cost | Both, at session end | Tokens, at session end | No | Session totals at each turn's end, none once the transcript passes 8 MiB; no cost |
| Subagents | In the parent's session, `in_subagent` | Not seen | A session of their own, folded into the parent's by the views | In the root's session, `in_subagent` |
| Skill loads | The `Skill` tool or a typed `/plugin:skill` | A read of the skill's `SKILL.md` | The same | The same |

## What is never recorded

Tool output, file content, the text of an edit or patch, a subagent's prompt and reply (their size at most); the value of an MCP or unknown tool's argument (its length); environment variables; anything from a transcript but the model, token counts and cost; an instruction file's content (size and hash only); a credential the rules find. Keep secrets out of prompts and commands all the same.

## Tables and views

`query.ts` loads these for each query. Times show in this computer's time zone.

| Name | One row per | Notes |
| --- | --- | --- |
| `events` | Log record | Every field as a column, plus `filename`. `args` is JSON (`args->>'path'`) |
| `events_rooted` | Log record | Plus `root`, the session it belongs to: it differs only for a Grok subagent |
| `sessions` | Session (machine, agent, session) | Times, counts, tokens and cost (from the last end). `closed` is never set for Antigravity |
| `tool_calls` | Tool call | The tool fields, and from `args`: `command`, `program` (the command's first word), `command_chars`, `path` |
| `skill_loads` | Skill load | `name` (group by it across agents), `plugin` when known, `how`: `tool`, `command` (typed) or `read` (a successful read of `.../skills/<name>/SKILL.md` by the other agents) |
| `agent_runs` | Subagent | Its launch joined to its start, stop and own calls |
| `prompts` | Prompt | |
| `lookups` | Brain search or read | One row per `lookup` item |
| `instruction_files` | Instruction file at a session's start | |
| `plugin_skills` | Skill of a configured plugin | `plugin`, `skill` |
| `eval_runs` | Eval run | From `manifest.json`, plus `place` (`plugin` or `data`) and `folder` |
| `eval_trials`, `eval_trials_all` | Trial | From `derived/trials.jsonl`, each metric as a column. `eval_trials` holds complete, loaded runs only |
| `eval_pairs`, `eval_pairs_all` | Compared pair | From `derived/pairs.jsonl`. `eval_pairs`: complete, loaded runs only |
| `feedback` | Feedback entry | From the entry's front matter, file name and `Session id:` and `Agent:` lines. The issue's state on GitHub is not here |

Eval runs and feedback entries are read from the folders `--paths` lists, `machine` and `run_id` from the folder's name. A run with a derived file missing or broken, or complete but short of planned rows, has `loaded` false and stays out of `eval_trials` and `eval_pairs`. `case` is an SQL word: use `case_id`. A file that cannot be read is left out and listed under `skipped` by `--paths`; a value its column cannot hold is empty.

## Views of plugins and your own

| Files | Query as |
| --- | --- |
| `<plugin source>/.compound/views/*.sql` of every configured plugin (the first checkout that lists it wins) | `<plugin name, - as _>.<view>`, such as `atlas_core.<view>` |
| `compound/views/*.sql` beside the Atlas config (`--paths` prints the folder) | `personal.<view>` |

Plugins load in name order and yours last, so a view can use the built-in tables and any view loaded before it. Write only `CREATE VIEW <name> AS SELECT ...;` statements:

```sql
CREATE VIEW per_agent AS
SELECT agent, count(*) AS n FROM sessions GROUP BY ALL;
```

When a view file fails, the query runs again without view files and says why. `--no-views` skips them.

## Notes

- A query writes nothing in the data folders: it works in a private temp folder, removed when it ends.
- Two enabled copies of the plugin in Codex or Antigravity log each event twice.
- Keep the data folder out of every Git checkout. Setup's `set ATLAS_COMPOUND_DATA` checks the folder; after a manual change or a new ignore rule, run that `set` again.
- Once `curl` is in a line, the word after a later `-E` or `-U` is replaced, a later program's too (`grep -E 'a:b'` loses its pattern).
