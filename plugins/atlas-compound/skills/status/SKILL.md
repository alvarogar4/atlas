---
name: status
description: Lists the saved feedback of every configured plugin checkout and of the current repository, one table per repository, with what is pending, applied or dismissed, drafts that were never saved, open issues with no entry on this machine, who filed them, and older entries. Use for "feedback status", "what feedback is pending", "show the open feedback", "which feedback has no pull request yet". Not for saving an observation (the feedback skill) or for making the fix (the improve skill).
---

# Status

Where every piece of feedback stands, per repository. This skill reads and reports. It changes nothing.

**Brain level: none.** This skill needs no brain and no project context: do not load `second-brain` for it. It reads the checkouts the Atlas config lists and the repository you are in.

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| The state of the feedback, for every repository or for one | `workflows/status.md` |

## The tool

The list comes from the feedback tool, which lives in the `feedback` skill next to this one:

```bash
sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/../feedback/tools/feedback.py" list
```

If the command still starts with a `${...}` placeholder (agents other than Claude Code do not fill it in), put the folder this SKILL.md was loaded from in its place.

## Rules

- **Read-only.** Never save, mark, close or file anything from here, and never create an issue for an older entry. Say which command does it and let the user start it.
- **The tool reads the config.** Never open the Atlas config file yourself.
- **Report what the tool printed.** Do not recount the entries yourself and do not drop a line. When GitHub could not be reached or was not asked, say that the issue columns are incomplete.

## Outside Claude Code

Names such as `/atlas-compound:improve` are Claude Code names: elsewhere, use the skill after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
