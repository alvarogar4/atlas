# Workflow: PoC
**Purpose**: a proof that ends in a decision.

Run **Brain** from SKILL.md.

Do not start a PoC without written success criteria. When the user asks for one without them, offer to draft the criteria instead.

## Process

1. **Load the humanizer.** Before you write the plan, load the `atlas-writing:humanizer` skill (once per conversation); if it is not installed, write it plain.

2. **Pick one use case.** It is theirs, and small enough to prove in 2 to 4 weeks.

3. **Write three to five success criteria.** Each one is measurable, is written in their terms, and says how it will be measured.

4. **List what each side provides** (data, access, people), and by when.

5. **Set the check-ins** during the PoC, and who attends them.

6. **Agree the exit before the start.** What happens when the criteria are met (the commercial next step), and what happens when they are not.

7. **Write the plan** as `poc-plan.md` in the prospect's folder, in this shape:

   ```markdown
   # {Prospect} PoC plan ({start date} to {end date})

   ## Use case

   {One use case, theirs, in their words: what they will be able to do if it works}

   ## Success criteria

   | Criterion | How it is measured | Target | Met or not |
   | --- | --- | --- | --- |
   | {criterion, in their terms} | {the measurement} | {the number or state that counts as met} | {filled at the end} |
   | {criterion} | {measurement} | {target} | |
   | {criterion} | {measurement} | {target} | |

   ## What each side provides

   | Item | Owner | By when |
   | --- | --- | --- |
   | {data, access or people} | {name and side} | {date} |

   ## Timeline and check-ins

   - Start {date}, end {date}.
   - Check-ins: {day and time}, with {attendees from both sides}.

   ## Exit

   - **If the criteria are met**: {the commercial next step}
   - **If they are not met**: {what happens instead}

   ## Outcome

   Filled at the end.

   | Criterion | Result | Met or not |
   | --- | --- | --- |
   | {criterion} | {result against the target} | {met or not met} |

   **Decision:** {theirs and ours}

   **Next step:** {step, owner, date}
   ```

8. **Draft the message that proposes it**, in the shape of `../customer-success/workflows/client-update.md` and under the humanizer's rules (step 1). The user sends it.

9. **Output**: the plan's path and the draft message.

## When the PoC ends

Fill the Outcome section of the plan: each criterion met or not, the decision, and the next step. The exit agreed in step 6 says what follows.
