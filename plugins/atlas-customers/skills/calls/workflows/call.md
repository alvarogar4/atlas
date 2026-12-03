# Workflow: Call
**Purpose**: prepare a call with a prospect or a client, read it afterwards, and close it out. The agent is not in the call; the user is.

Run **Brain** from SKILL.md.

Three modes. Run Prep before the call. After the call, run Read, then Follow-up.

## Prep

1. **Load the account**. For a client: per-account doc, the last call's outcome, recent threads, open to-dos for this client. For a prospect: the qualification note and the PoC plan if they exist (`../sales/templates/poc-plan.md` is the plan's shape), the last call's outcome, recent threads. Note what changed since the last call and its impact for them.

2. **Propose the goals, then confirm them with the user**. Draft, for a client:
   - **Their business goals**, in their terms (money, cost, what their users feel).
   - **The roadmap to production**: steps left, dates and owners on both sides. If there is no clear roadmap, getting one is a goal of this call.
   - **Lifecycle stage** (`../customer-success/reference/lifecycle.md`) and what moves them to the next one.
   - **What this call must move**: one or two outcomes (a start date, a decision, a go-live date).

   For a prospect:
   - **What we still need to learn**: the open qualification questions (`../sales/workflows/qualify.md`).
   - **Their problem**, in their words.
   - **Lifecycle stage** (`../customer-success/reference/lifecycle.md`) and what moves them to the next one.
   - **What this call must move**: one or two outcomes (a next step with a date, a decision, a clear no).

   Show these to the user and wait for agreement. Everything after is built on them.

3. **Build the points**:
   - 3 or 4 at most, ordered by importance. Drop any point that serves none of the goals, or move it to a message.
   - Each point ends with **"Leave with:"**: the decision, date or answer needed from them.
   - Open questions get an options table (option | what happens) and a recommendation.
   - Risks per point: silence, low % of traffic live, economic buyer not engaged. For a prospect: no named problem, no owner, no path to a decision.
   - Attendees: is the economic buyer in the call? If not, note what has to reach them afterwards.
   - One offer, so the call gives them something: a call cadence, a review, a short video, a doc.

4. **Write the internal brief** with `templates/call-brief.md`, in the account's `calls/` folder (`../customer-success/reference/accounts.md` → Where things are saved). The candidate names, in order, are `calls/{YYYY-MM-DD}-{type}.md`, then `calls/{YYYY-MM-DD}-{HHMM}-{type}.md` with its start time, then `calls/{YYYY-MM-DD}-{HHMM}-{type}-2.md`, `-3` and so on. Check every candidate that exists against this call, and reuse one only when it is this call: the same attendees and start time. Otherwise write to the first free candidate; never overwrite another call's file. If the start time or the attendees are not known well enough to tell this call from an existing file, ask the user for that detail first.

5. **Draft the brief to the client or prospect** (always, right after the points are agreed):
   - One line on the purpose of the call.
   - The points as bullets, each with what we need from them.
   - Anything they should bring or prepare.

   Run the checks in `../customer-success/workflows/client-update.md`, load the `atlas-writing:humanizer` skill first if it is available and not loaded yet, and write the draft under its rules (`../customer-success/reference/accounts.md` → Writing). Hand it to the user to send, ideally a day before the call.

6. **Output**:

   ```
   Brief: {path}
   Goals: {1–2 lines}
   Points: {n}, leave-with for each
   Brief to the client or prospect: draft below, ready to send
   ```

## Read

1. **Load the notes or transcript** and the internal brief for this call. Look at every brief in `calls/` for that date and type, and match one to the call by start time and attendees. If the notes or transcript give neither, ask the user for the start time or who attended before picking a brief or a new name. If no brief matches, never append to another call's brief: create an outcome-only note in the account's `calls/` folder, named as in Prep step 4, with only the title line and the Outcome section of `templates/call-brief.md`. With no brief there are no points: step 2 goes through the topics the call raised, and there is no "Leave with" to check.

2. **Answer each point**: what they said, and whether we got the "Leave with". Missing ones are flagged.

3. **Evaluate against the principles** of the side the call is on (SKILL.md → Which side is it). For a client:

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

4. **Separate commitments from intentions**. A commitment has a date and an owner. "In the next couple of days" is an intention: list it and flag it.

5. **Read declined offers against engagement**. An engaged team declining a regular call usually means confidence. A quiet team declining it is a risk.

6. **Check the lifecycle**: did the call move the stage, the go-live date or the % of traffic live? For a prospect, did it move them from lead to pre-sale, or to PoC?

7. **Output**: an Outcome section appended to the internal brief, or written into the outcome-only note (see the template), then a summary in chat:

   ```
   Outcome added: {path}
   Got: {leave-withs obtained}
   Missing: {leave-withs not obtained}
   Signals: {engagement, buyer, risks, one line each}
   Stage: {unchanged | moved to X}
   ```

## Follow-up

Same day as the call.

1. **Update the per-account doc**: stage, last contact with the economic buyer, roadmap, risks, next update due. For a prospect, update the qualification note and, if the stage changed, the PoC plan.
2. **Create the to-dos**: one dated to-do per action item for the user, where rule 8 of **Brain** says. Action items owned by the team, the client or the prospect are recorded in the Outcome section, not as the user's to-dos, unless the user follows up on them.
3. **Draft the recap to the client or prospect** within 24 h, in the shape of `../customer-success/workflows/client-update.md`: what we agreed, impact, next steps with owners, dates. A short message is enough after a short call. Load the `atlas-writing:humanizer` skill first if it is available and not loaded yet, and write the recap under its rules (`../customer-success/reference/accounts.md` → Writing). The user sends it.
4. **Output**: the doc changes, the to-dos created, and the recap draft.
