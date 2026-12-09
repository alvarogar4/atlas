# Workflow: Proposal

One page they can say yes or no to. Every commercial proposal runs here: a new deal, a renewal or an expansion, for a prospect or a signed client. A new deal gets one only after qualification (`workflows/qualify.md`), and after the PoC when there was one; for a renewal or an expansion, the account's context takes the place of the qualification note.

## Process

1. **Load the humanizer** before you draft (`atlas-writing:humanizer`, once per conversation) and write under its rules; if it is not installed, write a plain draft.

2. **Load the context.** For a prospect: the qualification note, and the PoC plan with its outcome when there was a PoC. For a signed client: the per-account doc, their business goals, their results so far and the latest call outcomes. For both: the thread, and what the team has agreed on scope, price and dates.

3. **Draft it** with `templates/proposal.md`, one row per PoC criterion.

4. **Run the checks**:
   - [ ] No price or date the team has not agreed; unknowns marked `[to confirm]`
   - [ ] No deadline invented to rush them
   - [ ] Limits stated: what the product does not do for their case
   - [ ] One ask
   - [ ] Holds against the sales principles (`reference/principles.md`), and for a signed client against the customer success principles too (`../customer-success/reference/principles.md`)

5. **Output**: the draft, then one line per check that needed a judgment call.

## Reviewing a proposal the user wrote

Run the checks in step 4 and return only the failures, each with a fix. Keep the user's voice; don't rewrite what passes.
