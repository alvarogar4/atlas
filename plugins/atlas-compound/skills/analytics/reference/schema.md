# What the log holds and what you can query

`{SKILL_DIR}` is the `analytics` skill's folder. This file has six parts: the log record the hook writes, what is never recorded, the tables and views `{SKILL_DIR}/tools/query.sh` builds for a query, the views a plugin or you can add, what a query writes, and the limits of the checks.

## The log record

The hook (`scripts/log-hook.sh` at the plugin's root) is off unless the Atlas config has `ATLAS_COMPOUND_LOG=1`. On, it appends one line of JSON per event to:

```
<data dir>/logs/<machine>/<YYYY-MM>/<session>.jsonl
```

The log goes to the `logs/` folder of `ATLAS_COMPOUND_DATA` when it is set, else of `${XDG_STATE_HOME:-~/.local/state}/atlas/compound` (a relative `XDG_STATE_HOME` is ignored). The hook never looks for a checkout and never starts git: setup pins `ATLAS_COMPOUND_DATA` when it turns the log on and checks then, once, that git would not commit that folder, and the hook trusts the config. Other data that belongs to no single plugin (eval runs of a plugin no configured checkout holds) goes to `ATLAS_COMPOUND_DATA` too, else to the state folder. `--paths` prints the folders in use. Files are private to the user (mode 600, folders 700), a line is at most 3,000 bytes with its newline, and each line is written under an exclusive lock on the file, so sessions that write at the same moment never mix. The folders below the data folder are opened one by one and never through a link, and a line goes only into a regular file of the user's that has one name. Every check is made on the folder that really gets the line, with every link on the way to the data folder followed. A write cut short is finished under the lock and a failed one is truncated back; a line that still ends cut (the hook stopped mid-write) is followed by one on a line of its own, and the query skips the cut one.

The line is written by `scripts/log_hook.py`, or, when setup built it, by its native twin (`hook/` at the plugin's root, installed in `${XDG_CACHE_HOME:-~/.cache}/atlas/compound/hook/<plugin version>/`). The twin ports the Python modules line for line and writes the same bytes (`hook/selftest.py` compares the two on the base selftest's events and thousands of generated ones). It runs only while it was built from the plugin folder's own sources (it reads them once, then keeps their file stamps in a file next to itself, the one other file it writes), and hands the event to Python, unread, when they differ, or when `ATLAS_COMPOUND_DATA` starts with `~name`, which only Python looks up.

### Fields every record has

| Field | What |
| --- | --- |
| `v` | The schema version: 1 |
| `ts` | When the hook ran, in UTC with milliseconds (`2030-01-02T03:04:05.123Z`). A tool call's record is written when the call ends |
| `machine` | This machine's tag (`ATLAS_MACHINE`, or a random one kept in the state folder's `machine-id`). It is in the path too |
| `agent` | `claude`, `codex`, `grok` or `antigravity`, told from the event itself |
| `session` | The session id the agent sent, `unknown` when it sent none (an Antigravity subagent's conversation: its root conversation's id). An id is letters, digits and `_ . : -`, at most 120 characters, that no redaction rule reads as a secret (an undashed run of 32 or more hex digits counts as one): one that is not, and one the agent already spelled `odd-<n>-<hex>`, is written as `odd-<length>-<8 hex digits of its SHA-256>`, and so are `agent_id`, `sub_id` and `tool_use_id`, so joins still hold and two sessions never share a name. The file name is the id, with a short hash added when the id is longer than 64 characters or has a `:` |
| `event` | `session_start`, `session_end`, `turn_end`, `prompt`, `tool`, `subagent_start` or `subagent_stop` |
| `cwd` | The folder the agent was working in, written as a path is (below), at most 300 characters |
| `repo` | The name of the git checkout that folder is in (a worktree gets its main checkout's name), empty outside one |

### Fields by event

| Event | Fields |
| --- | --- |
| `session_start` | `source` (how it started: `startup`, `resume`, `new`...), `model` when the agent sends it, and `instructions` (below) |
| `session_end` | `reason`, and from the last lines of the session's transcript: `model`, `tokens_in` (cached tokens included), `tokens_cached`, `tokens_out`, `cost_usd`. A count the transcript gives that is not a whole number of zero or more leaves its field empty, never 0 |
| `turn_end` | Antigravity's `Stop`, which ends a turn and not the session, one per turn: the same fields as `session_end` |
| `prompt` | `prompt_chars` (the length of what the user typed) and `command` (the name after the slash when the prompt starts with `/name` and the name is lower-case letters, digits and `: _ -`, at most 64; a name that holds a token by its shape, such as a GitHub token or a long hex run, is its length, as `[36 chars]`; a word such as `key` or `session` in a name does not count). Never the text |
| `tool` | See the next table |
| `subagent_start` | `agent_id`, `agent_type` |
| `subagent_stop` | `agent_id`, `agent_type`, `model` when the subagent's transcript names it |

An event that comes from inside a subagent also has `in_subagent` (true), `agent_id` and `agent_type`. A record that was too long loses its `lookup`, then its `args`, then its `instructions`, then its `cwd`, and says so with `cut` (true); one still too long keeps only `v`, `ts`, `machine`, `agent`, `session`, `event` and `cut`.

A name the agent made (a tool, a model, an agent type, a skill, `source`, `reason`, an argument's name) is kept when it reads as one and holds no token by its shape (as for `command` above, with the user part of an address too), else it is replaced by its length, as `[42 chars]`; so is an argument's name that a redaction rule reads as a secret. A number is kept when it is finite and at most 2^53, else the field is empty. Every cap below counts the `…` that shows a cut.

A path (`cwd`, a file's `path`, a patch's `paths`, an instruction file, a lookup's paths) is written from `~` when it is in the home folder, and keeps no user's name: a path in another user's home is written `/home/*/...`, `/Users/*/...` or `~*/...`, and a folder named after the home folder as Claude Code names one (`~/.claude/projects/-home-<name>-...`, an agent's task output folder) starts with `~` in its place (`~/.claude/projects/~-...`). It then goes through the redaction rules and its cap.

### A tool call

| Field | What |
| --- | --- |
| `tool` | The tool's name as the agent calls it |
| `tool_class` | One vocabulary for the four agents: `shell`, `read`, `write`, `edit`, `search`, `list`, `skill`, `agent`, `web`, `mcp`, `other` |
| `tool_use_id` | The call's id |
| `ok` | True when the call worked, false when it failed, empty when the agent does not say |
| `exit` | A command's exit status, when the agent reports it |
| `error_chars` | When the call failed: the length of the error message. Never its text, which can quote what the tool was given (the text of an edit, a command's output) |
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
| `shell` | `Bash`, `run_terminal_command`, `shell`, `exec_command`, `run_command` | `programs`: the program each simple command runs, at most 8, in order: the file name of its first word (`NAME=value` words before it skipped) and the subcommands the hook knows for it, at most two (`git commit`, `gh pr create`, `docker compose up`, `uv run`). A name that does not read as one, or holds a token by its shape, is its length; `bash -c '<script>'` (any of `bash`, `sh`, `zsh` with a `-c` flag) stands for the script's programs, a `$(..)` or a subshell starts a command of its own, and `$((..))` or `name=(..)` runs none. A program's name is kept as it is written when it reads as one, so a script named after a client shows. `argc`: the number of words. `command_chars`: the full length. `path`: the `SKILL.md` that `cat`, `bat`, `head`, `tail`, `nl`, `less`, `more` or `sed` prints, the one path a command keeps (an agent that loads a skill by reading it shows as a skill load). `background`. Never another word of the command. A command with a heredoc or a here-string is read only up to its first `<<` |
| `read` | `Read`, `read_file`, `hashline_read`, `view_file` | `path`, `lines` (how many came back) |
| `write` | `Write`, `write`, `write_file`, `write_to_file` | `path`, `bytes`, `lines` |
| `edit` | `Edit`, `MultiEdit`, `NotebookEdit`, `search_replace`, `hashline_edit`, `apply_patch`, `replace_file_content`, `multi_replace_file_content`, `notebook_edit` | `path`, `old_bytes`, `new_bytes`, `edits`, `replace_all`. A Codex patch, also when it comes as a shell command (`["apply_patch", "<patch>"]`): `paths` (the files its headers name, at most 8), `files`, `bytes` |
| `search` | `Grep`, `Glob`, `grep`, `glob`, `hashline_grep`, `grep_search`, `find_by_name` | `pattern_chars`, `path`, `glob_chars` |
| `list` | `LS`, `list_dir` | `path` |
| `skill` | `Skill` | `args_chars` |
| `agent` | `Agent`, `Task`, `spawn_subagent`, `invoke_subagent` | `description_chars`, `prompt_chars`, `background` |
| `web` | `WebFetch`, `WebSearch`, `web_fetch`, `web_search`, `search_web`, `read_url_content` | `host` of an address, with its port: never its path, query string, fragment or user part. `query_chars` of a search |
| `mcp`, `other` | A tool of an MCP server (Antigravity's `call_mcp_tool` too), or any tool not listed here | `keys`: the names of the top-level arguments and the size of each value |

An item of `lookup` has `kind` (`qmd_query`, `qmd_search`, `grep`, `obsidian`, `read`), `tool`, `query` (at most 300 characters), `paths` (relative to the brain), and, when the command held a single lookup, `hits` (lines of output) and `exit`. The search phrase is kept on purpose, redacted and capped: it is what a report on how agents find notes is about, and the one free text the log holds. A search counts only on evidence that it searched the brain: a QMD search names the brain's collection (`-c` or `--collection` with the brain folder's name), and a `grep`, `rg` or editor search names a folder inside the brain, as written or from a `cd` into it. A path is kept only when it resolves inside the brain: a file outside the brain is dropped. The hook does not ask QMD where a collection lives, so a `qmd://<collection>/<path>` name counts as a read of the brain when `<path>` is a file of the brain, whatever the collection. A command with a heredoc or a here-string gives no lookup at all, and only its first 4,096 characters are read.

### The instruction files of a session

`instructions` on a `session_start` record lists the instruction files the agent loads by itself when a session starts, at most 16, in the order it loads them: for each, `kind` (`managed`, `user`, `user-rule`, `project`, `project-local`, `rule`, `memory`), `path`, `bytes` and `sha`, the first 16 hex digits of the SHA-256 of its bytes. Never a word of the file. A path is written from the root of the checkout the session is in, else as any path is (above), with the 300-character cap. A link is followed (the file it leads to is hashed, opened at its real path without following a link again, so a link swapped in meanwhile is not read), except to a file whose name does not end in `.md`, which is listed by its kind and path alone; only a regular file is read, and a file reached by two paths is listed once. A file over 1 MiB has its size and no `sha`. The field is left out when no file is found.

Which files, from each agent's docs (checked 2026-12-05):

- Claude Code: the managed `CLAUDE.md`, `~/.claude/CLAUDE.md` and the rules in `~/.claude/rules/`; `CLAUDE.md`, `.claude/CLAUDE.md` and `CLAUDE.local.md` in each folder from `/` down to the session's folder (`AGENTS.md` and `.claude/AGENTS.md` instead when there is none; `~/.claude/CLAUDE.md` does not count); the rules in the project's `.claude/rules/`, less a rule with `paths:` in its front matter, which loads later; and the project's `MEMORY.md`.
- Codex: `AGENTS.override.md`, else `AGENTS.md`, in `${CODEX_HOME:-~/.codex}`, then in each folder from the checkout's root down to the session's folder.
- Grok: `AGENTS.md`, `Agents.md`, `AGENT.md`, `CLAUDE.md`, `Claude.md`, `CLAUDE.local.md` and `.grok/rules/` in each folder from the checkout's root down, and the root's `.claude/rules/` and `.cursor/rules/`. Its global rules are not listed: the docs do not name the files.
- Antigravity: `AGENTS.md` and `GEMINI.md` in `~/.gemini/` and `~/.gemini/config/`, the rules in `~/.gemini/config/rules/`, then `AGENTS.md`, `GEMINI.md`, `.agents/AGENTS.md`, `.agents/GEMINI.md`, `.agents/rules/` and `.agent/rules/` in each folder from the session's folder up to the checkout's root.

Outside a checkout, Codex, Grok and Antigravity look in the session's folder alone. The list is what the docs say the agent loads, checked against the disk when the session starts: a file the agent skips at run time (a setting that turns one off, a size limit of its own) is still listed.

### What each agent reports

| | Claude Code | Codex | Grok | Antigravity |
| --- | --- | --- | --- | --- |
| `ok` | Always | Only for a patch, whose result Codex starts with the exit status. Empty for a shell command: its result is the command's own output, whatever it says | Shell commands, from their exit status. Empty for other tools | Every call: false when it reports an error. A shell command's exit status comes from the first line of its result |
| `duration_ms` | Yes | No | Yes | No |
| `model` | At session end, from the transcript | On every event but the session end | No | On every event |
| Tokens and cost | Tokens and cost at session end | Tokens at session end | No | Tokens at each turn's end, from the transcript: the totals of the session so far, none once the transcript passes 8 MiB. No cost |
| Subagents | In the parent's session, marked `in_subagent` | Not seen | In a session of their own, whose id is the subagent's id. The views fold it into the parent's | In a conversation of their own, logged in its root conversation's session, its events marked `in_subagent` with the conversation's id as `agent_id`. Not checked against a live run |
| Skill loads | The `Skill` tool, or a typed command (`/plugin:skill`) | Only as a read of the skill's `SKILL.md`, which Codex does with a shell command | Only as a read of the skill's `SKILL.md`. A skill that Grok loads another way does not show | Only as a read of the skill's `SKILL.md` |

## What is never recorded

The log keeps no free text, with one exception: the phrase an agent searched the brain with (`lookup.query`, above), redacted and capped at 300 characters. Besides that, it keeps paths, a web address's host, names that read as names, ids, counts and lengths. Never recorded:

- The text of a prompt, of an answer, or of a subagent's description, prompt or reply: their length at most.
- The output of a tool, the content of a file that was read or written, the old and new text of an edit, the body of a patch.
- A shell command line, but its programs, its counts and a `SKILL.md` it prints: no other argument, so no text written inline in it (an `echo` or `printf` into a file, a `sed` expression, a `-c` or `-e` script, a commit message, an address) and no heredoc or here-string.
- The error message of a tool: its length only.
- A search pattern or glob and a web search's query: their length only. Of a web address, only the host.
- The value of an argument of an MCP tool or of a tool the hook does not know.
- A name an agent made that holds a token by its shape: its length only.
- A user's name in a path: a path in the home folder is written from `~`, and one in another user's home as `/home/*/...`. A checkout that is a home folder is named `~` or `*`.
- A variable of the environment. The hook reads its settings from the config file, one key at a time.
- Anything from a transcript but a model name, token counts and a cost.
- The content of an instruction file: its size and a hash only.
- Antigravity's `lastUserInput` (the prompt it sends with every event), but its length and a typed command on the turn's first model call.

`selftest.py` checks this on the line the hook writes: it puts a canary (tokens, text, this run's user name and host name, a path in another user's home) in every string of every event of each agent and tool class, and checks that none of it reaches the log, for Python and for the native hook.

Every string that is kept (a path, a host, the lookup phrase) also goes through a list of redaction rules, in `scripts/log_redact.py`; a name is checked against their token shapes alone (above). They replace:

- the value of every `NAME=value` assignment, whatever the name: before a command, after `export`, `env` (`env NAME==value` too), `declare` or `set`, and in `-e NAME=value` or `--env NAME=value`;
- a password given to `-p` (attached or as the next word) for `mysql`, `mariadb`, `mysqldump`, `sshpass` and `docker login`, a `--password` value, the value of `aws configure set <name> <value>`, and the `--body` or `-b` of `gh secret set`;
- the user part of an address (`https://user:password@`, `https://token@`), and every value of its query string (the names stay);
- the value of every `-H` or `--header`, `-H` at the end of a cluster of short flags such as `-sH` too (the header's name stays), and the argument of `--data…`, `--form…` and `--json`, and of `-d` and `-F` when `curl` stands earlier in the line, replaced by its length;
- a `machine … login … password …` line, private key blocks, authorization and cookie headers, bearer values, `-u user:password` (also at the end of a cluster such as `-su`, with no user, and quoted with spaces, as `-u 'user:two words'`), the whole argument of `-U`, `-E`, `--proxy-user` and `--cert` when `curl` stands earlier in the line, the value of a key in a code literal whose name says one of the words below (`headers={'X-Api-Key': '...'}`, `{password: '...'}` in a one-liner), a `--flag` or a `NAME:` / `NAME=` whose name says key, token, secret, password, pw, pwd, auth, credential, cookie or session, the token forms of GitHub, GitLab, Slack, AWS, Google, Hugging Face and Stripe, the path of a Slack webhook and Telegram bot tokens, `sk-` keys and JSON web tokens, and long hex or base64 runs.

The rules were written for command lines, which the log no longer keeps; they still run on every kept string. What they do not recognize: a secret written as a plain word, with no name, flag or shape that says what it is, such as a search phrase or a file name that is a password as it stands. It is a second layer, not a guarantee. The log stays on this computer.

## Tables and views

`query.sh` loads these for each query. `SHOW TABLES` lists them, `DESCRIBE <name>` gives the columns. A time is shown in this computer's time zone.

| Name | One row per | Notes |
| --- | --- | --- |
| `events` | Log record | Every field above as a column, plus `filename`. `args` is JSON: read a part with `args->>'path'`. `machine` is the machine folder the file sits in, whatever the record says. A line that is not a record is skipped |
| `events_rooted` | Log record | `events` plus `root`: the session the record belongs to, which differs from `session` only for a Grok subagent (a subagent's subagent too, up to 16 levels down) |
| `sessions` | Session (machine, agent, session) | `started`, `ended`, `seconds`, `repo`, `cwd`, `model`, `source`, `reason`, `closed` (it ended: never for Antigravity, which ends turns only), `turns` (Antigravity's ended turns), `prompts`, `tool_calls`, `failed_calls`, `subagent_calls`, `skill_calls`, `subagents`, `tokens_in`, `tokens_cached`, `tokens_out`, `cost_usd` (from the last session end, or in Antigravity the last turn's end: the totals so far) |
| `tool_calls` | Tool call | The tool fields (`error_chars`, never an error's text), `in_subagent`, `agent_id`, `agent_type`, and taken out of `args`: `programs` (a shell command's programs, as `git commit`), `argc`, `command_chars` and `path` (a file's path, or the `SKILL.md` a shell command printed) |
| `skill_loads` | Skill load | `skill` as seen, `plugin` when known, `name` (the skill without its plugin: use it to group across agents), `how`: `tool` (the agent's skill tool, a call that did not fail), `command` (typed by the user) or `read` (in Codex, Grok and Antigravity, a read of `.../skills/<name>/SKILL.md` that did not fail: the read tool, or a shell command the hook saw print the file, its `path`; the hook's rule for that is in the log record's `shell` row above). A typed command counts when it names a plugin (`plugin:skill`) or a skill of `plugin_skills`. Only Claude Code reports a load as such, so its reads of a `SKILL.md` (to edit one, say) are no load; in Codex, Grok and Antigravity a load is known from the read alone |
| `agent_runs` | Subagent | The launch joined to the subagent's start, stop and own tool calls: `subagent_type`, `description_chars`, `prompt_chars`, `background`, `launched`, `started`, `stopped`, `ok`, `duration_ms`, `model`, `tokens`, `reported_tool_calls`, `reported_ms`, `tool_calls`, `failed_calls`. A launch that did not report the subagent's id and that subagent's start are two rows |
| `prompts` | Prompt | `prompt_chars`, `command`, `in_subagent` |
| `lookups` | Search or read of the brain | `kind`, `tool`, `query`, `paths`, `hits`, `exit`, `via` (the agent's tool that ran it), `n` (its place in the call) |
| `instruction_files` | Instruction file a session loaded at its start | `session`, `repo`, `cwd`, `in_subagent`, `n` (its place in the list), `kind`, `path`, `bytes`, `sha`: the `instructions` lists, unnested |
| `plugin_skills` | Skill of a configured plugin | `plugin`, `skill` |
| `eval_runs` | Eval run | From each run's `manifest.json`: `run_id`, `machine`, `plugin`, `suite`, `scorer`, `status`, `complete`, `loaded` (both derived files were there and read whole, and for a run marked complete, `derived/trials.jsonl` has a row for every trial of the manifest's `plan` and each file the number of rows the manifest's `derived_rows` gives, when it gives one), `started`, `ended`, `versions`, `agents`, every other key of the manifest as a column (a key that is empty, unprintable or differs from a column already taken only in case is skipped: DuckDB folds the case of a column's name), `place` (`plugin`: beside the plugin's source; `data`: in the data folder, for a plugin no configured checkout holds) and `folder` |
| `eval_trials`, `eval_trials_all` | Trial | From `derived/trials.jsonl`: `run_id`, `machine`, `plugin`, `suite`, `agent`, `model` (the row's own, else the model the run's manifest records for that agent), `version`, `case_id`, `kind`, `split`, `rep`, `status`, `secs`, `passed`, `complete`, `loaded`, `folder`, and every metric the scorer wrote as a column of its own, under the same rule as `eval_runs`. `eval_trials` holds complete runs that were loaded only |
| `eval_pairs`, `eval_pairs_all` | Compared pair | From `derived/pairs.jsonl`: `level`, `agent`, `case_id`, `rep`, `a`, `b`, `winner`, and the rest by name. `eval_pairs` holds complete runs that were loaded only |
| `feedback` | Feedback entry | `id`, `date`, `created`, `machine`, `agent`, `plugin`, `repo`, `category`, `status` (`draft`, `pending`, `applied`, `dismissed`), `title`, `issue`, `issue_url`, `pr`, `applied`, `dismissed`, `reason` (why it was dismissed), `session`, `filename` |

Eval runs are read from `<private folder>/<plugin>/evals/<machine>/<run-id>/` for every plugin of every configured checkout that lists it (two clones of one marketplace each keep the runs that measured them) (`<private folder>` is `<checkout>/.compound/.local`, `<checkout>` the plugin's main checkout; for a repository that is one plugin it is `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/<folder name>-<8 hex digits>`; the other of the two is read too when it exists, for what was saved there before the config named the checkout or before it became one plugin), from `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/*/<plugin>/evals/<machine>/<run-id>/` (the runs of a `--repo` checkout that no line names), and from `<data dir>/evals/<plugin>/<machine>/<run-id>/`. A run's `machine` and `run_id` are those of its folder, in the run and in each of its rows, whatever a file says. A run whose `derived/trials.jsonl` or `derived/pairs.jsonl` is missing, is left out (below), has a line that is not a JSON object, or, for a run marked complete, lacks a planned trial or the rows its manifest counts, has `loaded` false: its rows stay in `eval_trials_all` and `eval_pairs_all`, out of the views of complete runs, and `query.sh` says why on stderr (a missing file only for a run marked complete: a run still going has none yet). An extra column takes its type from its values: text, whole number, number, true or false, and JSON when they disagree or are lists or maps. A value that does not fit a fixed column is left empty, and so is a date that does not exist or a number too large for its column. `case` is a word of SQL: the same value is in `case_id`.

Feedback entries are read from `<private folder>/<plugin>/feedback/<machine>/*.md` (the feedback tool names one `<date>-<words of the title>-<id>.md`; an older entry without the id is read too), for every plugin the catalog of a configured checkout lists (a plugin that two checkouts list is read from the folder of each), and from `<private folder>/_repo/feedback/<machine>/*.md` for entries about a whole checkout, from the lines between the first two `---` lines: `id`, `status`, `created` (or `date`), `plugin`, `repo`, `category`, `title`, `issue_number` (or the number of the `/issues/<n>` part of an older entry's `issue` address), `issue_url`, `pr`, `applied`, `dismissed`, `reason`. The machine is the folder's. A category an older entry may hold is read under its current name, as the feedback tool reads it: `wrong-approach` as `wrong-pattern`, `skipped-step` as `missing-check`. What an entry lacks comes from its place: the plugin from the checkout's catalog, the date from the start of the file name, the title from the file name, less the entry's own id at its end. `session` is the id on the `Session id:` line of the entry's own part (not the issue text below it), when it has one, and `agent` is `claude`, `codex`, `grok` or `antigravity` when its `Agent:` line names one of them only. The issue's state on GitHub is not here: this skill does not use the network.

An input file that is not a regular file inside the folder it is read from (a link, a named pipe, a folder with an input's name), that is larger than its limit (8 MiB for a manifest or a derived file, 256 KiB for an entry), that does not parse or that holds text no UTF-8 file can hold (a lone surrogate written as `\ud800` in its JSON) is left out, and so is a log file not named the way the hook names one. A run with a derived row whose `agent`, `version`, `case` or `rep` is not a text or a whole number is left out of `eval_trials` and `eval_pairs` the same way. The query still runs; `query.sh` says on stderr how many it left out and why, with one of them, and `--paths` lists them under `skipped`.

## Views of plugins and your own

Beside the tables and views above, `query.sh` loads views from SQL files, so a plugin can ship the queries its users ask most and you can keep your own.

| Files | Schema | Query a view as |
| --- | --- | --- |
| `<plugin source>/.compound/views/*.sql`, for every plugin of the configured checkouts (the first checkout that lists a plugin wins) | The plugin's name with each `-` turned into `_` | `atlas_core.<view>` for `atlas-core` |
| `compound/views/*.sql` in the folder of the Atlas config file: `~/.config/atlas/compound/views/` by default, and `ATLAS_CONFIG` moves it with the file | `personal` | `personal.<view>` |

Plugins load in name order and your own views last, each folder's files in name order, so a view can use the built-in relations and any view loaded before it: a view of the same schema by its bare name, another schema's as `<schema>.<view>`. The built-in relations stay in `main`, and the loader puts every view in its own schema itself: no plugin overwrites another plugin's views or the built-in ones. A plugin is skipped, with a line on stderr, when its schema name is another plugin's too (`a-b` and `a_b`, in any case), is one DuckDB has (`main`, `temp`, `system`, `information_schema`, `pg_catalog`, `memory`) or `personal`, or is not a plain SQL name (a `.` in the plugin's name, a leading digit). It is skipped too when its `.compound` or `views` folder is a link, or leads outside the plugin's source: the files would come from wherever the link points.

A view file is SQL from a repository, so only this is loaded, one or more per file:

```sql
CREATE [OR REPLACE] VIEW <name> AS SELECT ...;
CREATE [OR REPLACE] VIEW <name> AS WITH ... SELECT ...;
```

`<name>` is one plain name (letters, digits and `_`, up to 63 characters): not `schema.name`, and not a quoted name. `WITH` is accepted because DuckDB takes only a query after `AS` in a view. The file is split at each `;` outside a string (`'it''s'`, `$$...$$`, `$tag$...$tag$`), a quoted name or a comment (`--`, `/* */`, nested too), and comments are dropped. Anything else is skipped, statement by statement, with a line on stderr that names the file and the statement number, and the other statements and files still load:

- every other statement: `COPY`, `ATTACH`, `PRAGMA`, `SET`, `INSTALL`, `LOAD`, `CALL`, a table, a temporary view, a view with a column list;
- a second statement after a view, however it is hidden in comments;
- a line that starts with a dot (a command of the DuckDB shell), a `$` outside a string, a quote or a comment that is never closed;
- an `E'...'` string: the DuckDB shell's reader does not know its `\'` and would split the file there. Write `'...'`, with `''` for a quote;
- a view with the name of a built-in table or view (`events`, `sessions`, `eval_runs`..., in any case): DuckDB reads a bare name in a view's own schema first, so it would change what the other views of the schema read.

Then the views go through two throwaway DuckDB runs, locked as the query is. In the first, DuckDB's own parser must read what follows `AS` as exactly one `SELECT`. In the second, each view is made over empty tables with the query's columns. A view that fails (a column that does not exist, a file it tries to read) is skipped with DuckDB's reason on stderr, and the query runs without it. Should DuckDB still fail to make a view in the query's own run, the query runs again without any view file, with a line on stderr that says so. A name goes to the first view of its schema that DuckDB makes, in any case: a later view of that name is skipped with a line naming the one that has it, and a view that fails reserves nothing. `--no-views` loads no view file. `--paths` lists, under `views`, each plugin's folder and files, and the reason a plugin is skipped.

**Limits.** Each view file is read up to 256 KiB. Per folder (a plugin's, or your own), the first 64 files in name order, up to 1 MiB, and the first 256 statements are read; in all, 256 files, 4 MiB and 1,024 statements, in the load order above, so a plugin with many files can leave your own views out. Every statement counts, a skipped one too. What is past a limit is skipped with one line on stderr. Each of the two check runs stops after 20 seconds: then no view is loaded, a line says so, and the built-in relations still answer. Your own query stops after `--timeout` seconds (300 by default): a view is evaluated each time a query reads it, and one over many rows can be slow. Run the query with `--no-views`, or without that view, when one is.

**The lock.** The views are made after DuckDB is locked: `SET enable_external_access=false`, then the shell's `.safe_mode`, which also locks the configuration. Your query has always run under that lock. So a view reads only the loaded tables: `read_csv`, `read_text`, `read_json`, `glob` or an `ATTACH` of a file fails when the view is made, and the view is skipped. Nothing is traded for it: the built-in relations are tables loaded before the lock and views over them, and your own SQL never could read a file. On DuckDB 2.0.1, `SET enable_external_access=true` fails on a running database, and so does any change to the configuration after the lock. An older DuckDB (1.3.2) leaves the configuration open after `.safe_mode`: before every query, views or none, a throwaway run reads the lock, and unless it reads `true`, `SET lock_configuration=true` closes it before your query runs and before any view is made.

## What a query writes

Nothing in the data folders. Each query makes a private work folder in the temp folder (`atlas-analytics-<process id>-...`) for the rows it loads, and DuckDB's home and temp files go there too. The folder is removed when the query ends, also when a signal ends it, and the next query removes one that a killed query left: only a folder of yours, named after a process that has ended, that holds the mark file a query writes first in its own folder. A folder that only has the name is never removed. DuckDB runs in a process group of its own, with a watcher that kills the group when the query ends, however it ends (Ctrl-C, a signal, an error, a `kill -9`). A query whose DuckDB runs past `--timeout` seconds (300 by default) is stopped with status 124 and one line on stderr. The next query looks for no process and signals none: the watcher alone stops a DuckDB. `pull.sh` writes only when the user asks for a pull: it copies another machine's files with `rsync`, over `ssh` when the source names a host.

## Limits

- A file that another process of yours swaps inside your own data folders between the check and DuckDB's read (DuckDB opens each log file again by its name) is read as it then is, and so is a folder the config names (the data folder, the state folder or a folder below it) that is itself a link: the checks keep odd files out of a query, not changes you make to those folders while it runs. A named pipe swapped in that way makes DuckDB wait for a writer until the query's `--timeout`.
- The 8 MiB limit bounds each file, not the work of loading it: a derived file whose rows carry many different metric names gets a column per name in every row, so a large one of those makes every query slow to start.
- A line stays cut short only when the hook ends in the middle of its write (its 2-second deadline, the agent's own timeout) or cannot truncate a failed write back: the next line starts on a line of its own, and the query skips the cut one.
- The hook starts the Python 3.13 interpreter setup recorded (`ATLAS_COMPOUND_PYTHON`) by its path; with neither it nor a native build, nothing is logged.
- The 2-second deadline starts once Python or the native hook runs: reading the config and starting Python come first, and macOS has no `timeout` command to bound them from the shell.
- A config or plugin manifest swapped for a named pipe between the hook's check and its read stalls a foreground hook until the agent's own timeout.
- Codex and Antigravity copies all log: two enabled copies log each event twice.
- The native hook carries a lone surrogate of an event (`\ud800` in its JSON) as a code point that no text of the event or the config holds; an event that holds every one of the 786,000 unassigned and private-use code points it could use is not logged by it.
- The native hook decodes an event's JSON into code points before it reads it: an event of 64 MiB, the most it accepts, takes about 256 MiB of memory for that moment.
- A `<<` in a shell command ends what the hook reads of it, also when it is an arithmetic shift (`$((1 << 4))`): the programs after it are not listed. Nothing more is kept for it, only less.
- A user's name in a path outside a home folder (`/media/<name>/...`, `/mnt/c/Users/<name>/...`) is kept as written.
- A Codex command sent as `bash -lc '<script>'` gives its programs, but no brain lookup.
- The hook asks git nothing. Setup's `set ATLAS_COMPOUND_DATA` checks once that git would not commit the data folder or its `logs/` folder; a folder pinned by hand without it, or an ignore rule changed after it, is not checked again, and git could then commit the log.
- A `qmd://<collection>/<path>` read counts as a read of the brain when `<path>` is a file of the brain, even when the collection is another one: no config key names the brain's collections.
- A QMD search with no `-c`, or one whose collection has another name than the brain folder, is no lookup, even when it searched the brain: no config key names the brain's collections.
- Once `curl` stands in a line, the word after any later `-E` or `-U` is replaced, a later program's too (`curl … | grep -E 'a:b'` loses its pattern).
- A quoted value with a space after `-u user:` keeps the part after the space (`-u 'demo:blue marble'` keeps `marble`), and a `-u`-style flag of another program loses the text after its colon (`rg -uu status:pending` loses `pending`).
- How the other side reads the `host:path` of a pull, and which `ssh` command `rsync` starts (`RSYNC_RSH` in your environment is honored), depends on the `rsync` build: the source is your own machine, so give it a plain path.
- A query starts DuckDB twice, and four times with view files: the run that reads the lock and the two checks load no rows, so they add little. A view file is read up to 256 KiB.
- Log lines, eval manifests and derived files written by an earlier version are read as they are, never rewritten to the current shape: a log line from before the hook kept no free text still holds its command, an Antigravity stop logged then still counts as a `session_end`, and a manifest without `derived_rows` is taken as complete when its planned trials are there.
