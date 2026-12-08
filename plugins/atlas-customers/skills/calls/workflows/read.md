# Workflow: Read
**Purpose**: after a call, work out from its notes or transcript what we got, what is missing and what it says about the account.

Run **Brain** from SKILL.md.

1. **Load the notes or transcript and the call's file** (SKILL.md → The call's file). With no notes or transcript, ask the user for what was decided, the dates and the open questions, and work from those. With no brief for this call, create an outcome-only note under the call's file name: the title line `# {Account or prospect} {call type}: brief ({day date}, {time and time zone})` and the Outcome section of step 7. It has no points: step 2 goes through the topics the call raised, with no "Leave with" to check.

2. **Answer each point**: what they said, and whether we got the "Leave with". Flag the missing ones.

3. **Evaluate against the principles** of the call's side. For a client:

   | Principle | Question |
   | --- | --- |
   | Business reason | Did we learn or confirm their business goals? Is the roadmap clearer? |
   | Money | Was any improvement tied to cost, revenue or their users? |
   | Engagement | Who spoke and asked questions? What did they ask for on their own? |
   | Engagement (silence) | Which points were skipped, deflected or answered vaguely? |
   | Economic buyer | Was the buyer there? If not, what reaches them, and how? |
   | Shape / no overpromising | Did we commit to anything the team hasn't agreed? |

   For a prospect:

   | Test | Question |
   | --- | --- |
   | Problem | Did we hear a named, costly, current problem? |
   | Owner | Who feels it, and who decides? |
   | Fit | Did anything show the product cannot do this? |
   | Path | Do we know the steps to a decision and their dates? |
   | Pressure | Did we push? Did we promise anything the team has not agreed? |

4. **Separate commitments from intentions.** A commitment has a date and an owner. "In the next couple of days" is an intention: list it and flag it.

5. **Read declined offers against engagement.** An engaged team declining a regular call usually means confidence. A quiet team declining it is a risk.

6. **Check the lifecycle**: did the call move the stage, the go-live date or the % of traffic live? For a prospect, did it move them from lead to pre-sale, or to PoC?

7. **Output**: append this section to the brief, or write it into the outcome-only note:

   ```markdown
   ## Outcome ({notes source}, {length}, {attendees})

   1. **{Point}:** {what they said}. {Got | Missing}: {leave-with}.
   2. …

   **Signals:** {engagement, buyer, commitments vs intentions, declined offers}

   **Stage:** {unchanged | moved to X}

   **Action items:** {item, owner, date}
   ```

   Then a summary in chat:

   ```
   Outcome added: {path}
   Got: {leave-withs obtained}
   Missing: {leave-withs not obtained}
   Signals: {engagement, buyer, risks, one line each}
   Stage: {unchanged | moved to X}
   ```

After Read, run `workflows/follow-up.md`.
