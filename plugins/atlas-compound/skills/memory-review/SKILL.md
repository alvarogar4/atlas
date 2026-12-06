---
name: memory-review
description: Reviews an agent's memory files and instruction files and proposes for each item to keep, fix, promote, merge or delete it, changing nothing without the user's OK. Use for "review my memories", "clean up my memory", "audit my CLAUDE.md", "review my instruction files", "which memories are stale", "what should be a rule or a skill", "is my instruction file too long". Not for recording an observation about a plugin or a skill (the feedback skill) or saving a new note or fact (the second-brain skill of atlas-core).
---

# Memory review

Takes a read-only inventory of what an agent remembers and how it was told to work, goes through the items with the user a few at a time, and applies only what the user approves.

**Brain level: lookup.** The brain is only a destination: a fact can be promoted into it, and a personal rule goes to its `.rules/` folder. With no brain, offer neither.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

**`{SKILL_DIR}`** in this skill's files, and `${CLAUDE_SKILL_DIR}` where an agent leaves it unfilled, is the folder this SKILL.md was loaded from.

| For | Read |
| --- | --- |
| A review of memories or instruction files | `workflows/review.md`, and `reference/verdicts.md` before the first verdict |
| Only what exists: files, sizes, what loads in every session | Run the inventory and show its table. Change nothing |
| Which files are read, what loads when | `reference/layout.md` |
| An observation about a plugin or its skill | the `feedback` skill |
| A new fact or note | `atlas-core:second-brain`, if available |

## The tools

```bash
sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/tools/inventory.py"
```

The inventory only reads. It lists the files in scope, how much of each loads, and every entry with an id such as `m-3f2a9c`. Add `--entries` for the entries, `--json` for everything, and `--only` with `--memory DIR`, `--file PATH` or `--repo DIR` to read the named paths alone. `tools/backup.py` copies a file before a change, shows what the change did and prints the restore commands: it is the only writer besides your edit tools. Both need uv.

## Rules

- **No change without the user's explicit OK for that item.** "Approve all" covers the batch on screen, not the batches to come. A "no" is final for this run: do not ask again in other words or fold it into another item.
- **Read-only until approved.** Run the inventory and reading commands only: no cleanup, reformatting or reordering on the way.
- **Copy every file before its first change** with `backup.py`, make changes one at a time, and show each with `backup.py diff`, never with `diff` or by printing the file.
- **Never repeat a secret.** Name the file and the line, say the value has to be rotated, and quote nothing.
- **No session transcripts**, except in the deep pass the user asks for, in the folder they name.
- **Never edit a plugin's skill**: the change goes through the `feedback` skill.
- **A file reached through a link is one file.** Review it once and say which real file a change touches.
- **Save no memory about the review**: the report holds what was decided. This skill holds nobody's memories.

Outside Claude Code, `/atlas-compound:<skill>` is the sibling skill `../<skill>/` and `atlas-core:second-brain` is `second-brain`. Ask with your question tool if you have one, otherwise in plain text, one question at a time. The inventory's default scope is Claude Code's layout: for another agent's memory, ask where it is kept and pass it with `--memory`.
