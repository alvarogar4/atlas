---
name: feedback
description: Saves an observation about how an agent, a skill or a plugin behaved as a GitHub issue in that plugin's repository plus a private local entry with the session's context. Use for "save this as feedback", "file feedback on this skill", "that was wrong, remember it", "the skill got this wrong", "log this mistake so the plugin gets fixed", "finish the feedback draft". Not for making the fix (the improve skill) or listing what is open (the status skill).
---

# Feedback

One observation becomes an issue anyone may read, in the repository of the plugin it is about, and a private entry on this computer with everything the issue leaves out.

**Brain level: none.** Do not load `second-brain` for it. The entry goes where the tool puts it, never into a note.

**`{SKILL_DIR}`** in this skill's files, and `${CLAUDE_SKILL_DIR}` where an agent leaves it unfilled, is the folder this SKILL.md was loaded from.

| For | Read |
| --- | --- |
| Save an observation, or finish a draft | `workflows/capture.md` |
| What may go into the issue and what stays in the entry | `reference/privacy.md` |

## The tool

Every step that writes goes through it. It needs uv and `gh` logged in to github.com.

```bash
sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/tools/feedback.py" save --plugin <name> --title "<title>" --body-file <issue.md> --entry-file <entry.md> --category <category>
```

## Rules

- **Both halves, or it is not saved.** Saved is the tool's `saved:` line: the entry is on disk and the issue exists. Anything else ends in `NOT SAVED:`. Tell the user plainly that the feedback is not saved and what is left behind (nothing, a local draft, or an issue without its link). Never report a draft as saved.
- **Nothing private in the issue.** It holds the problem as a generic pattern, what was expected, and the plugin, component and category. People, clients, companies, projects, quotes, paths, ids and dates stay in the entry. The tool blocks patterns; you check the meaning against `reference/privacy.md` before anything is created.
- **A repository that is not private waits for the user.** The tool prints the repository, the title and the body exactly as they would be sent, and a code for exactly that text. Show it. **Stop and wait.** Pass `--public-ok <code>` only after the user's OK to that text in this conversation. A reworded text gets a new code and is shown again.
- **One problem, one entry, one issue.**
- **The target is the plugin the feedback is about**: never the current folder by default, never an installed copy. When no configured checkout lists the plugin, tell the user which `ATLAS_COMPOUND_REPO` line is missing and that `/atlas-compound:setup` adds it. When the target is unclear, ask.
- **No fix here.** Capture the problem and its cause: the `improve` skill makes the change.
- **Never open the Atlas config yourself**: the tool reads what it needs.

Outside Claude Code, `/atlas-compound:<skill>` is the sibling skill `../<skill>/`. Ask with your question tool if you have one, otherwise in plain text, one question at a time.
