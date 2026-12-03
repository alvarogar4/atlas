# Workflow: pipeline review

**Purpose**: a weekly read of the open deals, and one move for each that needs it. The list of prospects, their owners and their state come from the context.

Run **Brain** from SKILL.md.

## Process

1. **For each open prospect**, read the qualification note, the PoC plan if there is one and the latest thread, and note:
   - Stage, and days in that stage
   - Last contact
   - Next step, with its date and owner
   - Open qualification questions

2. **Flag** a deal that has any of these:
   - No next step
   - No owner on their side
   - Silence after two follow-ups
   - A PoC without written criteria, or past its end date

3. **Propose one move per flagged deal.** "Close it out" is one of the moves.

4. **Output**: one line per prospect, action first, then the flags with the proposed move for each:

   ```
   {Prospect} ({stage}, {n} days): {action this week or "nothing"}. Next: {step, date}.
   ```

   Every action becomes a dated to-do where rule 8 of **Brain** says.
