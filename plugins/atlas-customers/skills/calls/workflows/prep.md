# Workflow: Prep
**Purpose**: before a call, agree its goals and write the internal brief and the brief for the client or prospect.

Run **Brain** from SKILL.md.

1. **Load the account.** The last call's outcome and recent threads. For a client, also the per-account doc and the open to-dos for this client. For a prospect, the qualification note and the PoC plan if they exist (`../sales/workflows/poc.md` has the plan's shape). Note what changed since the last call and its impact for them.

2. **Propose the goals, then confirm them with the user.** Show them and wait for agreement: everything after is built on them.
   - **Client**: their business goals in their terms (money, cost, what their users feel), and the roadmap to production (steps left, dates and owners on both sides). With no clear roadmap, getting one is a goal of this call.
   - **Prospect**: their problem in their words, and the open qualification questions (`../sales/workflows/qualify.md`).
   - **Both**: the lifecycle stage and what moves them to the next one, and the one or two outcomes this call must move (SKILL.md → Call types): for a client a start date, a decision or a go-live date; for a prospect a next step with a date, a decision or a clear no.

3. **Build the points.**
   - 3 or 4 at most, ordered by importance. Drop any point that serves none of the goals, or move it to a message.
   - Each point ends with **"Leave with:"**: the decision, date or answer needed from them.
   - Open questions get an options table and a recommendation.
   - Risks per point: silence, low % of traffic live, economic buyer not engaged. For a prospect: no named problem, no owner, no path to a decision.
   - Attendees: if the economic buyer is not in the call, note what has to reach them afterwards.
   - One offer, so the call gives them something: a call cadence, a review, a short video, a doc.

4. **Write the internal brief** in the call's file (SKILL.md → The call's file), in this shape:

   ```markdown
   # {Account or prospect} {call type}: brief ({day date}, {time and time zone})

   With {attendees}. {Economic buyer: attending | not attending → what reaches them}.

   ## Goals

   - **Their business goals**: {…}
   - **Roadmap to production**: {steps, dates, owners | none yet → getting one is a goal of this call}
   - **What we need to learn**: {open qualification questions}
   - **Stage**: {lifecycle stage} → next: {what moves it}
   - **This call must move**: {1–2 outcomes}

   ## 1. {Point}

   - {Context: what changed and its impact for them}
   - {Risk, if any}
   - **Leave with:** {decision, date or answer}

   ## 2. {Open question}

   | Option | What happens |
   | --- | --- |
   | A. {…} | {…} |
   | B. {…} | {…} |

   **Recommendation:** {…}

   **Leave with:** {…}

   ## {n}. Offer

   - {What we offer and why it helps them}

   ## After the call

   - Outcome below, per point.
   - Per-account doc updated.
   - To-dos created; recap to the client drafted.
   ```

5. **Draft the brief to the client or prospect**, always, once the points are agreed: one line on the purpose of the call, the points as bullets with what we need from them, and anything they should bring or prepare. If the `atlas-writing:humanizer` skill is available, load it (once per conversation) and write the draft under its rules; otherwise write it plain. Run the checks in `../customer-success/workflows/client-update.md`. The user sends it, ideally a day before the call.

6. **Output**:

   ```
   Brief: {path}
   Goals: {1–2 lines}
   Points: {n}, leave-with for each
   Brief to the client or prospect: draft below, ready to send
   ```
