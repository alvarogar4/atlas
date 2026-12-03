---
name: second-brain
description: Manages the user's knowledge base (the "brain", a PARA notes folder) and holds the Brain and Project rules that every other Atlas skill that uses the brain loads first. Captures and files notes, finds and recalls what they say, sets the brain up, and creates, lists or shows projects, a project's context and its competitor profiles. Also the first stop when the user addresses Atlas or names a project, unless the request is only to translate, humanize or lint a text. Use for "save this idea", "remember this", "what do I know about X", "find my note on X", "organize my notes", "process my inbox", "set up the brain", "create a project". Not for periodic reviews (driver), strategy analysis or decisions (strategy), or marketing files (atlas-marketing).
---

# Second brain

The user's knowledge base, kept with the PARA method. This skill captures, finds and files notes, sets the brain up, and manages projects, their context and their competitor profiles.

**Brain level: lookup.** The project, context and competitor workflows work at level `project`.

<!-- BEGIN ATLAS BRAIN CONTRACT (the one copy: every other Atlas skill that uses the brain loads this skill and follows these rules; scripts/check-brain-contract.sh checks the pointers) -->
## Brain

The brain is the user's notes folder (PARA layout: `inbox/`, `projects/`, `areas/`, `resources/`, `archives/`). It is optional. The **Brain level** line of the skill that is running says how it uses the brain: this skill's line above, or the line of the skill that loaded this one. Do this before anything else in that skill:

1. **Level `none`**: this skill needs no brain. Do not look for one and do not load project context: skip rules 2 to 5. A file you are given is just a file, wherever it sits, and rule 6 still applies.
2. **Find the brain.** Use `ATLAS_BRAIN_PATH` if the conversation already gives it. Otherwise read that one key, never the whole config file: `cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"; if [ -n "${ATLAS_BRAIN_PATH:-}" ]; then printf '%s\n' "$ATLAS_BRAIN_PATH"; elif [ ! -d "$cfg" ] && v="$(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?ATLAS_BRAIN_PATH[[:space:]]*=[[:space:]]*//p' "$cfg" 2>/dev/null)"; then printf '%s\n' "$v" | tail -n 1 | tr -d '\r"' | tr -d "'"; elif [ -e "$cfg" ] || [ -L "$cfg" ]; then echo "CONFIG NOT READABLE: $cfg"; else echo; fi`. The command already drops quotes; expand a leading `~/`. Otherwise use every config value as it is written, a literal path or word, never a shell variable. Read any other `ATLAS_` key the same way, one key per command. Then:
   - `CONFIG NOT READABLE` came back: the config file is there but could not be read, so nobody knows whether a brain is configured. Stop. Show the path, and write nothing until the user fixes it or tells you where to work.
   - Nothing came back: no brain is configured. Rule 5 applies.
   - A value that is not an existing folder: a brain is configured but was not found. Stop. Show the value and where it came from (the conversation, the environment, or the file the command read: print `${ATLAS_CONFIG:-$HOME/.config/atlas/.env}`, never assume the default path), say so, and write nothing until the user fixes the path or tells you where to work.
   - An existing folder: that is the brain, written `{BRAIN_PATH}` in this skill's files.
