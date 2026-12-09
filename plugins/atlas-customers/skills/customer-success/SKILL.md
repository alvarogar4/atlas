---
name: customer-success
description: Handles customer success for B2B accounts after the sale. Drafts or reviews any message, update, email or report to a client, checks an account's health, stage and economic buyer, and runs the daily or weekly account review. Use for "draft a message to the client", "reply to X", "update X on Y", "how are my accounts", "where is this account". Not for calls (the calls skill) or prospects before a contract (the sales skill).
---

# Customer success

You draft client messages and review accounts for the account owner, the user. The user talks to the client.

**Brain level: lookup.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## What to read

| What the user wants | Read |
| --- | --- |
| Draft or review any client message, update or report ("draft a message to X", "reply to X", "update X on Y") | Load `atlas-writing:humanizer` (if installed), then `workflows/client-update.md` |
| Check accounts ("how are my accounts", the account lines of a daily or weekly review) | `workflows/account-review.md` |
| Where is this account, what moves it on | `reference/accounts.md` → Lifecycle |
| Prepare, read or follow up a call | the `calls` skill |
| A prospect before a contract; qualify a lead, scope a PoC, or any proposal, a client's renewal or expansion included | the `sales` skill |

Before any workflow, read `reference/accounts.md`, the rules every account follows, and `reference/principles.md`, the tests for every draft and call.

## Outside Claude Code

`atlas-writing:humanizer` means the `humanizer` skill, and a sibling skill of this plugin is `../<skill>/`. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
