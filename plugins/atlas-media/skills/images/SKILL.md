---
name: images
description: Still images. Compose AI image-generation prompts (hero images, covers, social cards) and process existing images (crop, remove a background, enhance, optimize). Use for "make a hero image", "write an image prompt", "crop this photo", "remove the background", "optimize this image".
---

# Images

Still images for a project's content. The skill composes prompts for AI image generators and processes images that already exist: crop, background removal, polish and web optimization.

**Brain level: project.** An image that belongs to no project follows the last rule of the Project block.

<!-- BEGIN ATLAS BRAIN CONTRACT (identical in every Atlas skill; scripts/check-brain-contract.sh compares the copies) -->
## Brain

The brain is the user's notes folder (PARA layout: `inbox/`, `projects/`, `areas/`, `resources/`, `archives/`). It is optional. The **Brain level** line above says how this skill uses it. Do this before anything else in the skill:

1. **Level `none`**: this skill needs no brain. Do not look for one and do not load project context: skip rules 2 to 5. A file you are given is just a file, wherever it sits, and rule 6 still applies.
2. **Find the brain.** Use `ATLAS_BRAIN_PATH` if the conversation already gives it. Otherwise read that one key, never the whole config file: `cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"; if [ -n "${ATLAS_BRAIN_PATH:-}" ]; then printf '%s\n' "$ATLAS_BRAIN_PATH"; elif [ ! -d "$cfg" ] && v="$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?ATLAS_BRAIN_PATH[[:space:]]*=[[:space:]]*//p' "$cfg" 2>/dev/null)"; then printf '%s\n' "$v" | tail -n 1 | tr -d '\r"' | tr -d "'"; elif [ -e "$cfg" ] || [ -L "$cfg" ]; then echo "CONFIG NOT READABLE: $cfg"; else echo; fi`. The command already drops quotes; expand a leading `~/`. Read any other `ATLAS_` key the same way, one key per command. Then:
   - `CONFIG NOT READABLE` came back: the config file is there but could not be read, so nobody knows whether a brain is configured. Stop. Show the path, and write nothing until the user fixes it or tells you where to work.
   - Nothing came back: no brain is configured. Rule 5 applies.
   - A value that is not an existing folder: a brain is configured but was not found. Stop. Show the value and where it came from (the conversation, the environment, or the file the command read: print `${ATLAS_CONFIG:-$HOME/.config/atlas/.env}`, never assume the default path), say so, and write nothing until the user fixes the path or tells you where to work.
   - An existing folder: that is the brain, written `{BRAIN_PATH}` in this skill's files.
