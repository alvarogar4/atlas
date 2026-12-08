# Workflow: Proposal
**Purpose**: one page they can say yes or no to. Every commercial proposal runs here: a new deal, a renewal or an expansion, for a prospect or a signed client.

Run **Brain** from SKILL.md.

Write a proposal for a new deal only after qualification (`workflows/qualify.md`), and after the PoC when there was one. For a renewal or an expansion, the account's context takes the place of the qualification note.

## Process

1. **Load the humanizer.** Before you draft, load the `atlas-writing:humanizer` skill (once per conversation); if it is not installed, write a plain draft.

2. **Load the context.** For a prospect: the qualification note, and the PoC plan with its outcome when there was a PoC. For a signed client: the per-account doc, their business goals, their results so far and the latest call outcomes. In both cases: the thread, and what the team has agreed on scope, price and dates.

3. **Draft it** in this shape, with one row for each PoC criterion:

   ```markdown
   # Proposal for {Prospect or client} ({date})

   ## Their problem

   {The problem in their words, and what it costs them today}

   ## What we showed

   | Criterion | Target | Result |
   | --- | --- | --- |
   | {PoC criterion} | {target} | {result} |

   {With no PoC: what they tried or saw, and what it showed. For a renewal or an expansion: their results against their business goals}

   ## The offer

   - **Scope**: {what is included, and what is not}
   - **Price**: {the shape of the price; a figure only when the team has agreed it, otherwise `[to confirm]`}
   - **Term**: {length and renewal}
   - **How to leave**: {notice, and what happens to their data}

   ## Next steps

   | Step | Owner | Date |
   | --- | --- | --- |
   | {step} | {name} | {date} |
   ```

4. **Run the checks** before it goes out:
   - [ ] No price or date the team has not agreed; unknowns marked `[to confirm]`
   - [ ] No deadline invented to rush them
   - [ ] Limits stated: what the product does not do for their case
   - [ ] One ask
   - [ ] Holds against the sales principles (`reference/principles.md`), and for a signed client against the customer success principles too (`../customer-success/reference/principles.md`)

5. **Output**: the draft, then one line per check that needed a judgment call.

## Reviewing a proposal the user wrote

Run the checks in step 4 and return only the failures, each with a fix. Keep the user's voice; don't rewrite what passes.
