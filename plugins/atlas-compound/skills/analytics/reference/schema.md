# What the log holds and what you can query

`{SKILL_DIR}` is the `analytics` skill's folder. This file has three parts: the log record the hook writes, what is never recorded, and the tables and views `{SKILL_DIR}/tools/query.sh` builds for a query.

## The log record

The hook (`scripts/log-hook.sh` at the plugin's root) is off unless the Atlas config has `ATLAS_COMPOUND_LOG=1`. On, it appends one line of JSON per event to:

```
<data dir>/logs/<machine>/<YYYY-MM>/<session>.jsonl
```

The data folder is `ATLAS_COMPOUND_DATA` when set, else `.local/` beside atlas-compound's own source when a configured checkout holds it, else `~/.local/state/atlas/compound`. `--paths` prints the one in use. Files are private to the user (mode 600), a line is at most 3,000 bytes, and a line is written whole or not at all, so sessions that write at the same moment never mix.

### Fields every record has

| Field | What |
| --- | --- |
| `v` | The schema version: 1 |
| `ts` | When the hook ran, in UTC with milliseconds (`2030-01-02T03:04:05.123Z`). A tool call's record is written when the call ends |
| `machine` | This machine's tag (`ATLAS_MACHINE`, or one made from the host name). It is in the path too |
| `agent` | `claude`, `codex` or `grok`, told from the event itself |
| `session` | The session id the agent sent, `unknown` when it sent none |
| `event` | `session_start`, `session_end`, `prompt`, `tool`, `subagent_start` or `subagent_stop` |
| `cwd` | The folder the agent was working in |
| `repo` | The name of the git checkout that folder is in (a worktree gets its main checkout's name), empty outside one |

### Fields by event

| Event | Fields |
| --- | --- |
| `session_start` | `source` (how it started: `startup`, `resume`, `new`...), `model` when the agent sends it |
| `session_end` | `reason`, and from the last lines of the session's transcript: `model`, `tokens_in` (cached tokens included), `tokens_cached`, `tokens_out`, `cost_usd` |
| `prompt` | `prompt_chars` (the length of what the user typed) and `command` (the name after the slash when the prompt starts with `/name`). Never the text |
| `tool` | See the next table |
| `subagent_start` | `agent_id`, `agent_type` |
| `subagent_stop` | `agent_id`, `agent_type`, `model` when the subagent's transcript names it |

An event that comes from inside a subagent also has `in_subagent` (true), `agent_id` and `agent_type`. A record that was too long loses its `lookup`, then its `args`, then its `error` and its `cwd`, and says so with `cut` (true).

### A tool call

| Field | What |
| --- | --- |
| `tool` | The tool's name as the agent calls it |
| `tool_class` | One vocabulary for the three agents: `shell`, `read`, `write`, `edit`, `search`, `list`, `skill`, `agent`, `web`, `mcp`, `other` |
| `tool_use_id` | The call's id |
| `ok` | True when the call worked, false when it failed, empty when the agent does not say |
| `exit` | A command's exit status, when the agent reports it |
| `error` | The first line of the error, at most 200 characters, when the call failed |
| `interrupted` | True when the user stopped the call |
| `duration_ms` | How long the call took, when the agent reports it |
| `skill` | The skill a skill call loaded (`plugin:skill`) |
| `subagent_type`, `sub_id`, `sub_model`, `sub_tokens`, `sub_tool_calls`, `sub_duration_ms` | For a call that started a subagent: its type, and what the agent reported when it returned |
| `args` | A summary of the arguments, by tool class (below). Never the arguments themselves |
| `lookup` | When the call searched or read the brain: a list, one item per search or read |
| `model` | The model, when the agent sends it with the event |

`args` by class:

| Class | Tools | What `args` holds |
| --- | --- | --- |
| `shell` | `Bash`, `run_terminal_command`, `shell`, `exec_command` | `command`: the command line, at most 500 characters, with the body of every heredoc and here-string replaced by its size and secrets replaced by `[redacted]`. `command_chars`: its full length. `background` |
| `read` | `Read`, `read_file`, `hashline_read` | `path`, `lines` (how many came back) |
| `write` | `Write`, `write`, `write_file` | `path`, `bytes`, `lines` |
| `edit` | `Edit`, `MultiEdit`, `NotebookEdit`, `search_replace`, `hashline_edit`, `apply_patch` | `path`, `old_bytes`, `new_bytes`, `edits`, `replace_all`. A Codex patch: `paths` (the files its headers name, at most 8), `files`, `bytes` |
| `search` | `Grep`, `Glob`, `grep`, `glob`, `hashline_grep` | `pattern`, `path`, `glob` |
| `list` | `LS`, `list_dir` | `path` |
| `skill` | `Skill` | `args_chars` |
| `agent` | `Agent`, `Task`, `spawn_subagent` | `description`, `prompt_chars`, `background` |
| `web` | `WebFetch`, `WebSearch`, `web_fetch`, `web_search` | `host` and `path` of the address (no query string), `query` of a search |
| `mcp`, `other` | A tool of an MCP server, or any tool not listed here | `keys`: the names of the top-level arguments and the size of each value |

An item of `lookup` has `kind` (`qmd_query`, `qmd_search`, `grep`, `obsidian`, `read`), `tool`, `query` (at most 300 characters), `paths` (relative to the brain), and, when the command held a single lookup, `hits` (lines of output) and `exit`. A command with a heredoc gives no lookup at all.

### What each agent reports

| | Claude Code | Codex | Grok |
| --- | --- | --- | --- |
| `ok` | Always | Only when Codex writes the exit status ahead of the output (patches, some commands). Empty otherwise | Shell commands, from their exit status. Empty for other tools |
| `duration_ms` | Yes | No | Yes |
| `model` | At session end, from the transcript | On every event but the session end | No |
| Tokens and cost | Tokens and cost at session end | Tokens at session end | No |
| Subagents | In the parent's session, marked `in_subagent` | Not seen | In a session of their own, whose id is the subagent's id. The views fold it into the parent's |
| Skill loads | The `Skill` tool, or a typed command (`/plugin:skill`) | Only as a read of the skill's `SKILL.md`, which Codex does with a shell command | Only as a read of the skill's `SKILL.md`. A skill that Grok loads another way does not show |

## What is never recorded

- The text of a prompt, of an answer or of a subagent's prompt or reply.
- The output of a tool, the content of a file that was read or written, the old and new text of an edit, the body of a patch.
- The body of a heredoc or a here-string in a command.
- The value of an argument of an MCP tool or of a tool the hook does not know.
- A variable of the environment. The hook reads its settings from the config file, one key at a time.
- Anything from a transcript but a model name, token counts and a cost.

Every string that is kept (a command line, a path, a pattern, a query, an error line, a description) also goes through a list of redaction rules, in `scripts/log_redact.py`: private key blocks, passwords and tokens in an address, authorization and cookie headers, bearer values, `-u user:password`, a flag or a name that says key, token, secret, password, auth, credential, cookie or session, the token forms of well-known services, and long hex or base64 runs. It is a second layer, not a guarantee: a secret typed as a bare word in a command can get through. The log stays on this computer.

## Tables and views

`query.sh` loads these for each query. `SHOW TABLES` lists them, `DESCRIBE <name>` gives the columns. A time is shown in this computer's time zone.

| Name | One row per | Notes |
| --- | --- | --- |
| `events` | Log record | Every field above as a column, plus `filename`. `args` is JSON: read a part with `args->>'command'`. A line that is not a record is skipped |
| `events_rooted` | Log record | `events` plus `root`: the session the record belongs to, which differs from `session` only for a Grok subagent |
| `sessions` | Session (machine, agent, session) | `started`, `ended`, `seconds`, `repo`, `cwd`, `model`, `source`, `reason`, `closed` (it ended), `prompts`, `tool_calls`, `failed_calls`, `subagent_calls`, `skill_calls`, `subagents`, `tokens_in`, `tokens_cached`, `tokens_out`, `cost_usd` |
| `tool_calls` | Tool call | The tool fields, `in_subagent`, `agent_id`, `agent_type`, and `command` and `path` taken out of `args` |
| `skill_loads` | Skill load | `skill` as seen, `plugin` when known, `name` (the skill without its plugin: use it to group across agents), `how`: `tool` (the agent's skill tool), `command` (typed by the user) or `read` (a tool call that read `.../skills/<name>/SKILL.md`). A typed command counts when it names a plugin (`plugin:skill`) or a skill of `plugin_skills`. Only Claude Code reports a load as such: in Codex and Grok a load is known from the read alone |
| `agent_runs` | Subagent | The launch joined to the subagent's start, stop and own tool calls: `subagent_type`, `description`, `prompt_chars`, `background`, `launched`, `started`, `stopped`, `ok`, `duration_ms`, `model`, `tokens`, `reported_tool_calls`, `reported_ms`, `tool_calls`, `failed_calls`. A launch that did not report the subagent's id and that subagent's start are two rows |
| `prompts` | Prompt | `prompt_chars`, `command`, `in_subagent` |
| `lookups` | Search or read of the brain | `kind`, `tool`, `query`, `paths`, `hits`, `exit`, `via` (the agent's tool that ran it), `n` (its place in the call) |
| `plugin_skills` | Skill of a configured plugin | `plugin`, `skill` |
| `eval_runs` | Eval run | From each run's `manifest.json`: `run_id`, `machine`, `plugin`, `suite`, `scorer`, `status`, `complete`, `started`, `ended`, `versions`, `agents`, every other key of the manifest as a column, `place` (`plugin`: beside the plugin's source; `data`: in the data folder, for a plugin no configured checkout holds) and `folder` |
| `eval_trials`, `eval_trials_all` | Trial | From `derived/trials.jsonl`: `run_id`, `machine`, `plugin`, `suite`, `agent`, `version`, `case_id`, `kind`, `split`, `rep`, `status`, `secs`, `passed`, `complete`, `folder`, and every metric the scorer wrote as a column of its own. `eval_trials` holds complete runs only |
| `eval_pairs`, `eval_pairs_all` | Compared pair | From `derived/pairs.jsonl`: `level`, `agent`, `case_id`, `rep`, `a`, `b`, `winner`, and the rest by name. `eval_pairs` holds complete runs only |
| `feedback` | Feedback entry | `id`, `date`, `machine`, `plugin`, `category`, `status`, `title`, `issue`, `issue_url`, `pr`, `session`, `filename` |

Eval runs are read from `<plugin source>/.local/evals/<machine>/<run-id>/` for every plugin of the configured checkouts, and from `<data dir>/evals/<plugin>/<machine>/<run-id>/`. An extra column takes its type from its values: text, whole number, number, true or false, and JSON when they disagree or are lists or maps. A value that does not fit a fixed column is left empty. `case` is a word of SQL: the same value is in `case_id`.

Feedback entries are read from `<source>/.local/feedback/<machine>/*.md`, for every configured checkout and every plugin in it, from the lines between the first two `---` lines: `id`, `status`, `category`, `title`, `plugin`, `machine`, `created` (or `date`), `issue_number` (or `issue`), `issue_url`, `pr`. What an entry lacks comes from its place: the machine from its folder, the plugin from the checkout's catalog, the date from the start of the file name, the title from the file name. `session` is the id on the entry's `Session id:` line, when it has one. The issue's state on GitHub is not here: this skill does not use the network.
