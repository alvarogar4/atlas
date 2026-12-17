---
name: second-brain
description: Manages the user's knowledge base (the "brain", a PARA notes folder) and holds the Brain and Project rules that every other Atlas skill that uses the brain loads first. Captures and files notes, finds and recalls what they say (load it before any search of them), sets the brain up, and creates, lists or shows projects, a project's context and its competitor profiles. Also the first stop when the user addresses Atlas or names a project, unless the request is only to translate, humanize or lint a text. Use for "save this idea", "remember this", "what do I know about X", "find my note on X", "organize my notes", "process my inbox", "set up the brain", "create a project". Not for periodic reviews (driver), strategy analysis or decisions (strategy), or marketing files (atlas-marketing).
---

# Second brain

This skill keeps the user's notes findable and filed, and holds the two rule sets every Atlas skill that touches notes follows: **Brain** (where the notes are and how to write there) and **Project** (which project a task belongs to).

**Brain level: lookup.** The project, context and competitor workflows work at level `project`.

<!-- BEGIN ATLAS BRAIN CONTRACT (the one copy: every other Atlas skill that uses the brain loads this skill and follows these rules; scripts/check-brain-contract.sh checks the pointers) -->
## Brain

The brain is the user's notes folder (PARA layout: `inbox/`, `projects/`, `areas/`, `resources/`, `archives/`). It is optional. The **Brain level** line of the running skill (this one, or the skill that loaded this one) says how it uses the brain. Apply these rules before anything else:

1. **Level `none`**: no brain. Don't look for one or load project context: skip rules 2 to 5. A file you are given is just a file, wherever it sits; rule 6 still applies.
2. **Find the brain.** Read the brain path and the search tools, never the whole config file, even when the conversation gives `ATLAS_BRAIN_PATH`: `cfg="${ATLAS_CONFIG:-$HOME/.config/atlas/.env}"; for k in ATLAS_BRAIN_PATH ATLAS_QMD_CMD ATLAS_OBSIDIAN_CMD; do p='^[[:space:]]*(export[[:space:]]+)?'"$k"'[[:space:]]*='; v="$(printenv "$k" || :)"; if [ -z "$v" ] && [ ! -d "$cfg" ] && v="$(sed -nE "/${p}/h; \${g; s/${p}[[:space:]]*//p; }" "$cfg" 2>/dev/null)"; then v="$(printf '%s\n' "$v" | tr -d '\r"' | tr -d "'")"; elif [ -z "$v" ] && { [ -e "$cfg" ] || [ -L "$cfg" ]; }; then v="CONFIG NOT READABLE: $cfg"; fi; printf '%s=%s\n' "$k" "$v"; done`. The command drops quotes; expand a leading `~/`. Use every other config value as written, a literal path or word, never a shell variable. Read any other `ATLAS_` key the same way, with that key in the list. The brain path is the one the conversation gives, else the `ATLAS_BRAIN_PATH` line. Then, for that brain path:
   - `CONFIG NOT READABLE`: nobody knows whether a brain is configured. Stop, show the path, and write nothing until the user fixes it or says where to work.
   - Empty: no brain is configured. Rule 5 applies.
   - A value that is not an existing folder: stop. Show the value and where it came from (the conversation, the environment, or the file the command read: print `${ATLAS_CONFIG:-$HOME/.config/atlas/.env}`, never assume the default path), and write nothing until the user fixes the path or says where to work.
   - An existing folder: that is the brain, `{BRAIN_PATH}` in these files.

   With a brain, the other two lines say which search tools are there, so read them before any search, even when you know the path: `{QMD}` and `{OBSIDIAN}` in **Finding notes**. An empty one means no QMD, and plain `obsidian` for `{OBSIDIAN}`. `CONFIG NOT READABLE`: neither.
