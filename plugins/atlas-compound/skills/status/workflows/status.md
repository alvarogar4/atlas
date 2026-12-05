# Workflow: Feedback status

`{SKILL_DIR}` in this file is the `status` skill's folder: the parent of this file's `workflows/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

**Purpose**: show where every piece of feedback stands, and which command moves it on. Nothing is written.

## Process

### 1. Run the list

```bash
sh "{SKILL_DIR}/../setup/tools/python.sh" "{SKILL_DIR}/../feedback/tools/feedback.py" list
```

It prints one section per repository: every configured checkout, then the repository you are in when it is not configured. Each section has a table of entries from every machine folder it finds and of the open feedback issues the user filed that have no entry on this machine, a second table of the open feedback issues someone else filed, a line of counts, and notes on older entries and on GitHub.

To see the entries without asking GitHub anything, add `--local`: the issue columns then show what the entries recorded.

- The output says no checkout is configured: tell the user to run `/atlas-compound:setup` and stop.
- A line that starts `CONFIG NOT READABLE`: the Atlas config file is there and cannot be read. Say so and stop.

### 2. Show it

Give the user the tool's sections as they are: the heading, the tables, the count line and the notes of each repository. Keep every row. When the user asked about one repository or one plugin, show that part only.

### 3. Say what comes next

Under the tables, list only the lines that apply:

| What the list shows | Next |
| --- | --- |
| Pending entries | `/atlas-compound:improve` turns them into pull requests, or `/atlas-compound:improve <issue number>` for one |
| A pending entry marked `issue closed` | The change was made elsewhere. `/atlas-compound:improve <entry path>` records the pull request that closed it |
| Drafts never saved | `/atlas-compound:feedback` finishes a draft: give it the entry's path |
| A draft marked `issue exists, link missing` | The issue was created and its link never reached the entry. `/atlas-compound:feedback` links them: give it the entry's path |
| Open issues without an entry here | The user filed them from another machine. `/atlas-compound:improve <issue link>` works from the issue alone |
| Issues under "Not yours" | Someone else filed them with the feedback marker. `improve` never takes one on its own: `/atlas-compound:improve <issue link>` when the user wants it worked on |
| Legacy entries | An older format with no issue. They stay as they are until the user decides whether to file them. `/atlas-compound:improve <path>` asks before filing one |
| GitHub could not be reached | Issues without an entry here and closed issues are missing from the tables. Run the list again when `gh` works |
| The list may be incomplete | GitHub returned as many marked issues as one query reads, so older ones may be missing |
| No GitHub remote | Feedback cannot open issues for that checkout until it has one |
| Nothing at all | `/atlas-compound:feedback <observation>` saves the first one |
