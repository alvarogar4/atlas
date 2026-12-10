# Workflow: Qualify

Decide where to spend time, and tell the prospect honestly.

## Process

1. **Load what exists**: the qualification note if there is one (the last verdict and what is still open), the thread, the call notes, their site, and any note the brain holds on them.

2. **Answer five questions**, each from evidence. A missing answer is marked `[to confirm]`: a question for the next call, never a guess.

   | Question | What to find out |
   | --- | --- |
   | Problem | Is it named, costly and happening now? |
   | Owner | Who feels it, who decides, who signs? |
   | Fit | Can the product do it today? Can they try it alone? |
   | Path | How do they buy: the steps, the dates, security or procurement? |
   | Alternative | What do they do today, who else are they looking at, and what happens if they do nothing? |

3. **Give the verdict**: the first of these whose condition holds.

   | Verdict | When | What happens |
   | --- | --- | --- |
   | Pass | A reason is confirmed: no real problem, nobody who owns it, no path to a decision, or a need the product cannot meet. An answer still `[to confirm]` is never a reason to pass | Say so kindly, and leave the door open |
   | Self-serve | They can try the product alone. A person steps in later, only where the product cannot answer | Point them at the product and check back once |
   | Pursue | The problem, the owner, the path and the fit (the product can do it today) are confirmed | A person works it |
   | Not yet: missing answers | Every other case: an answer the choice depends on is still `[to confirm]`, fit included | Pick the one question that would settle it |

4. **Set the next step**, with a date and an owner. For "not yet", it is asking that question.

5. **Output**: a qualification note saved as `qualification.md` in the prospect's folder (`../customer-success/reference/accounts.md` → Where things are saved), with the five answers, the verdict, the open questions and the next step. Then a three-line summary in chat:

   ```
   {Prospect}: {pursue | self-serve | pass | not yet}, because {the reason in one line}.
   Open: {the questions still marked [to confirm]}
   Next: {step}, {owner}, {date}
   ```
