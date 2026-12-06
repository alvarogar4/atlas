# Workflow: Set up atlas-compound

`{SKILL_DIR}` in this file is the `setup` skill's folder: the parent of this file's `workflows/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

**Purpose**: show what is configured, propose what is missing, and write only what the user confirms.

Two commands do all of it. `{CONFIG}` reads and writes one key of the Atlas config file, and `{CHECK}` reports on gh, the checkouts and the data folder:

```bash
sh "{SKILL_DIR}/tools/python.sh" "{SKILL_DIR}/tools/compound_config.py"          # {CONFIG}
sh "{SKILL_DIR}/tools/python.sh" "{SKILL_DIR}/../feedback/tools/feedback.py" check   # {CHECK}
```

**Stop and wait at every question.** A step that the user does not confirm changes nothing, and the workflow goes on to the next step. When nobody can answer (a run without a user), report the state from step 1 and the first open question, write nothing, and end there.

## Process

### 1. Show the current state

```bash
{CONFIG} show
{CHECK}
```

`show` prints, as JSON, the config file's path, the machine tag and where it comes from (`machine_from`), whether the log is on (`log`, read from the file alone), the data folder and where it comes from (`data`, `data_from`), the Python the tools run (`python`, and `python_problem` when it no longer runs as 3.13), the optional keys, and each configured checkout with its plugins. `{CHECK}` adds whether `gh` is logged in to github.com, each checkout's GitHub repository and visibility, the private folder its feedback entries and eval runs go to, whether each of its plugins has a `.compound/` folder yet, and a warning for a plugin that two configured checkouts list or for two checkouts with the same folder name. Both only read.

A line that starts `CONFIG NOT READABLE`: report it and stop.

A line that starts `atlas-compound needs Python 3.13` (exit status 3) comes from the launcher, before any tool runs: this machine has no Python 3.13 that uv can find. Say so, and offer `uv python install 3.13`, which puts uv's own build of CPython in uv's folder for this user, or the install of uv itself when the line asks for it. **Stop and wait.** After the install, run this step again; step 5 records the interpreter.

`{CHECK}` exits non-zero when a configured line cannot be used: `NOT A CHECKOUT` (git sees no repository in that folder) or `MISSING` (the folder does not exist). Report the line, and offer to fix or remove that `ATLAS_COMPOUND_REPO` line in step 2.

Tell the user what is set and what is missing, in a few lines. When everything is set, say so, and ask whether they want to change anything.

### 2. Plugin source checkouts

Feedback, improvements and eval results for a plugin belong to the checkout of its source repository, so each one needs a line. The private part (feedback entries, eval runs) goes to `<checkout>/.compound/.local/<plugin>/`, which its own `.gitignore` (one line, `*`, written with the folder) keeps out of Git: nothing to commit, and no stash or branch switch can let Git see it. Two cases use `${XDG_STATE_HOME:-~/.local/state}/atlas/compound/repos/<folder name>-<8 hex digits>/<plugin>/` instead: a repository that is one plugin, whose root an install copies whole, and a checkout that has no line here. Candidates come from three places, and never from a scan of the home folder:

- the local-folder marketplaces the user's agent already knows (in Claude Code, the directory entries of its known marketplaces);
- the repository this session is in, when it holds a plugin catalog;
- any path the user names.

`{CHECK} --candidates` lists the first two under `candidates`, and `{CHECK} <path>` reports on a path the user names.

Show each candidate with the plugins its catalog lists, its GitHub repository and its visibility, and ask which ones to add. **Stop and wait.** For each one the user confirms:

```bash
{CONFIG} set ATLAS_COMPOUND_REPO <absolute path> --add
```

Always with `--add`: `set` without it is refused for this key, because it would replace every other checkout's line.

Keep the list of the checkouts the user confirmed in this run: step 6 asks about those, and no others.

- A candidate that `{CHECK}` calls a linked worktree: add the main checkout it names, never the worktree.
- A candidate inside an agent's plugin store: never add it. Ask where the checkout of its source is; with none, say that `feedback` needs a clone of the plugin's source repository and `improve` needs push rights to it.
- A configured line that `{CHECK}` reports as missing: ask whether to remove it (`{CONFIG} unset ATLAS_COMPOUND_REPO <path>`).

### 3. Machine tag

Every record and every path carries the machine's tag, so that the data of several machines can be copied into one place without a collision. `show` prints the current tag and whether it is set or the random one kept in the state folder (`machine-id`). Records and folders written under the earlier tag made from the host name keep being read as this machine's.

When it is not set, propose the default from `show`, and offer a shorter one the user would recognize (`laptop`, `server`). **Stop and wait.** Then:

```bash
{CONFIG} set ATLAS_MACHINE <tag>
```

A tag is lower-case letters, digits, `-` or `_`, at most 32 characters. It never appears in an issue or a pull request. Give it a letter: a tag of digits only also blocks that number wherever it stands in an issue or a pull request, a `Closes #<n>` line included. Changing it later starts a new folder: what was written under the old tag stays there.

