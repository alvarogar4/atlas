# Workflow: Proposal
**Purpose**: one page they can say yes or no to. Every commercial proposal runs here: a new deal, a renewal or an expansion, for a prospect or a signed client.

Run **Brain** from SKILL.md.

Write a proposal for a new deal only after qualification (`workflows/qualify.md`), and after the PoC when there was one. For a renewal or an expansion, the account's context takes the place of the qualification note.

## Process

1. **Load the humanizer.** Load the `atlas-writing:humanizer` skill now, if it is available, before you write a word of the proposal, unless it is already loaded. The proposal follows its rules (`../customer-success/reference/accounts.md` → Writing, which also says what to do when it is missing).

2. **Load the context.** For a prospect: the qualification note, and the PoC plan with its outcome when there was a PoC. For a signed client: the per-account doc (`../customer-success/reference/lifecycle.md` lists its fields), their business goals, their results so far and the latest call outcomes. In both cases: the thread, and what the team has agreed on scope, price and dates.

3. **Draft it** with `templates/proposal.md`, in this order:
   1. Their problem, in their words.
   2. What was shown: the PoC results against each criterion when there was a PoC; otherwise what they tried or saw. For a renewal or an expansion: their results against their business goals.
   3. The offer: the scope, the shape of the price, the term, and how to leave.
   4. What happens next, with dates.

4. **Run the checks** before it goes out:
   - [ ] No price or date the team has not agreed; unknowns marked `[to confirm]`
   - [ ] No deadline invented to rush them
   - [ ] Limits stated: what the product does not do for their case
   - [ ] One ask
   - [ ] Holds against the sales principles (`reference/principles.md`), and for a signed client against the customer success principles too (`../customer-success/reference/principles.md`)

5. **Output**: the draft from the template, then one line per check that needed a judgement call.

## Reviewing a proposal the user wrote

Run the checks in step 4 and return only the failures, each with a fix. Keep the user's voice; don't rewrite what passes.
