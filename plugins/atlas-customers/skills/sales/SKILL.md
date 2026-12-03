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
| Scope a proof of concept, write its success criteria | `workflows/poc.md` (template: `templates/poc-plan.md`) |
| Write or review a proposal: a new deal, a renewal or an expansion, signed or not | `workflows/proposal.md` (template: `templates/proposal.md`) |
| Follow up with a prospect, reply to one | `workflows/follow-up.md` |
| Review the pipeline, "which deals need attention" | `workflows/pipeline-review.md` |
| Prepare, read or follow up a call | the `calls` skill |
| A signed customer, except a proposal | the `customer-success` skill |

## Principles

Apply these as tests: every draft and every call is checked against them.

1. **Point, don't push.** Help the buyer decide well, including deciding no. No invented urgency, no pressure, no guilt.
2. **Product-led where the product can sell.** If they can try it themselves (docs, a trial, self-serve), send them there and get out of the way.
3. **A person for the last mile.** Step in where the product cannot answer: fit for their case, security and procurement, a proof on their own data, a price for their shape.
4. **Qualify before you invest.** Time goes to a prospect with a real problem, someone who owns it, and a path to a decision. Say "not now" early and kindly.
5. **The use case before the money.** In an early deal, a real use case and a customer who will talk about it are worth more than the price.
6. **A PoC has written success criteria.** Agreed before it starts, with dates, owners on both sides, and what happens when they are met.
7. **Free to leave.** Win by being worth it, never by lock-in. Say plainly how they get out.
8. **Honest about limits.** Say what the product does not do. A bad fit costs more than a lost deal.
9. **Content explains the problem; the conversation is about fit.** Do not re-sell the problem to someone who already has it.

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

## Where things are saved

Client and prospect material stays where the user already keeps it. Use, in order: the path the user gives; the folder the account already has (the **Brain** rules' search finds it); the current folder, when it is that account's folder. If none of these exists, ask once where this account's material should live. Inside an account's folder, `account.md` is the per-account doc and `calls/{YYYY-MM-DD}-{type}.md` holds a call brief with its outcome. A draft message is shown in chat and saved only when the user asks.

## Works with

**Writing.** Before you draft any text a client or a prospect will read, load the `atlas-writing:humanizer` skill if it is available and write under its rules; when the draft is a file, ask it for its lint report too. If it is not available, write a plain draft: short sentences, no filler, no sales adjectives.

**Account history.** The **Brain** rules already say to search the brain for the account first. If the `atlas-core:second-brain` skill is available, use its search routing for that search. If it is not, search the folder for the account's name with grep. With no brain and no notes, work from what the user gives you and mark what you could not check as `[to confirm]`.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