### 4. Data folder

The session log and other data that belongs to no single plugin (eval runs of a plugin no configured checkout lists) live in one folder. `show` prints the folder in use as `data`. Pin it in the config, so that the log and the tools agree on it whatever the shell exports.

`show` says where the folder comes from in `data_from`: `ATLAS_COMPOUND_DATA` when it is pinned, otherwise `state folder`, which is `${XDG_STATE_HOME:-~/.local/state}/atlas/compound`, the folder the log hook writes to when nothing is pinned. When it is not pinned, propose that folder: it sits outside every checkout, so git never sees it.

The user may name another absolute path. Say what a yes writes: the key and the folder itself. A folder inside a checkout is used only when git already ignores it: the tools never write an ignore rule. A folder inside a plugin folder is refused, ignored or not, because installing that plugin copies it. Every check is made on the folder as it really is, every link on the way followed. **Stop and wait.** Then:

```bash
{CONFIG} set ATLAS_COMPOUND_DATA <absolute path>
{CHECK} --prepare <absolute path>
```

The first command refuses a folder that git could commit, for example one inside a checkout with no ignore rule for it. The second creates the folder and prints `ready` on its line. On an error from either, report it as it is and ask for another folder.

With the log on, `{CONFIG} unset ATLAS_COMPOUND_DATA` is checked the same way: it is refused when the log would then fall back to a folder git could commit (a state folder inside a checkout). Turn the log off first, or pin another folder.

### 5. The interpreter of the tools and the log hook

Every tool of this plugin, and the log hook, runs on Python 3.13, the version they are tested on. Setup records which interpreter, so that no folder the agent works in (a `.venv`, a `.python-version`, a uv config file) picks another one, and the log hook needs no `uv` from the agent's `PATH`. Until it is recorded, the commands of these skills find the same interpreter by themselves.

When `show` has no `python`, or has a `python_problem`:

```bash
{CONFIG} find-python
```

It asks uv for its own Python 3.13, from `/`, with no config file and none of the shell's interpreter settings, and prints the path. Propose to record that path. **Stop and wait.** Then:

```bash
{CONFIG} set ATLAS_COMPOUND_PYTHON <the path it printed>
```

`set` refuses a path that is not absolute or does not run as Python 3.13. A line `NO PYTHON 3.13`: offer to install it with `uv python install 3.13`, which puts uv's own build of CPython in uv's folder for this user. **Stop and wait.** After the install, run `find-python` again. A line `NO UV`: say that every tool needs [uv](https://docs.astral.sh/uv/) and how to install it, and go on to the next step.

### 6. Prepare the checkouts

Run `{CHECK}` again. Each plugin of a configured checkout gets a `.compound/` folder in its source, which is committed with the plugin and holds nothing private:

- `README.md`: what the folder is, for anyone who reads the repository. Setup writes it from `templates/compound-readme.md`;
- `views/*.sql`: the plugin's own analytics views, which the `analytics` skill loads;
- `evals/<case>/`: the plugin's eval suites and the cases `claude plugin eval` runs (the `evals` skill's `reference/plugin-eval.md`).