3. **Level `lookup`**: no project needed. Before you draft or answer, search the brain for the account, person or topic and read what you find. Save where the brain's layout or the user says.
4. **Level `project`**: resolve the project first (**Project** below). Then read `{PROJECT_PATH}/STRUCTURE.md`, `{PROJECT_PATH}/AGENTS.md` and `{PROJECT_PATH}/context.md` when they exist, then the notes the task touches. `STRUCTURE.md` and the project's own files win over this skill's defaults. If the project declares an external knowledge source, query it as well as the folder.
5. **No brain configured**: work in the current folder with the same layout, as the brain or project root. Say so once at most, and never ask the user to set a brain up. Never commit or push there unless the user asks: it is whatever checkout the session started in.
6. **An explicit output path from the user wins** over every rule above.
7. **Links between notes.** A note you save in the brain, or in a resolved project's folder wherever it lives, carries a `related` frontmatter list of the brain notes it builds on or sums up (the dailies of a weekly review, the context and strategy a decision rests on, the siblings of a content file), as vault-root wikilinks: `related:` then lines like `  - "[[areas/reviews/2026-W48/2026-11-27.md]]"`. Add it even when the template leaves it out. A project's `STRUCTURE.md` sets its own link style. With no brain, link the same way from the current folder.
8. **To-dos.** A to-do (an action with a due date) goes into the user's own task tool when their setup, rules or memory name one. If that tool can't be reached now, don't fall back: list the to-dos in your reply so the user can add them. With no tool, keep it in `{BRAIN_PATH}/.todos/{YYYY-MM-DD}.md`, one file per due date (`.todos/` in the current folder with no brain); writing there needs no project check. One line per to-do: `- [ ] {to-do}. Goal: {the outcome that marks it done} ({where it came from})`; in the user's own tool the goal goes in the notes. Done: tick it and add the day, `- [x] {to-do}. Goal: {goal} ({where it came from}) done {YYYY-MM-DD}`. A new date: read both files, move the line to the new date's file with `moved from {YYYY-MM-DD}`, and leave their other lines as they are. A to-do has one live copy: change it where it is. The open to-dos are the unticked lines in files dated today or earlier. No other note holds a to-do: a note that mentions one points to where it lives.
9. **Git.** When the brain, or a project repository inside it, is a git repository, a change you save there lands on its default branch: once the saving step is done (and any wait the workflow sets is over), commit only the files this task changed and push. No branch and no pull request for brain notes, apart from the pull request the `driver` skill's `reconciler` agent opens. Before any git command on a project (pull, status, commit, push), resolve its repository with `git -C {folder} rev-parse --show-toplevel` (and `--abbrev-ref HEAD`), never from the parent folder: a project can be its own repository inside the brain, with its own remote, and a clean brain says nothing about it. On another branch, ask before committing. A rejected push: merge the remote branch in and push again, never force-push. A project's `AGENTS.md` or `STRUCTURE.md`, or a protected branch on its remote, wins over this rule. No brain configured: no git (rule 5).
10. **Shared brains get no private material.** A repository or knowledge source other people read (a team's project repository inside the brain, a team brain behind an MCP server) gets only what belongs to that project. Personal material stays in the user's own brain: their reviews and journal, their learning area (`areas/learning/`), career, health and money, feedback about people, their view of the team, and anything told in confidence. Before you commit or write there, check what the change adds. If any part may be personal, or you are not sure the team should see it, ask first: git history keeps it after a later delete.
<!-- END ATLAS BRAIN CONTRACT -->

<!-- BEGIN ATLAS PROJECT RESOLUTION (the one copy, used by every Atlas skill at level project) -->
## Project

There is no "active project". Work out the project for every task:

1. **The current request** names a project, or a file or folder inside one. A name in this request beats the next two steps.
2. Otherwise **the working directory**: one of its path segments equals a folder name under `{BRAIN_PATH}/projects/` (list them with `ls -1 "{BRAIN_PATH}/projects"`; never walk into the projects to find a project or a topic), or it is at or under the folder of an `ATLAS_PATH_<NAME>` key. List those keys, exported ones first, then the config file's: `{ env | grep '^ATLAS_PATH_[^=]*=.'; sed -nE 's/^[[:space:]]*(export[[:space:]]+)?(ATLAS_PATH_[A-Za-z0-9_]+)[[:space:]]*=[[:space:]]*/\2=/p' "${ATLAS_CONFIG:-$HOME/.config/atlas/.env}" 2>/dev/null | tr -d '\r' | while IFS= read -r l || [ -n "$l" ]; do k="${l%%=*}"; [ -n "$(printenv "$k")" ] || printf '%s\n' "$l"; done; } | sed 's/^ATLAS_PATH_//'`. `<NAME>` in lower case with `_` read as `-` is the project. An exported key replaces the file's lines for the same key (the command leaves them out). The file may hold one key on several lines, one per folder the project is worked from.
3. Otherwise **the files the task reads or writes**: they sit under `{BRAIN_PATH}/projects/<name>/` or an `ATLAS_PATH_<NAME>` folder.

`PROJECT_PATH` is the first that applies: the project folder the request gives by path (for a file it names, the `projects/<name>` or `ATLAS_PATH_<NAME>` folder that holds it); `{BRAIN_PATH}/projects/<name>` when it exists; the `ATLAS_PATH_<NAME>` folder. With no brain and none of these, `./projects/<name>` when the current folder has it, otherwise the current folder. A path the user gives for one output file places that file only.

Ask which project, before reading or writing anything, when nothing matches, the working directory matches more than one project, steps 2 and 3 disagree, or the only hint is a project from an earlier task. Ask which folder is the project's root, before writing, when the brain has no folder for the project and its `ATLAS_PATH_<NAME>` lines name different folders. Never guess or reuse a remembered project. Before you write a file, check that its path is inside `PROJECT_PATH` or is the path the user gave; if not, stop and ask.

Give every subagent, as absolute paths in its prompt, the resolved `PROJECT_PATH` and the folders it may read, and the external knowledge source the project declares, if any. A subagent never works these out again and never follows a link out of those folders.

A task that plainly belongs to no project (a diagram of the current repository, a one-off file) has none: skip the project files and work in the current folder or at the path the user gives.
<!-- END ATLAS PROJECT RESOLUTION -->

This skill owns the brain itself. "Set up the brain" runs `workflows/setup.md`, and so does fixing a configured path that does not exist or a config file rule 2 can't read (offer it). With no brain and only a capture or a search to do, follow rule 5 and mention once that "set up the brain" creates one. A request only to translate, humanize or lint a text is not this skill's: do it with the `atlas-writing` skill that fits, or directly, without searching the brain, even when the user addresses Atlas.

## Project structure spec

A project's `{PROJECT_PATH}/STRUCTURE.md` pins its own layout, file naming, frontmatter and link style. Read it before you place, name or link a file in that project, at any brain level: it wins on any conflict, and `reference/folder-structure.md` covers the rest.

## Project knowledge sources

Search the brain folder first; an MCP query never replaces it. Once a task, at level `lookup` too, finds its notes belong to a project, check its `AGENTS.md` and `STRUCTURE.md`: when they declare an external knowledge source (usually a team brain behind an MCP server), query it after the folder, as that file says, and combine the results. Personal notes never go there (rule 10 of **Brain**).

## Finding notes

What you know about the note picks one tool, by the first row that fits. Run it alone, never two searches in one call, and read what it finds: a second tool is only for when nothing fits. Where a tool isn't set up or fails, use grep, silently.

| You know... | Use |
| --- | --- |
| Its file or folder, named in the request | The harness's own Grep, Glob and Read there, else `grep` and `ls` |
| Exact text it must contain, even for a question about it (an identifier, a version, a code, an error message); not a code that only labels your task; or it was just saved or isn't Markdown | The same, across the brain (`grep -F`): an index splits identifiers and can be out of date |
| A note it links to, its tags or properties; or orphans, unresolved links | Obsidian CLI: grepping for a name also returns mentions that aren't links |
| A phrase or a name in it, as you remember it | QMD `search` with the phrase in quotes |
| What it is about: a question, a topic, "the note about X" | QMD `query`: it ranks, and finds notes that use other words or another language |

```bash
# 1 to 3 keyword lines (alternatives) and the question in plain words
cd "{BRAIN_PATH}" && "{QMD}" query $'lex: Acme pricing proposal\nlex: Acme quote\nvec: the draft pricing proposal for Acme' --no-rerank -n 5 --format files --full-path
# The quotes make an exact phrase
cd "{BRAIN_PATH}" && "{QMD}" search $'"single source of truth"' -n 5 --format files --full-path
# Links to a note; or tags counts, orphans, unresolved, properties
pgrep -x Obsidian >/dev/null && V="$("{OBSIDIAN}" vaults verbose | awk -F'\t' -v b="{BRAIN_PATH}" '{n[$(1)]++} $(2)==b{v=$(1)} END{if(n[v]==1)print v}')" && [ -n "$V" ] && "{OBSIDIAN}" vault="$V" backlinks file="note-name" || echo "Use grep"
```

- In QMD's text, write `'` as `\'` and `\` as `\\`. A result outside the brain means QMD covers other folders too: ignore it, and pass `-c <name>` from then on for each collection inside the brain (`reference/qmd.md`).
- Run the Obsidian line whole: it keeps the app from starting and other vaults out (`reference/obsidian.md`).
- A quick lookup needs no agent: read the top 3 to 5 results and answer. None fits: rephrase once first. Recall across many notes: `workflows/search.md` → Recall.
- Never install QMD, run `{QMD} embed` or `{QMD} pull`, switch the Obsidian CLI on, or start Obsidian to search: Atlas uses these tools, never sets them up.

## Without being asked

- The user expresses an idea, or you learn something the notes don't hold yet (a research fact, a correction) → offer once to save it; write only on a yes.
- "Save this" or "remember" → capture it from the conversation with `workflows/capture.md`, no further questions.
- The user names a project → check it exists (`{BRAIN_PATH}/projects/` or an `ATLAS_PATH_<NAME>` key). If it does, it is this task's project: load its context. If not, offer to create it or link a folder to it (`entities/project.md`). Asked to "switch" project: say once there is no active project any more, and treat it as this task's project.
- The same pattern shows up across notes or sessions → suggest writing it down as a resource.

## When something is missing

- A required file: stop and name it, with how to create it. Never create or guess its content.
- An optional file: say so, suggest creating it, go on once the user confirms.
- What you would save duplicates a note: offer to update that note, save it from a different angle, or cancel.
- Check prerequisites before writing anything. If a step fails, keep what was done, name the path and the error, and say how to resume.

## Brain paths in replies

Show a path inside the brain, a project repository inside it included, relative to the brain root with no leading `/` (`projects/acme-app/marketing/brand-voice.md`), the form the `related` wikilinks use. Files outside the brain keep absolute paths, and shell commands use full paths.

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

Also read when the task needs it: `reference/cross-referencing.md` (`related`, tags, series), `reference/obsidian.md` (callouts, embeds, the CLI, defuddle), `reference/obsidian-bases.md` (`.base` files, the default project dashboard), `workflows/setup.md` → Config keys (every config key and its form).

## Agents

One agent, `researcher` (`agents/researcher.md`): web and source research with dated citations, returned as text. Competitor profiles start it (`entities/competitor.md` → Research enrichment), and so do the `strategy` analysis workflow and, when installed, the `atlas-marketing` content research.

You write every note this skill saves. Every subagent this skill starts gets in its prompt: "Do not create any files or folders. Return your findings as text."

## Works with

Brand voice, visual identity, audiences, themes, content calendars, post ideas and the content pipeline belong to `atlas-marketing`. If its skills (`brand`, `editorial`, `content`, `content-review`) are in your skills list, load the one that fits. If not, say once: "Install `atlas-marketing@atlas-marketplace` for the full marketing workflows." Then read the files that exist and save new ones in the layout of `reference/folder-structure.md`.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: elsewhere, use the skill or agent after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
