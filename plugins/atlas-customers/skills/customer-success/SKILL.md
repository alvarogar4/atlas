---
name: customer-success
description: Handles customer success for B2B accounts after the sale. Drafts or reviews any message, update, email or report to a client, checks an account's health, stage and economic buyer, and runs the daily or weekly account review. Use for "draft a message to the client", "reply to X", "update X on Y", "how are my accounts", "where is this account". Not for calls (the calls skill) or prospects before a contract (the sales skill).
---

# Customer success

Guidelines for an agent doing customer success work for the account owner (the user): drafting client messages and reviewing accounts. The agent prepares, drafts and evaluates. The user talks to the client.

**Brain level: lookup.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load the `atlas-core:second-brain` skill (once per conversation) and follow its **Brain** rules for the level above, and its **Project** rules at level `project`. They say where the brain is, when to stop, and where notes, links, to-dos and commits go. In this skill, "**Brain**" and "**Project**", with or without a rule number, mean those rules. If `second-brain` is not installed, there is no brain: do not look for one, work in the current folder, follow the conventions of the repository you are in, and put any output where the user says. Create no note or to-do file the repository does not already use: list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## Context

This skill is the method only. Before running a workflow, get from the calling context (conversation, CLAUDE.md, the user's knowledge base):

| Needed | Used for |
| --- | --- |
| The account and its owner | Whose voice the drafts are in; whether the user owns it |
| Where client material lives (folder, doc, CRM) | Reading history, saving briefs and outcomes |
| The per-account doc (`reference/lifecycle.md`) | Stage, economic buyer, roadmap, risks |
| The thread or call notes in question | The facts to work from |
| The user's task system (rule 8 of **Brain**) | Where action items go |

If something is missing, look for it first (search the knowledge base, read the client folder). Ask the user only for what can't be found, in one question.

## What to read

| What the user wants | Read |
| --- | --- |
| Draft or review any client message, update or report | `workflows/client-update.md` |
| Check accounts (daily organization, weekly review) | `workflows/account-review.md` |
| Prepare, read or follow up a call | the `calls` skill (`../calls/workflows/call.md`) |
| Where is this account, what moves it on | `reference/lifecycle.md` |
| Qualify a lead, scope a PoC, write a proposal (for a renewal or an expansion too) | the `sales` skill |

### Intent detection

- "draft a message to X", "reply to X", "update X on Y" → Client update
- "how are my accounts", account lines in a daily or weekly review → Account review
- a prospect before a contract → the `sales` skill
- a proposal for a client, including a renewal or an expansion → the `sales` skill (`../sales/workflows/proposal.md`)

## Principles

Apply these as tests: every draft is checked against them, and every call is read against them.

1. **Business reason**: answer why they asked, not only what they asked.
2. **Money**: tie every improvement to cost, revenue or what their users feel.
3. **Shape**: every update = what happened + impact + plan + rough timeline.
4. **Clarity**: the customer knows less about the technology than we do. Correct terms, explained once.
5. **Engagement**: a happy customer is a responsive one. Silence is a risk signal: unengaged customers churn quietly.
6. **Economic buyer**: the person who owns the contract must hear about progress, not only the engineers.
7. **Free to leave**: keep customers by being worth it, never by lock-in or pressure.
8. **Ownership**: one owner per account. NRR is the honest metric.

## Rules

- Never send anything to a client, a prospect or a teammate. Draft it; the user sends.
- Never promise a date, a price or a result the team has not agreed. Write "we'll confirm by X" instead.
- Never invent a fact about an account. A missing fact is marked `[to confirm]` in the draft.
- Every action item becomes a dated to-do in the user's task system (rule 8 of **Brain**), never a loose note.
- This skill is method only. It holds no accounts, names or client data, and none may be written into it.
- No client messages on weekends unless the matter is urgent.

## Error handling

- **No per-account doc**: work from the client folder and offer to start the doc (`reference/lifecycle.md`).
- **Conflicting facts** (notes vs. thread vs. doc): show the conflict to the user and use the most recent source until they decide.

## Where things are saved

Client and prospect material stays where the user already keeps it. Use, in order: the path the user gives; the folder the account already has (the **Brain** rules' search finds it); the current folder, when it is that account's folder. If none of these exists, ask once where this account's material should live. Inside an account's folder, `account.md` is the per-account doc and `calls/{YYYY-MM-DD}-{type}.md` holds a call brief with its outcome. A draft message is shown in chat and saved only when the user asks.

## Works with

**Writing.** Before you draft any text a client or a prospect will read, load the `atlas-writing:humanizer` skill if it is available and write under its rules; when the draft is a file, ask it for its lint report too. A draft that lives only in chat is not saved anywhere: if you write it to a temporary file to lint it, delete that file in the same command (`f=$(mktemp); ...; rm -f "$f"`). If it is not available, write a plain draft: short sentences, no filler, no sales adjectives.

**Account history.** The **Brain** rules already say to search the brain for the account first. If the `atlas-core:second-brain` skill is available, use its search routing for that search. If it is not, search the folder for the account's name with grep. With no brain and no notes, work from what the user gives you and mark what you could not check as `[to confirm]`.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
