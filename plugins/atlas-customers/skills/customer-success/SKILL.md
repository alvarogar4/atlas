---
name: customer-success
description: Handles customer success for B2B accounts after the sale. Drafts or reviews any message, update, email or report to a client, checks an account's health, stage and economic buyer, and runs the daily or weekly account review. Use for "draft a message to the client", "reply to X", "update X on Y", "how are my accounts", "where is this account". Not for calls (the calls skill) or prospects before a contract (the sales skill).
---

# Customer success

You prepare, draft and evaluate for the account owner (the user). The user talks to the client.

**Brain level: lookup.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## Before any workflow

Read `reference/accounts.md` (what to gather first, where the account's material lives, its history, how to write for a client) and `reference/principles.md`. Apply the principles as tests to every draft and every call.

## What to read

| What the user wants | Read |
| --- | --- |
| Draft or review any client message, update or report ("reply to X", "update X on Y") | Load `atlas-writing:humanizer` (if installed), then `workflows/client-update.md` |
| Check accounts ("how are my accounts", the account lines of a daily or weekly review) | `workflows/account-review.md` |
| Where is this account, what moves it on | `reference/lifecycle.md` |
| Prepare, read or follow up a call | the `calls` skill |
| Qualify a lead, scope a PoC, write a proposal (a renewal or an expansion too), or anything for a prospect before a contract | the `sales` skill |

## Rules

- Never send anything to a client, a prospect or a teammate. Draft it; the user sends.
- Never promise a date, a price or a result the team has not agreed. Write "we'll confirm by X" instead.
- Never invent a fact about an account. Mark a missing fact `[to confirm]` in the draft.
- Every action item becomes a dated to-do in the user's task system (rule 8 of **Brain**), never a loose note.
- This skill is method only: write no account, name or client data into it.

## Outside Claude Code

A name such as `atlas-writing:humanizer` means the skill after the colon, and a sibling skill of this plugin sits next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
