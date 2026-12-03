---
name: calls
description: Any external call, with a prospect or a client. Prepare it (goals, points, a brief), read it afterwards from notes or a transcript, and follow up (recap, to-dos, the account doc). Use for "prep the call with X", "brief for the X call", "agenda for X", "what came out of the call", "follow up after the call", or a pasted call transcript.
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
| Prepare a call | `workflows/call.md` → Prep |
| Read a call from its notes or transcript | `workflows/call.md` → Read |
| Follow up after a call | `workflows/call.md` → Follow-up |
| The brief's format | `templates/call-brief.md` |
| Draft any other message to a client | the `customer-success` skill |
| Qualify, scope a PoC, write a proposal | the `sales` skill |

## Which side is it

Settle this first, because it decides which principles the call is read against.

A prospect has no contract yet (lead, pre-sale, PoC). Read the call against the sales principles (`../sales/SKILL.md` → Principles).

A client has signed (onboarding and later). Read the call against the customer success principles (`../customer-success/SKILL.md` → Principles).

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
- **Conflicting facts** (notes vs. thread vs. doc): show the conflict to the user and use the most recent source until they decide.

## Where things are saved

Client and prospect material stays where the user already keeps it. Use, in order: the path the user gives; the folder the account already has (the **Brain** rules' search finds it); the current folder, when it is that account's folder. If none of these exists, ask once where this account's material should live. Inside an account's folder, `account.md` is the per-account doc and `calls/{YYYY-MM-DD}-{type}.md` holds a call brief with its outcome. A draft message is shown in chat and saved only when the user asks.

## Rules

- Never send anything to a client, a prospect or a teammate. Draft it; the user sends.
- Never promise a date, a price or a result the team has not agreed. Write "we'll confirm by X" instead.
- Never invent a fact about an account. A missing fact is marked `[to confirm]` in the draft.
- Every action item becomes a dated to-do in the user's task system (rule 8 of **Brain**), never a loose note.
- This skill is method only. It holds no accounts, names or client data, and none may be written into it.

## Works with

**Writing.** Before you draft any text a client or a prospect will read, load the `atlas-writing:humanizer` skill if it is available and write under its rules; when the draft is a file, ask it for its lint report too. If it is not available, write a plain draft: short sentences, no filler, no sales adjectives.

**Account history.** The **Brain** rules already say to search the brain for the account first. If the `atlas-core:second-brain` skill is available, use its search routing for that search. If it is not, search the folder for the account's name with grep. With no brain and no notes, work from what the user gives you and mark what you could not check as `[to confirm]`.

## Outside Claude Code

Names such as `atlas-writing:humanizer` are Claude Code names: the part after the colon is the skill or agent to use. A sibling skill of the same plugin sits next to this one (`../<skill>/`). An agent is defined by the `agents/<name>.md` file its step names: if you can start a subagent with your own prompt, use that file's body as the prompt; otherwise follow the file yourself and keep its output format. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
