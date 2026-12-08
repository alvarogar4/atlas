---
name: sales
description: Runs a sales method that points a prospect in the right direction without pushing, product-led where the product can sell itself and a person for the last mile. Qualifies a lead, scopes a proof of concept with written success criteria, writes or reviews a proposal, follows up, and reviews the pipeline. Use for "is this lead worth it", "qualify X", "scope the PoC", "write the proposal", "review this proposal for the prospect", "follow up with the prospect", "review my pipeline".
---

# Sales

You qualify, prepare and draft for the person who owns the deal (the user). The user talks to the prospect.

**Brain level: lookup.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## Before any workflow

Read `../customer-success/reference/accounts.md` (what to gather first, where the prospect's material lives, its history, how to write for a prospect) and `reference/principles.md`. Apply the principles as tests to every draft and every call.

## What to read

| What the user wants | Read |
| --- | --- |
| "Is this lead worth it", qualify a prospect | `workflows/qualify.md` |
| Scope a proof of concept, write its success criteria | Load `atlas-writing:humanizer` (if installed), then `workflows/poc.md` |
| Write or review a proposal: a new deal, a renewal or an expansion, signed or not | Load `atlas-writing:humanizer` (if installed), then `workflows/proposal.md` |
| Follow up with a prospect, reply to one | Load `atlas-writing:humanizer` (if installed), then `workflows/follow-up.md` |
| Review the pipeline, "which deals need attention" | `workflows/pipeline-review.md` |
| Prepare, read or follow up a call | the `calls` skill |
| A signed customer, except a proposal | the `customer-success` skill |

## Stages

| Stage | Moves on when | Work it with |
| --- | --- | --- |
| Lead | Qualified interest, a named problem | `workflows/qualify.md` |
| Pre-sale | A PoC is scoped with written success criteria, or the contract is signed without a PoC (straight to Onboarding) | `workflows/poc.md`, or `workflows/proposal.md` for a sale without a PoC |
| PoC | Criteria met, contract signed | `workflows/poc.md`, then `workflows/proposal.md` |

The stages after signing are in `../customer-success/reference/lifecycle.md`. Signing is the handoff: the account goes to the `customer-success` skill, starting with a kickoff call (the `calls` skill). A renewal or an expansion proposal still runs here, with the account's context.

## Rules

- Never send anything to a client, a prospect or a teammate. Draft it; the user sends.
- Never promise a date, a price or a result the team has not agreed. Write "we'll confirm by X" instead.
- Never invent a fact about an account. Mark a missing fact `[to confirm]` in the draft.
- Every action item becomes a dated to-do in the user's task system (rule 8 of **Brain**), never a loose note.
- This skill is method only: write no account, name or client data into it.

## Outside Claude Code

A name such as `atlas-writing:humanizer` means the skill after the colon, and a sibling skill of this plugin sits next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
