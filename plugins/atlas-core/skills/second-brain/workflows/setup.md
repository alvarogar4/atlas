# Workflow: setup

**Purpose**: Initialize the brain directory and configure Atlas.

## Process

### 1. check if already configured

Read `ATLAS_BRAIN_PATH` as rule 2 of **Brain** in SKILL.md shows. If `ATLAS_BRAIN_PATH` is found in any source, tell user it's already configured, show the path, ask if they want to reconfigure. If the value is not an existing folder, show it to the user and offer to correct it.

If rule 2 printed `CONFIG NOT READABLE`, the config file is there but could not be read. Show the path and stop: never create or overwrite that file, and write nothing until the user fixes it.

If not found: Proceed to step 2.

### 2. ask for brain path (REQUIRED)

**Do not skip this, and do not assume a default.**

Ask the user (use a structured question tool such as AskUserQuestion if your harness has one):

```
Where should I store your knowledge base?

Examples:
- ~/brain
- ~/Documents/second-brain
- ~/Dropbox/brain
```

Wait for user's response before proceeding.

### 3. save configuration

Create or update the shared config file `${ATLAS_CONFIG:-~/.config/atlas/.env}` (create `~/.config/atlas/` if needed):

```
ATLAS_BRAIN_PATH={USER_PROVIDED_PATH}
```

### 4. create directory structure

```bash
mkdir -p {USER_PROVIDED_PATH}/{inbox,projects,areas,resources,archives,.rules}
mkdir -p {USER_PROVIDED_PATH}/areas/{decisions,reviews}
mkdir -p {USER_PROVIDED_PATH}/resources/{market,strategy}
```

### 5. create the rules folder README

Write to `{BRAIN_PATH}/.rules/README.md`:

```markdown
# Rules

This folder holds your setup facts and your rules for how you like things done, the ones an agent session may need in any project. Keep one topic per file.

- Write where a secret lives (which vault item, which config key). The secret itself stays out of this folder.
- Agents read a file here by its path, on demand, when a task needs it. Nothing in this folder loads by default.
- This folder is not a capture target. Ideas and notes go to `inbox/` and the PARA folders.
```

### 6. offer the rules symlink

Offer to create the symlink `~/.config/atlas/rules`, pointing at `{BRAIN_PATH}/.rules`. With it, the user's global agent instructions can name one stable path on every machine, wherever the brain sits.

Look at the path first: `ls -ld ~/.config/atlas/rules`. If something already sits there, leave it and tell the user what it is. Otherwise create the link, and only on a yes. The command checks again, because a second `ln -s` on an existing link would put a new link inside the brain's folder:

```bash
mkdir -p ~/.config/atlas
[ -e ~/.config/atlas/rules ] || [ -L ~/.config/atlas/rules ] || ln -s "{BRAIN_PATH}/.rules" ~/.config/atlas/rules
```

### 7. create brain README

Write to `{BRAIN_PATH}/README.md`:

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

### 8. search tools (optional)

Atlas finds notes with grep out of the box. Two optional tools add to it (`reference/search-tools.md`): QMD for ranked keyword and meaning search (`reference/qmd.md`), and the Obsidian CLI for links and tags (`reference/obsidian.md`). Do not install or switch on either one. Only record what is already there, with the user's yes:

- **QMD.** If `command -v qmd` finds it, ask whether Atlas should use it for the brain. Don't run it before the answer. On a yes, take the absolute path that `command -v qmd` printed, check it from the brain folder (`cd "{BRAIN_PATH}" && "<path>" status` exits 0, and one of its collections is inside the brain), and add `ATLAS_QMD_CMD=<path>`. The value is one executable by absolute path, never a command line: if the user reaches QMD another way (another machine over ssh), ask them for a wrapper script and save its path. Atlas does not use QMD without this line. Whatever that command does when it searches (some setups refresh their index or fetch vectors on every search) is the user's setup.
- **Refreshing QMD's index.** Ask whether Atlas may run `qmd update` (it re-reads changed files and runs any update command they attached to a collection). Only on a yes, add `ATLAS_QMD_REFRESH=1`. Atlas then runs `qmd update` before the first search of a session and, in Claude Code, after an agent writes a note in the brain. The automatic part reads the config only by absolute path: if `ATLAS_CONFIG` is set to a relative path, say that it will not run until the path is absolute. Atlas never runs `qmd embed` or `qmd pull`: vectors stay the user's setup.
- **Obsidian CLI.** If the Obsidian app is running (`pgrep -x Obsidian`) and `obsidian version` prints a version, add `ATLAS_OBSIDIAN_CMD=obsidian`. On macOS the app binary also answers CLI commands: `/Applications/Obsidian.app/Contents/MacOS/Obsidian`. Don't start Obsidian to find out.

Skip this step silently when neither tool is present.

### 9. confirm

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
