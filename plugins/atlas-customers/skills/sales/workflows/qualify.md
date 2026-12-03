# Workflow: Qualify
**Purpose**: decide where to spend time, and tell the prospect honestly.

Run **Brain** from SKILL.md.

## Process

1. **Load what exists.** The thread, the call notes, their site, and any note the brain holds on them.

2. **Answer five questions.** Each answer comes from evidence, or is marked `[to confirm]`.

   | Question | What to find out |
   | --- | --- |
   | Problem | Is it named, costly and happening now? |
   | Owner | Who feels it, who decides, who signs? |
   | Fit | Can the product do it today? Can they try it alone? |
   | Path | How do they buy: the steps, the dates, security or procurement? |
   | Alternative | What do they do today, who else are they looking at, and what happens if they do nothing? |

3. **Give the verdict.** One of four.

   | Verdict | What happens |
   | --- | --- |
   | Pursue | A person works it |
   | Self-serve | Point them at the product and check back once |
   | Pass | Say so kindly, and leave the door open |
   | Not yet: missing answers | Ask the next qualification question before deciding |

   Decide in this order:
   1. **Pass** when a reason is confirmed: no real problem, nobody who owns it, no path to a decision, or a need the product cannot meet. An answer still marked `[to confirm]` is never a reason to pass.
   2. **Self-serve** when they can try the product alone. It comes before pursue (`reference/principles.md`, 2 and 3): a person steps in later, only where the product cannot answer.
   3. **Pursue** when the problem, the owner, the path and the fit (the product can do it today) are confirmed (`reference/principles.md`, 4 and 8).
   4. **Not yet** in every other case: an answer the choice depends on is still `[to confirm]`, fit included. Pick the one question that would settle it.

4. **Set the next step**, with a date and an owner. For "not yet", the next step is asking that question.

5. **Output**: a qualification note saved as `qualification.md` in the prospect's folder (`../customer-success/reference/accounts.md` → Where things are saved), with the five answers, the verdict, the open questions and the next step. Then a three-line summary in chat:

   ```
   {Prospect}: {pursue | self-serve | pass | not yet}, because {the reason in one line}.
   Open: {the questions still marked [to confirm]}
   Next: {step}, {owner}, {date}
   ```

## Rule

A missing answer is a question for the next call, never a guess.
