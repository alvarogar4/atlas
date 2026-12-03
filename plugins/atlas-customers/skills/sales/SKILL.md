---
name: sales
description: Runs a sales method that points a prospect in the right direction without pushing, product-led where the product can sell itself and a person for the last mile. Qualifies a lead, scopes a proof of concept with written success criteria, writes or reviews a proposal, follows up, and reviews the pipeline. Use for "is this lead worth it", "qualify X", "scope the PoC", "write the proposal", "review this proposal for the prospect", "follow up with the prospect", "review my pipeline".
---

# Sales

Guidelines for an agent doing sales work for the person who owns the deal (the user): qualifying a lead, scoping a proof of concept, drafting proposals and follow-ups, and reviewing the pipeline. The agent qualifies, prepares and drafts. The user talks to the prospect.

**Brain level: lookup.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load the `atlas-core:second-brain` skill (once per conversation) and follow its **Brain** rules for the level above, and its **Project** rules at level `project`. They say where the brain is, when to stop, and where notes, links, to-dos and commits go. In this skill, "**Brain**" and "**Project**", with or without a rule number, mean those rules. If `second-brain` is not installed, there is no brain: do not look for one, work in the current folder, follow the conventions of the repository you are in, and put any output where the user says. Create no note or to-do file the repository does not already use: list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## Context

Before running a workflow, get from the calling context (conversation, CLAUDE.md, the user's knowledge base):

| Needed | Used for |
| --- | --- |
| The prospect and who owns the deal | Whose voice the drafts are in; whether the user owns it |
| Where their material lives (folder, doc, CRM) | Reading history, saving notes and plans |
| The qualification note, if one exists | What is known, what is still open, the last verdict |
| The thread or call notes in question | The facts to work from |
| The user's task system (rule 8 of **Brain**) | Where action items go |

Look for what is missing first (search the knowledge base, read the prospect's folder). Ask the user only for what cannot be found, in one question.

## What to read

| What the user wants | Read |
| --- | --- |
| "Is this lead worth it", qualify a prospect | `workflows/qualify.md` |
| Scope a proof of concept, write its success criteria | Load the `atlas-writing:humanizer` skill first, if it is available (`../customer-success/reference/accounts.md` → Writing), then `workflows/poc.md` (template: `templates/poc-plan.md`) |
| Write or review a proposal: a new deal, a renewal or an expansion, signed or not | Load the `atlas-writing:humanizer` skill first, if it is available (`../customer-success/reference/accounts.md` → Writing), then `workflows/proposal.md` (template: `templates/proposal.md`) |
| Follow up with a prospect, reply to one | Load the `atlas-writing:humanizer` skill first, if it is available (`../customer-success/reference/accounts.md` → Writing), then `workflows/follow-up.md` |
| Review the pipeline, "which deals need attention" | `workflows/pipeline-review.md` |
| Prepare, read or follow up a call | the `calls` skill |
| A signed customer, except a proposal | the `customer-success` skill |

## Principles

Before any workflow, read `reference/principles.md`: the nine sales principles. Apply them as tests to every draft and every call.

## Rules

- Never send anything to a client, a prospect or a teammate. Draft it; the user sends.
- Never promise a date, a price or a result the team has not agreed. Write "we'll confirm by X" instead.
- Never invent a fact about an account. A missing fact is marked `[to confirm]` in the draft.
- Every action item becomes a dated to-do in the user's task system (rule 8 of **Brain**), never a loose note.
- This skill is method only. It holds no accounts, names or client data, and none may be written into it.

## Stages

| Stage | Moves on when | Work it with |
| --- | --- | --- |
| Lead | Qualified interest, a named problem | `workflows/qualify.md` |
| Pre-sale | A PoC is scoped with written success criteria, or the contract is signed without a PoC (straight to Onboarding) | `workflows/poc.md`, or `workflows/proposal.md` for a sale without a PoC |
| PoC | Criteria met, contract signed | `workflows/poc.md`, then `workflows/proposal.md` |

The whole lifecycle, with the stages after signing, is in `../customer-success/reference/lifecycle.md`. Signing is the handoff: once the contract is signed, the account goes to the `customer-success` skill, starting with a kickoff call (the `calls` skill). A commercial proposal stays here after signing too: a renewal or an expansion runs through `workflows/proposal.md`, with the account's context.

## Accounts and writing

Before any workflow, read `../customer-success/reference/accounts.md`: where the account's material lives and in what order to look for it, how to search its history and settle conflicting facts, and how to write and time a message for a client or a prospect.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