3. **Level `lookup`**: no project is needed. Before you draft or answer, search the brain for the account, person or topic and read what you find. Save where the brain's layout or the user says.
4. **Level `project`**: resolve the project first (the **Project** section of this skill). Then read, when they exist, `{PROJECT_PATH}/STRUCTURE.md`, `{PROJECT_PATH}/AGENTS.md` and `{PROJECT_PATH}/context.md`, then the notes the task touches. `STRUCTURE.md` and the project's own files win over this skill's defaults. If the project declares an external knowledge source, query it as well as the folder.
5. **No brain configured**: work in the current folder with the same layout, as if it were the brain or the project root. Say so once at most, and never ask the user to set a brain up. Never commit or push there unless the user asks: that folder is whatever checkout the session started in.
6. **An explicit output path from the user wins** over every rule above.
7. **Links between notes.** A note you save in the brain carries a `related` list in its frontmatter: the brain notes it builds on or sums up (the dailies of a weekly review, the context and strategy a decision rests on, the siblings of a content file), as vault-root wikilinks, `related:` then lines like `  - "[[areas/reviews/2026-W48/2026-11-27.md]]"`. Add it even when this skill's template leaves the field out. With no brain configured, link the same way from the current folder.
8. **To-dos.** A to-do (an action with a due date) goes into the user's own task or to-do tool when they have one: their setup, rules or memory name it. If that tool exists but cannot be reached now, do not fall back: list the to-dos in your reply so the user can add them. With no tool at all, keep it in `{BRAIN_PATH}/.todos/{YYYY-MM-DD}.md`, one file per due date (with no brain configured, `.todos/` in the current folder); writing there needs no project check. One line per to-do: `- [ ] {to-do}. Goal: {the outcome that marks it done} ({where it came from})`; in the user's own tool the goal goes in the to-do's notes. Done: tick it and add the day, `- [x] {to-do}. Goal: {goal} ({where it came from}) done {YYYY-MM-DD}`. A new date: move the line to that date's file and add `moved from {YYYY-MM-DD}`, after reading both files, leaving their other lines as they are. A to-do has one live copy: change it where it is, never add a second. The open to-dos are the unticked lines in the files dated today or earlier. No other note holds a to-do: a note that mentions one points to where it lives.
9. **Git.** When the brain, or a project repository inside it, is a git repository, a change you save there lands on its default branch right away: once the step that saves it is done (and any wait the workflow sets is over), commit only the files this task changed and push. No feature branch and no pull request for brain notes. Resolve the repository first (`git -C {folder} rev-parse --show-toplevel`): a project can be its own repository inside the brain, with its own remote. If the checkout is on another branch, ask before committing. If the push is rejected, merge the remote branch in and push again; never force-push. A project's own `AGENTS.md` or `STRUCTURE.md`, or a protected branch on its remote, wins over this rule. With no brain configured, rule 5 applies: no git.
10. **Shared brains get no private material.** A repository or knowledge source that other people read (a team's project repository inside the brain, a team brain behind an MCP server) gets only what belongs to that project. Personal material stays in the user's own brain: their reviews and journal, career, health and money, feedback about people, their view of the team, and anything they told you in confidence. Before you commit to a shared repository or write to a shared source, check what the change adds. If any part may be personal, or you are not sure the team should see it, ask the user before you commit: git history keeps it even after a later delete.
<!-- END ATLAS BRAIN CONTRACT -->

<!-- BEGIN ATLAS PROJECT RESOLUTION (identical in every Atlas skill that has it; scripts/check-brain-contract.sh compares the copies) -->
## Project

There is no "active project" setting. Work out the project again for every task:

1. **The current request** names a project, or a file or folder inside one: that is the project. A name in this request beats the next two steps.
2. Otherwise **the working directory**: one of its path segments equals a folder name under `{BRAIN_PATH}/projects/` (list the names with `ls -1 "{BRAIN_PATH}/projects"`; never walk into the projects to find a project or a topic), or it is at or under the folder of an `ATLAS_PATH_<NAME>` key. List those keys, exported ones first, then the config file's: `{ env | grep '^ATLAS_PATH_[^=]*=.'; sed -nE 's/^[[:space:]]*(export[[:space:]]+)?(ATLAS_PATH_[A-Za-z0-9_]+)[[:space:]]*=[[:space:]]*/\2=/p' "${ATLAS_CONFIG:-$HOME/.config/atlas/.env}" 2>/dev/null | tr -d '\r' | while IFS= read -r l || [ -n "$l" ]; do k="${l%%=*}"; [ -n "$(printenv "$k")" ] || printf '%s\n' "$l"; done; } | sed 's/^ATLAS_PATH_//'`. `<NAME>` in lower case with `_` read as `-` is the project, and an exported key replaces every line of the same key in the file (the command leaves those lines out). The file may hold one key on several lines, one per folder the project is worked from.
3. Otherwise **the files the task reads or writes**: they sit under `{BRAIN_PATH}/projects/<name>/` or under an `ATLAS_PATH_<NAME>` folder.

`PROJECT_PATH` is the first of these that applies: the project folder the request gives by path (for a file it names, the `projects/<name>` or `ATLAS_PATH_<NAME>` folder that holds it); `{BRAIN_PATH}/projects/<name>` when that folder exists; the `ATLAS_PATH_<NAME>` folder. With no brain and none of these, it is `./projects/<name>` when the current folder has it, otherwise the current folder. A path the user gives for one output file places that file only: it does not move `PROJECT_PATH`.

Ask the user which project, before reading or writing anything, when nothing matches, when the working directory matches more than one project, when steps 2 and 3 point at different projects, or when the only hint is a project from an earlier, different task. Ask which folder is the project's root, before writing anything, when the brain has no folder for the project and its `ATLAS_PATH_<NAME>` lines name different folders. Never guess and never reuse a remembered project. Before you write a file, check that its path is inside `PROJECT_PATH` or is the path the user gave; if it is not, stop and ask.

Give every subagent, as absolute paths in its prompt, the resolved `PROJECT_PATH` and the folders it may read, and name the external knowledge source the project declares, if it declares one. A subagent never works these out again and never follows a link out of those folders.

A task that plainly belongs to no project (a diagram of the repository you are in, a one-off file) has none: skip the project files and work in the current folder or at the path the user gives.
<!-- END ATLAS PROJECT RESOLUTION -->

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| Compose an AI image-generation prompt | `guides/ai-prompting.md` |
| Edit a photo (crop, background, enhance, optimize) | `tools/processing.md` |
| A diagram, schema or flowchart | the `diagrams` skill |
| An animation, a GIF or a film | the `video` skill |

## Canvas Size Quick Reference

| Use Case                    | Size      | Ratio        |
| --------------------------- | --------- | ------------ |
| Blog header                 | 1200x600  | 2:1          |
| OG/Social card              | 1200x630  | 1.91:1       |
| Blog wide diagram           | 1200x800+ | varies       |
| Project card                | 1200x900  | 4:3          |
| Square (Instagram/LinkedIn) | 1080x1080 | 1:1          |
| Story (vertical)            | 1080x1920 | 9:16         |
| Hero background             | 1920x1080 | 16:9         |
| Thumbnail                   | 400x300   | 4:3          |
| Icon/avatar                 | 400x400   | 1:1          |
| Comparison (2 panels)       | 1200x660  | side-by-side |
| Comparison (detailed)       | 1456x1020 | more space   |

## Output Location

All visual assets go in the content's `resources/` folder:

```
${CONTENT_FOLDER}/resources/
├── hero-prompt.md              # AI prompt composition
├── hero.png                    # Generated/processed image
├── portrait_nobg.png           # Background removed
└── hero-processed.webp         # Optimized for web
```

Reference in content as: `./resources/{filename}`

With no content folder, save to the path the user gives, or to `./resources/` in the current folder. The processing guide runs its commands from its assets folder, so give it every input and output as an absolute path, resolved against the folder the session started in: a relative path there points inside the skill.

## Workflow Chaining

Visual tools compose together for common workflows:

| Scenario         | Chain                                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| Blog hero image  | `guides/ai-prompting.md` → generate image → `tools/processing.md` (crop to 1200x600) → optimize |
| Photo for social | `tools/processing.md` (remove background → crop to 1080x1080 → polish → optimize)               |
| OG card          | `guides/ai-prompting.md` → generate → `tools/processing.md` (crop to 1200x630)                  |

A schema diagram is made with the `diagrams` skill, and a social animation or a launch film with the `video` skill.

Always read the project's visual identity first for brand colors and style defaults.

## Visual identity

Read the project's visual identity first and use its colours and style as defaults: `{PROJECT_PATH}/marketing/visual-identity.md`. If the file does not exist and the `atlas-marketing:brand` skill is available, offer to define it there first. Otherwise ask the user for the colours (primary and secondary), the style and the mood, and use the answers for this asset only.

An image that belongs to no project skips the paragraph above: read no visual identity and make no offer to define one. Processing needs no colours. For a prompt, take the colours and style from the request, and ask the colour, style, mood and rendering questions of `guides/ai-prompting.md` only for what it leaves open, as choices for this image alone. Tell the user in one line that no project visual identity was used.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
