---
name: feedback
description: Saves an observation about how an agent, a skill or a plugin behaved as a GitHub issue in that plugin's repository plus a private local entry with the session's context. Use for "save this as feedback", "file feedback on this skill", "that was wrong, remember it", "the skill got this wrong", "log this mistake so the plugin gets fixed", "finish the feedback draft". Not for making the fix (the improve skill) or listing what is open (the status skill).
---

# Feedback

**Brain level: none.** Do not load `second-brain` for it. The entry goes where the tool puts it, never into a note.

`{SKILL_DIR}` in this skill's files, and `${CLAUDE_SKILL_DIR}` where an agent leaves it unfilled, is the folder this SKILL.md was loaded from.

Follow `workflows/capture.md` to save an observation or finish a draft. `reference/privacy.md` says what may go into the issue. Every write goes through the tool, which needs Bun and `gh` logged in to github.com:

```bash
bun --no-env-file --config=/dev/null "${CLAUDE_SKILL_DIR}/tools/feedback.ts" save --plugin <name> --title "<title>" --body-file <issue.md> --entry-file <entry.md> --category <category>
```

## Rules

- **Saved means the tool printed `saved:`**: the entry is on disk and the issue exists. On `NOT SAVED:`, say plainly that the feedback is not saved and what is left behind. Never report a draft as saved.
- **Nothing private in the issue**: the problem as a generic pattern, what was expected, the plugin, component and category. People, clients, companies, projects, quotes, paths, ids and dates stay in the entry. The tool blocks patterns; you check the meaning against `reference/privacy.md`.
- **One problem, one entry, one issue.** Capture the problem and its cause; the `improve` skill makes the change.
- **Never open the Atlas config yourself**: the tool reads what it needs.

Outside Claude Code, `/atlas-compound:<skill>` is the sibling skill `../<skill>/`. Ask with your question tool if you have one, otherwise in plain text, one question at a time.
