# Workflow: Setup

Creates the brain folder and writes the Atlas config.

### 1. Check whether it is already configured

Read `ATLAS_BRAIN_PATH` as rule 2 of **Brain** in SKILL.md shows.

- Found in any source: say it is already configured, show the path and ask whether to reconfigure. A value that is not an existing folder: show it and offer to correct it.
- `CONFIG NOT READABLE`: show the path and stop. Never create or overwrite that file, and write nothing until the user fixes it.
- Not found: go on.

### 2. Ask for the brain path

Ask where to store the knowledge base (for example `~/brain` or `~/Documents/second-brain`), with your question tool if you have one. Never assume a default. **Stop and wait.**

### 3. Save the configuration

Create or update `${ATLAS_CONFIG:-~/.config/atlas/.env}` (create `~/.config/atlas/` if needed) in the form [Config keys](#config-keys) sets:

```
ATLAS_BRAIN_PATH={USER_PROVIDED_PATH}
```

### 4. Create the folders

```bash
mkdir -p {USER_PROVIDED_PATH}/{inbox,projects,areas,resources,archives,.rules}
mkdir -p {USER_PROVIDED_PATH}/areas/{decisions,reviews,learning}
mkdir -p {USER_PROVIDED_PATH}/resources/{market,strategy}
```

### 5. Create the rules folder README

Write `{BRAIN_PATH}/.rules/README.md`:

```markdown
# Rules

This folder holds your setup facts and your rules for how you like things done, the ones an agent session may need in any project. Keep one topic per file.

- Write where a secret lives (which vault item, which config key). The secret itself stays out of this folder.
- Agents read a file here by its path, on demand, when a task needs it. Nothing in this folder loads by default.
- This folder is not a capture target. Ideas and notes go to `inbox/` and the PARA folders.
```

### 6. Offer the rules symlink

Offer the symlink `~/.config/atlas/rules` → `{BRAIN_PATH}/.rules`, so global agent instructions can name one stable path on every machine. If something already sits there (`ls -ld ~/.config/atlas/rules`), leave it and say what it is. Otherwise create it only on a yes, with a command that checks again (a second `ln -s` would put a link inside the brain's folder):

```bash
mkdir -p ~/.config/atlas
[ -e ~/.config/atlas/rules ] || [ -L ~/.config/atlas/rules ] || ln -s "{BRAIN_PATH}/.rules" ~/.config/atlas/rules
```

### 7. Create the brain README

Write `{BRAIN_PATH}/README.md`:

```markdown
# Second Brain

Personal knowledge base using PARA method.

## Structure

- **inbox/** - Quick captures, unprocessed
- **projects/** - Active work with deadlines
- **areas/** - Ongoing responsibilities
- **resources/** - Reference material
- **archives/** - Completed/inactive

## Quick Start

- Capture an idea by telling Atlas to save it
- Search your notes by asking about any topic
- Deep recall by asking "what do I know about X?"
```

### 8. Search tools (optional)

QMD (`reference/qmd.md`) and the Obsidian CLI (`reference/obsidian.md`) are optional: never install or switch on either one. Record only what is already there, on the user's yes, and skip this step silently when neither is present.

- **QMD.** If `command -v qmd` finds it, ask whether Atlas should use it for the brain, and don't run it before the answer. On a yes, check the absolute path from the brain folder (`cd "{BRAIN_PATH}" && "<path>" status` exits 0, and one collection is inside the brain) and add `ATLAS_QMD_CMD=<path>`. It is one executable, never a command line: for QMD reached another way (another machine over ssh), ask for a wrapper script and save its path.
- **Refreshing QMD's index.** Ask whether Atlas may run `qmd update` (it re-reads changed files and runs any update command attached to a collection). Only on a yes, add `ATLAS_QMD_REFRESH=1`. The refresh hook reads the config only by absolute path: if `ATLAS_CONFIG` is relative, say the refresh will not run until it is absolute. It also needs `uv` on the PATH: if `command -v uv` finds nothing, say so.
- **Obsidian CLI.** If the app is running (`pgrep -x Obsidian`) and `obsidian version` prints a version, add `ATLAS_OBSIDIAN_CMD=obsidian` (on macOS the app binary also answers: `/Applications/Obsidian.app/Contents/MacOS/Obsidian`). Don't start Obsidian to find out.

### 9. Confirm
```
Atlas initialized!

Brain location: {path}
Directories created: inbox/, projects/, areas/, resources/, archives/, .rules/

Next: add your setup facts and rules to {path}/.rules/, one topic per file, or tell me something to remember.
```

## Config keys

Atlas keeps its settings in one file, `${ATLAS_CONFIG:-~/.config/atlas/.env}`, shared by every agent on the machine.

| Key | What it holds |
| --- | --- |
| `ATLAS_BRAIN_PATH` | The brain root |
| `ATLAS_PATH_<NAME>` | Optional. One per project that lives in, or is worked from, a folder outside the brain (**Project** in SKILL.md) |
| `ATLAS_QMD_CMD` | Optional. The absolute path of the QMD executable (`reference/qmd.md`) |
| `ATLAS_QMD_REFRESH` | Optional. `1` lets Atlas refresh QMD's index (`reference/qmd.md`) |
| `ATLAS_OBSIDIAN_CMD` | Optional. The Obsidian CLI command (`reference/obsidian.md`) |

- Read a key as rule 2 of **Brain** shows. Each value is a literal path or word, never a shell variable.
- Two workflows write the file, this setup and "Link a folder" (`entities/project.md`). Each replaces or appends one line and leaves the rest as it is.
- A key sits on one line, except `ATLAS_PATH_<NAME>`, which may repeat, one line per folder the project is worked from.
- Write the plain form `KEY=value`: no `export`, no spaces around `=`, no comment on the line, because the QMD refresh hook reads only that form.
- There is no active-project key. Ignore a line for one left by an earlier version: don't read it or write it.
