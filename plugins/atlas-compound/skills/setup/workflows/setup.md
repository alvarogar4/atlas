# Workflow: Set up atlas-compound

`{SKILL_DIR}` in this file is the `setup` skill's folder.

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/tools/config.ts"                     # {CONFIG}
bun --no-env-file --config=/dev/null "{SKILL_DIR}/../feedback/tools/feedback.ts" check   # {CHECK}
```

**Stop and wait at every question.** A step the user does not confirm changes nothing; go on to the next. With nobody to answer, report step 1 and the first open question, write nothing, and end.

### 1. Show the state

Run `{CONFIG} show` (the keys, with `machine_from` and `data_from`) and `{CHECK}` (`gh` login, each checkout's GitHub repository, visibility and private folder, plugins without `.compound/`, duplicates). Both only read.

- `CONFIG NOT READABLE`: report it and stop.
- `bun: command not found`: the tools need [Bun](https://bun.sh). Offer to install it. **Stop and wait.** Then run this step again.
- `NOT A CHECKOUT` or `MISSING` from `{CHECK}`: offer to fix or remove that line in step 2.

Say in a few lines what is set and what is missing.

### 2. Plugin source checkouts

Candidates come only from the local-folder marketplaces the agent knows and the repository of this session (`{CHECK} --candidates`), or a path the user names (`{CHECK} <path>`). Never scan the home folder. Show each with its plugins, GitHub repository and visibility, and ask which to add. **Stop and wait.** For each one confirmed:

```bash
{CONFIG} set ATLAS_COMPOUND_REPO <absolute path> --add
```

Without `--add`, `set` is refused: it would replace every other checkout. For a linked worktree, add its main checkout; for a copy in an agent's plugin store, ask where the source clone is. Offer to remove a line `{CHECK}` reports missing (`{CONFIG} unset ATLAS_COMPOUND_REPO <path>`). Step 5 asks about the checkouts confirmed here only.

A repository that is one plugin, and a checkout with no line here, keep their private data in `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/<folder>-<8 hex>/<plugin>/` instead of `.compound/.local/`.

### 3. Machine tag

When `ATLAS_MACHINE` is not set, propose a short name the user recognizes (`laptop`, `server`), or the tag `show` prints (with none, a random one is made on the first write): lower-case letters, digits, `-` or `_`, at most 32. A new tag starts a new folder. **Stop and wait.** Then `{CONFIG} set ATLAS_MACHINE <tag>`.

### 4. Data folder

When `data_from` is not `ATLAS_COMPOUND_DATA`, propose pinning the folder `show` prints as `data` (by default `${XDG_STATE_HOME:-~/.local/state}/atlas/compound`, outside every checkout), or another absolute path the user names. A folder inside a checkout works only when git already ignores it. **Stop and wait.** Then:

```bash
{CONFIG} set ATLAS_COMPOUND_DATA <absolute path>
{CHECK} --prepare <absolute path>
```

`set` refuses a folder git could commit; `--prepare` makes it and prints `ready`. On an error, report it and ask for another folder.

### 5. Prepare the checkouts

Run `{CHECK}` again. For each confirmed checkout with `<plugin>: no .compound/ yet`, say that preparing writes `.compound/README.md` in each plugin (from `templates/compound-readme.md`, for the user to commit on a branch; setup never commits) and the private `.compound/.local/` with a one-line `.gitignore` (`*`). `views/` and `evals/` come later, from analytics and evals. **Stop and wait.** Then, with the confirmed paths only:

```bash
{CHECK} --prepare <checkout> [<checkout> ...]
```

Report `NOT PREPARED:` lines as they are. `private data: NOT PREPARED` means the `.compound/.local/.gitignore` was changed to let files through: ask the user to restore `*`. Then report each checkout's plugins, GitHub repository and visibility (for one not private, say feedback shows the issue text and waits for an OK before posting), and anything that stops feedback: no GitHub remote, `gh` missing or not logged in (`gh auth login`).

Personal views for every plugin go in the folder `query.ts --paths` prints as personal views, never committed.

### 6. Session log

Follow `workflows/log.md`.

### 7. Status line

Only in Claude Code and Antigravity. Offer once a line with the context window's fill and the session's short id; a yes writes the one `statusLine` key in that agent's user settings. **Stop and wait.** Then `{CONFIG} statusline on` (`statusline on antigravity` there). It never replaces another status line: report that one and leave it. `statusline off` (`statusline off antigravity` there) removes only this one; after a plugin update, run `statusline on` again.

### 8. DuckDB

Analytics reads the log with the `duckdb` command. When `duckdb --version` fails, say how to install it (`brew install duckdb` on macOS, [duckdb.org](https://duckdb.org) elsewhere).

### 9. Optional keys

Offer each once:

- `ATLAS_COMPOUND_CASES`: a folder of private eval cases. `{CONFIG} set ATLAS_COMPOUND_CASES <absolute path>`.
- `ATLAS_COMPOUND_SCRUB`: words that must never reach an issue or a pull request (client and project names), one per line, `#` for comments. Offer to create it beside the config, readable by the user alone:

```bash
( umask 077 && : >> <config folder>/compound-scrub.txt )
{CONFIG} set ATLAS_COMPOUND_SCRUB <config folder>/compound-scrub.txt
```

The user fills it in. Add words only when dictated, and never print the list.

### 10. Sum up

Run `{CONFIG} show` and say what changed, what stayed and what is missing. Then the next commands: `/atlas-compound:feedback <observation>` and `/atlas-compound:status`.
