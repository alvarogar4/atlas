---
name: calls
description: Prepares any external call with a prospect or a client (goals, points, a brief), reads it afterwards from notes or a transcript, and follows up (recap, to-dos, the account doc). Use for "prep the call with X", "brief for the X call", "agenda for X", "what came out of the call", "follow up after the call", or a pasted call transcript.
---

# Calls

You prepare an external call with a prospect or a client, read it afterwards and close it out. The user is in the call; you are not.

**Brain level: lookup.**

<!-- BEGIN ATLAS BRAIN POINTER (identical in every Atlas skill that uses the brain; scripts/check-brain-contract.sh compares the copies) -->
## Brain

Before anything else, load `atlas-core:second-brain` once per conversation. Follow its **Brain** rules at the level above and its **Project** rules at level `project`: in this skill, **Brain** and **Project** mean those rules. Without `second-brain` there is no brain: do not look for one, work in the current folder by the repository's conventions, put output where the user says, start no note or to-do file the repository lacks, and list to-dos in your reply.
<!-- END ATLAS BRAIN POINTER -->

## What to read

| What the user wants | Read |
| --- | --- |
| Prepare a call | Load `atlas-writing:humanizer` (if installed), then `workflows/call.md` → Prep |
| Read a call from its notes or transcript | `workflows/call.md` → Read |
| Follow up after a call | Load `atlas-writing:humanizer` (if installed), then `workflows/call.md` → Follow-up |
| The brief's format | `templates/call-brief.md` |
| Draft any other message to a client | the `customer-success` skill |
| Qualify, scope a PoC, write a proposal | the `sales` skill |

Before any workflow, read `../customer-success/reference/accounts.md`: the rules every account follows.

## Which side is it

Settle it first: it decides the principles the call is read against. A prospect has no contract yet (lead, pre-sale, PoC): `../sales/reference/principles.md`. A client has signed (onboarding and later): `../customer-success/reference/principles.md`. If the side is not clear, ask.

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

## Outside Claude Code

`atlas-writing:humanizer` means the `humanizer` skill, and a sibling skill of this plugin is `../<skill>/`. Ask the user with your question tool if you have one, otherwise in plain text, one question at a time.