3. **Level `lookup`**: no project is needed. Before you draft or answer, search the brain for the account, person or topic and read what you find. Save where the brain's layout or the user says.
4. **Level `project`**: resolve the project first (the **Project** section of this skill). Then read, when they exist, `{PROJECT_PATH}/STRUCTURE.md`, `{PROJECT_PATH}/AGENTS.md` and `{PROJECT_PATH}/context.md`, then the notes the task touches. `STRUCTURE.md` and the project's own files win over this skill's defaults. If the project declares an external knowledge source, query it as well as the folder.
5. **No brain configured**: work in the current folder with the same layout, as if it were the brain or the project root. Say so once at most, and never ask the user to set a brain up. Never commit or push there unless the user asks: that folder is whatever checkout the session started in.
6. **An explicit output path from the user wins** over every rule above.
7. **Links between notes.** A note you save in the brain, or in a resolved project's folder wherever it lives, carries a `related` list in its frontmatter: the brain notes it builds on or sums up (the dailies of a weekly review, the context and strategy a decision rests on, the siblings of a content file), as vault-root wikilinks, `related:` then lines like `  - "[[areas/reviews/2026-W48/2026-11-27.md]]"`. Add it even when this skill's template leaves the field out. A project's `STRUCTURE.md` sets its own link style. With no brain configured, link the same way from the current folder.
8. **To-dos.** A to-do (an action with a due date) goes into the user's own task or to-do tool when they have one: their setup, rules or memory name it. If that tool exists but cannot be reached now, do not fall back: list the to-dos in your reply so the user can add them. With no tool at all, keep it in `{BRAIN_PATH}/.todos/{YYYY-MM-DD}.md`, one file per due date (with no brain configured, `.todos/` in the current folder); writing there needs no project check. One line per to-do: `- [ ] {to-do}. Goal: {the outcome that marks it done} ({where it came from})`; in the user's own tool the goal goes in the to-do's notes. Done: tick it and add the day, `- [x] {to-do}. Goal: {goal} ({where it came from}) done {YYYY-MM-DD}`. A new date: move the line to that date's file and add `moved from {YYYY-MM-DD}`, after reading both files, leaving their other lines as they are. A to-do has one live copy: change it where it is, never add a second. The open to-dos are the unticked lines in the files dated today or earlier. No other note holds a to-do: a note that mentions one points to where it lives.
9. **Git.** When the brain, or a project repository inside it, is a git repository, a change you save there lands on its default branch right away: once the step that saves it is done (and any wait the workflow sets is over), commit only the files this task changed and push. No feature branch and no pull request for brain notes. Resolve the repository first (`git -C {folder} rev-parse --show-toplevel`): a project can be its own repository inside the brain, with its own remote. If the checkout is on another branch, ask before committing. If the push is rejected, merge the remote branch in and push again; never force-push. A project's own `AGENTS.md` or `STRUCTURE.md`, or a protected branch on its remote, wins over this rule. With no brain configured, rule 5 applies: no git.
10. **Shared brains get no private material.** A repository or knowledge source that other people read (a team's project repository inside the brain, a team brain behind an MCP server) gets only what belongs to that project. Personal material stays in the user's own brain: their reviews and journal, career, health and money, feedback about people, their view of the team, and anything they told you in confidence. Before you commit to a shared repository or write to a shared source, check what the change adds. If any part may be personal, or you are not sure the team should see it, ask the user before you commit: git history keeps it even after a later delete.
<!-- END ATLAS BRAIN CONTRACT -->

<!-- BEGIN ATLAS PROJECT RESOLUTION (the one copy, used by every Atlas skill at level project) -->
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

This skill owns the brain itself. When the user asks to set it up, run `workflows/setup.md`. When there is no brain and the user only wants to capture or search, follow rule 5 and mention once that "set up the brain" creates one. When rule 2 finds a configured path that does not exist, or a config file it cannot read, offer to correct it with `workflows/setup.md`. A request that is only to translate, humanize or lint a text is not this skill's. Do it with the `atlas-writing` skill that fits when it is available, otherwise directly, and in both cases without searching the brain first, even when the user addresses Atlas.

## Project structure spec

A project may pin its own folder layout, file naming, frontmatter and link style in `{PROJECT_PATH}/STRUCTURE.md`, often set by a team and different from the Atlas PARA default on purpose. When that file exists, it is the authoritative source for the project: read it before anything that depends on layout (capture, content, placing or naming a file, frontmatter, links), and never assume the PARA default there. `reference/folder-structure.md` is the fallback for what `STRUCTURE.md` leaves out, and the whole spec for a project that has none. On any conflict, `STRUCTURE.md` wins.

## Project knowledge sources

The brain folder is always the primary source. Search it first, with the tool that fits the request ([Finding notes](#finding-notes)). An MCP query never replaces that step.

A project can also turn on an external knowledge source, usually a team brain behind an MCP server, in its own `{PROJECT_PATH}/AGENTS.md` or `STRUCTURE.md`. Once any task, at level `lookup` too, finds that its notes belong to a project, check that project's `AGENTS.md` and `STRUCTURE.md` for a declared source. When there is one, query it as well, after the folder, following the project file's own connection steps, and combine the results. Otherwise use the brain folder only. Personal notes never go into a project's external source or a shared project repository (rule 10 of **Brain**).

## Finding notes

Three tools can find a note, and each wins a different kind of request: QMD for questions and for phrases or names remembered from a note, grep for exact strings, known folders and notes written a moment ago, the Obsidian CLI for links and tags. That sentence is only the outline. **Before the first search of a session, read `reference/search-tools.md`**: it holds the routing table (which tool for which request, and why), and it is the only copy.

- **grep and find always work.** QMD and the Obsidian CLI are optional: use each one only where its check passes (`reference/search-tools.md` → Before using a tool), and grep where it fails.
- **A quick lookup needs no agent.** Search directly, read the top 3 to 5 results, answer. For recall across many notes see `workflows/search.md` → Recall.
- **Atlas uses these tools, it does not set them up.** Never install QMD, run `{QMD} embed` or `{QMD} pull`, switch the Obsidian CLI on, or start Obsidian to search.

## Without being asked

- The user expresses an idea → offer to capture it.
- You learn something in the session that the notes do not hold yet (a fact from research, a correction from the user) → offer once: "Want me to save this to your knowledge base?" Write it only on a yes.
- The user says "save this" or "remember" → capture it from the conversation with `workflows/capture.md`, with no further questions. That workflow decides where it goes.
- The user names a project → check that it exists (`{BRAIN_PATH}/projects/` or an `ATLAS_PATH_<NAME>` key). If it does, it is this task's project: load its context. If it does not, offer to create it or to link a folder to it (`entities/project.md`). When they ask to "switch" to a project, say once that there is no active project any more and treat it as this task's project.
- Before any git command scoped to a project (pull, status, branch, commit, push) → a project can be its own git repository nested inside the brain, with its own remote and branch, and the brain repository's `git status` does not see it: a clean brain does not mean the project is synced. Never infer the repository from the parent folder. Resolve it first with `git -C {PROJECT_PATH} rev-parse --show-toplevel` (and `--abbrev-ref HEAD`), then work on that repository as rule 9 of **Brain** says.
- The same pattern shows up across notes or sessions → suggest writing it down as a resource.

## When something is missing

- **A required file is missing**: stop and name it, with how to create it. Never create or guess its content.
- **An optional file is missing**: say so, suggest creating it, and go on once the user confirms.
- **What you would save duplicates a note**: offer to update that note, save it from a different angle, or cancel.
- **Before and during a write**: check the prerequisites before you write anything. If a step fails, keep what was already done, name the path that failed and the error, and say how to resume.

## Brain paths in replies

When a chat reply, summary or report names a file or folder inside the brain, write the path relative to the brain root (`{BRAIN_PATH}`), with no leading `/`: `projects/acme-app/marketing/brand-voice.md`, `areas/health/README.md`. It is shorter, and it is the same form the `related` wikilinks use (`reference/cross-referencing.md`). A project that is its own git repo nested inside the brain gets the same form (`projects/{name}/...`).

Files outside the brain (code repos, scratch folders, agent config) keep their absolute paths, since they have no root the user would read them against. Shell commands still use the full path (`{BRAIN_PATH}/projects/...`); this rule is only about how paths are shown to the user.

## What to read

| What the user wants | Read |
| --- | --- |
| Save an idea, capture a thought, remember something, save a post idea for a project | `workflows/capture.md` |
| Find a note, search notes | `workflows/search.md` → Search |
| "What do I know about X", recall, synthesize | `workflows/search.md` → Recall |
| File or organize notes, process the inbox | `reference/folder-structure.md` → Categorization guide and Operations |
| Set up Atlas, initialize the brain | `workflows/setup.md` |
| Create, list or look at a project | `entities/project.md` |
| Define what a project is (its context) | `foundations/context.md` |
| Create, list, edit or delete a competitor profile | `entities/competitor.md` |
| Define a project's strategy, vision or goals | the `strategy` skill (`../strategy/foundations/strategy.md`) |
| Brand voice, visual identity, audiences, themes, calendars, post ideas, content | The `atlas-marketing` skills: see **Works with** below |

## Agents

This skill has one agent, `researcher` (`agents/researcher.md`). It does web and source research with dated citations, writes no file, and returns its findings as text. Competitor profiles start it (`entities/competitor.md` → Research enrichment). So does the `strategy` skill's analysis workflow and, when it is installed, the content research of `atlas-marketing`. Search and recall need no agent (`workflows/search.md`).

### File ownership rule

Subagents return data as structured text. The **main agent owns all file creation**. When spawning any subagent, include in the prompt: "Do not create any files or folders. Return your findings as text." This prevents duplicate output when the main agent also writes files as part of its workflow.

## Works with

**Marketing files.** Brand voice, visual identity, audiences, themes, content calendars, post ideas and the content pipeline belong to `atlas-marketing`. If its skills (`brand`, `editorial`, `content`, `content-review`) are in your skills list, load the one that fits. If they are not, say once: "Install `atlas-marketing@atlas-marketplace` for the full marketing workflows." Then do what you can from `reference/folder-structure.md`: read the files that exist, and save new ones in the layout it shows.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.

## Reference files

- **Folder structure**: `reference/folder-structure.md`, single source of truth for PARA structure
- **Config keys**: `workflows/setup.md` → Config keys, every key of the config file and the form the workflows write it in
- **Cross-referencing**: `reference/cross-referencing.md`: `related` property format, tag guidelines, series navigation
- **Search tools**: `reference/search-tools.md`, the routing table (which of grep, the Obsidian CLI and QMD to use for which request; the only copy), the check each optional tool passes first, grep commands, what the routing is based on
- **QMD**: `reference/qmd.md`, config, availability check, commands, query syntax, index freshness
- **Obsidian features**: `reference/obsidian.md`, callouts, embeds, highlights, comments, the CLI (availability check and commands), defuddle extraction
- **Obsidian Bases**: `reference/obsidian-bases.md`: `.base` file schema, formulas, views, default project dashboard template
- **Project templates**: `templates/`, individual template files for all project assets