Setup writes only the README: `views/` and `evals/` come when there is something to put in them. For each configured checkout with a line `<plugin>: no .compound/ yet`, tell the user that preparing it writes `.compound/README.md` in each of its plugins, for them to review and commit; setup never commits. Preparing also makes the checkout's private folder, `.compound/.local/`, with its own `.gitignore` (one line, `*`), which needs no commit; feedback and evals make it too, on their first save. A `.compound/.local/.gitignore` the user changed is kept as it is, and when Git would then see the folder, feedback and evals refuse to save there until the user fixes that file. Ask which checkouts to prepare. **Stop and wait.** Then, with the paths the user confirmed and no others:

```bash
{CHECK} --prepare <checkout> [<checkout> ...]
```

`--prepare` touches only the paths it is given, and keeps a README that is there. A line `NOT PREPARED:` and a non-zero exit code mean that one of them failed: report the line as it is. `private data: NOT PREPARED` means Git would commit the private folder (a `.compound/.local/.gitignore` changed to let files through, a file Git tracks below `.local/`, or a state folder placed in a checkout): nothing is written for that checkout until it is ignored. After a prepare, list the new `.compound/README.md` files and remind the user to commit them on a branch of that repository. A checkout that is left unprepared still works: feedback and evals do not need the README.

Your own views, for every plugin, go to `~/.config/atlas/compound/views/*.sql`: the `analytics` skill loads them too. They are yours alone and never committed anywhere.

Report, for each checkout:

- its plugins, and its GitHub repository;
- its visibility. For a repository that is not private, say that feedback shows the issue text and waits for an OK before it posts there;
- anything that stops feedback: no GitHub remote, `gh` not installed, `gh` not logged in (`gh auth login`).

### 7. Session log

Follow `workflows/log.md`: explain it in two lines, then ask on or off.

When the log goes on, its step 4 offers the native build of the hook, which needs `cargo`; without it the log runs on the Python recorded in step 5, and with neither nothing is logged.

### 8. Status line

Only in Claude Code and Antigravity. Offer it once: a status line with how full the context window is and the session's short id, the id the log files are named by. It reads what the agent sends it, and the Atlas config for the Python it runs on, and talks to no server. Say what a yes writes: one key, `statusLine`, in Claude Code's user settings, or in Antigravity's `~/.gemini/antigravity-cli/settings.json` (with `enabled` set). **Stop and wait.** On a yes, in Claude Code:

```bash
{CONFIG} statusline on
```

In Antigravity:

```bash
{CONFIG} statusline on antigravity
```

It refuses to replace a status line the user already has: report that line as it is, and leave it. `{CONFIG} statusline off` (with `antigravity` in Antigravity) removes this one, and only this one. The line points at the installed copy of the plugin: after an update, run `statusline on` again. If it does not show, start a new session.

### 9. DuckDB

The `analytics` skill reads the log with the DuckDB command line tool. Check it:

```bash
duckdb --version
```

When it is missing, say that analytics needs it and how to install it: `brew install duckdb` on macOS, the installer from [duckdb.org](https://duckdb.org) elsewhere. Do not install it without the user's OK.

### 10. Optional keys

Offer each one once, and skip it on a no:

- `ATLAS_COMPOUND_CASES`: a folder of private eval case files, for the `evals` skill. `{CONFIG} set ATLAS_COMPOUND_CASES <absolute path>`.
- `ATLAS_COMPOUND_SCRUB`: a private list of words that must never reach an issue or a pull request, such as client and project names. One word or phrase per line; a line that starts with `#` is a comment. Offer to create the file next to the config file, outside every repository and readable by the user alone:

```bash
( umask 077 && : >> <config folder>/compound-scrub.txt )
{CONFIG} set ATLAS_COMPOUND_SCRUB <config folder>/compound-scrub.txt
```

The user fills it in. Add words yourself only when the user dictates them, and never print the list back.

### 11. An older feedback plugin

When this agent also has an older feedback plugin with its own `feedback`, `improve`, `status` and `setup` commands, say that both can stay enabled: the names differ, so `/atlas-compound:feedback` and the older plugin's command do not clash. Switching over means disabling the older one in the agent's plugin settings, which is the user's step. Do not disable or uninstall anything.

### 12. Sum up

Run `{CONFIG} show` once more and tell the user what changed, what was left as it was, and what is still missing. Then the next commands: `/atlas-compound:feedback <observation>` to save the first one, `/atlas-compound:status` to see what is open.
