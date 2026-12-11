# Workflow: Account review

The user's signed accounts, with anything that needs action turned into to-dos. Prospects, an unsigned PoC included, are in the `sales` skill's pipeline review.

## Daily

1. **For each account the user owns**, read the per-account doc and the latest thread, and check: the stage, the last contact with the economic buyer, whether the doc is up to date, the next update due (today or overdue?), and the days since the client last replied.

2. **For the accounts the user doesn't own**: does anyone need a message from the user today?

3. **Output**: one line per account, action first:

   ```
   {Account} ({stage}): {action today | nothing}. Buyer last: {date}. Next update: {date}.
   ```

   Anything that needs action becomes a dated to-do where rule 8 of **Brain** says. When the `driver` skill's day plan or wrap-up runs this review, return those to-dos as proposals instead: it creates them once the user agrees.

## Weekly

The week the caller names; with none named, the last seven days.

1. For each owned account: is it closer to live or growth than at the start of that week? What did the economic buyer see during it?
2. Flag the riskiest account (silence, low % of traffic live, buyer not engaged) and propose one move for it.
3. **Output**: one line per account, then the risk and the proposed move.
