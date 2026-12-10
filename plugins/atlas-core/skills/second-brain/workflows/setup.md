# Workflow: Setup

Creates the brain folder and writes the Atlas config. The steps run in this order.

### 1. Check whether it is already configured

Read `ATLAS_BRAIN_PATH` as rule 2 of **Brain** in SKILL.md shows.

- Found in any source: say it is already configured, show the path and ask whether to reconfigure. A value that is not an existing folder: show it and offer to correct it.
- `CONFIG NOT READABLE`: show the path and stop. Never create or overwrite that file, and write nothing until the user fixes it.
- Not found: go on.

### 2. Ask for the brain path

Never assume a default. Ask, with a structured question tool such as AskUserQuestion if your harness has one:

```
Where should I store your knowledge base?

Examples:
- ~/brain
- ~/Documents/second-brain
- ~/Dropbox/brain
```

**Stop and wait.**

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

Offer the symlink `~/.config/atlas/rules` → `{BRAIN_PATH}/.rules`, so the user's global agent instructions can name one stable path on every machine. Look first (`ls -ld ~/.config/atlas/rules`): if something sits there, leave it and say what it is. Otherwise create the link only on a yes. The command checks again, because a second `ln -s` on an existing link would put a new link inside the brain's folder:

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

grep works out of the box. QMD (ranked keyword and meaning search, `reference/qmd.md`) and the Obsidian CLI (links and tags, `reference/obsidian.md`) are optional: never install or switch on either one. Record only what is already there, on the user's yes, and skip this step silently when neither is present.

- **QMD.** If `command -v qmd` finds it, ask whether Atlas should use it for the brain, and don't run it before the answer. On a yes, check the absolute path it printed, from the brain folder (`cd "{BRAIN_PATH}" && "<path>" status` exits 0, and one collection is inside the brain) and add `ATLAS_QMD_CMD=<path>`. It is one executable, never a command line: if the user reaches QMD another way (another machine over ssh), ask for a wrapper script and save its path.
- **Refreshing QMD's index.** Ask whether Atlas may run `qmd update` (it re-reads changed files and runs any update command attached to a collection). Only on a yes, add `ATLAS_QMD_REFRESH=1`: Atlas then runs it before the first search of a session and, in Claude Code, after an agent writes a note in the brain. That hook reads the config only by absolute path: if `ATLAS_CONFIG` is relative, say the refresh will not run until it is absolute.
- **Obsidian CLI.** If the app is running (`pgrep -x Obsidian`) and `obsidian version` prints a version, add `ATLAS_OBSIDIAN_CMD=obsidian` (on macOS the app binary also answers: `/Applications/Obsidian.app/Contents/MacOS/Obsidian`). Don't start Obsidian to find out.

### 9. Confirm
```
Atlas initialized!

Brain location: {path}

Directories created:
- inbox/
- projects/
- areas/
- resources/
- archives/
- .rules/

Next steps:
1. Add your setup facts and rules to {path}/.rules/, one topic per file
2. Try capturing your first idea — just tell me something to remember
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

- Read a key as rule 2 of **Brain** shows: one key per command, never the whole file. Each value is a literal path or word, never a shell variable.
- Two workflows write the file, this setup and "Link a folder" (`entities/project.md`). Each replaces or appends one line and leaves the rest as it is.
- A key sits on one line, except `ATLAS_PATH_<NAME>`, which may repeat, one line per folder the project is worked from. "Link a folder" appends such a line.
- Write the plain form `KEY=value`: no `export`, no spaces around `=`, no comment on the line. Rule 2 also reads looser forms a user typed, but the QMD refresh hook reads only the plain one.
- There is no active-project key. A line for one, left by an earlier version, is ignored: don't read it or write it.
