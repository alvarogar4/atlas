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

`show` prints, as JSON, the config file's path, the machine tag and where it comes from (`machine_from`), whether the log is on (`log`, read from the file alone), the data folder and where it comes from (`data`, `data_from`), the optional keys, and each configured checkout with its plugins. `{CHECK}` adds whether `gh` is logged in to github.com, each checkout's GitHub repository and visibility, whether its `.local/` folder is ignored by git and holds no file git tracks, and a warning for a plugin that two configured checkouts list. Both only read.

A line that starts `CONFIG NOT READABLE`: report it and stop.

`{CHECK}` exits non-zero when a configured line cannot be used: `NOT A CHECKOUT` (git sees no repository in that folder) or `MISSING` (the folder does not exist). Report the line, and offer to fix or remove that `ATLAS_COMPOUND_REPO` line in step 2.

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

Keep the list of the checkouts the user confirmed in this run: step 5 asks about those, and no others.

- A candidate that `{CHECK}` calls a linked worktree: add the main checkout it names, never the worktree.
- A candidate inside an agent's plugin store: never add it. Ask where the checkout of its source is; with none, say that `feedback` needs a clone of the plugin's source repository and `improve` needs push rights to it.
- A configured line that `{CHECK}` reports as missing: ask whether to remove it (`{CONFIG} unset ATLAS_COMPOUND_REPO <path>`).

### 3. Machine tag

Every record and every path carries the machine's tag, so that the data of several machines can be copied into one place without a collision. `show` prints the current tag and whether it is set or made from the host name.

When it is not set, propose the default from `show`, and offer a shorter one the user would recognize (`laptop`, `server`). **Stop and wait.** Then:

```bash
{CONFIG} set ATLAS_MACHINE <tag>
```

A tag is lower-case letters, digits, `-` or `_`, at most 32 characters. It never appears in an issue or a pull request. Give it a letter: a tag of digits only also blocks that number wherever it stands in an issue or a pull request, a `Closes #<n>` line included. Changing it later starts a new folder: what was written under the old tag stays there.

### 4. Data folder

The session log and other data that belongs to no single plugin live in one folder once it is pinned. `show` prints the folder in use as `data`. Pin it in the config, so that it does not move when a checkout is added or removed later. Until it is pinned, the log goes to the state folder whatever `show` prints: the log hook never looks for a checkout.

`show` says where the folder comes from in `data_from`: `ATLAS_COMPOUND_DATA` when it is pinned, otherwise one of two defaults. When it is not pinned, propose the folder `show` printed and say which default it is:

- `atlas-compound's source`: the `.local/` folder of atlas-compound's own source, because a configured checkout lists `atlas-compound`. Recommended then: the data sits next to the plugin it belongs to and is never committed;
- `state folder`: `${XDG_STATE_HOME:-~/.local/state}/atlas/compound`.

The user may name another absolute path. Say what a yes writes: the key, the folder itself, and, when the folder is the `.local/` of a checkout that git does not ignore yet, the line `.local/` in that checkout's `.git/info/exclude`. **Stop and wait.** Then:

```bash
{CONFIG} set ATLAS_COMPOUND_DATA <absolute path>
{CHECK} --prepare <absolute path>
```

The first command refuses a folder that git could commit, for example one inside a checkout with no ignore rule for it. The second creates the folder and prints `ready` on its line. On an error from either, report it as it is and ask for another folder.

### 5. Check the checkouts

Run `{CHECK}` again. For each configured checkout whose line says `.local/: not ignored yet`, tell the user what preparing it means: one line, `.local/`, is added to that checkout's own `.git/info/exclude`, never to a tracked file, so that git never offers the feedback entries and eval results kept there for a commit. Ask which of those checkouts to prepare. **Stop and wait.** Then, with the paths the user confirmed and no others:

```bash
{CHECK} --prepare <checkout> [<checkout> ...]
```

`--prepare` touches only the paths it is given. A line `NOT PREPARED:` and a non-zero exit code mean that one of them failed: report the line as it is. A line `.local/: TRACKED:` means git tracks files under that checkout's `.local/`, so a commit can take them and nothing private is saved there: preparing does not fix it. Tell the user which checkout, and that those files have to be moved out or untracked (`git rm --cached`) first. A checkout that is left unprepared still works: the first feedback saved there adds the same line.

Report, for each checkout:

- its plugins, and its GitHub repository;
- its visibility. For a repository that is not private, say that feedback shows the issue text and waits for an OK before it posts there;
- anything that stops feedback: no GitHub remote, `gh` not installed, `gh` not logged in (`gh auth login`).

### 6. Session log

Follow `workflows/log.md`: explain it in two lines, then ask on or off.

When the log goes on, its step 4 offers the native build of the hook, which needs `cargo`; without it the log runs on Python.

### 7. Status line

Only in Claude Code and Antigravity. Offer it once: a status line with how full the context window is and the session's short id, the id the log files are named by. It reads what the agent sends it and nothing else, and talks to no server. Say what a yes writes: one key, `statusLine`, in Claude Code's user settings, or in Antigravity's `~/.gemini/antigravity-cli/settings.json` (with `enabled` set). **Stop and wait.** On a yes, in Claude Code:

```bash
{CONFIG} statusline on
```

In Antigravity:

```bash
{CONFIG} statusline on antigravity
```

It refuses to replace a status line the user already has: report that line as it is, and leave it. `{CONFIG} statusline off` (with `antigravity` in Antigravity) removes this one, and only this one. The line points at the installed copy of the plugin: after an update, run `statusline on` again. If it does not show, start a new session.

### 8. DuckDB

The `analytics` skill reads the log with the DuckDB command line tool. Check it:

```bash
duckdb --version
```

When it is missing, say that analytics needs it and how to install it: `brew install duckdb` on macOS, the installer from [duckdb.org](https://duckdb.org) elsewhere. Do not install it without the user's OK.

### 9. Optional keys

Offer each one once, and skip it on a no:

- `ATLAS_COMPOUND_CASES`: a folder of private eval case files, for the `evals` skill. `{CONFIG} set ATLAS_COMPOUND_CASES <absolute path>`.
- `ATLAS_COMPOUND_SCRUB`: a private list of words that must never reach an issue or a pull request, such as client and project names. One word or phrase per line; a line that starts with `#` is a comment. Offer to create the file next to the config file, outside every repository and readable by the user alone:

```bash
( umask 077 && : >> <config folder>/compound-scrub.txt )
{CONFIG} set ATLAS_COMPOUND_SCRUB <config folder>/compound-scrub.txt
```

The user fills it in. Add words yourself only when the user dictates them, and never print the list back.

### 10. An older feedback plugin

When this agent also has an older feedback plugin with its own `feedback`, `improve`, `status` and `setup` commands, say that both can stay enabled: the names differ, so `/atlas-compound:feedback` and the older plugin's command do not clash. Switching over means disabling the older one in the agent's plugin settings, which is the user's step. Do not disable or uninstall anything.

### 11. Sum up

Run `{CONFIG} show` once more and tell the user what changed, what was left as it was, and what is still missing. Then the next commands: `/atlas-compound:feedback <observation>` to save the first one, `/atlas-compound:status` to see what is open.
