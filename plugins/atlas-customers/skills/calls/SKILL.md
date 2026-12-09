---
name: calls
description: Prepares any external call with a prospect or a client (goals, points, a brief), reads it afterwards from notes or a transcript, and follows up (recap, to-dos, the account doc). Use for "prep the call with X", "brief for the X call", "agenda for X", "what came out of the call", "follow up after the call", or a pasted call transcript.
---

# Calls

You prepare an external call, read it afterwards and close it out. The user is in the call; you are not.

**Brain level: lookup.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## Before any workflow

Read `../customer-success/reference/accounts.md`: where the account's material lives, its history, and how to write for a client or a prospect.

Then settle which side the call is on, because it decides the principles you read it against. The stages are in `../customer-success/reference/lifecycle.md`. If the side is not clear, ask.

- **Prospect**: no contract yet (lead, pre-sale, PoC). Read `../sales/reference/principles.md`.
- **Client**: signed (onboarding and later). Read `../customer-success/reference/principles.md`.

## What to read

| What the user wants | Read |
| --- | --- |
| Prepare a call | Load `atlas-writing:humanizer` (if installed), then `workflows/prep.md` |
| Read a call from its notes or transcript | `workflows/read.md` |
| Follow up after a call | Load `atlas-writing:humanizer` (if installed), then `workflows/follow-up.md` |
| The brief's format | `workflows/prep.md` step 4, and `workflows/read.md` step 7 for its Outcome section |
| Draft any other message to a client | the `customer-success` skill |
| Qualify, scope a PoC, write a proposal | the `sales` skill |

After a call, run Read, then Follow-up. With no notes or transcript, ask the user for what was decided, the dates and the open questions, and work from those.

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

## The call's file

Each call has one file in the account's `calls/` folder: its internal brief, then its outcome. Look first at every file there for that date and type: one is this call's only when its attendees and start time match, and then you reuse it. Otherwise take the first free name: `calls/{YYYY-MM-DD}-{type}.md`, then `calls/{YYYY-MM-DD}-{HHMM}-{type}.md` with the start time, then that name with `-2`, `-3` and so on. Never overwrite or append to another call's file. If the start time or the attendees are not known well enough to tell this call from an existing file, ask the user for that detail before picking a file or a new name. In Read, ask too when the notes or transcript give neither.

## Rules

- Never send anything to a client, a prospect or a teammate. Draft it; the user sends.
- Never promise a date, a price or a result the team has not agreed. Write "we'll confirm by X" instead.
- Never invent a fact about an account. Mark a missing fact `[to confirm]` in the draft.
- Every action item becomes a dated to-do in the user's task system (rule 8 of **Brain**), never a loose note.
- This skill is method only: write no account, name or client data into it.

## Outside Claude Code

A name such as `atlas-writing:humanizer` means the skill after the colon, and a sibling skill of this plugin sits next to this one (`../<skill>/`). Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
