# Workflow: Set up atlas-compound

`{SKILL_DIR}` in this file is the `setup` skill's folder.

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/tools/config.ts"                     # {CONFIG}
bun --no-env-file --config=/dev/null "{SKILL_DIR}/../feedback/tools/feedback.ts" check   # {CHECK}
```

**Stop and wait at every question.** A step the user does not confirm changes nothing. With nobody to answer, report step 1 and the first open question, write nothing, and end.

### 1. Show the state

Run `{CONFIG} show` and `{CHECK}` as written (both only read; `{CHECK}` asks `gh` whether it is logged in to github.com) and say in a few lines what is set and what is missing.

- `CONFIG NOT READABLE`: report it and stop.
- `bun: command not found`: give the install line from [bun.sh](https://bun.sh). **Stop and wait.** Once the user has installed it, run this step again.
- `NOT A CHECKOUT` or `MISSING`: offer to fix or remove that line in step 2.

### 2. Plugin source checkouts

Candidates come only from `{CHECK} --candidates` (known local-folder marketplaces and this session's repository) or a path the user names (`{CHECK} <path>`); never scan the home folder. Show each with its plugins, GitHub repository and visibility, and ask which to add. **Stop and wait.** For each one confirmed:

```bash
{CONFIG} set ATLAS_COMPOUND_REPO <absolute path> --add
```

For a copy in an agent's plugin store, ask where the source clone is. Offer to remove a line `{CHECK}` reports missing (`{CONFIG} unset ATLAS_COMPOUND_REPO <path>`).

### 3. Machine tag

When `ATLAS_MACHINE` is not set, propose a short name the user recognizes (`laptop`, `server`), or the tag `show` prints; a new tag starts a new folder. **Stop and wait.** Then `{CONFIG} set ATLAS_MACHINE <tag>`.

### 4. Data folder

When `data_from` is not `ATLAS_COMPOUND_DATA`, propose pinning the folder `show` prints as `data`, or another absolute path the user names. **Stop and wait.** Then:

```bash
{CONFIG} set ATLAS_COMPOUND_DATA <absolute path>
{CHECK} --prepare <absolute path>
```

`set` refuses a folder git could commit; `--prepare` makes it and prints `ready`. On an error, report it and ask for another folder. The hook does not ask git, so after a manual change or a new ignore rule, run that `set` again.

### 5. Prepare the checkouts

Run `{CHECK}` again. For each checkout confirmed in step 2 that shows `<plugin>: no .compound/ yet`, say that preparing writes `.compound/README.md` in each plugin (from `templates/compound-readme.md`, for the user to commit; setup never commits) and the private `.compound/.local/` with a `.gitignore` of `*`. **Stop and wait.** Then, with the confirmed paths only:

```bash
{CHECK} --prepare <checkout> [<checkout> ...]
```

Report `NOT PREPARED:` lines as they are; `private data: NOT PREPARED` means `.compound/.local/.gitignore` lets files through: ask the user to restore `*`. Then report each checkout's plugins, GitHub repository and visibility (for one not private, feedback shows the issue text and waits for an OK before posting), and what stops feedback: no GitHub remote, `gh` missing or not logged in.

### 6. Session log

Follow `workflows/log.md`.

### 7. DuckDB

Analytics needs the `duckdb` command. When `duckdb --version` fails, give the install line (`brew install duckdb` on macOS, [duckdb.org](https://duckdb.org) elsewhere).

### 8. Optional keys

Offer each once:

- `ATLAS_COMPOUND_CASES`: a folder of private eval cases. `{CONFIG} set ATLAS_COMPOUND_CASES <absolute path>`.
- `ATLAS_COMPOUND_SCRUB`: a file of words that must never reach an issue or a pull request (client and project names), one per line, `#` for comments, beside the config and readable by the user alone:

```bash
( umask 077 && : >> <config folder>/compound-scrub.txt )
{CONFIG} set ATLAS_COMPOUND_SCRUB <config folder>/compound-scrub.txt
```

The user fills it in: add words only when dictated, and never print the list.

### 9. Sum up

Run `{CONFIG} show` and say what changed, what stayed and what is missing. Then the next commands: `/atlas-compound:feedback <observation>` and `/atlas-compound:status`.
