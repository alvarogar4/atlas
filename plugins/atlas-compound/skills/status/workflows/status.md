# Workflow: Feedback status

`{SKILL_DIR}` in this file is the `status` skill's folder: the parent of this file's `workflows/` folder, whichever skill sent you here. That skill's SKILL.md gives the real path.

**Purpose**: show where every piece of feedback stands, and which command moves it on. Nothing is written.

## Process

### 1. Run the list

```bash
uv run --no-project --quiet python -I "{SKILL_DIR}/../feedback/tools/feedback.py" list
```

It prints one section per repository: every configured checkout, then the repository you are in when it is not configured. Each section has a table of entries from every machine folder it finds, the open feedback issues that have no entry on this machine, a line of counts, and notes on older entries and on GitHub.

- The output says no checkout is configured: tell the user to run `/atlas-compound:setup` and stop.
- A line that starts `CONFIG NOT READABLE`: the Atlas config file is there and cannot be read. Say so and stop.

### 2. Show it

Give the user the tool's sections as they are: the heading, the table and the count line of each repository. Keep every row. When the user asked about one repository or one plugin, show that part only.

### 3. Say what comes next

Under the tables, list only the lines that apply:

| What the list shows | Next |
| --- | --- |
| Pending entries | `/atlas-compound:improve` turns them into pull requests, or `/atlas-compound:improve <issue number>` for one |
| A pending entry marked `issue closed` | The change was made elsewhere. `/atlas-compound:improve <entry path>` records the pull request that closed it |
| Drafts never saved | `/atlas-compound:feedback` finishes a draft: give it the entry's path |
| Open issues without an entry here | Filed from another machine. `/atlas-compound:improve <issue link>` works from the issue alone |
| Legacy entries | An older format with no issue. They stay as they are until the user decides whether to file them. `/atlas-compound:improve <path>` asks before filing one |
| GitHub could not be reached | Issues without an entry here and closed issues are missing from the tables. Run the list again when `gh` works |
| No GitHub remote | Feedback cannot open issues for that checkout until it has one |
| Nothing at all | `/atlas-compound:feedback <observation>` saves the first one |
