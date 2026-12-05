---
name: improve
description: Turns saved feedback into a change. Reads each open feedback issue and its private entry, finds the component to change, makes the fix on a branch of the plugin's repository and opens a pull request that closes the issue. Use for "apply the feedback", "improve the plugin from its feedback", "process the pending feedback", "fix feedback issue 12", "open a pull request for this feedback". Not for capturing a new observation (the feedback skill) or for listing what is open (the status skill).
---

# Improve

Feedback is saved as an issue plus a private entry. This skill takes the open ones, works out which component caused the behavior, changes it on a branch of the repository that owns it, and opens a pull request that closes the issue. The user reviews and merges.

**Brain level: none.** This skill needs no brain and no project context: do not load `second-brain` for it. It works in the checkouts the Atlas config lists, by each repository's own rules.

**`{SKILL_DIR}`** in this skill's files is this skill's own folder: `${CLAUDE_SKILL_DIR}`. If that still reads as a variable name (agents other than Claude Code do not fill it in), use the folder this SKILL.md was loaded from. Claude Code prints it as "Base directory for this skill".

## What to read

| What the user wants | Read |
| --- | --- |
| Apply every pending feedback item, or one issue, or one entry | `workflows/improve.md` |
| Which component a fix belongs in | `reference/identify-target.md` |
| What may go into a pull request, a commit or a branch name | the `feedback` skill's `../feedback/reference/privacy.md` |

## The tool

The feedback tool lists the items, checks outgoing text and records the result. It lives in the `feedback` skill, next to this one:

```bash
uv run --no-project --quiet python -I "${CLAUDE_SKILL_DIR}/../feedback/tools/feedback.py" list --json
```

If the command still starts with a `${...}` placeholder (agents other than Claude Code do not fill it in), put the folder this SKILL.md was loaded from in its place. It needs [uv](https://docs.astral.sh/uv/), git and the GitHub CLI, `gh`, logged in.

## Rules

- **Work from the issue.** The issue is the item. The private entry adds context when this machine has it. On a machine without the entry, work from the issue alone and say so.
- **Remove the cause.** When the feedback says "stop doing X", find the text that makes X happen and take it out or rewrite it. Do not add a sentence that forbids X on top of the text that asks for it: the two would contradict each other.
- **Fix it everywhere.** The feedback says where the problem was seen, which is rarely the only place it lives. Search the whole repository for the same pattern and fix every copy in the same change.
- **A branch and a pull request, nothing else.** Never commit to the default branch and never merge. The pull request is where the user reviews.
- **The pull request closes its own issue and no other.** One line `Closes #<n>` for each issue it fixes. Anything else is referred to as `(see #<n>)` or `PR #<n>`, never with a closing keyword.
- **The repository's rules win.** Read its `CLAUDE.md` or `AGENTS.md` before changing anything: the checks to run, the version bump, the pull request template, the commit style. When the rules ask for a version bump, bump once per plugin per run.
- **Nothing private leaves.** The pull request, the commits and the branch name pass the same two checks as an issue. The entry's private context never becomes text in the change. When the repository is not private, show the user what will be pushed. **Stop and wait.**
- **Leave the user's checkout alone.** Make the change in a temporary git worktree and remove it afterwards.
- **Ask when unsure.** A low-confidence target is a question to the user, not a change.
- **The tool reads the config.** Never open the Atlas config file yourself: `list --json` gives every checkout and every item.

## Outside Claude Code

Names such as `/atlas-compound:feedback` are Claude Code names: elsewhere, use the skill after the colon, and find a sibling skill of this plugin next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
