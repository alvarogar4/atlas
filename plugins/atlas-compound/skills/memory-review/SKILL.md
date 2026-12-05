---
name: memory-review
description: Reviews what an agent has been told to remember and how it has been told to work, in its memory files and instruction files, and proposes for each item to keep, fix, promote, merge or delete it, changing nothing without the user's OK. Use for "review my memories", "clean up my memory", "audit my CLAUDE.md", "review my instruction files", "which memories are stale", "what should be a rule or a skill", "is my instruction file too long". Not for recording an observation about a plugin or a skill (the feedback skill) or for saving a new note or fact (the second-brain skill of atlas-core).
---

# Memory review

An agent works from two kinds of standing text: the memory it wrote for itself and the instruction files the user wrote for it. Both drift. A memory outlives the bug it worked around, a path moves, the same correction is saved in three projects, a procedure sits in a memory that no other session reads, and the global file grows until its rules get skipped. This skill takes a read-only inventory of both, goes through the items with the user a few at a time, and applies only what the user approves.

**Brain level: lookup.** The brain matters here for two destinations: a fact that belongs in the brain can be promoted into it, and a brain's `.rules/` folder is where a personal rule goes. With no brain, offer neither.

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| "review my memories", "clean up my memory", "audit my instruction files", "what is stale", "what should be a rule or a skill" | `workflows/review.md`, and `reference/verdicts.md` before the first verdict |
| Only see what exists: which files, how big, what loads in every session | Run the inventory below and show its table. Change nothing |
| What a verdict means, where an item belongs, what counts as a finding | `reference/verdicts.md` |
| Which files are read, what loads when, what is never read | `reference/layout.md` |
| Record an observation about a plugin or one of its skills | the `feedback` skill |
| Save a new fact or a note | `atlas-core:second-brain`, if it is available |

## The tools

The inventory lists the files in scope, how much of each loads, and every entry with a short id such as `m-3f2a9c`. It only reads:

```bash
sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/tools/inventory.py"
```

If the command still starts with a `${...}` placeholder (agents other than Claude Code do not fill it in), put the folder this SKILL.md was loaded from in its place. It needs [uv](https://docs.astral.sh/uv/). Add `--entries` for the entries, `--json` for everything, and `--only` with `--memory DIR`, `--file PATH` or `--repo DIR` to read the named paths and nothing else. `tools/backup.py` in the same folder copies a file before it is changed, shows what a change did and prints the commands that put the files back. It is the only part of this skill that writes without your edit tools. The workflow says when to run each.

## Rules

- **Nothing is deleted, moved or rewritten without the user's explicit OK for that item.** An OK covers the items it names. "Approve all" covers the batch on screen, never the batches still to come.
- **The review is read-only.** Until an item is approved, run the inventory and commands that read, and nothing else. No cleanup on the way, no reformatting, no reordering.
- **A "no" on an item is final for this run.** Do not ask again in other words, and do not fold the same change into another item.
- **Every file is copied before its first change**, with `tools/backup.py`, and changes are made one at a time. Each is shown with `tools/backup.py diff`, never with a plain `diff`, which can print a secret that sits next to the change.
- **A secret is never repeated.** When a memory or an instruction file holds a token, a key or a password, name the file and the line, say it has to be rotated, and quote nothing. The tools take such values out of what they print; they know common shapes only, so watch what you quote yourself.
- **Session transcripts are not read.** The one exception is the deep pass in the workflow, which the user asks for and names the folder of.
- **A plugin's skill is never edited here.** A change to one goes through the `feedback` skill, which opens an issue, and from there through a pull request.
- **A file reached through a link is one file.** Review it once, and before changing it say which real file changes.
- **Save no memory about the review while it runs.** What was decided is in the report.
- This skill is method only. It holds nobody's memories, and none may be written into it.

## Outside Claude Code

Names such as `/atlas-compound:feedback` and `atlas-core:second-brain` are Claude Code names: elsewhere, use the skill after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time. The inventory's default scope is Claude Code's layout: for another agent's memory, ask the user where it is kept and pass that folder with `--memory`.
