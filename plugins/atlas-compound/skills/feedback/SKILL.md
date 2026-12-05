---
name: feedback
description: Captures an observation about how an agent, a skill or a plugin behaved as a GitHub issue in that plugin's repository plus a private entry that keeps the session's context. Use for "save this as feedback", "file feedback on this skill", "that was wrong, remember it", "the skill got this wrong", "log this mistake so the plugin gets fixed", "finish the feedback draft". Not for making the fix (the improve skill) or for listing what is open (the status skill).
---

# Feedback

One observation about how an agent behaved becomes two things: an issue in the repository of the plugin it is about, written so that anyone may read it, and a private entry on your computer, outside the plugin's checkout, with everything the issue leaves out. The issue is what gets fixed; the entry is what makes the fix a good one.

**Brain level: none.** This skill needs no brain and no project context: do not load `second-brain` for it. The entry goes where the tool puts it, never into a note.

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| Save an observation: something an agent, a skill, a command or a hook did wrong | `workflows/capture.md` |
| Finish a draft that was never saved | `workflows/capture.md` → Finish a draft |
| What may go into the issue and what stays in the entry | `reference/privacy.md` |
| The layout of the issue and of the entry | `templates/issue.md`, `templates/entry.md` |

## The tool

Every step that writes goes through `tools/feedback.py`:

```bash
sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/tools/feedback.py" save --plugin <name> --title "<title>" --body-file <issue.md> --entry-file <entry.md> --category <category>
```

If the command still starts with a `${...}` placeholder (agents other than Claude Code do not fill it in), put the folder this SKILL.md was loaded from in its place. It needs [uv](https://docs.astral.sh/uv/) and the GitHub CLI, `gh`, logged in to github.com. The workflow gives the other forms: `--repo <path>` in place of `--plugin` or next to it, `--dry-run`, `--resume <entry>`, `--public-ok <code>`.

## Rules

- **Both halves, or it is not saved.** Feedback is saved when the private entry is on disk and the issue exists on GitHub, and the tool says `saved:`. Anything else ends in a line that starts `NOT SAVED:`. Tell the user in plain words that the feedback is not saved, and what is left behind: nothing, a local draft, or an issue without its link. Never report a draft as saved.
- **Nothing private in the issue.** The repository may be public. The issue holds the problem as a generic pattern, what was expected, and where (plugin, component, category). People, clients, companies, project names, quotes, paths, ids and dates stay in the entry. The tool's pattern check is one of two layers: it blocks the shapes it knows, and you check the meaning against `reference/privacy.md` before anything is created.
- **A repository that is not private waits for the user.** When the tool answers that it is waiting, it prints the repository, the title and the body exactly as they would be sent, and a code that stands for exactly that. Show the user what it printed. **Stop and wait.** Pass `--public-ok <code>` only after the user's OK to exactly that text in this conversation. A reworded text gets a new code, and is shown again before it is posted.
- **One problem, one entry, one issue.** An observation that names two problems becomes two.
- **The target is the plugin the feedback is about.** Never the current folder by default, and never an installed copy of a plugin, which is replaced on every update. When the tool says no configured checkout lists the plugin, tell the user which `ATLAS_COMPOUND_REPO` line is missing and that `/atlas-compound:setup` adds it. Do not guess a folder. When it is not clear what the feedback is about, ask.
- **No fix here.** Capture the problem and its cause. The change itself is the `improve` skill's job.
- **The tool reads the config.** Never open the Atlas config file yourself: the tool reads the keys it needs, one at a time, and tells you what it resolved.

## Outside Claude Code

Names such as `/atlas-compound:improve` are Claude Code names: elsewhere, use the skill after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
