---
name: calls
description: Prepares any external call with a prospect or a client (goals, points, a brief), reads it afterwards from notes or a transcript, and follows up (recap, to-dos, the account doc). Use for "prep the call with X", "brief for the X call", "agenda for X", "what came out of the call", "follow up after the call", or a pasted call transcript.
---

# Calls

Guidelines for an agent that prepares an external call, reads it afterwards and closes it out, for a prospect or a client. The agent is not in the call; the user is.

**Brain level: lookup.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load the `atlas-core:second-brain` skill (once per conversation) and follow its **Brain** rules for the level above, and its **Project** rules at level `project`. They say where the brain is, when to stop, and where notes, links, to-dos and commits go. In this skill, "**Brain**" and "**Project**", with or without a rule number, mean those rules. If `second-brain` is not installed, there is no brain: do not look for one, work in the current folder, follow the conventions of the repository you are in, and put any output where the user says. Create no note or to-do file the repository does not already use: list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## What to read

| What the user wants | Read |
| --- | --- |
| Prepare a call | Load the `atlas-writing:humanizer` skill first, if it is available (`../customer-success/reference/accounts.md` → Writing), then `workflows/call.md` → Prep |
| Read a call from its notes or transcript | `workflows/call.md` → Read |
| Follow up after a call | Load the `atlas-writing:humanizer` skill first, if it is available (`../customer-success/reference/accounts.md` → Writing), then `workflows/call.md` → Follow-up |
| The brief's format | `templates/call-brief.md` |
| Draft any other message to a client | the `customer-success` skill |
| Qualify, scope a PoC, write a proposal | the `sales` skill |

## Which side is it

Settle this first, because it decides which principles the call is read against.

A prospect has no contract yet (lead, pre-sale, PoC). Read the call against the sales principles (`../sales/reference/principles.md`).

A client has signed (onboarding and later). Read the call against the customer success principles (`../customer-success/reference/principles.md`).

The stages are in `../customer-success/reference/lifecycle.md`. If it is not clear which side the call is on, ask.

## Call types

| Call | What it must move |
| --- | --- |
| Discovery | Learn the problem, who owns it and how they buy. Leave with a next step or a clear no |
| PoC kickoff | Agree the written success criteria, the dates and the owners |
| PoC review | Criteria met or not, and the commercial next step |
| Kickoff after signing | Their business goals and the roadmap to production |
| Regular sync | Progress against the roadmap, and one decision |
| Incident | Status, impact and the time of the next update |
| Renewal or expansion | Results against their goals, and what comes next |

## Error handling

- **No notes or transcript for a call**: ask the user for the three things that matter (what was decided, dates, open questions) and work from those.
- **No account doc**: work from the account's folder and offer to start one (`../customer-success/reference/lifecycle.md` lists its fields).

## Rules

- Never send anything to a client, a prospect or a teammate. Draft it; the user sends.
- Never promise a date, a price or a result the team has not agreed. Write "we'll confirm by X" instead.
- Never invent a fact about an account. A missing fact is marked `[to confirm]` in the draft.
- Every action item becomes a dated to-do in the user's task system (rule 8 of **Brain**), never a loose note.
- This skill is method only. It holds no accounts, names or client data, and none may be written into it.

## Accounts and writing

Before any workflow, read `../customer-success/reference/accounts.md`: where the account's material lives and in what order to look for it, how to search its history and settle conflicting facts, and how to write and time a message for a client or a prospect.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
