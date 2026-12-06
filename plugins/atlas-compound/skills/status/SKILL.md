---
name: status
description: Lists where every saved feedback item stands, per repository (pending, applied, dismissed, unsaved drafts, open issues and who filed them). Use for "feedback status", "what feedback is pending", "show the open feedback", "which feedback has no pull request yet". Not for saving an observation (the feedback skill) or making the fix (the improve skill).
---

# Status

**Brain level: none.** Do not load `second-brain` for it.

Read-only: never save, mark, close or file anything from here, never file an issue for a legacy entry, and never open the Atlas config yourself. Name the command and let the user start it.

### 1. Run the list

```bash
sh "${CLAUDE_SKILL_DIR}/../setup/tools/python.sh" "${CLAUDE_SKILL_DIR}/../feedback/tools/feedback.py" list
```

Where an agent leaves `${CLAUDE_SKILL_DIR}` unfilled, use the folder this SKILL.md was loaded from. Add `--local` to skip GitHub: the issue columns then show what the entries recorded.

It prints one section per repository (every configured checkout, then the current repository when it is not configured): entries from every machine folder plus open feedback issues the user filed that have no entry here, a "Not yours" table, a count line and notes.

- No checkout configured: point at `/atlas-compound:setup` and stop.
- `CONFIG NOT READABLE`: say the Atlas config cannot be read and stop.

### 2. Show it

Show each section as printed, every row, and do not recount. For one repository or plugin, show that part only. When GitHub was not reached or not asked, say the issue columns are incomplete.

### 3. Say what comes next

Only the lines that apply:

| The list shows | Next |
| --- | --- |
| Pending entries | `/atlas-compound:improve`, or `/atlas-compound:improve <issue number>` for one |
| A pending entry marked `issue closed` | Fixed elsewhere: `/atlas-compound:improve <entry path>` records the pull request |
| Unsaved drafts | `/atlas-compound:feedback` with the entry's path |
| A draft marked `issue exists, link missing` | `/atlas-compound:feedback` with the entry's path links them |
| Open issues without an entry here | Filed from another machine: `/atlas-compound:improve <issue link>` |
| Issues under "Not yours" | Filed by someone else. `improve` takes one only when the user names it: `/atlas-compound:improve <issue link>` |
| Legacy entries | An older format with no issue, kept until the user decides. `/atlas-compound:improve <path>` asks before filing |
| GitHub could not be reached | Unlinked and closed issues are missing. Run the list again when `gh` works |
| The list may be incomplete | GitHub returned one query's maximum of marked issues: older ones may be missing |
| No GitHub remote | Feedback cannot open issues for that checkout until it has one |
| Nothing at all | `/atlas-compound:feedback <observation>` saves the first one |

Outside Claude Code, `/atlas-compound:<skill>` is the sibling skill `../<skill>/`. Ask with your question tool if you have one, otherwise in plain text, one question at a time.
