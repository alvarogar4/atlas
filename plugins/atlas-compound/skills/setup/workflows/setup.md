# Workflow: Set up atlas-compound

`{SKILL_DIR}` in this file is the `setup` skill's folder: the parent of this file's `workflows/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

**Purpose**: show what is configured, propose what is missing, and write only what the user confirms.

Two commands do all of it. `{CONFIG}` reads and writes one key of the Atlas config file, and `{CHECK}` reports on gh, the checkouts and the data folder:

```bash
uv run --no-project --quiet python -I "{SKILL_DIR}/tools/compound_config.py"          # {CONFIG}
uv run --no-project --quiet python -I "{SKILL_DIR}/../feedback/tools/feedback.py" check   # {CHECK}
```

**Stop and wait at every question.** A step that the user does not confirm changes nothing, and the workflow goes on to the next step. When nobody can answer (a run without a user), report the state from step 1 and the first open question, write nothing, and end there.

## Process

### 1. Show the current state

```bash
{CONFIG} show
{CHECK}
```

`show` prints the config file's path, the machine tag and where it comes from, whether the log is on, the data folder, the optional keys, and each configured checkout with its plugins. `{CHECK}` adds the state of `gh`, each checkout's GitHub repository and visibility, and whether its `.local/` folder is ignored by git.

A line that starts `CONFIG NOT READABLE`: report it and stop.

Tell the user what is set and what is missing, in a few lines. When everything is set, say so, and ask whether they want to change anything.

### 2. Plugin source checkouts

Feedback, improvements and eval results for a plugin are kept in the checkout of its source repository, so each one needs a line. Candidates come from three places, and never from a scan of the home folder:

- the local-folder marketplaces the user's agent already knows (in Claude Code, the directory entries of its known marketplaces);
- the repository this session is in, when it holds a plugin catalog;
- any path the user names.

`{CHECK} --candidates` lists the first two under `candidates`, and `{CHECK} <path>` reports on a path the user names.

Show each candidate with the plugins its catalog lists, its GitHub repository and its visibility, and ask which ones to add. **Stop and wait.** For each one the user confirms:

```bash
{CONFIG} set ATLAS_COMPOUND_REPO <absolute path> --add
```

- A candidate that `{CHECK}` calls a linked worktree: add the main checkout it names, never the worktree.
- A candidate inside an agent's plugin store: never add it. Ask where the checkout of its source is.
- A configured line that `{CHECK}` reports as missing: ask whether to remove it (`{CONFIG} unset ATLAS_COMPOUND_REPO <path>`).

### 3. Machine tag

Every record and every path carries the machine's tag, so that the data of several machines can be copied into one place without a collision. `show` prints the current tag and whether it is set or made from the host name.

When it is not set, propose the default from `show`, and offer a shorter one the user would recognize (`laptop`, `server`). **Stop and wait.** Then:

```bash
{CONFIG} set ATLAS_MACHINE <tag>
```

A tag is lower-case letters, digits, `-` or `_`, at most 32 characters. It never appears in an issue or a pull request. Changing it later starts a new folder: what was written under the old tag stays there.

### 4. Data folder

The session log and other data that belongs to no single plugin live in one folder. `show` prints the folder in use as `data`. Pin it in the config, so that it does not move when a checkout is added or removed later.

When `{CHECK}` says the data folder is `the default, not pinned`, propose the folder `show` printed and say which of the two it is:

- the `.local/` folder of atlas-compound's own source, when a configured checkout lists `atlas-compound`: recommended then, because the data sits next to the plugin it belongs to and is never committed;
- otherwise the state folder, `${XDG_STATE_HOME:-~/.local/state}/atlas/compound`.

The user may name another absolute path. **Stop and wait.** Then:

```bash
{CONFIG} set ATLAS_COMPOUND_DATA <absolute path>
```

Step 5 creates the folder. If its line then shows an error, for example a folder inside a git checkout that git would offer for a commit, report the error as it is and ask for another folder.

### 5. Check the checkouts

After the changes, prepare and check in one run:

```bash
{CHECK} --prepare
```

`--prepare` makes sure git ignores `.local/` in every configured checkout (it adds a line to that checkout's own `.git/info/exclude` when no rule covers it, never to a tracked file) and creates the pinned data folder. Report, for each checkout:

- its plugins, and its GitHub repository;
- its visibility. For a repository that is not private, say that feedback shows the issue text and waits for an OK before it posts there;
- anything that stops feedback: no GitHub remote, `gh` not installed, `gh` not logged in (`gh auth login`).

### 6. Session log

Follow `workflows/log.md`: explain it in two lines, then ask on or off.

### 7. DuckDB

The `analytics` skill reads the log with the DuckDB command line tool. Check it:

```bash
duckdb --version
```

When it is missing, say that analytics needs it and how to install it: `brew install duckdb` on macOS, the installer from [duckdb.org](https://duckdb.org) elsewhere. Do not install it without the user's OK.

### 8. Optional keys

Offer each one once, and skip it on a no:

- `ATLAS_COMPOUND_CASES`: a folder of private eval case files, for the `evals` skill. `{CONFIG} set ATLAS_COMPOUND_CASES <absolute path>`.
- `ATLAS_COMPOUND_SCRUB`: a private list of words that must never reach an issue or a pull request, such as client and project names. One word or phrase per line; a line that starts with `#` is a comment. Offer to create the file next to the config file, outside every repository and readable by the user alone:

```bash
( umask 077 && : >> <config folder>/compound-scrub.txt )
{CONFIG} set ATLAS_COMPOUND_SCRUB <config folder>/compound-scrub.txt
```

The user fills it in. Add words yourself only when the user dictates them, and never print the list back.

### 9. An older feedback plugin

When this agent also has an older feedback plugin with its own `feedback`, `improve`, `status` and `setup` commands, say that both can stay enabled: the names differ, so `/atlas-compound:feedback` and the older plugin's command do not clash. Switching over means disabling the older one in the agent's plugin settings, which is the user's step. Do not disable or uninstall anything.

### 10. Sum up

Run `{CONFIG} show` once more and tell the user what changed, what was left as it was, and what is still missing. Then the next commands: `/atlas-compound:feedback <observation>` to save the first one, `/atlas-compound:status` to see what is open.
