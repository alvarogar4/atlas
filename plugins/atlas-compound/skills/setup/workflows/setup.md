# Workflow: Set up atlas-compound

`{SKILL_DIR}` in this file is the `setup` skill's folder.

```bash
bun --no-env-file --config=/dev/null "{SKILL_DIR}/tools/config.ts"                     # {CONFIG}
bun --no-env-file --config=/dev/null "{SKILL_DIR}/../feedback/tools/feedback.ts" check   # {CHECK}
```

**Stop and wait at every question.** A step the user does not confirm changes nothing; go on to the next. With nobody to answer, report step 1 and the first open question, write nothing, and end.

### 1. Show the state

Run `{CONFIG} show` and `{CHECK}`: both only read. Say in a few lines what is set and what is missing.

- `CONFIG NOT READABLE`: report it and stop.
- `bun: command not found`: the tools need [Bun](https://bun.sh). Offer to install it. **Stop and wait.** Then run this step again.
- `NOT A CHECKOUT` or `MISSING`: offer to fix or remove that line in step 2.

### 2. Plugin source checkouts

Candidates come only from `{CHECK} --candidates` (the local-folder marketplaces the agent knows and the repository of this session) or a path the user names (`{CHECK} <path>`). Never scan the home folder. Show each with its plugins, GitHub repository and visibility, and ask which to add. **Stop and wait.** For each one confirmed:

```bash
{CONFIG} set ATLAS_COMPOUND_REPO <absolute path> --add
```

For a copy in an agent's plugin store, ask where the source clone is. Offer to remove a line `{CHECK}` reports missing (`{CONFIG} unset ATLAS_COMPOUND_REPO <path>`). Step 5 asks about the checkouts confirmed here only.

### 3. Machine tag

When `ATLAS_MACHINE` is not set, propose a short name the user recognizes (`laptop`, `server`), or the tag `show` prints. A new tag starts a new folder. **Stop and wait.** Then `{CONFIG} set ATLAS_MACHINE <tag>`.

### 4. Data folder

When `data_from` is not `ATLAS_COMPOUND_DATA`, propose pinning the folder `show` prints as `data`, or another absolute path the user names. A folder inside a checkout works only when git already ignores it. **Stop and wait.** Then:

```bash
{CONFIG} set ATLAS_COMPOUND_DATA <absolute path>
{CHECK} --prepare <absolute path>
```

`set` refuses a folder git could commit; `--prepare` makes it and prints `ready`. On an error, report it and ask for another folder. The hook asks git nothing, so after a manual change or a new ignore rule, run that `set` again.

### 5. Prepare the checkouts

Run `{CHECK}` again. For each confirmed checkout with `<plugin>: no .compound/ yet`, say that preparing writes `.compound/README.md` in each plugin (from `templates/compound-readme.md`, for the user to commit on a branch; setup never commits) and the private `.compound/.local/` with a one-line `.gitignore` (`*`). **Stop and wait.** Then, with the confirmed paths only:

```bash
{CHECK} --prepare <checkout> [<checkout> ...]
```

Report `NOT PREPARED:` lines as they are; `private data: NOT PREPARED` means the `.compound/.local/.gitignore` lets files through: ask the user to restore `*`. Then report each checkout's plugins, GitHub repository and visibility (for one not private, feedback shows the issue text and waits for an OK before posting), and anything that stops feedback: no GitHub remote, `gh` missing or not logged in.

### 6. Session log

Follow `workflows/log.md`.

### 7. DuckDB

Analytics needs the `duckdb` command. When `duckdb --version` fails, say how to install it (`brew install duckdb` on macOS, [duckdb.org](https://duckdb.org) elsewhere).

### 8. Optional keys

Offer each once:

- `ATLAS_COMPOUND_CASES`: a folder of private eval cases. `{CONFIG} set ATLAS_COMPOUND_CASES <absolute path>`.
- `ATLAS_COMPOUND_SCRUB`: words that must never reach an issue or a pull request (client and project names), one per line, `#` for comments. Offer to create it beside the config, readable by the user alone:

```bash
( umask 077 && : >> <config folder>/compound-scrub.txt )
{CONFIG} set ATLAS_COMPOUND_SCRUB <config folder>/compound-scrub.txt
```

The user fills it in. Add words only when dictated, and never print the list.

- `ATLAS_COMPOUND_PUBLIC_OK`: who approves an issue, a pushed branch or a pull request for a repository that is not private before it leaves. By default the user sees the exact text and approves each one. `agent` hands that OK to the agent: it reviews the same text against the feedback skill's privacy rules, after the tool's own check, and still brings the user anything it is unsure of. Set it only on the user's explicit choice: `{CONFIG} set ATLAS_COMPOUND_PUBLIC_OK agent`, and `{CONFIG} unset ATLAS_COMPOUND_PUBLIC_OK` to go back.

### 9. Sum up

Run `{CONFIG} show` and say what changed, what stayed and what is missing. Then the next commands: `/atlas-compound:feedback <observation>` and `/atlas-compound:status`.
