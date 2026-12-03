# Workflow: account review

**Purpose**: give the user a quick read of their accounts and turn anything that needs action into to-dos. The account list, owners and state come from the context.

Run **Brain** from SKILL.md.

Only signed accounts are reviewed here. A prospect, an unsigned PoC included, is in the `sales` skill's pipeline review (`../sales/workflows/pipeline-review.md`).

## Daily (5 min)

1. **For each account the user owns**, read the per-account doc and the latest thread, and check:
   - Stage (onboarding / live / growth)
   - Last contact with the economic buyer
   - Per-account doc up to date?
   - Next update due, and whether it's today or overdue
   - Silence: days since the client last replied

2. **For the accounts the user doesn't own**: does anyone need a message from the user today?

3. **Output**: one line per account, action first:

   ```
   {Account} ({stage}): {action today | nothing}. Buyer last: {date}. Next update: {date}.
   ```

   Anything that needs action becomes a dated to-do where rule 8 of **Brain** says. When the `driver` skill's day plan or wrap-up runs this review, return those to-dos as proposals instead: it creates them once the user agrees.

## Weekly

Review the week the caller names; with none named, the last seven days.

1. For each owned account: is it closer to live or growth than at the start of that week? What did the economic buyer see during it?
2. Flag the riskiest account (silence, low % of traffic live, buyer not engaged) and propose one move for it.
3. **Output**: one line per account, then the risk and the proposed move.

## Before and after a client call

See the `calls` skill (`../calls/workflows/call.md`).
