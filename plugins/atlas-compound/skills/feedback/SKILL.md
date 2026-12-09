---
name: feedback
description: Saves an observation about how an agent, a skill or a plugin behaved as a GitHub issue in that plugin's repository plus a private local entry with the session's context. Use for "save this as feedback", "file feedback on this skill", "that was wrong, remember it", "the skill got this wrong", "log this mistake so the plugin gets fixed", "finish the feedback draft". Not for making the fix (the improve skill) or listing what is open (the status skill).
---

# Feedback

**Brain level: none.** Do not load `second-brain`. The entry goes where the tool puts it, never into a note.

`{SKILL_DIR}` in this skill's files, and an unfilled `${CLAUDE_SKILL_DIR}`, is the folder this SKILL.md was loaded from.

| For | Read |
| --- | --- |
| Save an observation | `workflows/capture.md` |
| Finish a draft, a save that failed, close or reword a filed issue | `workflows/recover.md` |
| What may go into the issue and what stays in the entry | `reference/privacy.md` |

Every step that writes goes through the tool, which needs Bun and `gh` logged in to github.com:

```bash
bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/tools/feedback.ts" save --plugin <name> --title "<title>" --body-file <issue.md> --entry-file <entry.md> --category <category>
```

## Rules

- **Both halves, or it is not saved.** Saved is the tool's `saved:` line: the entry is on disk and the issue exists. On `NOT SAVED:`, tell the user plainly that the feedback is not saved and what is left behind. Never report a draft as saved.
- **Nothing private in the issue.** It holds the problem as a generic pattern, what was expected, and the plugin, component and category. People, clients, companies, projects, quotes, paths, ids and dates stay in the entry. The tool blocks patterns; you check the meaning against `reference/privacy.md` before anything is created.
- **A repository that is not private waits for the user.** Pass `--public-ok <code>` only after the user's OK, in this conversation, to the exact text the tool printed with that code. **Stop and wait.**
- **One problem, one entry, one issue.**
- **No fix here.** Capture the problem and its cause: the `improve` skill makes the change.
- **Never open the Atlas config yourself**: the tool reads what it needs.

Outside Claude Code, `/atlas-compound:<skill>` is the sibling skill `../<skill>/`. Ask one question at a time, with your question tool if you have one.
